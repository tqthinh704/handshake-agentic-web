
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { serveBridge } from "../bridge.mjs";
import { loadPeer } from "../publication.mjs";
import { callNetworkPeer, operation } from "../runtime.mjs";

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
    try { return Response.json(JSON.parse(await readFile(new URL(path, site), "utf8"))); }
    catch (error) {
      if (error.code === "ENOENT") return new Response(null, { status: 404 });
      throw error;
    }
  };
}

// Use actual MessageChannels with only the DOM's frame event delivery replaced.
function frameEnvironment(actions, callback) {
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
        try { serveBridge(actions); } finally { globalThis.window = caller; }
      }
    }
  };
  return Promise.resolve().then(callback).finally(() => {
    globalThis.window = previousWindow;
    globalThis.document = previousDocument;
  });
}

async function setup(callerAddress, options = {}) {
  const files = [];
  const review = [];
  const events = [];
  const ctx = operation({
    origin: host, fetch: publicationFetch(files), timeout: 8000,
    settings: { kind: "openai", base: "https://router.example/v1", key: "fixture-secret", model: "fixture" },
    consent: async (origin, purpose) => { events.push(["approval", origin, purpose]); return true; },
    trace: (step, detail) => events.push([step, detail]),
    review: async (...args) => { review.push(args); return options.approve ?? true; }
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

test("a separate peer calls the public Handshake validation action", async () => {
  const { caller, ctx, review } = await setup(host + "/demo-sites/unit-converter/unit_converter", { open: true });
  const request = JSON.stringify({ metadata: { description: "Other site's publication" }, tools: [] });
  const result = await frameEnvironment(["validate_network"], () =>
    callNetworkPeer(caller, peerHost + "/handshake", { request }, ctx));
  assert.equal(result.report.errors, 1);
  assert.equal(result.report.issues[0].code, "agent-list");
  assert.deepEqual(review, [[peerHost, "validate_network", { request }]]);
});

test("declining a peer read prevents execution", async () => {
  const { caller, ctx } = await setup(host + "/handshake", { approve: false });
  await frameEnvironment(["convert_units"], () => assert.rejects(callNetworkPeer(caller,
    peerHost + "/demo-sites/unit-converter/unit_converter", { value: 5, from: "mi", to: "km" }, ctx), /declined/));
});
