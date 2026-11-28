
import { assertInput, sharedActions } from "./actions.mjs";

const protocol = "nsdeploy-actions-v1";

export function serveBridge(names) {
  if (window.parent === window) return;
  const parent = window.parent;
  const entries = names.map(name => ({
    name, description: sharedActions[name].description, inputSchema: sharedActions[name].inputSchema,
    effect: "read", availability: "bridge"
  }));
  const ready = () => parent.postMessage({ protocol, type: "ready" }, "*");
  const interval = setInterval(ready, 250);
  window.addEventListener("pagehide", () => clearInterval(interval), { once: true });
  function connect(event) {
    if (event.source !== parent || event.origin === "null" || event.data?.protocol !== protocol ||
      event.data.type !== "connect" || event.ports.length !== 1) return;
    window.removeEventListener("message", connect);
    clearInterval(interval);
    const port = event.ports[0];
    const seen = new Set();
    port.onmessage = async ({ data }) => {
      const id = data?.id;
      if (!Number.isSafeInteger(id)) return;
      try {
        let value;
        if (data.type === "catalog") value = entries;
        else {
          const entry = entries.find(item => item.name === data.name);
          if (data.type !== "execute" || !entry || typeof data.requestId !== "string" ||
            data.requestId.length > 200 || seen.has(data.requestId) || seen.size >= 12) throw new Error("Unknown action or invalid request ID.");
          seen.add(data.requestId);
          assertInput(entry.inputSchema, data.args);
          value = await sharedActions[entry.name].execute(data.args);
        }
        port.postMessage({ id, ok: true, value });
      } catch (error) {
        port.postMessage({ id, ok: false, error: error.message });
      }
    };
  }
  window.addEventListener("message", connect);
  ready();
}
