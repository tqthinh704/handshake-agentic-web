
import { assertInput } from "./actions.mjs";
import { readBody } from "./publication.mjs";
import { list, object, publicUrl } from "./validator.mjs";

export async function bridgeTools(bundle, ctx) {
  const actions = bundle.manifest.actions;
  if (!actions?.bridge) return new Map();
  const url = publicUrl(actions.bridge, bundle.base);
  if (actions.version !== 1 || url.origin !== new URL(bundle.base).origin || url.hash || url.search) throw new Error("Unsupported or off-origin action bridge.");
  if (url.origin === ctx.origin && !ctx.trustedBridges?.has(url.href)) throw new Error("This same-origin bridge is outside the bundled action pages.");
  await ctx.contact(url.href, "Open the peer's read-action bridge");
  const frame = document.createElement("iframe");
  frame.hidden = true;
  frame.title = "Peer read-action bridge";
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin");
  frame.setAttribute("credentialless", "");
  frame.referrerPolicy = "no-referrer";
  frame.src = url.href;
  const pending = new Map();
  const protocol = "nsdeploy-actions-v1";
  let port;
  let sequence = 0;
  let receive;
  let stop;
  let timeout;
  const dispose = () => {
    clearTimeout(timeout);
    window.removeEventListener("message", receive);
    ctx.signal.removeEventListener("abort", stop);
    port?.close();
    frame.remove();
    for (const handler of pending.values()) handler.reject(new Error("Action bridge closed."));
    pending.clear();
  };
  ctx.cleanup.push(dispose);
  await new Promise((resolve, reject) => {
    stop = () => { dispose(); reject(new Error("Action bridge cancelled.")); };
    receive = event => {
      if (event.source !== frame.contentWindow || event.origin !== url.origin ||
        event.data?.protocol !== protocol || event.data.type !== "ready") return;
      clearTimeout(timeout);
      window.removeEventListener("message", receive);
      const channel = new MessageChannel();
      port = channel.port1;
      port.onmessage = ({ data }) => {
        const handler = pending.get(data?.id);
        if (!handler) return;
        pending.delete(data.id);
        if (data.ok === true) handler.resolve(data.value);
        else handler.reject(new Error(String(data.error ?? "Peer action failed.")));
      };
      event.source.postMessage({ protocol, type: "connect" }, url.origin, [channel.port2]);
      resolve();
    };
    timeout = setTimeout(() => { dispose(); reject(new Error("No compatible action bridge responded.")); }, 15000);
    ctx.signal.throwIfAborted();
    ctx.signal.addEventListener("abort", stop, { once: true });
    window.addEventListener("message", receive);
    document.body.append(frame);
  });
  const request = (type, args = {}) => new Promise((resolve, reject) => {
    ctx.signal.throwIfAborted();
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    port.postMessage({ id, type, ...args });
  });
  const catalog = await request("catalog");
  if (!Array.isArray(catalog) || catalog.length > 100) throw new Error("Invalid action catalog.");
  return new Map(catalog.filter(entry => entry?.effect === "read" && entry.availability !== "top-level" && list(actions.agentTools).includes(entry.name))
    .map(entry => ["website_" + entry.name, {
      description: entry.description, schema: entry.inputSchema,
      invoke: async args => {
        assertInput(entry.inputSchema, args);
        if (!await ctx.review(url.origin, entry.name, args)) throw ctx.declined("Read action declined.");
        const value = await request("execute", { name: entry.name, args, requestId: crypto.randomUUID() });
        if (entry.outputSchema !== undefined) assertInput(entry.outputSchema, value, "result");
        return value;
      }
    }]));
}

