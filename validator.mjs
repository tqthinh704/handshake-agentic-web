
export const SPEC = "https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md";
export const sections = {
  "2.1": "21-minimum-network-content", "2.2": "22-portable-data-profile",
  "3.1": "31-minimum-runtime-behavior", "3.2": "32-protocol-for-loading-a-peer-agent-site",
  "3.3": "33-minimum-public-files", "3.4": "34-browser-origin-requirements",
  "4": "4-tenet-three-pluggable-inference"
};
export const MAX_JSON = 512 * 1024;
export const object = value => Boolean(value && typeof value === "object" && !Array.isArray(value));
export const list = value => Array.isArray(value) ? value : [];
export const own = (value, key) => object(value) && Object.hasOwn(value, key);
const text = value => typeof value === "string" && Boolean(value.trim());
const name = value => text(value) && value.isWellFormed() && !/[/?#%\s\\]/u.test(value) && ![".", ".."].includes(value);
const strings = value => Array.isArray(value) && value.every(item => typeof item === "string");
export const pointerToken = value => value.replaceAll("~", "~0").replaceAll("/", "~1");

export function publicUrl(input, base) {
  if (!text(input)) throw new Error("Enter a URL.");
  const url = new URL(input, base);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(url.protocol === "http:" && local)) || url.username || url.password) {
    throw new Error("Use HTTPS or loopback HTTP, without embedded credentials.");
  }
  return url;
}

export function peerAddress(input) {
  const url = publicUrl(input);
  const network = decodeURIComponent(url.pathname.split("/").at(-1));
  if (!name(network) || url.search || url.hash) throw new Error("Use the exact peer URL ending in its published network name.");
  return { base: new URL("./", url).href, network };
}

export const entryUrl = (base, entry) => new URL(encodeURIComponent(entry.name), base).href;

