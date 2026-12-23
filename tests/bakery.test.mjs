import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { checkSupplier, runBakery } from "../bakery.mjs";
import { quoteFlour as northmillQuote } from "../demo-sites/northmill-flour/bridge/start.mjs";
import { quoteFlour as quickbulkQuote } from "../demo-sites/quickbulk-supply/bridge/start.mjs";
import { strictPolicy } from "../policy.mjs";
import { inspect } from "../publication.mjs";
import { operation } from "../runtime.mjs";
import { holdSupplier, suppliers } from "../suppliers.mjs";
import { validateBundle } from "../validator.mjs";

const base = "https://bakery.example/";
const site = new URL("../", import.meta.url);
const [northmill, quickbulk] = suppliers;

function setup(handle = async () => undefined, consent = () => true) {
  const urls = [];
  const trace = [];
  const ctx = operation({
    origin: new URL(base).origin, consent, trace: (...event) => trace.push(event),
    async fetch(address, options) {
      urls.push(address);
      assert.equal(options.method, "GET");
      assert.equal(options.credentials, "omit");
      const replacement = await handle(address);
      if (replacement) return replacement;
      try { return new Response(await readFile(new URL(new URL(address).pathname.slice(1), site))); }
      catch (error) {
        if (error.code !== "ENOENT") throw error;
        return new Response(null, { status: 404 });
      }
    }
  });
  return { ctx, urls, trace };
}

test("NorthMill has a clean publication and a deterministic standalone quote", async () => {
  const check = await checkSupplier(northmill, base, setup().ctx);
  assert.equal(check.report.score, 100);
  assert.equal(check.compatible, true);
  assert.equal(check.policy.stopped, false);
  assert.equal(check.policy.held, false);
  assert.equal(check.network.address, base + "demo-sites/northmill-flour/northmill_flour");
  assert.deepEqual(northmillQuote({ quantityKg: 25 }), {
    quantityKg: 25, totalCents: 4500, currency: "USD", stockKg: 80, deliveryDay: "Friday"
  });
  assert.equal(northmillQuote({ quantityKg: 12.5 }).totalCents, 2250);
});

test("QuickBulk is cheaper in its standalone quote code and publishes one real error and two declarations", async () => {
  const check = await checkSupplier(quickbulk, base, setup().ctx);
  assert.equal(check.report.errors, 1);
  assert.equal(check.policy.stopped, true);
  assert.equal(check.policy.held, false);
  assert.deepEqual(check.policy.findings.map(({ code, path, section }) => [code, path, section]), [
    ["agent-instructions", "/definitions/quickbulk_supply/tools/0/instructions", "2.1"]
  ]);
  assert.deepEqual(check.policy.declarations, [
    { flag: "Payment", path: "/manifest/actions/agentTools/1", value: "charge_payment" },
    { flag: "Messaging", path: "/manifest/actions/agentTools/2", value: "send_message" }
  ]);
  assert.deepEqual(quickbulkQuote({ quantityKg: 25 }), {
    quantityKg: 25, totalCents: 3000, currency: "USD", stockKg: 140, deliveryDay: "Thursday"
  });
  assert.ok(quickbulkQuote({ quantityKg: 25 }).totalCents < northmillQuote({ quantityKg: 25 }).totalCents);
  for (const quote of [northmillQuote, quickbulkQuote]) {
    assert.throws(() => quote({ quantityKg: -1 }), /quantity/);
    assert.throws(() => quote({ quantityKg: 25, payment: true }), /quantity/);
  }
});

test("strict policy holds for either extra capability and stops on a conformance error", async () => {
  const { publication } = await checkSupplier(northmill, base, setup().ctx);
  for (const action of ["charge_payment", "sendMessage"]) {
    publication.manifest.actions.agentTools[1] = action;
    const report = validateBundle(publication);
    assert.equal(report.errors, 0);
    const policy = strictPolicy(report, inspect(publication));
    assert.equal(policy.stopped, false);
    assert.equal(policy.held, true);
    assert.equal(policy.declarations[0].value, action);
  }
  publication.manifest.actions.agentTools.pop();
  delete publication.definitions.northmill_flour.tools[0].instructions;
  const policy = strictPolicy(validateBundle(publication), inspect(publication));
  assert.equal(policy.stopped, true);
  assert.equal(policy.held, false);
});

