const protocol = "nsdeploy-actions-v1";
const entry = {
  name: "quote_flour",
  description: "Return the demo price, stock and delivery day for flour in kilograms.",
  inputSchema: {
    type: "object", properties: { quantityKg: { type: "number", minimum: 0.01, maximum: 10000 } },
    required: ["quantityKg"], additionalProperties: false
  },
  effect: "read", availability: "bridge"
};

export function quoteFlour(args) {
  const quantityKg = args?.quantityKg;
  if (typeof quantityKg !== "number" || !Number.isFinite(quantityKg) ||
      quantityKg < 0.01 || quantityKg > 10000 || Object.keys(args).length !== 1) {
    throw new Error("Provide a flour quantity between 0.01 and 10,000 kg.");
  }
  return { quantityKg, totalCents: Math.round(quantityKg * 120), currency: "USD", stockKg: 140, deliveryDay: "Thursday" };
}

// Each supplier folder ships this bridge so it can run on its own origin.
if (typeof window !== "undefined" && window.parent !== window) {
  const parent = window.parent;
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
    port.onmessage = ({ data }) => {
      const id = data?.id;
      if (!Number.isSafeInteger(id)) return;
      try {
        if (data.type === "catalog") {
          port.postMessage({ id, ok: true, value: [entry] });
          return;
        }
        if (data.type !== "execute" || data.name !== entry.name || typeof data.requestId !== "string" ||
            data.requestId.length > 200 || seen.has(data.requestId) || seen.size >= 12) {
          throw new Error("Unknown action or invalid request ID.");
        }
        seen.add(data.requestId);
        port.postMessage({ id, ok: true, value: quoteFlour(data.args) });
      } catch (error) {
        port.postMessage({ id, ok: false, error: error.message });
      }
    };
  }
  window.addEventListener("message", connect);
  ready();
}
