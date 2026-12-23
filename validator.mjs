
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
export const isCodedTool = entry => Boolean(entry?.class || entry?.coded_tool || entry?.tool_class);
export const isToolboxTool = entry => Boolean(entry?.toolbox) && !isCodedTool(entry);
export const isAgent = entry => object(entry) && !isCodedTool(entry) && !entry.toolbox;
export const hasInstructions = entry => text(entry?.instructions) || (strings(entry?.instructions) && entry.instructions.some(text));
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
  if (depth > 32) return issue("warning", "schema", path, "The checker did not inspect the schema past this depth.", "2.1");
  if (typeof value === "boolean") return;
  if (!object(value)) return report("Expected a JSON Schema object or boolean.");
  if (own(value, "type")) {
    const declared = Array.isArray(value.type) ? value.type : [value.type];
    if (!declared.length || !declared.every(type => types.has(type)) || new Set(declared).size !== declared.length) report("type must contain valid, distinct JSON Schema types.");
  }
  if (own(value, "required") && (!strings(value.required) || new Set(value.required).size !== value.required.length)) report("required must be an array of distinct strings.");
  if (own(value, "enum") && !Array.isArray(value.enum)) report("enum must be an array.");
  if (own(value, "$ref") && !text(value.$ref)) report("$ref must be a nonempty string.");
  for (const key of ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"]) {
    if (own(value, key) && (!Number.isFinite(value[key]) || (key === "multipleOf" && value[key] <= 0))) report(key + " must be a valid numeric constraint.");
  }
  for (const key of ["minLength", "maxLength", "minItems", "maxItems", "minProperties", "maxProperties"]) {
    if (own(value, key) && (!Number.isInteger(value[key]) || value[key] < 0)) report(key + " must be a nonnegative integer.");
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
    if (!text(entry?.name)) issue("error", "network-name", path + "/name", "Declare a stable network name.", "3.3");
    else if (seen.has(entry.name)) issue("error", "duplicate-network", path + "/name", "This network name is already declared.", "3.2");
    else {
      seen.add(entry.name);
      if (!name(entry.name)) issue("warning", "network-name", path + "/name", "Handshake may be unable to call this network by URL.", "3.2");
    }
    if (!text(entry?.front_man)) issue("error", "front-man", path + "/front_man", "Declare the public front agent.", "3.3");
    if (!artifact(entry?.hocon, base)) issue("error", "hocon-path", path + "/hocon", "Declare an HTTP(S) artifact URL or relative path.", "3.3");
  });
  const policy = manifest.peer_policy ?? manifest.web_policy;
  if ((!text(policy) && !object(policy) && !Array.isArray(manifest.allowed_peers)) ||
      (own(policy, "mode") && !text(policy.mode))) {
    issue("warning", "peer-policy", "/manifest/peer_policy", "Confirm how the site governs peer contacts.", "3.3");
  }
  for (const [path, origins] of [["allowed_peers", manifest.allowed_peers], ["peer_policy/deny_origins", manifest.peer_policy?.deny_origins]]) {
    if (origins === undefined) continue;
    const isOrigin = value => {
      if (typeof value !== "string") return false;
      try { return /^https?:/i.test(value) && new URL(value).origin === value; } catch { return false; }
    };
    if (!Array.isArray(origins) || !origins.every(isOrigin)) issue("warning", "peer-origins", "/manifest/" + path, "Handshake matches peer lists against exact HTTP(S) origins.", "3.4");
  }
  if (manifest.llm_router === undefined) issue("warning", "router-metadata", "/manifest/llm_router", "Document the top-site inference path or keyless default.", "3.3");
  else if (!object(manifest.llm_router)) issue("warning", "router-object", "/manifest/llm_router", "Handshake expects router metadata in an object.", "4");
  if (manifest.llm_router?.base_url !== undefined && !routerAddress(manifest.llm_router.base_url, base)) issue("warning", "router-url", "/manifest/llm_router/base_url", "Confirm the router address used by the site.", "4");
  for (const key of ["api_key", "apiKey", "key", "token", "authorization"]) {
    if (own(manifest.llm_router, key)) issue("error", "router-credential", "/manifest/llm_router/" + key, "Remove credential fields from public metadata.", "4");
  }
}