export async function mcpTools(descriptor, ctx) {
  const url = publicUrl(descriptor.url);
  await ctx.contact(url.href, "Discover read tools on the peer's MCP server");
  let sequence = 0;
  let session;
  let version = "2025-03-26";
  async function rpc(method, params, notification = false) {
    ctx.consume("remote");
    const id = ++sequence;
    const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
    if (session) headers["MCP-Session-Id"] = session;
    if (method !== "initialize") headers["MCP-Protocol-Version"] = version;
    const response = await (ctx.fetch ?? fetch)(url.href, {
      method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", method, params, ...(notification ? {} : { id }) }),
      credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
      signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(7000)])
    });
    if (!response.ok) throw new Error("MCP returned HTTP " + response.status + ".");
    session = response.headers.get("MCP-Session-Id") || session;
    if (notification) return;
    let data;
    if (response.headers.get("Content-Type")?.includes("text/event-stream")) {
      for await (const event of events(response)) {
        const candidate = JSON.parse(event);
        if (candidate.id === id) { data = candidate; break; }
      }
    } else data = JSON.parse(await readBody(response));
    if (!object(data) || data.id !== id || data.error) throw new Error("MCP returned no successful response for " + method + ".");
    return data.result;
  }
  const initialized = await rpc("initialize", { protocolVersion: version, capabilities: {}, clientInfo: { name: "Handshake", version: "1.0.0" } });
  version = initialized?.protocolVersion;
  if (!["2025-03-26", "2025-06-18", "2025-11-25"].includes(version)) throw new Error("Unsupported MCP protocol version.");
  await rpc("notifications/initialized", {}, true);
  const discovered = await rpc("tools/list", {});
  return list(discovered?.tools).filter(tool => typeof tool?.name === "string" && tool.name.trim() &&
    tool.annotations?.readOnlyHint === true && (!descriptor.tools || list(descriptor.tools).includes(tool.name)))
    .slice(0, 20).map(tool => ({
      name: "mcp_" + tool.name, description: tool.description, schema: tool.inputSchema,
      invoke: async args => {
        assertInput(tool.inputSchema, args);
        if (!await ctx.review(url.origin, tool.name, args)) throw ctx.declined("MCP tool call declined.");
        const result = await rpc("tools/call", { name: tool.name, arguments: args });
        if (result?.isError) throw new Error("MCP tool reported an error.");
        return result;
      }
    }));
}

async function* events(response) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 2 * 1024 * 1024) throw new Error("Stream exceeds its size limit.");
      buffer += decoder.decode(value, { stream: true });
      let delimiter;
      while ((delimiter = /\r?\n\r?\n/u.exec(buffer))) {
        const block = buffer.slice(0, delimiter.index);
        buffer = buffer.slice(delimiter.index + delimiter[0].length);
        const data = block.split(/\r?\n/u).filter(line => line.startsWith("data:")).map(line => line.slice(5).trimStart()).join("\n");
        if (data) yield data;
      }
    }
  } finally { reader.cancel().catch(() => {}); reader.releaseLock(); }
}

export function providerUrl(settings) {
  const base = publicUrl(settings.base);
  if (base.search || base.hash) throw new Error("Use a provider base URL without a query or fragment.");
  if (settings.kind === "ollama") {
    if (!["localhost", "127.0.0.1", "[::1]"].includes(base.hostname)) throw new Error("Local Ollama must use a loopback URL.");
    if (!base.pathname.replaceAll("/", "")) base.pathname = "/v1/";
  }
  return new URL("chat/completions", base.href.replace(/\/?$/u, "/")).href;
}

export async function complete(settings, messages, tools, ctx, stream = false) {
  if (!settings?.model) throw new Error("Configure a model in Model settings to use inference.");
  if (settings.kind === "openai" && !settings.key) throw new Error("Enter a key for your OpenAI-compatible provider.");
  const url = providerUrl(settings);
  const headers = { "Content-Type": "application/json" };
  if (settings.kind === "openai") headers.Authorization = "Bearer " + settings.key;
  ctx.trace?.("Inference", new URL(url).origin);
  const response = await (ctx.fetch ?? fetch)(url, {
    method: "POST", headers, credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
    body: JSON.stringify({ model: settings.model, messages, stream, ...(tools.length ? { tools } : {}) }),
    signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(settings.kind === "ollama" ? 300000 : 120000)])
  });
  if (!response.ok) throw new Error("The selected provider returned HTTP " + response.status + ".");
  if (!response.headers.get("Content-Type")?.includes("text/event-stream")) {
    const message = JSON.parse(await readBody(response)).choices?.[0]?.message;
    if (!object(message)) throw new Error("The provider returned no message.");
    return message;
  }
  let content = "";
  const calls = [];
  for await (const data of events(response)) {
    if (data === "[DONE]") break;
    const delta = JSON.parse(data).choices?.[0]?.delta;
    content += delta?.content || "";
    if (delta?.content) ctx.onToken?.(delta.content);
    for (const call of list(delta?.tool_calls)) {
      if (!Number.isSafeInteger(call.index) || call.index < 0 || call.index > 11) throw new Error("Provider exceeded its tool-call budget.");
      const item = calls[call.index] ??= { type: "function", id: "", function: { name: "", arguments: "" } };
      item.id += call.id || "";
      item.function.name += call.function?.name || "";
      item.function.arguments += call.function?.arguments || "";
    }
  }
  return { role: "assistant", content, ...(calls.length ? { tool_calls: calls.filter(Boolean) } : {}) };
}
