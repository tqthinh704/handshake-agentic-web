
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { localActions } from "../actions.mjs";
import { runBakery } from "../bakery.mjs";
import { serveBridge } from "../bridge.mjs";
import { quoteFlour } from "../demo-sites/northmill-flour/bridge/start.mjs";
import { quoteFlour as quickbulkQuote } from "../demo-sites/quickbulk-supply/bridge/start.mjs";
import { loadPeer } from "../publication.mjs";
import { callNetworkPeer, operation, runNetwork } from "../runtime.mjs";
import { holdSupplier, suppliers } from "../suppliers.mjs";

const site = new URL("../", import.meta.url);
const host = "https://caller.example";
const peerHost = "https://peer.example";
const manifestName = "agent-manifest.json";

function publicationFetch(fileRequests) {
  return async (url, init) => {
    const path = new URL(url).pathname.slice(1);
    fileRequests.push(url);
    assert.equal(init.credentials, "omit");
    assert.equal(init.headers.Authorization, undefined);
    try {
      // Partner links are published as full URLs. A copy hosted elsewhere names its own host.
      const text = await readFile(new URL(path, site), "utf8");
      return Response.json(JSON.parse(text.replaceAll("https://tqthinh704.github.io/handshake-agentic-web", new URL(url).origin)));
    }
    catch (error) {
      if (error.code === "ENOENT") return new Response(null, { status: 404 });
      throw error;
    }
  };
}

// Use actual MessageChannels with only the DOM's frame event delivery replaced.
function frameEnvironment(actions, callback, install = serveBridge) {
  const previousWindow = globalThis.window;
  const previousDocument = globalThis.document;
  const caller = new EventTarget();
  globalThis.window = caller;
  const emit = (target, data, source, origin, ports = []) => {
    const message = new Event("message");
    Object.assign(message, { data, source, origin, ports });
    queueMicrotask(() => target.dispatchEvent(message));
  };
  globalThis.document = {
    createElement: () => ({ setAttribute() {}, remove() { this.child?.dispatchEvent(new Event("pagehide")); } }),
    body: {
      append(frame) {
        const child = new EventTarget();
        frame.child = child;
        const origin = new URL(frame.src).origin;
        const parentRef = { postMessage: data => emit(caller, data, frame.contentWindow, origin) };
        frame.contentWindow = {
          postMessage(data, target, ports) {
            assert.equal(target, origin);
            emit(child, data, parentRef, host, ports);
          }
        };
        child.parent = parentRef;
        globalThis.window = child;
        try { install(typeof actions === "function" ? actions(frame.src) : actions); }
        finally { globalThis.window = caller; }
      }
    }
  };
  return Promise.resolve().then(callback).finally(() => {
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  });
}

function quoteBridge(catalog, calls, quote) {
  return () => {
    const frameWindow = window;
    frameWindow.addEventListener("message", ({ ports: [port] }) => {
      port.onmessage = ({ data }) => {
        const { id, type, name, args } = data;
        if (type === "catalog") {
          port.postMessage({ id, ok: true, value: catalog });
        } else {
          calls.push({ name, args });
          port.postMessage({ id, ok: true, value: quote(args) });
        }
      };
      frameWindow.addEventListener("pagehide", () => port.close(), { once: true });
    }, { once: true });
    frameWindow.parent.postMessage({ protocol: "nsdeploy-actions-v1", type: "ready" });
  };
}

const readQuote = { name: "quote_flour", effect: "read", inputSchema: true };

test("bakery receipt records one owner approval and the supplier stopped in the same run", async () => {
  const base = host + "/";
  const files = [];
  const frames = [];
  const approvals = [];
  const calls = [];
  const outcomes = [];
  const northmillBridge = new URL("demo-sites/northmill-flour/bridge/action-bridge.html", base).href;
  const ctx = operation({ origin: host, fetch: publicationFetch(files), trustedBridges: new Set([northmillBridge]) });
  await frameEnvironment(url => frames.push(url), () => runBakery({
    suppliers, base, quantityKg: 25, ctx,
    onCheck() {},
    confirmQuote(request) { approvals.push(request); return true; },
    onQuote(supplier, result) { outcomes.push({ supplier, ...result }); }
  }), quoteBridge([readQuote], calls, quoteFlour));
  assert.deepEqual(frames, [northmillBridge]);
  assert.deepEqual(calls, [{ name: "quote_flour", args: { quantityKg: 25 } }]);
  assert.equal(approvals.length, 1);
  assert.equal(outcomes.length, 1);
  assert.equal(outcomes[0].quote.totalCents, 4500);
  const { receipt } = outcomes[0];
  assert.deepEqual(receipt.trace.filter(({ step }) => /approv/i.test(step)),
    [{ step: "Owner approved the quote request", detail: host }]);
  assert.equal(receipt.policy.held, false);
  assert.equal(receipt.stoppedSuppliers.length, 1);
  const [{ label, policy }] = receipt.stoppedSuppliers;
  assert.equal(label, suppliers[1].name);
  assert.equal(policy.findings[0].code, "agent-instructions");
  assert.equal(policy.held, false);
});