function artifact(value, base) {
  if (!text(value) || /^[?#]/u.test(value) || value.includes("\\")) return false;
  try { return !publicUrl(value, base).hash; } catch { return false; }
}

function routerAddress(value, base) {
  if (!text(value) || /^[?#]/u.test(value) || value.includes("\\")) return false;
  try {
    const url = new URL(value, base);
    // Inference adapters can publish their own URI schemes. HTTP routers use the web URL rules.
    if (["http:", "https:"].includes(url.protocol)) return artifact(value, base);
    return Boolean(url.host || url.pathname) && !url.username && !url.password && !url.hash;
  } catch { return false; }
}

const UNKNOWN_BASE = "https://example.invalid/";

export function policyAllows(manifest, base, target) {
  const origin = publicUrl(target, base).origin;
  const policy = manifest.peer_policy;
  if (list(policy?.deny_origins).includes(origin)) return false;
  return origin === new URL(base).origin || (policy?.mode ?? policy) === "open" || list(manifest.allowed_peers).includes(origin);
}

const types = new Set(["object", "array", "number", "integer", "boolean", "string", "null"]);

function schema(value, path, issue, depth = 0) {
  const report = message => issue("error", "schema", path, message, "2.1");
  if (depth > 32) return report("The schema exceeds the checker's nesting limit.");
  if (typeof value === "boolean") return;
  if (!object(value)) return report("Expected a JSON Schema object or boolean.");
  if (own(value, "type")) {
    const declared = Array.isArray(value.type) ? value.type : [value.type];
    if (!declared.length || !declared.every(type => types.has(type)) || new Set(declared).size !== declared.length) report("type must contain valid, distinct JSON Schema types.");
  }
  if (own(value, "required") && (!strings(value.required) || new Set(value.required).size !== value.required.length)) report("required must be an array of distinct strings.");
  if (own(value, "enum") && !list(value.enum).length) report("enum must be a nonempty array.");
  if (own(value, "$ref") && !text(value.$ref)) report("$ref must be a nonempty string.");
  for (const key of ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"]) {
    if (own(value, key) && (!Number.isFinite(value[key]) || (key === "multipleOf" && value[key] <= 0))) report(key + " must be a valid numeric constraint.");
  }
  for (const key of ["minLength", "maxLength", "minItems", "maxItems", "minProperties", "maxProperties"]) {
    if (own(value, key) && (!Number.isSafeInteger(value[key]) || value[key] < 0)) report(key + " must be a nonnegative integer.");
  }
  for (const key of ["properties", "patternProperties", "definitions", "$defs", "dependentSchemas"]) {
    if (!own(value, key)) continue;
    if (!object(value[key])) { report(key + " must be an object."); continue; }
    for (const [field, child] of Object.entries(value[key])) schema(child, path + "/" + key + "/" + pointerToken(field), issue, depth + 1);
  }
  for (const key of ["items", "additionalProperties", "not", "if", "then", "else", "contains"]) {
    if (!own(value, key)) continue;
    if (key === "items" && Array.isArray(value[key])) {
      value[key].forEach((child, i) => schema(child, path + "/items/" + i, issue, depth + 1));
    } else schema(value[key], path + "/" + key, issue, depth + 1);
  }
  for (const key of ["allOf", "anyOf", "oneOf", "prefixItems"]) {
    if (!own(value, key)) continue;
    if (!list(value[key]).length) { report(key + " must be a nonempty array of schemas."); continue; }
    value[key].forEach((child, i) => schema(child, path + "/" + key + "/" + i, issue, depth + 1));
  }
}

function checkManifest(manifest, base, issue) {
  if (!object(manifest)) return issue("error", "manifest-object", "/manifest", "Expected a manifest object.", "3.3");
  if (!list(manifest.networks).length) issue("error", "networks", "/manifest/networks", "Publish at least one network entry.", "3.3");
  const seen = new Set();
  list(manifest.networks).forEach((entry, i) => {
    const path = "/manifest/networks/" + i;
    if (!name(entry?.name)) issue("error", "network-name", path + "/name", "Declare a stable URL-path network name.", "3.3");
    else if (seen.has(entry.name)) issue("error", "duplicate-network", path + "/name", "This network name is already declared.", "3.2");
    else seen.add(entry.name);
    if (!name(entry?.front_man)) issue("error", "front-man", path + "/front_man", "Declare the public front agent.", "3.3");
    if (!artifact(entry?.hocon, base)) issue("error", "hocon-path", path + "/hocon", "Declare an HTTP(S) artifact URL or relative path.", "3.3");
  });
  const policy = manifest.peer_policy;
  if (!text(policy) && !(object(policy) && Object.keys(policy).length && (!own(policy, "mode") || text(policy.mode)))) {
    issue("error", "peer-policy", "/manifest/peer_policy", "Declare how peer contacts are governed.", "3.3");
  }
  for (const [path, origins] of [["allowed_peers", manifest.allowed_peers], ["peer_policy/deny_origins", manifest.peer_policy?.deny_origins]]) {
    if (origins === undefined) continue;
    const isOrigin = value => { try { return publicUrl(value).origin === value; } catch { return false; } };
    if (!Array.isArray(origins) || !origins.every(isOrigin)) issue("error", "peer-origins", "/manifest/" + path, "Use an array of exact HTTP(S) origins.", "3.4");
  }
  if (manifest.llm_router === undefined) issue("warning", "router-metadata", "/manifest/llm_router", "Document the top-site inference path or keyless default.", "3.3");
  else if (!object(manifest.llm_router)) issue("error", "router-object", "/manifest/llm_router", "Router metadata must be an object.", "4");
  if (manifest.llm_router?.base_url !== undefined && !routerAddress(manifest.llm_router.base_url, base)) issue("error", "router-url", "/manifest/llm_router/base_url", "Declare a valid router URL.", "4");
  for (const key of ["api_key", "apiKey", "key", "token", "authorization"]) {
    if (own(manifest.llm_router, key)) issue("error", "router-credential", "/manifest/llm_router/" + key, "Remove credential fields from public metadata.", "4");
  }
}

function checkNetwork(net, entry, bundle, root, issue) {
  if (!object(net)) return issue("error", "network-object", root, "Expected a resolved JSON object.", "2.2");
  if (!text(net.metadata?.description) && !text(entry?.description)) issue("error", "network-description", root + "/metadata/description", "Describe what the network does.", "2.1");
  if (!list(net.tools).length) return issue("error", "agent-list", root + "/tools", "Publish at least one agent definition.", "2.1");
  for (const key of ["llm_info_file", "toolbox_info_file", "include"]) {
    if (own(net, key)) issue("error", "unresolved-file", root + "/" + key, "Resolve file dependencies before publishing.", "2.2");
  }
  const agents = new Map();
  net.tools.forEach((agent, i) => {
    const path = root + "/tools/" + i;
    if (!name(agent?.name)) return issue("error", "agent-name", path + "/name", "Provide a valid agent name.", "2.1");
    if (agents.has(agent.name)) issue("error", "duplicate-agent", path + "/name", "This agent name is already defined.", "3.1");
    agents.set(agent.name, agent);
    const coded = agent.coded_tool || agent.tool_class;
    if (!text(agent.function?.description) && !text(agent.description)) issue("error", "agent-description", path + "/function/description", "Describe the agent's function.", "2.1");
    if (own(agent.function, "parameters")) schema(agent.function.parameters, path + "/function/parameters", issue);
    else if (!coded) issue("error", "input-schema", path + "/function/parameters", "Declare a JSON Schema for callable inputs.", "2.1");
    if (own(agent.function, "returns")) schema(agent.function.returns, path + "/function/returns", issue);
    if (own(agent, "output_schema")) schema(agent.output_schema, path + "/output_schema", issue);
    if (!text(agent.instructions) && !(strings(agent.instructions) && agent.instructions.some(text)) && !coded) issue("error", "agent-instructions", path + "/instructions", "Provide instructions for the inference agent.", "2.1");
    if (!Array.isArray(agent.tools) && !coded) issue("error", "agent-tools", path + "/tools", "Declare a tool list. Use [] for an agent with no tools.", "2.1");
    if (own(agent, "x-handshake-actions")) {
      const registered = list(bundle.manifest?.actions?.agentTools);
      if (!strings(agent["x-handshake-actions"]) || (bundle.manifest && agent["x-handshake-actions"].some(action => !action.startsWith("website_") || !registered.includes(action.slice(8))))) {
        issue("error", "undeclared-action", path + "/x-handshake-actions", "Declare these site actions in the manifest action catalog.", "2.1");
      }
    }
    if (coded) issue("warning", "executable-extension", path, "Execution needs a compatible isolated coded-tool runtime.", "2.2");
  });
  if (entry?.front_man && !agents.has(entry.front_man)) issue("error", "unknown-front", root + "/tools", "front_man does not name a defined agent.", "3.1");

  const { manifest, links, base } = bundle;
  const bindings = own(links?.networks, entry?.name) ? links.networks[entry.name] : null;
  const invalidBindings = new Set();
  net.tools.forEach((agent, i) => list(agent?.tools).forEach((tool, j) => {
    const path = root + "/tools/" + i + "/tools/" + j;
    if (agents.has(tool)) return;
    const descriptor = object(tool);
    if (typeof tool === "string" && tool.startsWith("website_") && list(manifest?.actions?.agentTools).includes(tool.slice(8))) return;
    const bound = typeof tool === "string" && own(bindings, tool);
    const target = descriptor ? tool.url : (bound ? bindings[tool] : tool);
    if (descriptor || bound || (typeof target === "string" && /^https?:\/\//iu.test(target))) {
      let url;
      try { url = publicUrl(target, bound ? base : undefined); if (!descriptor) peerAddress(url.href); }
      catch {
        if (!bound) return issue("error", "tool-url", path, "Use a valid peer network URL or an MCP descriptor with an absolute url.", "3.2");
        if (!invalidBindings.has(tool)) {
          issue("error", "link-url", "/links/networks/" + pointerToken(entry.name) + "/" + pointerToken(tool),
            "Bind this reference to an exact peer network URL.", "3.2");
          invalidBindings.add(tool);
        }
        return;
      }
      if (descriptor && own(tool, "tools") && !strings(tool.tools)) issue("error", "mcp-tools", path + "/tools", "The MCP allowlist must be an array of names.", "2.1");
      // Pasted files may not say where the site lives, so only an explicit denial is certain.
      const blocked = manifest && (base === UNKNOWN_BASE ? list(manifest.peer_policy?.deny_origins).includes(url.origin) : !policyAllows(manifest, base, url.href));
      if (blocked) issue("warning", "policy-blocked", path, "The published peer policy blocks this destination.", "3.2");
    } else if (typeof tool === "string" && (own(net.link_slots, tool) || list(manifest?.linking?.imports).some(slot => slot?.name === tool || slot?.slot === tool))) {
      issue("warning", "unbound-link", path, "This peer slot needs a caller-owned binding.", "3.3");
    } else {
      issue(!manifest && text(tool) ? "warning" : "error", "missing-reference", path, "No local agent, action, or published binding declares this reference.", "3.1");
    }
  }));
}

export function validateBundle({ manifest, definitions, links, base = UNKNOWN_BASE, source = "pasted", standalone, selected, fetchIssues = [] }) {
  const issues = [...fetchIssues];
  const issue = (severity, code, path, message, section) => issues.push({ severity, code, path, message, section });
  const partial = standalone !== undefined;
  if (partial) {
    checkNetwork(standalone, null, { base }, "/network", issue);
    issue("warning", "manifest-unverified", "/manifest", "Include the manifest to check front_man, policy, and artifact mappings.", "3.3");
  } else {
    checkManifest(manifest, base, issue);
    if (links !== undefined && (!object(links) || links.version !== 1 || !object(links.networks))) {
      issue("error", "links-shape", "/links", "Use version 1 and a networks object.", "3.3");
    } else if (object(links?.networks)) {
      for (const [network, bindings] of Object.entries(links.networks)) {
        const path = "/links/networks/" + pointerToken(network);
        if (!object(bindings)) issue("error", "links-bindings", path, "Expected a map of references to peer URLs.", "3.3");
      }
    }
    const entries = list(manifest?.networks);
    if (selected && !entries.some(entry => entry?.name === selected)) issue("error", "network-not-found", "/manifest/networks", "The exact requested network name is absent.", "3.2");
    for (const entry of entries) {
      if (!name(entry?.name) || (selected && entry.name !== selected)) continue;
      const root = "/definitions/" + pointerToken(entry.name);
      if (!own(definitions, entry.name)) issue("error", "definition-missing", root, "Supply the resolved network definition declared by hocon.", "3.3");
      else checkNetwork(definitions[entry.name], entry, { manifest, links, base }, root, issue);
    }
  }
  const errors = issues.filter(item => item.severity === "error").length;
  const warnings = issues.length - errors;
  return { issues, errors, warnings, score: Math.max(0, Math.min(partial ? 85 : 100, 100 - 15 * errors - 3 * warnings)), complete: !partial && !errors, source };
}

export function parsePasted(input) {
  if (typeof input !== "string" || new TextEncoder().encode(input).length > MAX_JSON) throw new Error("Paste JSON no larger than 512 KiB.");
  let value;
  try { value = JSON.parse(input); } catch { throw new Error("Invalid JSON. Check quotes, commas, and brackets."); }
  if (!object(value)) throw new Error("Paste a JSON object containing a manifest, network, or bundle.");
  if (own(value, "manifest")) return { manifest: value.manifest, definitions: value.definitions, links: value.links, source: "pasted" };
  if (own(value, "networks")) return { manifest: value, source: "pasted" };
  return { standalone: value, source: "pasted" };
}
