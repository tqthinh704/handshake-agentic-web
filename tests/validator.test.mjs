
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parsePasted, peerAddress, policyAllows, publicUrl, sections, validateBundle } from "../validator.mjs";
import { inspect, loadPeer, loadPublication, searchDirectory } from "../publication.mjs";
import { assertInput, sharedActions } from "../actions.mjs";
import { callNetworkPeer, modelDirectory, operation, runNetwork } from "../runtime.mjs";
import { complete, providerUrl } from "../transport.mjs";
import { strictPolicy } from "../policy.mjs";

const read = async path => JSON.parse(await readFile(new URL(path, import.meta.url), "utf8"));
const valid = await read("fixtures/valid.json");
const invalid = await read("fixtures/invalid.json");
const edited = edit => {
  const fixture = structuredClone(valid);
  const n = fixture.definitions.test;
  edit(fixture, fixture.manifest, n, n.tools[0]);
  return fixture;
};

const cases = [
  ["manifest-object", x => x.manifest = null],
  ["networks", (_, m) => m.networks = []],
  ["network-name", (_, m) => m.networks[0].name = "../test"],
  ["duplicate-network", (_, m) => m.networks.push(m.networks[0])],
  ["front-man", (_, m) => delete m.networks[0].front_man],
  ["unknown-front", (_, m) => m.networks[0].front_man = "visitor"],
  ["hocon-path", (_, m) => m.networks[0].hocon = "file:///secret"],
  ["peer-policy", (_, m) => m.peer_policy = { mode: 42 }],
  ["peer-origins", (_, m) => m.allowed_peers = ["https://peer.example/path"], "invalid allowlist"],
  ["peer-origins", (_, m) => m.peer_policy = { mode: "closed", deny_origins: true }, "invalid denylist"],
  ["router-metadata", (_, m) => delete m.llm_router],
  ["router-object", (_, m) => m.llm_router = "provider"],
  ["router-url", (_, m) => m.llm_router.base_url = "http://provider.example/"],
  ["router-url", (_, m) => m.llm_router.base_url = "https://", "malformed router URL"],
  ["router-credential", (_, m) => m.llm_router.api_key = "dummy"],
  ["definition-missing", x => delete x.definitions.test],
  ["network-object", x => x.definitions.test = []],
  ["network-description", (_, m, n) => delete n.metadata],
  ["agent-list", (_, m, n) => n.tools = []],
  ["unresolved-file", (_, m, n) => n.include = "./base.hocon"],
  ["agent-name", (_, m, n, a) => a.name = ""],
  ["duplicate-agent", (_, m, n, a) => n.tools.push(a)],
  ["agent-description", (_, m, n, a) => delete a.function.description],
  ["schema", (_, m, n, a) => a.function.parameters.type = "unknown", "unknown type"],
  ["schema", (_, m, n, a) => a.function.parameters.required = [5], "invalid required list"],
  ["schema", (_, m, n, a) => a.function.parameters.properties.request = 10, "invalid nested property"],
  ["schema", (_, m, n, a) => a.output_schema = { type: "bad" }, "invalid output schema"],
  ["agent-instructions", (_, m, n, a) => delete a.instructions, "absent instructions"],
  ["agent-instructions", (_, m, n, a) => a.instructions = [], "empty instructions"],
  ["agent-tools", (_, m, n, a) => a.tools = "local"],
  ["undeclared-action", (_, m, n, a) => a["x-handshake-actions"] = ["website_invented"]],
  ["missing-reference", (_, m, n, a) => a.tools.push("absent")],
  ["tool-url", (_, m, n, a) => a.tools.push({ action: "look_up" })],
  ["mcp-tools", (_, m, n, a) => a.tools.push({ url: "https://peer.example/mcp", tools: "read" })],
  ["policy-blocked", (_, m, n, a) => { m.peer_policy = { deny_origins: ["https://blocked.example"] }; a.tools.push("https://blocked.example/thing"); }],
  ["unbound-link", (_, m, n, a) => { n.link_slots = { transit: {} }; a.tools.push("transit"); }],
  ["executable-extension", (_, m, n, a) => a.coded_tool = "not-executed"],
  ["links-shape", x => x.links.version = 2],
  ["links-bindings", x => x.links.networks.test = []],
  ["link-url", x => x.links.networks.test.peer = "https://peer.example/"],
  ["network-not-found", x => x.selected = "unknown"]
];

const warningCodes = new Set([
  "agent-description", "executable-extension", "link-url", "links-bindings", "links-shape", "mcp-tools",
  "network-description", "network-name", "peer-origins", "peer-policy", "policy-blocked",
  "router-metadata", "router-object", "router-url", "unbound-link"
]);