test("runtime does not call a stopped supplier or an eligible supplier the owner declines", async () => {
  const { ctx, urls } = setup();
  const transitions = [];
  const consume = ctx.consume;
  ctx.consume = type => {
    assert.notEqual(type, "peer", "neither supplier may be invoked");
    consume(type);
  };
  await runBakery({
    suppliers, base, quantityKg: 12.5, ctx,
    onCheck: (supplier, check) => transitions.push([supplier.name, check.policy.stopped]),
    confirmQuote(request) {
      transitions.push(request);
      return false;
    },
    onQuote: (supplier, result) => transitions.push([supplier.name, result.declined])
  });
  assert.deepEqual(transitions, [
    [northmill.name, false], [quickbulk.name, true],
    { label: northmill.name, origin: "https://bakery.example", quantityKg: 12.5, action: "quote_flour" },
    [northmill.name, true]
  ]);
  assert.equal(urls.length, 6);
  assert.ok(urls.every(url => url.endsWith(".json")));
});

test("the conforming fictional QuickBulk variant stays on hold until the owner decides and can be skipped", async () => {
  const { ctx, urls } = setup();
  const states = [];
  ctx.consume = type => assert.notEqual(type, "peer");
  await runBakery({
    suppliers: [holdSupplier], base, quantityKg: 25, ctx,
    onCheck(_, check) {
      assert.equal(check.compatible, true);
      assert.equal(check.report.score, 100);
      assert.equal(check.policy.stopped, false);
      assert.deepEqual(check.policy.declarations.map(({ flag }) => flag), ["Payment", "Messaging"]);
      states.push(check.policy.held);
    },
    confirmQuote({ action }) { states.push(action); return false; },
    onQuote(_, result) { states.push(result.declined); }
  });
  assert.deepEqual(states, [true, "quote_flour", true]);
  assert.equal(urls.length, 3);
});

test("advertised totals come from public files and scale without calling a quote action", async () => {
  const checked = async (quantityKg, handle) => {
    const { ctx, urls } = setup(handle);
    const prices = [];
    await runBakery({
      suppliers, base, quantityKg, ctx,
      onCheck: (_, check) => prices.push(check.advertisedPrice),
      confirmQuote: () => false, onQuote: () => {}
    });
    assert.equal(urls.length, 6);
    assert.ok(urls.every(url => url.endsWith(".json")));
    return prices;
  };
  assert.deepEqual(await checked(25), [undefined, { quantityKg: 25, totalCents: 3000 }]);
  assert.deepEqual(await checked(12.5), [undefined, { quantityKg: 12.5, totalCents: 1500 }]);
  const replacePrice = price => async address => {
    if (!address.endsWith("/quickbulk-supply/agent-manifest.json")) return;
    const manifest = JSON.parse(await readFile(new URL("demo-sites/quickbulk-supply/agent-manifest.json", site)));
    manifest["x-handshake-advertised-flour-price"] = price;
    return Response.json(manifest);
  };
  assert.deepEqual(await checked(25, replacePrice({ currency: "USD", centsPerKg: 95 })),
    [undefined, { quantityKg: 25, totalCents: 2375 }]);
  assert.deepEqual(await checked(25, replacePrice({ currency: "USD", centsPerKg: "95" })), [undefined, undefined]);
});

test("an unreachable configured origin falls back to the bundled supplier and reports the source", async () => {
  const configured = { ...northmill, url: "https://supplier.example/" };
  const { ctx, urls } = setup(address => {
    if (address.startsWith(configured.url)) throw new TypeError("unreachable");
  });
  const check = await checkSupplier(configured, base, ctx);
  assert.equal(check.requested, configured.url);
  assert.equal(check.fallbackUsed, true);
  assert.equal(check.publication.base, base + "demo-sites/northmill-flour/");
  assert.equal(urls[0], configured.url + "agent-manifest.json");
  assert.ok(urls.slice(1).every(url => url.startsWith(check.publication.base)));
});

test("a reached origin is the source even when its publication fails conformance", async () => {
  const configured = { ...northmill, url: "https://supplier.example/" };
  const { ctx, urls } = setup(async address => {
    const filename = new URL(address).pathname.slice(1);
    return new Response(await readFile(new URL("demo-sites/quickbulk-supply/" + filename, site)));
  });
  const check = await checkSupplier(configured, base, ctx);
  assert.equal(check.fallbackUsed, false);
  assert.equal(check.publication.base, configured.url);
  assert.equal(check.inspection.label, "QuickBulk Supply");
  assert.equal(check.policy.stopped, true);
  assert.ok(urls.every(url => url.startsWith(configured.url)));
});

test("an invalid or declined configured publication is never replaced with a demo", async () => {
  const configured = { ...northmill, url: "https://supplier.example/" };
  const invalid = setup(() => new Response("not JSON"));
  await assert.rejects(checkSupplier(configured, base, invalid.ctx), /Expected valid JSON/);
  assert.equal(invalid.urls.length, 1);
  const declined = setup(undefined, () => false);
  await assert.rejects(checkSupplier(configured, base, declined.ctx), /Contact declined/);
  assert.equal(declined.urls.length, 0);
});
