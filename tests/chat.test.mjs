import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { formatChatSteps, parseConversion, parseTarget, scriptedReply } from "../chat.mjs";
import { localActions } from "../actions.mjs";
import { operation, runNetwork } from "../runtime.mjs";
import { complete } from "../transport.mjs";
import { providerNotice } from "../ui.mjs";

const read = async name => JSON.parse(await readFile(new URL("../" + name, import.meta.url), "utf8"));

test("scripted parsing reads URLs and conversions", () => {
  assert.equal(parseTarget("Is https://a.example/agents/ safe?"), "https://a.example/agents/");
  assert.equal(parseTarget("try https://a.example/x."), "https://a.example/x");
  assert.deepEqual(parseConversion("Ask a partner to convert 5 miles to km"), { value: 5, from: "mi", to: "km" });
  assert.equal(parseConversion("hello"), null);
});

test("chat lists each step once with a count in first-seen order", () => {
  assert.equal(formatChatSteps(["handshake", "unit_demo", "handshake", "unit_demo", "unit_converter"]),
    "handshake (×2) → unit_demo (×2) → unit_converter");
  assert.equal(formatChatSteps([]), "");
});

test("scripted reply reports score, agents and limits", async () => {
  const text = await scriptedReply("check https://a.example/", {
    validate: async () => ({ score: 97, errors: 0, warnings: 1, issues: [{ message: "No owner", path: "/owner" }] }),
    inspect: async () => ({ networks: [{ agents: [{ name: "desk", description: "Books" }] }], risks: [{ flag: "Payment", evidence: "pay_now" }] })
  });
  assert.match(text, /97\/100/); assert.match(text, /desk: Books/); assert.match(text, /Payment/); assert.match(text, /does not verify/);
});

test("the provider notice names the exact inference endpoint and whether it receives a key", async () => {
  const profiles = [
    ["openai", "https://api.openai.com/v1", "https://api.openai.com/v1/chat/completions", "Bearer test-key"],
    ["openai", "https://router.example:8443/team/v2/", "https://router.example:8443/team/v2/chat/completions", "Bearer test-key"],
    ["ollama", "http://127.0.0.1:19876", "http://127.0.0.1:19876/v1/chat/completions", undefined]
  ];
  for (const [kind, base, destination, auth] of profiles) {
    const settings = { kind, base, model: "fixture", key: "test-key" };
    const notice = providerNotice(settings);
    assert.equal(notice, auth ? "The key stays in this tab and is sent only to " + destination + "." :
      "Model requests go to " + destination + " without a key.");
    let requested = false;
    await complete(settings, [], [], {
      signal: new AbortController().signal,
      async fetch(url, init) {
        requested = true;
        assert.equal(url, destination);
        assert.equal(init.headers.Authorization, auth);
        assert.equal(init.redirect, "error");
        return Response.json({ choices: [{ message: { content: "OK" } }] });
      }
    });
    assert.equal(requested, true);
  }
});

test("model mode sends published instructions, keeps tool names and runs a site action", async () => {
  const bundle = { base: "https://site.example/", manifest: await read("agent-manifest.json"), definitions: { handshake: await read("handshake.network.json") }, links: await read("links.json") };
  const requests = [];
  const replies = [
    { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name: "website_validate_network", arguments: JSON.stringify({ request: "{}" }) } }] },
    { role: "assistant", content: "Done." }
  ];
  const ctx = operation({
    origin: "https://site.example", settings: { kind: "openai", base: "https://llm.example/v1", model: "m", key: "k" },
    fetch: async (url, init) => {
      requests.push({ url, auth: init.headers.Authorization, body: JSON.parse(init.body) });
      return new Response(JSON.stringify({ choices: [{ message: replies[requests.length - 1] }] }), { headers: { "Content-Type": "application/json" } });
    }
  });
  const history = [{ role: "user", content: "hi" }, { role: "assistant", content: "hello" }];
  const answer = await runNetwork(bundle, "handshake", { request: "check this" }, ctx, { local: localActions(() => []), model: true, history });
  assert.equal(answer, "Done.");
  assert.equal(requests[0].url, "https://llm.example/v1/chat/completions");
  const front = bundle.definitions.handshake.tools[0];
  assert.ok(requests[0].body.messages[0].content.startsWith(front.instructions));
  assert.deepEqual(requests[0].body.messages.map(item => item.role), ["system", "user", "assistant", "user"]);
  const names = requests[0].body.tools.map(tool => tool.function.name);
  assert.ok(names.includes("inspector") && names.includes("website_validate_network"));
  assert.match(requests[1].body.messages.at(-1).content, /report/);
});