for (const [code, edit, caseName = code] of cases) {
  test(caseName + " produces a cited finding", () => {
    const result = validateBundle(edited(edit));
    const finding = result.issues.find(issue => issue.code === code);
    assert.ok(finding, JSON.stringify(result));
    assert.equal(finding.severity, warningCodes.has(code) ? "warning" : "error");
    assert.ok(finding.path.startsWith("/") && sections[finding.section]);
    assert.ok(result.score < 100 && result.score >= 0);
  });
}

test("well-formed fixture has a clean score", () => assert.deepEqual(validateBundle(valid),
  { issues: [], errors: 0, warnings: 0, score: 100, complete: true, source: "pasted" }));

test("an inference agent can omit its tool list and input schema", () => {
  const bundle = edited((_, m, n, a) => {
    delete a.tools;
    delete a.function.parameters;
  });
  assert.deepEqual(validateBundle(bundle).issues, []);
  assert.deepEqual(inspect(bundle).networks[0].agents[0].tools, []);
});

test("missing network and agent descriptions are warnings", () => {
  const bundle = edited((_, m, n, a) => {
    delete n.metadata;
    delete a.function;
  });
  assert.deepEqual(validateBundle(bundle).issues.map(({ code, severity }) => [code, severity]),
    [["network-description", "warning"], ["agent-description", "warning"]]);
});

test("toolbox tools are valid references, and their capabilities remain visible to strict policy", () => {
  const bundle = edited((_, m, n, a) => {
    a.tools.push("search", "checkout");
    n.tools.push(
      { name: "search", toolbox: "website_search" },
      { name: "checkout", toolbox: "charge_payment", function: { description: "Payment" }, args: { currency: "USD" }, tools: ["unused"] },
      { name: "notify", toolbox: "send_message" }
    );
  });
  const report = validateBundle(bundle);
  assert.deepEqual(report.issues.map(({ severity, code }) => [severity, code]), [["warning", "toolbox-tools"]]);
  const inspection = inspect(bundle);
  assert.deepEqual(inspection.networks[0].agents.map(agent => agent.name), ["front", "local"]);
  assert.ok(inspection.networks[0].agents[0].tools.includes("search"));
  const policy = strictPolicy(report, inspection);
  assert.equal(policy.held, true);
  assert.deepEqual(new Set(policy.declarations.map(({ flag }) => flag)), new Set(["Payment", "Messaging"]));
});

test("toolbox and coded definitions cannot be front agents or supply model instructions", () => {
  for (const definition of [{ toolbox: "look_up" }, { class: "LocalTool" }]) {
    const bundle = edited((_, m, n, a) => {
      delete a.instructions;
      n.tools.pop();
      n.tools.push({ name: "local", instructions: "Unused", ...definition });
    });
    const report = validateBundle(bundle);
    assert.deepEqual(report.issues.filter(({ severity }) => severity === "error").map(({ code, path }) => [code, path]),
      [["agent-instructions", "/definitions/test/tools/0/instructions"]]);
    bundle.manifest.networks[0].front_man = "local";
    assert.ok(validateBundle(bundle).issues.some(({ severity, code }) => severity === "error" && code === "unknown-front"));
  }
});

test("a declared toolbox site action uses the existing catalog, and other toolbox tools are refused", async () => {
  const bundle = edited((fixture, m, n, a) => {
    fixture.base = "https://caller.example/";
    m.actions = { agentTools: ["look_up"] };
    a.tools = ["website_look_up", "outside_toolbox"];
    a["x-handshake-action"] = "website_look_up";
    n.tools.push({ name: "website_look_up", toolbox: "website_look_up", args: { request: "ignored" } },
      { name: "outside_toolbox", toolbox: "website_look_up" });
  });
  const input = { request: "original" };
  const ctx = operation({ settings: { model: "fixture" }, fetch: () => assert.fail("Unexpected I/O") });
  const local = { look_up: { inputSchema: true, execute: args => args } };
  assert.deepEqual(await runNetwork(bundle, "test", input, ctx, { local }), input);
  await assert.rejects(runNetwork(bundle, "test", input, ctx, { local, model: true }), /Unsupported toolbox tool: outside_toolbox/);
  bundle.manifest.actions.agentTools = [];
  await assert.rejects(runNetwork(bundle, "test", input, ctx, { local }), /absent from the manifest catalog/);
});