test("approving a held quote only executes the exact read action and cannot authorize a substitute", async () => {
  const bridge = host + "/demo-sites/quickbulk-supply/bridge/action-bridge.html";
  const extraActions = [
    { name: "charge_payment", effect: "write", inputSchema: true },
    { name: "send_message", effect: "read", inputSchema: true }
  ];
  async function approveQuote(catalog, calls) {
    const ctx = operation({ origin: host, fetch: publicationFetch([]), trustedBridges: new Set([bridge]) });
    const results = [];
    await frameEnvironment(url => assert.equal(url, bridge), () => runBakery({
      suppliers: [holdSupplier], base: host + "/", quantityKg: 25, ctx,
      onCheck(_, check) { assert.equal(check.policy.held, true); },
      confirmQuote({ action }) { assert.equal(action, "quote_flour"); return true; },
      onQuote(_, result) { results.push(result); }
    }), quoteBridge(catalog, calls, quickbulkQuote));
    assert.equal(results.length, 1);
    return results[0];
  }
  const calls = [];
  const { quote, receipt } = await approveQuote([...extraActions, readQuote], calls);
  assert.deepEqual(quote, quickbulkQuote({ quantityKg: 25 }));
  assert.equal(receipt.policy.held, true);
  assert.deepEqual(calls, [{ name: "quote_flour", args: { quantityKg: 25 } }]);

  const refused = [];
  const { error } = await approveQuote([...extraActions, { ...readQuote, effect: "write" }], refused);
  assert.match(error, /Declared read action is unavailable/);
  assert.deepEqual(refused, []);
});

async function setup(callerAddress, options = {}) {
  const files = [];
  const review = [];
  const events = [];
  const ctx = operation({
    origin: host, fetch: publicationFetch(files), timeout: 8000,
    settings: { kind: "openai", base: "https://router.example/v1", key: "fixture-secret", model: "fixture" },
    consent: async (origin, purpose) => { events.push(["approval", origin, purpose]); return true; },
    trace: (step, detail) => events.push([step, detail]),
    review: async (...args) => {
      review.push(args);
      return typeof options.approve === "function" ? options.approve(...args) : options.approve ?? true;
    }
  });
  const caller = await loadPeer(callerAddress, ctx);
  files.length = 0;
  events.length = 0;
  if (options.open) caller.manifest.peer_policy = "open";
  return { caller, ctx, files, review, events };
}

const demos = [
  ["unit-converter", "unit_converter", "convert_units", { value: 5, from: "mi", to: "km" }, { value: 8.04672, unit: "km" }],
  ["recipe-scaler", "recipe_scaler", "scale_recipe", { ingredient: "flour", amount: 250, originalServings: 4, targetServings: 10 }, { ingredient: "flour", amount: 625, servings: 10 }]
];

for (const [folder, name, action, args, result] of demos) {
  test("cross-origin peer returns computed result using its advertised read action: " + name, async () => {
    const { caller, ctx, files, events, review } = await setup(host + "/handshake");
    const peer = peerHost + "/demo-sites/" + folder + "/" + name;
    const response = await frameEnvironment([action], () => callNetworkPeer(caller, peer, args, ctx));
    assert.deepEqual(response, result);
    assert.ok(files[0].endsWith(manifestName));
    assert.deepEqual(events[0].slice(0, 2), ["approval", peerHost]);
    assert.deepEqual(review, [[peerHost, action, args]]);
    assert.equal(ctx.cleanup.length, 0);
  });
}

const trailBase = peerHost + "/demo-sites/trail-planner/";
const fieldBase = peerHost + "/demo-sites/unit-converter/";
const trailArgs = { outboundMiles: 2, returnMiles: 3 };
const conversionArgs = { value: 5, from: "mi", to: "km" };
function trailBridges(url) {
  if (url === trailBase + "bridge/action-bridge.html") return ["sum_trail_legs"];
  assert.equal(url, fieldBase + "bridge/action-bridge.html");
  return ["convert_units"];
}

