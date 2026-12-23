import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { parseConversion, parseTarget, scriptedReply } from "../chat.mjs";
import { localActions } from "../actions.mjs";
import { operation, runNetwork } from "../runtime.mjs";

const read = async name => JSON.parse(await readFile(new URL("../" + name, import.meta.url), "utf8"));

test("scripted parsing reads URLs and conversions", () => {
  assert.equal(parseTarget("Is https://a.example/agents/ safe?"), "https://a.example/agents/");
  assert.equal(parseTarget("try https://a.example/x."), "https://a.example/x");
  assert.deepEqual(parseConversion("Ask a partner to convert 5 miles to km"), { value: 5, from: "mi", to: "km" });
  assert.equal(parseConversion("hello"), null);
});

test("scripted reply reports score, agents and limits", async () => {
  const text = await scriptedReply("check https://a.example/", {
    validate: async () => ({ score: 97, errors: 0, warnings: 1, issues: [{ message: "No owner", path: "/owner" }] }),
    inspect: async () => ({ networks: [{ agents: [{ name: "desk", description: "Books" }] }], risks: [{ flag: "Payment", evidence: "pay_now" }] })
  });
  assert.match(text, /97\/100/); assert.match(text, /desk: Books/); assert.match(text, /Payment/); assert.match(text, /does not verify/);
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