test("reference policy fields and optional links formats do not cause errors or open runtime access", () => {
  const bundle = edited((fixture, m, n, a) => {
    delete m.peer_policy;
    delete fixture.links.version;
    a.tools.push("later", "/local_peer", { url: "./mcp" }, "website_page_only");
    n.link_slots = { later: {} };
  });
  assert.deepEqual(validateBundle(bundle).issues.map(({ severity, code }) => [severity, code]), [["warning", "unbound-link"]]);
  bundle.manifest.web_policy = { mode: "open" };
  delete bundle.manifest.allowed_peers;
  bundle.definitions.test.link_slots.peer = {};
  bundle.links = { links: [] };
  assert.equal(validateBundle(bundle).errors, 0);
  assert.equal(policyAllows(bundle.manifest, "https://caller.example/", "https://peer.example/net"), false);
});

test("inline bindings, direct peer URLs and action names are accepted reference forms", () => {
  const bundle = edited((fixture, m, n, a) => {
    delete fixture.links;
    m.actions = { agentTools: ["read_status"] };
    n.links = { peer: "https://peer.example/tools/thing" };
    a.tools.push("read_status", "action:read_status", "https://peer.example/?view=tool");
  });
  assert.equal(validateBundle(bundle).errors, 0);
  assert.equal(validateBundle(bundle).issues.find(issue => issue.code === "tool-url")?.severity, "warning");
});
test("publisher-defined peer consent and local inference metadata are accepted without opening peer access", () => {
  const fixture = edited((_, m) => {
    m.peer_policy = { mode: "ask", deny_origins: [], note: "Ask before contacting other origins." };
    m.llm_router.base_url = "browser://local";
  });
  assert.deepEqual(validateBundle(fixture).issues, []);
  assert.equal(policyAllows(fixture.manifest, "https://caller.example/", "https://other.example/net"), false);
});
test("only named links used by the graph must resolve to exact network URLs", () => {
  const fixture = edited(bundle => {
    Object.assign(bundle.links.networks.test, { origin: "https://peer.example", note: "Publisher context" });
    bundle.links.networks.unused = { url: "https://other.example/other.network.json", note: "More context" };
  });
  assert.deepEqual(validateBundle(fixture).issues, []);
  fixture.definitions.test.tools[0].tools.push("origin", "origin");
  assert.deepEqual(validateBundle(fixture).issues.map(({ code, path }) => [code, path]),
    [["link-url", "/links/networks/test/origin"]]);
});
test("multiple malformed findings are reported together", () => {
  const result = validateBundle(invalid);
  assert.ok(result.errors >= 5);
  assert.ok(result.issues.some(item => item.code === "missing-reference"));
});
test("pasted standalone has a partial score", () => {
  const result = validateBundle(parsePasted(JSON.stringify(valid.definitions.test)));
  assert.equal(result.complete, false);
  assert.ok(result.score <= 85);
});
test("invalid JSON, primitive, and oversized input have controlled errors", () => {
  assert.throws(() => parsePasted("{,}"), /Invalid JSON/);
  assert.throws(() => parsePasted("[]"), /JSON object/);
  assert.throws(() => parsePasted("é".repeat(300000)), /512 KiB/u);
});
test("peer URL preserves subpaths and rejects credentials, insecure origins and query strings", () => {
  assert.deepEqual(peerAddress("https://peer.example/site/network"), { base: "https://peer.example/site/", network: "network" });
  assert.throws(() => peerAddress("https://peer.example/network?x=1"), /exact/);
  assert.throws(() => publicUrl("https://a:b@peer.example/"), /credentials/);
  assert.throws(() => publicUrl("http://peer.example/"), /HTTPS/);
  assert.equal(publicUrl("http://127.0.0.1:8081/").origin, "http://127.0.0.1:8081");
});
test("denied origins override open policy", () => {
  const manifest = { peer_policy: { mode: "open", deny_origins: ["https://blocked.example"] }, allowed_peers: ["https://blocked.example"] };
  assert.equal(policyAllows(manifest, "https://app.example/", "https://blocked.example/net"), false);
});
test("inspector flags payment, sending, broad tools, missing owner and limits", () => {
  const fixture = edited((_, m, n, a) => {
    delete m.owner;
    delete m.rate_limits;
    a.function.description = "Send an email, collect payment, or execute arbitrary commands.";
  });
  assert.deepEqual(inspect(fixture).risks.map(risk => risk.flag), ["Payment", "Messaging", "Unbounded tools", "Owner or contact missing", "Rate limits missing"]);
});
test("invalid manifest fields remain inspectable", () => {
  const fixture = edited((_, m, n, a) => {
    m.networks.push({ name: { toString: "invalid" }, front_man: "test" });
    m.actions = { agentTools: [{ toString: "invalid" }] };
    a.tools.push({ url: { invalid: true } });
  });
  assert.equal(inspect(fixture).networks[0].agents[0].tools.at(-1), "Unknown tool");
});
test("directory ranks matching capabilities", () => {
  const records = [{ label: "Batch Kitchen", score: 100, networks: [{ description: "Scale recipe servings" }] },
    { label: "Field Units", score: 95, networks: [{ description: "Convert miles to kilometers" }] }];
  assert.deepEqual(searchDirectory(records, "which site can convert miles to kilometers?"), [records[1]]);
  assert.deepEqual(searchDirectory(records, "book a museum"), []);
});
test("action input refuses invalid values and unsupported constraints", () => {
  assert.throws(() => assertInput(sharedActions.scale_recipe.inputSchema, { ingredient: "flour", amount: 250, originalServings: 0, targetServings: 10 }), /range/);
  assert.throws(() => assertInput({ type: "object", patternProperties: {} }, {}), /unsupported/);
});