test("Handshake calls Trail Planner, which forwards the two-leg total to Field Units without a model", async () => {
  const { caller, ctx, files, review, events } = await setup(host + "/handshake");
  delete ctx.settings;
  // Published partner links are full https URLs, as other runtimes require. The fixture serves the same path.
  const published = new URL(caller.links.networks.handshake.trail_demo);
  assert.equal(published.protocol, "https:");
  assert.ok(published.pathname.endsWith("/demo-sites/trail-planner/trail_planner"));
  const trail = new URL(trailBase + "trail_planner");
  const dispatch = (target, args, context) => callNetworkPeer(caller, target, args, context, [caller.base + "::handshake"]);
  const result = await frameEnvironment(trailBridges, () => runNetwork(caller, "handshake",
    { target: trail.href, arguments: trailArgs }, ctx, { local: localActions(() => [], null, dispatch), route: "handshake" }));
  assert.deepEqual(result, { value: 8.04672, unit: "km" });
  assert.deepEqual(files, [
    trailBase + manifestName, trailBase + "links.json", trailBase + "trail_planner.network.json",
    fieldBase + manifestName, fieldBase + "links.json", fieldBase + "unit_converter.network.json"
  ]);
  assert.deepEqual(review, [
    [peerHost, "sum_trail_legs", trailArgs],
    [peerHost, "convert_units", conversionArgs]
  ]);
  assert.deepEqual(events.filter(([step]) => step === "Exact peer resolved"), [
    ["Exact peer resolved", trail.href],
    ["Exact peer resolved", fieldBase + "unit_converter"]
  ]);
  assert.deepEqual(events.filter(([step]) => step === "Agent").map(([, agent]) => agent),
    ["handshake", "trail_planner", "unit_converter"]);
  assert.equal(ctx.cleanup.length, 0);
});

test("declining the second hop stops Trail Planner and releases both bridges", async () => {
  const { caller, ctx, review } = await setup(host + "/handshake", { approve: (_, action) => action === "sum_trail_legs" });
  await frameEnvironment(trailBridges, () => assert.rejects(callNetworkPeer(caller,
    trailBase + "trail_planner", trailArgs, ctx), /Read action declined/));
  assert.deepEqual(review.map(([, action]) => action), ["sum_trail_legs", "convert_units"]);
  assert.equal(ctx.cleanup.length, 0);
});

test("Trail Planner rejects a forwarding target outside its closed peer policy before contact", async () => {
  const { caller, ctx, files, review } = await setup(host + "/handshake");
  const fetch = ctx.fetch;
  ctx.fetch = async (url, init) => {
    if (url === trailBase + "links.json") {
      return Response.json({ version: 1, networks: { trail_planner: { field_units: "https://other.example/unit_converter" } } });
    }
    return fetch(url, init);
  };
  await frameEnvironment(trailBridges, () => assert.rejects(callNetworkPeer(caller,
    trailBase + "trail_planner", trailArgs, ctx), /Peer policy denies https:\/\/other\.example/));
  assert.deepEqual(review, [[peerHost, "sum_trail_legs", trailArgs]]);
  assert.ok(files.every(url => url.startsWith(trailBase)));
  assert.equal(ctx.cleanup.length, 0);
});

test("a separate peer calls the public Handshake validation action", async () => {
  const { caller, ctx, review } = await setup(host + "/demo-sites/unit-converter/unit_converter", { open: true });
  const request = JSON.stringify({ metadata: { description: "Other site's publication" }, tools: [] });
  const result = await frameEnvironment(["validate_network"], () =>
    callNetworkPeer(caller, peerHost + "/handshake", { request }, ctx));
  assert.equal(result.report.errors, 1);
  assert.equal(result.report.issues[0].code, "agent-list");
  assert.deepEqual(review, [[peerHost, "validate_network", { request }]]);
});

test("Trail Planner sends its own bundle to the Handshake validator", async () => {
  const { caller, ctx } = await setup(host + "/demo-sites/trail-planner/trail_planner");
  ctx.trustedBridges = new Set([host + "/bridge/action-bridge.html"]);
  const { manifest, definitions, links } = caller;
  const address = new URL(links.networks.trail_planner.handshake_validator, caller.base).href;
  const result = await frameEnvironment(["validate_network"], () =>
    callNetworkPeer(caller, address, { request: JSON.stringify({ manifest, definitions, links }) }, ctx));
  assert.equal(result.report.score, 100);
  assert.equal(result.report.complete, true);
  assert.equal(result.inspection.networks[0].name, "trail_planner");
});

test("declining a peer read prevents execution", async () => {
  const { caller, ctx } = await setup(host + "/handshake", { approve: false });
  await frameEnvironment(["convert_units"], () => assert.rejects(callNetworkPeer(caller,
    peerHost + "/demo-sites/unit-converter/unit_converter", { value: 5, from: "mi", to: "km" }, ctx), /declined/));
});
