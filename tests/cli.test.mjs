import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkSite, runCli } from "../cli.mjs";

const northmill = fileURLToPath(new URL("../demo-sites/northmill-flour/", import.meta.url));
const quickbulk = fileURLToPath(new URL("../demo-sites/quickbulk-supply/", import.meta.url));
const quickbulkHold = fileURLToPath(new URL("../demo-sites/quickbulk-hold/", import.meta.url));

async function cli(args) {
  const stdout = [];
  const stderr = [];
  const exit = await runCli(args, { log: (...line) => stdout.push(line.join(" ")), error: line => stderr.push(line) });
  return { exit, stdout: stdout.join("\n"), stderr: stderr.join("\n") };
}

test("CLI exits zero for a valid folder and prints a text report", async () => {
  const result = await cli([northmill]);
  assert.equal(result.exit, 0);
  assert.match(result.stdout, /100\/100/);
  assert.equal(result.stderr, "");
});

test("CLI exits one on conformance failure and cites the JSON path and spec section", async () => {
  const result = await cli([quickbulk, "--json", "--policy", "strict"]);
  assert.equal(result.exit, 1);
  const report = JSON.parse(result.stdout);
  assert.equal(report.errors, 1);
  assert.equal(report.policy.stopped, true);
  assert.equal(report.policy.held, false);
  assert.equal(report.issues[0].path, "/definitions/quickbulk_supply/tools/0/instructions");
  assert.equal(report.issues[0].section, "2.1");
  assert.match(report.issues[0].spec, /#21-minimum-network-content$/);
  const { stdout } = await cli([quickbulk, "--policy", "strict"]);
  assert.match(stdout, /instructions .*STOP: conformance error.*Payment.*Messaging/s);
});

test("CLI exits two for a strict policy hold on a conforming publication", async () => {
  assert.equal((await cli([quickbulkHold])).exit, 0);
  const strict = await cli([quickbulkHold, "--policy", "strict", "--json"]);
  assert.equal(strict.exit, 2);
  const report = JSON.parse(strict.stdout);
  assert.equal(report.errors, 0);
  assert.equal(report.policy.stopped, false);
  assert.equal(report.policy.held, true);
  assert.deepEqual(report.policy.declarations.map(({ path, value }) => [path, value]), [
    ["/manifest/actions/agentTools/1", "charge_payment"],
    ["/manifest/actions/agentTools/2", "send_message"]
  ]);
  const { stdout } = await cli([quickbulkHold, "--policy", "strict"]);
  assert.match(stdout, /HOLD: needs your decision before a read call.*Payment.*Messaging/s);
  assert.doesNotMatch(stdout, /STOP:/);
});

test("CLI exits 64 on malformed options", async () => {
  const result = await cli([northmill, "--policy", "unknown"]);
  assert.equal(result.exit, 64);
  assert.match(result.stderr, /Usage:/);
});

test("CLI checks a live-input URL using only credential-free GETs", async () => {
  const requests = [];
  const result = await checkSite("https://northmill.example/northmill_flour", {
    async fetcher(address, options) {
      requests.push(address);
      assert.equal(options.method, "GET");
      assert.equal(options.credentials, "omit");
      const filename = new URL(address).pathname.split("/").at(-1);
      if (requests.length === 1) return new Response(null, { status: 404 });
      return new Response(await readFile(join(northmill, filename)));
    }
  });
  assert.equal(result.score, 100);
  assert.equal(result.source, "live");
  assert.equal(requests.length, 4);
});