const sites = [
  ["../", "handshake"],
  ["../demo-sites/unit-converter/", "unit_converter"],
  ["../demo-sites/recipe-scaler/", "recipe_scaler"],
  ["../demo-sites/trail-planner/", "trail_planner"]
];
for (const [folder, name] of sites) test("publication validates cleanly: " + name, async () => {
  const base = new URL("https://tqthinh704.github.io/handshake-agentic-web/" + (folder === "../" ? "" : folder.slice(3)));
  const manifest = await read(folder + "agent-manifest.json");
  const definition = await read(folder + name + ".network.json");
  const links = await read(folder + "links.json");
  const bundle = { manifest, definitions: { [name]: definition }, links, base: base.href };
  assert.deepEqual(validateBundle(bundle).issues, []);
  if (name === "unit_converter") {
    const ctx = operation({ origin: base.origin });
    assert.equal((await runNetwork(bundle, name, { value: 5, from: "mi", to: "km" }, ctx, { local: sharedActions })).value, 8.04672);
  }
});

function testEnvironment(approve = true) {
  const requests = [];
  const consents = [];
  const ctx = operation({
    origin: "https://caller.example",
    consent: origin => { assert.equal(requests.length, 0); consents.push(origin); return approve; },
    fetch: async (address, request) => {
      requests.push({ address, request });
      const { pathname } = new URL(address);
      const data = { "/p/agent-manifest.json": valid.manifest, "/p/test.network.json": valid.definitions.test, "/p/links.json": valid.links }[pathname];
      return data ? Response.json(data) : new Response("", { status: 404 });
    }
  });
  return { ctx, requests, consents };
}