function checkNetwork(net, entry, bundle, root, issue) {
  if (!object(net)) return issue("error", "network-object", root, "Expected a resolved JSON object.", "2.2");
  if (!text(net.metadata?.description) && !text(entry?.description)) issue("warning", "network-description", root + "/metadata/description", "Describe what the network does.", "2.1");
  if (!list(net.tools).length) return issue("error", "agent-list", root + "/tools", "Publish at least one agent definition.", "2.1");
  for (const key of ["llm_info_file", "toolbox_info_file", "include"]) {
    if (own(net, key)) issue("error", "unresolved-file", root + "/" + key, "Resolve file dependencies before publishing.", "2.2");
  }
  const entries = new Map();
  net.tools.forEach((agent, i) => {
    const path = root + "/tools/" + i;
    if (!text(agent?.name)) return issue("error", "agent-name", path + "/name", "Provide a name for this agent or tool.", "2.1");
    if (entries.has(agent.name)) issue("error", "duplicate-agent", path + "/name", "This name is already defined in the network.", "3.1");
    entries.set(agent.name, agent);
    if (own(agent, "tools") && !Array.isArray(agent.tools)) issue("error", "agent-tools", path + "/tools", "Use an array for the tool list.", "2.1");
    if (isToolboxTool(agent)) {
      if (list(agent.tools).length) issue("warning", "toolbox-tools", path + "/tools", "Toolbox tools run directly. List tool calls on an agent.", "2.1");
      return;
    }
    if (!text(agent.function?.description) && !text(agent.description)) issue("warning", "agent-description", path + "/function/description", "Describe the function.", "2.1");
    if (own(agent.function, "parameters")) schema(agent.function.parameters, path + "/function/parameters", issue);
    if (own(agent.function, "returns")) schema(agent.function.returns, path + "/function/returns", issue);
    if (own(agent, "output_schema")) schema(agent.output_schema, path + "/output_schema", issue);
    if (isAgent(agent) && !hasInstructions(agent)) issue("error", "agent-instructions", path + "/instructions", "Provide instructions for the agent that uses a model.", "2.1");
    if (own(agent, "x-handshake-actions")) {
      const registered = list(bundle.manifest?.actions?.agentTools);
      if (!strings(agent["x-handshake-actions"]) || (bundle.manifest && agent["x-handshake-actions"].some(action => !action.startsWith("website_") || !registered.includes(action.slice(8))))) {
        issue("error", "undeclared-action", path + "/x-handshake-actions", "Declare these site actions in the manifest action catalog.", "2.1");
      }
    }
    if (isCodedTool(agent)) issue("warning", "executable-extension", path, "Execution needs a compatible isolated coded-tool runtime.", "2.2");
  });
  if (entry?.front_man && !isAgent(entries.get(entry.front_man))) issue("error", "unknown-front", root + "/tools", "front_man must name an agent in the network.", "3.1");
  else if (entries.size && ![...entries.values()].some(isAgent)) issue("error", "agent-list", root + "/tools", "Publish at least one agent alongside the tools.", "2.1");

  const { manifest, links, base } = bundle;
  const bindings = own(links?.networks, entry?.name) ? links.networks[entry.name] : null;
  const invalidBindings = new Set();
  net.tools.forEach((agent, i) => list(isToolboxTool(agent) ? undefined : agent?.tools).forEach((tool, j) => {
    const path = root + "/tools/" + i + "/tools/" + j;
    if (entries.has(tool)) return;
    const descriptor = object(tool);
    const literal = typeof tool === "string" && (/^https?:\/\//iu.test(tool) || tool.startsWith("/"));
    const symbolic = !literal && typeof tool === "string";
    const inLinksFile = symbolic && own(bindings, tool) && typeof bindings[tool] === "string";
    const bound = inLinksFile || (symbolic && own(net.links, tool) && typeof net.links[tool] === "string");
    const target = descriptor ? tool.url : inLinksFile ? bindings[tool] : bound ? net.links[tool] : tool;
    if (descriptor || bound || literal) {
      let url;
      try {
        if (descriptor) {
          if (!text(target)) throw new Error();
          url = new URL(target, /^(\/|\.\.?\/)/u.test(target.trim()) ? base : undefined);
          if (!["http:", "https:"].includes(url.protocol)) throw new Error();
        } else {
          url = publicUrl(target, base);
          peerAddress(url.href);
        }
      } catch {
        if (!bound) return issue(descriptor ? "error" : "warning", "tool-url", path, descriptor
          ? "Use an HTTP(S) URL or a site-relative path for the MCP server." : "Handshake needs an exact peer network URL to call this tool.", "3.2");
        if (!invalidBindings.has(tool)) {
          const linkPath = inLinksFile ? "/links/networks/" + pointerToken(entry.name) : root + "/links";
          issue("warning", "link-url", linkPath + "/" + pointerToken(tool),
            "Handshake needs an exact peer network URL for this binding.", "3.2");
          invalidBindings.add(tool);
        }
        return;
      }
      if (descriptor && own(tool, "tools") && !strings(tool.tools)) issue("warning", "mcp-tools", path + "/tools", "Handshake expects an array of names for the MCP allowlist.", "2.1");
      // Pasted files may not say where the site lives, so only an explicit denial is certain.
      let blocked;
      try {
        blocked = manifest && (base === UNKNOWN_BASE ? list(manifest.peer_policy?.deny_origins).includes(url.origin) : !policyAllows(manifest, base, url.href));
      } catch {
        issue("warning", "tool-url", path, "Handshake requires HTTPS or loopback HTTP without credentials for this tool.", "3.3");
      }
      if (blocked) issue("warning", "policy-blocked", path, "The published peer policy blocks this destination.", "3.2");
    } else if (typeof tool === "string" && (own(net.link_slots, tool) || list(manifest?.linking?.imports).some(slot => slot?.name === tool || slot?.slot === tool))) {
      issue("warning", "unbound-link", path, "This peer slot needs a caller-owned binding.", "3.3");
    } else if (!(text(tool) && (/^(website_|action:|site_action[:_])./u.test(tool) || list(manifest?.actions?.agentTools)
      .some(action => tool === action || tool === action?.name)))) {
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
    if (links !== undefined && (!object(links?.networks) || (own(links, "version") && links.version !== 1))) {
      issue("warning", "links-shape", "/links", "Handshake expects peer bindings under a networks object. The spec example uses version 1.", "3.3");
    }
    if (object(links?.networks)) {
      for (const [network, bindings] of Object.entries(links.networks)) {
        const path = "/links/networks/" + pointerToken(network);
        if (!object(bindings)) issue("warning", "links-bindings", path, "Expected a map of references to peer URLs.", "3.3");
      }
    }
    const entries = list(manifest?.networks);
    if (selected && !entries.some(entry => entry?.name === selected)) issue("error", "network-not-found", "/manifest/networks", "The exact requested network name is absent.", "3.2");
    for (const entry of entries) {
      if (!text(entry?.name) || (selected && entry.name !== selected)) continue;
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
