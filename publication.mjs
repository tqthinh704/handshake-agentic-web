
import { MAX_JSON, entryUrl, isAgent, isToolboxTool, list, object, peerAddress, pointerToken, publicUrl, validateBundle } from "./validator.mjs";

export async function readBody(response, limit = MAX_JSON) {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let text = "";
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return text + decoder.decode();
      size += value.byteLength;
      if (size > limit) throw new Error("Response exceeds the size limit.");
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

function getArtifact(url, env, accept) {
  return (env.fetch ?? fetch)(url, {
    method: "GET", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
    signal: AbortSignal.any([env.signal, AbortSignal.timeout(9000)]),
    headers: { Accept: accept }
  });
}

export async function jsonArtifact(url, env) {
  await env.contact(url, "Read public agent artifact");
  let response;
  try {
    response = await getArtifact(url, env, "application/json");
  } catch (cause) {
    const error = new Error("The browser could not fetch this file. Check CORS, redirects, and reachability, or paste JSON.", { cause });
    error.code = "artifact-unreachable";
    throw error;
  }
  if (!response.ok) {
    const error = new Error("HTTP " + response.status + " for " + new URL(url).pathname);
    error.status = response.status;
    throw error;
  }
  try { return JSON.parse(await readBody(response)); }
  catch (error) {
    if (error instanceof SyntaxError) throw new Error("Expected valid JSON at " + new URL(url).pathname + ".");
    throw error;
  }
}

const issue = (code, path, message, section = "3.3") => ({ severity: "error", code, path, message, section });

async function siteBundle(base, manifest, selected, env) {
  const definitions = Object.create(null);
  const fetchIssues = [];
  let links;
  if (object(manifest)) {
    try { links = await jsonArtifact(new URL("links.json", base).href, env); }
    catch (error) {
      if (error.status !== 404) fetchIssues.push({ ...issue("links-fetch", "/links", error.message, "3.4"), severity: "warning" });
    }
    const entries = list(manifest.networks).filter(entry => !selected || entry?.name === selected);
    for (const entry of entries) {
      if (typeof entry?.name !== "string" || typeof entry.hocon !== "string") continue;
      try { definitions[entry.name] = await jsonArtifact(publicUrl(entry.hocon, base).href, env); }
      catch (error) { fetchIssues.push(issue("definition-fetch", "/definitions/" + pointerToken(entry.name), error.message, "3.4")); }
    }
  }
  return { manifest, definitions, links, base, selected, fetchIssues, source: "live" };
}

export async function loadPeer(address, env) {
  const { base, network } = peerAddress(address);
  const manifest = await jsonArtifact(new URL("agent-manifest.json", base).href, env);
  const bundle = await siteBundle(base, manifest, network, env);
  const report = validateBundle(bundle);
  if (report.errors) throw new Error(report.issues.find(item => item.severity === "error").message);
  return bundle;
}

export async function loadPublication(input, env) {
  const url = publicUrl(input);
  url.hash = "";
  if (url.pathname.endsWith(".json")) {
    const data = await jsonArtifact(url.href, env);
    const base = new URL("./", url).href;
    if (url.pathname.endsWith("/agent-manifest.json") || object(data) && Object.hasOwn(data, "networks")) return siteBundle(base, data, null, env);
    return { standalone: data, artifactUrl: url.href, base, source: "live" };
  }
  const page = /\.html?$/i.test(url.pathname);
  url.search = "";
  const base = page ? new URL("./", url).href : url.href.replace(/\/?$/, "/");
  try {
    const manifest = await jsonArtifact(new URL("agent-manifest.json", base).href, env);
    return siteBundle(base, manifest, null, env);
  } catch (error) {
    if (page || url.pathname.endsWith("/") || error.message.startsWith("Contact declined")) throw error;
    const peer = peerAddress(url.href);
    let manifest;
    try { manifest = await jsonArtifact(new URL("agent-manifest.json", peer.base).href, env); }
    catch { throw error; }
    if (!list(manifest?.networks).some(entry => entry?.name === peer.network)) {
      // Verify can inspect an HTML page's publication. Exact peer calls use loadPeer.
      try {
        await env.contact(url.href, "Identify the public site page");
        const response = await getArtifact(url.href, env, "text/html");
        await response.body?.cancel();
        if (response.ok && /^text\/html\b/i.test(response.headers.get("content-type") ?? "")) {
          return siteBundle(peer.base, manifest, null, env);
        }
      } catch { /* Keep the exact network finding when page evidence is unavailable. */ }
    }
    return siteBundle(peer.base, manifest, peer.network, env);
  }
}

export function inspect(bundle) {
  const { manifest, standalone, definitions, selected, base } = bundle;
  const wording = value => typeof value === "string" && value.trim() ? value : "";
  const address = entry => {
    try { return base && entry.front_man ? entryUrl(base, entry) : null; } catch { return null; }
  };
  const entries = standalone !== undefined ? [[{ name: "Standalone network" }, standalone]]
    : list(manifest?.networks).filter(entry => wording(entry?.name) && (!selected || selected === entry.name))
      .map(entry => [entry, Object.hasOwn(definitions ?? {}, entry.name) ? definitions[entry.name] : null]);
  const networks = entries.map(([entry, net]) => ({
    name: entry.name,
    address: address(entry),
    description: wording(net?.metadata?.description) || wording(entry.description),
    tags: [...list(entry.tags), ...list(net?.metadata?.tags)].filter(tag => typeof tag === "string"),
    agents: list(net?.tools).filter(agent => isAgent(agent) && wording(agent.name)).map(agent => ({
      name: agent.name, front: agent.name === entry.front_man,
      description: wording(agent.function?.description) || wording(agent.description),
      tools: [...new Set([...list(agent.tools), ...list(agent["x-handshake-actions"])])]
        .map(tool => wording(tool) || wording(tool?.url) || "Unknown tool")
    }))
  }));
  const label = typeof manifest?.brand === "string" ? manifest.brand : networks[0]?.name || "Agent site";
  const risks = [];
  const flags = [
    ["Payment", /\b(pay now|payments?|checkout|purchase|charge (?:a )?card|place (?:an? )?order|refund)\b/i],
    ["Messaging", /\b(send (?:an? )?(?:emails?|messages?|sms)|message (?:people|customers|users)|post to|broadcast)\b/i],
    ["Unbounded tools", /\b(unbounded|arbitrary commands?|arbitrary tools?|unrestricted|execute_shell)\b/i]
  ];
  const evidence = [];
  function capture(where, path, value) {
    if (wording(value)) evidence.push({ where, path, value });
  }
  for (const [entry, net] of entries) {
    const root = standalone !== undefined ? "/network" : "/definitions/" + pointerToken(entry.name);
    list(net?.tools).forEach((agent, i) => {
      if (!wording(agent?.name)) return;
      const path = root + "/tools/" + i;
      capture(agent.name, path + "/name", agent.name);
      if (isToolboxTool(agent) && agent.toolbox !== agent.name) capture(agent.name, path + "/toolbox", agent.toolbox);
      capture(agent.name, path + "/function/description", agent.function?.description);
      capture(agent.name, path + "/description", agent.description);
      for (const key of ["tools", "x-handshake-actions"]) {
        list(agent[key]).forEach((tool, j) => {
          const slot = path + "/" + key + "/" + j;
          capture(agent.name, slot, tool);
          if (object(tool)) {
            capture(agent.name, slot + "/url", tool.url);
            list(tool.tools).forEach((name, k) => capture(agent.name, slot + "/tools/" + k, name));
          }
        });
      }
    });
  }
  list(manifest?.actions?.agentTools).forEach((action, i) => {
    if (wording(action)) capture("Manifest action " + action, "/manifest/actions/agentTools/" + i, action);
  });
  const declarations = [];
  for (const [flag, pattern] of flags) {
    const hits = evidence.filter(({ value }) => pattern.test(value.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]/g, " ")));
    declarations.push(...hits.map(({ path, value }) => ({ flag, path, value })));
    if (hits.length) risks.push({ flag, evidence: [...new Set(hits.map(hit => hit.where))].join(", ") });
  }
  if (entries.some(([, net]) => list(net?.tools).some(agent => list(agent?.tools).some(tool => object(tool) && !list(tool.tools).length)) && !(net?.max_steps > 0))) {
    risks.push({ flag: "Unbounded tools", evidence: "MCP descriptor without a tool allowlist or declared step limit." });
  }
  if (!manifest?.owner && !manifest?.contact && !manifest?.metadata?.owner && !manifest?.metadata?.contact) risks.push({ flag: "Owner or contact missing", evidence: "No publisher or contact metadata found." });
  if (!manifest?.rate_limits && !manifest?.metadata?.rate_limits) risks.push({ flag: "Rate limits missing", evidence: "No rate-limit policy found in the manifest." });
  return { label, networks, risks, declarations };
}

const stop = new Set("which site sites can do what find me a an the for of to i that my please with and".split(" "));
const words = text => (String(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).map(word => word.length > 4 ? word.replace(/(ing|ers?|s)$/u, "") : word);
export function searchDirectory(records, query) {
  const terms = [...new Set(words(query).filter(word => !stop.has(word)))];
  return records.map(record => {
    const corpus = words(JSON.stringify([record.label, record.networks]));
    const relevance = terms.filter(term => corpus.some(word => word === term || (term.length >= 4 && word.startsWith(term)))).length;
    return { record, relevance };
  }).filter(item => !terms.length || item.relevance > 0)
    .sort((a, b) => b.relevance - a.relevance || b.record.score - a.record.score)
    .map(item => item.record);
}