test("consent precedes cross-origin public fetch and strips credentials", async () => {
  const { ctx, requests, consents } = testEnvironment();
  await loadPeer("https://peer.example/p/test", ctx);
  assert.deepEqual(consents, ["https://peer.example"]);
  assert.equal(requests.length, 3);
  assert.ok(requests.every(({ request }) => request.credentials === "omit" && request.redirect === "error" && !request.headers.Authorization));
});
test("declined contact performs zero I/O", async () => {
  const { ctx, requests } = testEnvironment(false);
  await assert.rejects(loadPeer("https://peer.example/p/test", ctx), /declined/);
  assert.equal(requests.length, 0);
});
test("exact resolution never falls back to another network", async () => {
  const { ctx } = testEnvironment();
  await assert.rejects(loadPeer("https://peer.example/p/other", ctx), /exact requested/);
});
test("accepts site bases, exact peer names and direct definitions", async () => {
  const load = path => loadPublication("https://peer.example" + path, testEnvironment().ctx);
  assert.equal((await load("/p/")).manifest.brand, "Fixture");
  assert.equal((await load("/p/test")).selected, "test");
  assert.equal((await load("/p/test.network.json")).standalone.metadata.description, "A fixture network");
});
test("policy denial and peer cycles stop before I/O", async () => {
  const { ctx, requests } = testEnvironment();
  const caller = { base: "https://caller.example/", manifest: { peer_policy: "closed" } };
  await assert.rejects(callNetworkPeer(caller, "https://peer.example/p/test", {}, ctx), /policy denies/);
  caller.manifest.peer_policy = "open";
  await assert.rejects(callNetworkPeer(caller, "https://peer.example/p/test", {}, ctx, ["https://peer.example/p/::test"]), /cycle/);
  assert.equal(requests.length, 0);
});
test("execution budget stops excess calls", async () => {
  const ctx = operation({ origin: "https://caller.example", limits: { remote: 1 } });
  await ctx.contact("https://caller.example/first", "test");
  await assert.rejects(ctx.contact("https://caller.example/second", "test"), /budget/);
});
test("OpenAI-compatible and Ollama requests use the selected endpoints only", async () => {
  const captured = [];
  const ctx = operation({ fetch: async (url, init) => {
    captured.push({ url, init });
    return Response.json({ choices: [{ message: { content: "[]" } }] });
  } });
  const profiles = [
    { kind: "openai", base: "https://some-provider.example/v1", model: "demo", key: "test-key" },
    { kind: "ollama", base: "http://127.0.0.1:11434", model: "demo" }
  ];
  for (const profile of profiles) await complete(profile, [{ role: "user", content: "Example" }], [], ctx);
  assert.deepEqual(captured.map(item => item.url), ["https://some-provider.example/v1/chat/completions", "http://127.0.0.1:11434/v1/chat/completions"]);
  assert.equal(captured[0].init.headers.Authorization, "Bearer test-key");
  assert.equal(captured[1].init.headers.Authorization, undefined);
  assert.ok(!captured[0].init.body.includes("test-key"));
  assert.throws(() => providerUrl({ kind: "ollama", base: "https://some-provider.example" }), /loopback/);
});
test("model directory rejects invalid ranking IDs", async () => {
  const settings = { kind: "openai", base: "https://chosen.example/v1", model: "fixture", key: "test-key" };
  const records = [{ label: "Fixture", networks: [{ description: "Converts units" }] }];
  const ctx = operation({ settings, fetch: async (url, init) => {
    assert.equal(new URL(url).origin, "https://chosen.example");
    assert.ok(!init.body.includes(settings.key));
    return Response.json({ choices: [{ message: { content: "[0, 0, 5]" } }] });
  } });
  assert.deepEqual(await modelDirectory(records, "convert distances", ctx), records);
});
test("model-driven peer streams tool calls and delegates with the caller router", async () => {
  const openHost = "https://caller.example";
  const site = "https://peer.example";
  const router = "https://selected.example/v1/chat/completions";
  const manifest = structuredClone(valid.manifest);
  manifest.llm_router.base_url = "https://ignored.example/v1";
  const net = structuredClone(valid.definitions.test);
  net.tools[0].tools = ["local"];
  const payloads = [];
  const send = data => new Response(data.map(frame => "data: " + JSON.stringify({ choices: [{ delta: frame }] }) + "\n\n").join("") +
    "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
  const ctx = operation({
    origin: openHost, settings: { kind: "openai", base: "https://selected.example/v1", key: "caller-key", model: "tool-model" },
    consent: () => true,
    fetch: async (url, options) => {
      if (url === router) {
        assert.equal(options.headers.Authorization, "Bearer caller-key");
        assert.ok(!options.body.includes("caller-key"));
        payloads.push(JSON.parse(options.body));
        if (payloads.length === 1) return send([
          { tool_calls: [{ index: 0, id: "internal_call", function: { name: "local", arguments: "{" } }] },
          { tool_calls: [{ index: 0, function: { arguments: "}" } }] }
        ]);
        if (payloads.length === 2) return send([{ content: "Child result" }]);
        return send([{ content: "Delegated: " }, { content: "Child result" }]);
      }
      assert.ok(url.startsWith(site + "/"));
      assert.equal(options.headers.Authorization, undefined);
      if (url.endsWith("agent-manifest.json")) return Response.json(manifest);
      if (url.endsWith("test.network.json")) return Response.json(net);
      return Response.json({ version: 1, networks: {} });
    }
  });
  const caller = { base: openHost + "/", manifest: { peer_policy: "open" } };
  assert.equal(await callNetworkPeer(caller, site + "/test", { request: "Delegate this" }, ctx), "Delegated: Child result");
  assert.deepEqual(payloads[0].tools.map(tool => tool.function.name), ["local"]);
  assert.equal(payloads[2].messages.at(-1).content, '"Child result"');
  assert.ok(payloads.every(item => item.model === "tool-model" && item.stream));
});

test("pasted files without a site address get a policy warning only for a denied origin", async () => {
  const folder = "../demo-sites/trail-planner/";
  const manifest = await read(folder + "agent-manifest.json");
  const definitions = { trail_planner: await read(folder + "trail_planner.network.json") };
  const links = await read(folder + "links.json");
  const codes = bundle => validateBundle(bundle).issues.map(item => item.code);
  assert.deepEqual(codes({ manifest, definitions, links }), []);
  const denied = { ...manifest, peer_policy: { deny_origins: ["https://tqthinh704.github.io"] } };
  assert.ok(codes({ manifest: denied, definitions, links }).includes("policy-blocked"));
  assert.ok(codes({ manifest, definitions, links, base: "https://elsewhere.example/" }).includes("policy-blocked"));
});
