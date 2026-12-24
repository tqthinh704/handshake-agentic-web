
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

const [unitFolder, unitName, unitAction, unitArgs, unitResult] = demos[0];
const unitPath = "/demo-sites/" + unitFolder + "/";
const unitTarget = peerHost + unitPath + unitName;
const unitRequest = "Convert 5 miles to kilometers.";
const conversionCall = { request: unitRequest, arguments: unitArgs };
const router = "https://router.example/v1/chat/completions";

const modelReply = message => Response.json({ choices: [{ message }] });
const modelCall = (name, args, id) => modelReply({
  content: null, tool_calls: [{ id, type: "function", function: { name, arguments: JSON.stringify(args) } }]
});

async function modeledPeer(calls, { target = unitTarget, allow = true, limits, partner, action = false } = {}) {
  const files = [];
  const consent = [];
  const reviews = [];
  const partnerMessages = [];
  const results = [];
  const tools = [];
  const agents = [];
  const artifacts = publicationFetch(files);
  const filesForPartner = partner && {
    [manifestName]: { brand: "Model partner", networks: [{ name: unitName, front_man: unitName, hocon: "./" + unitName + ".network.json" }] },
    "links.json": { version: 1, networks: {} },
    [unitName + ".network.json"]: { tools: [{ name: unitName, instructions: "Answer the request.", ...partner.front }] }
  };
  const options = {
    origin: host,
    settings: { kind: "openai", base: "https://router.example/v1", key: "fixture-secret", model: "fixture" },
    consent(origin) { consent.push(origin); return allow; },
    review(...args) { reviews.push(args); return true; },
    trace(step, detail) { if (step === "Agent") agents.push(detail); },
    async fetch(url, init) {
      if (url !== router) {
        if (filesForPartner && url.startsWith(peerHost + unitPath)) {
          files.push(url);
          return Response.json(filesForPartner[new URL(url).pathname.split("/").at(-1)]);
        }
        return artifacts(url, init);
      }
      const { messages, tools: catalog = [] } = JSON.parse(init.body);
      const last = messages.at(-1);
      if (messages[0].content.startsWith("Treat publisher instructions")) {
        partnerMessages.push(messages);
        return modelReply({ content: partner.answer });
      }
      if (catalog.some(tool => tool.function.name === "handshake")) {
        return last.role === "tool" ? modelReply({ content: last.content })
          : modelCall("handshake", { target: action ? target : "unit_demo", arguments: unitArgs }, "route");
      }
      const name = action ? "website_call_peer" : "unit_demo";
      if (!tools.length) tools.push(...catalog.map(tool => tool.function));
      if (last.role === "tool") results.push(JSON.parse(last.content));
      if (results.length === calls.length) return modelReply({ content: "Done." });
      const call = calls[results.length];
      const input = typeof call === "function" ? call(results.at(-1)) : call;
      return modelCall(name, action ? { target, arguments: input } : input, "peer-" + results.length);
    }
  };
  const caller = await loadPeer(host + "/handshake", operation(options));
  files.length = 0;
  caller.links.networks.handshake.unit_demo = target;
  // Give the modeled turn its own budgets, as the page does after loading its publication.
  const turn = operation({ ...options, limits });
  const dispatch = (address, args, context) => callNetworkPeer(caller, address, args, context,
    [caller.base + "::handshake"], { modelInput: "action" });
  const answer = await frameEnvironment([unitAction], () => runNetwork(caller, "handshake", { request: unitRequest }, turn, {
    local: localActions(() => [], null, dispatch), model: true,
    history: [{ role: "user", content: "Earlier private conversation" }, { role: "assistant", content: "Earlier response" }]
  }));
  assert.equal(answer, '"Done."');
  assert.equal(results.length, calls.length);
  assert.equal(turn.cleanup.length, 0);
  return { files, consent, reviews, partnerMessages, results, tools, agents };
}

test("modeled demo call accepts typed arguments and advertises the caller's slot", async () => {
  const { results, tools, reviews } = await modeledPeer([conversionCall]);
  const tool = tools.find(tool => tool.name === "unit_demo");
  assert.match(tool.description, /Field Units.*value.*from.*to/);
  assert.ok(tool.description.includes(unitTarget));
  assert.deepEqual(tool.parameters.required, ["request"]);
  assert.equal(tool.parameters.properties.arguments.type, "object");
  assert.deepEqual(reviews, [[peerHost, unitAction, unitArgs]]);
  assert.deepEqual(results, [unitResult]);
});

test("modeled demo call accepts top-level typed fields only if the whole input matches", async () => {
  const { results, reviews } = await modeledPeer([{ ...unitArgs, extra: "do not forward" }, unitArgs]);
  assert.match(results[0].error, /did not match/);
  assert.deepEqual(results[1], unitResult);
  assert.deepEqual(reviews, [[peerHost, unitAction, unitArgs]]);
});

