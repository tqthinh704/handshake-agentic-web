import { assertInput } from "./actions.mjs";
import { strictPolicy } from "./policy.mjs";
import { inspect, loadPublication } from "./publication.mjs";
import { callNetworkPeer } from "./runtime.mjs";
import { list, validateBundle } from "./validator.mjs";

export const bakeryAgent = "Your bakery's restocking agent";

const quantitySchema = { type: "number", minimum: 0.01, maximum: 10000 };
const days = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const quoteSchema = {
  type: "object", required: ["quantityKg", "totalCents", "currency", "stockKg", "deliveryDay"],
  properties: {
    quantityKg: quantitySchema, totalCents: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
    currency: { type: "string", enum: ["USD"] }, stockKg: { type: "number", minimum: 0 },
    deliveryDay: { type: "string", enum: days }
  }
};

export async function checkSupplier(supplier, base, ctx) {
  const fallback = new URL(supplier.fallback, base).href;
  const requested = supplier.url || fallback;
  let publication;
  let fallbackUsed = false;
  try {
    publication = await loadPublication(requested, ctx);
  } catch (error) {
    const unreachable = error.code === "artifact-unreachable" || error.status >= 500;
    if (!unreachable || ctx.signal.aborted || requested === fallback) throw error;
    fallbackUsed = true;
    publication = await loadPublication(fallback, ctx);
  }
  const report = validateBundle(publication);
  const inspection = inspect(publication);
  const policy = strictPolicy(report, inspection);
  const [network] = inspection.networks;
  const entry = list(publication.manifest?.networks).find(entry => entry?.name === network?.name);
  const front = list(publication.definitions?.[network?.name]?.tools).find(agent => agent?.name === entry?.front_man);
  const action = front?.["x-handshake-action"];
  const compatible = report.complete && inspection.networks.length === 1 && network?.address &&
    typeof action === "string" && action.startsWith("website_") &&
    [...list(front.tools), ...list(front["x-handshake-actions"])].includes(action) &&
    list(publication.manifest.actions?.agentTools).includes(action.slice("website_".length)) &&
    front["x-handshake-forward-to"] === undefined;
  return { publication, report, inspection, policy, requested, fallbackUsed, network, action, compatible: Boolean(compatible) };
}

function advertisedPrice(manifest, quantityKg) {
  const price = manifest?.["x-handshake-advertised-flour-price"];
  if (price?.currency !== "USD" || !Number.isSafeInteger(price.centsPerKg) || price.centsPerKg < 0) return;
  const totalCents = Math.round(price.centsPerKg * quantityKg);
  if (Number.isSafeInteger(totalCents)) return { totalCents, quantityKg };
}

export async function runBakery({ suppliers, base, quantityKg, ctx, onCheck, onChecksComplete, confirmQuote, onQuote }) {
  assertInput(quantitySchema, quantityKg, "Flour quantity");
  const caller = { base: String(base), manifest: { peer_policy: { mode: "open" } } };
  const candidates = [];
  const stoppedSuppliers = [];
  for (const supplier of suppliers) {
    ctx.signal.throwIfAborted();
    let check;
    try { check = await checkSupplier(supplier, base, ctx); }
    catch (error) {
      onCheck(supplier, { error: error.message });
      continue;
    }
    if (check.policy.stopped) stoppedSuppliers.push({ label: check.inspection.label, policy: check.policy });
    else if (check.compatible) candidates.push({ supplier, check });
    onCheck(supplier, { ...check, advertisedPrice: advertisedPrice(check.publication.manifest, quantityKg) });
  }
  onChecksComplete?.();
  for (const { supplier, check } of candidates) {
    ctx.signal.throwIfAborted();
    const { publication, network, inspection, action, report, policy } = check;
    const origin = new URL(network.address).origin;
    const args = { quantityKg };
    const actionName = action.slice("website_".length);
    if (!await confirmQuote({ label: inspection.label, origin, quantityKg, action: actionName }, supplier)) {
      onQuote(supplier, { declined: true });
      continue;
    }
    const trace = [];
    const quoteContext = {
      ...ctx,
      trace: (step, detail) => trace.push({ step, detail }),
      // A quote approval is scoped to one action and its reviewed input.
      review: (destination, name, input) => destination === origin && name === actionName &&
        input.quantityKg === quantityKg && Object.keys(input).length === 1
    };
    try {
      quoteContext.trace("Owner approved the quote request", origin);
      const quote = await callNetworkPeer(caller, network.address, args, quoteContext, [], { publication, action });
      assertInput(quoteSchema, quote, "Flour quote");
      if (quote.quantityKg !== quantityKg) throw new Error("The quote returned a different quantity.");
      onQuote(supplier, { quote, receipt: {
        caller: bakeryAgent, supplier: inspection.label, destination: network.address,
        action: actionName, quantityKg, policy, score: report.score, receivedAt: new Date().toISOString(), trace,
        stoppedSuppliers: [...stoppedSuppliers]
      } });
    } catch (error) {
      onQuote(supplier, { error: error.message });
    }
  }
}