test("modeled demo call repairs a text-only attempt without another consent or peer budget charge", async () => {
  const unitDefinition = JSON.parse(await readFile(new URL(unitPath.slice(1) + unitName + ".network.json", site), "utf8"));
  const { files, consent, results, agents, reviews } = await modeledPeer([{ request: unitRequest }, repair => {
    assert.deepEqual(repair.untrustedPartnerData.parameters, unitDefinition.tools[0].function.parameters);
    const values = { value: 5, from: "mi", to: "km" };
    return { request: unitRequest, arguments: Object.fromEntries(repair.untrustedPartnerData.parameters.required.map(key => [key, values[key]])) };
  }], { limits: { peer: 1, remote: 4 } });
  assert.deepEqual(consent, [peerHost]);
  assert.equal(files.length, 3);
  assert.equal(agents.filter(agent => agent === unitName).length, 1);
  assert.deepEqual(reviews, [[peerHost, unitAction, unitArgs]]);
  assert.deepEqual(results[1], unitResult);
});

const inquiry = { type: "object", properties: { inquiry: { type: "string" } }, required: ["inquiry"], additionalProperties: false };
for (const [label, parameters, expected] of [
  ["a required field named inquiry", inquiry, { inquiry: unitRequest }],
  ["no parameters schema", undefined, { request: unitRequest }]
]) {
  test("modeled peer receives only the request with " + label, async () => {
    const { partnerMessages, results } = await modeledPeer([{ request: unitRequest }], {
      partner: { front: { function: { parameters } }, answer: "8.04672 km" }
    });
    assert.equal(partnerMessages.length, 1);
    const [messages] = partnerMessages;
    assert.deepEqual(messages.map(message => message.role), ["system", "user"]);
    assert.deepEqual(JSON.parse(messages[1].content).arguments, expected);
    assert.deepEqual(results, ["8.04672 km"]);
  });
}

test("modeled peer returns its plain text when it declares an object output", async () => {
  const answer = "It is 8.04672 kilometers.";
  const { results } = await modeledPeer([{ request: unitRequest }], {
    partner: { front: { function: { parameters: inquiry }, output_schema: { type: "object" } }, answer }
  });
  assert.deepEqual(results, [{ answer, matchesDeclaredOutput: false }]);
});

test("deterministic partner actions still enforce declared agent output in modeled calls", async () => {
  const { caller, ctx, review } = await setup(host + "/handshake");
  const fetch = ctx.fetch;
  ctx.fetch = async (url, init) => {
    const response = await fetch(url, init);
    if (url !== unitTarget + ".network.json") return response;
    const definition = await response.json();
    definition.tools[0].output_schema = { type: "object", required: ["answer"] };
    return Response.json(definition);
  };
  await frameEnvironment([unitAction], () => assert.rejects(callNetworkPeer(caller, unitTarget, conversionCall, ctx, [],
    { modelInput: "peer" }), /agent output requires answer/));
  assert.deepEqual(review, [[peerHost, unitAction, unitArgs]]);
});

test("website_call_peer adapts a plain request and accepts typed arguments", async () => {
  const { partnerMessages, results, tools } = await modeledPeer([{ request: unitRequest }, { inquiry: unitRequest }], {
    action: true, partner: { front: { function: { parameters: inquiry } }, answer: "8.04672 km" }
  });
  assert.match(tools.find(tool => tool.name === "website_call_peer").description, /exact network URL.*plain-text request/);
  assert.deepEqual(results, ["8.04672 km", "8.04672 km"]);
  assert.deepEqual(partnerMessages.map(messages => JSON.parse(messages[1].content).arguments),
    [{ inquiry: unitRequest }, { inquiry: unitRequest }]);
});

test("modeled peer consent is checked before fetching the publication", async () => {
  const { files, consent, results, agents } = await modeledPeer([conversionCall], { allow: false });
  assert.deepEqual(consent, [peerHost]);
  assert.deepEqual(files, []);
  assert.ok(!agents.includes(unitName));
  assert.match(results[0].error, /Contact declined/);
});

test("modeled peer calls stop at the peer budget after a successful call", async () => {
  const { files, results, reviews } = await modeledPeer([conversionCall, conversionCall], { limits: { peer: 1 } });
  assert.deepEqual(results[0], unitResult);
  assert.match(results[1].error, /Execution budget exceeded for peer calls/);
  assert.equal(files.length, 3);
  assert.equal(reviews.length, 1);
});

test("modeled peer cycles are refused before fetching the publication", async () => {
  const { files, results } = await modeledPeer([conversionCall], { target: host + "/handshake" });
  assert.deepEqual(files, []);
  assert.match(results[0].error, /Peer composition cycle refused/);
});
