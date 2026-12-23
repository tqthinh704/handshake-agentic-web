import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { checkSite, runCli } from "../cli.mjs";

const northmill = fileURLToPath(new URL("../demo-sites/northmill-flour/", import.meta.url));
const quickbulk = fileURLToPath(new URL("../demo-sites/quickbulk-supply/", import.meta.url));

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
  assert.equal(report.issues[0].path, "/definitions/quickbulk_supply/tools/0/instructions");
  assert.equal(report.issues[0].section, "2.1");
  assert.match(report.issues[0].spec, /#21-minimum-network-content$/);
});

test("CLI exits two for a strict policy stop on a conforming publication", async t => {
  const folder = await mkdtemp(join(tmpdir(), "handshake-cli-"));
  const files = ["agent-manifest.json", "northmill_flour.network.json", "links.json"];
  t.after(async () => {
    await Promise.all(files.map(filename => rm(join(folder, filename), { force: true })));
    await rmdir(folder);
  });
  const manifest = JSON.parse(await readFile(join(northmill, "agent-manifest.json"), "utf8"));
  manifest.actions.agentTools.push("charge_payment");
  await writeFile(join(folder, "agent-manifest.json"), JSON.stringify(manifest));
  for (const filename of files.slice(1)) {
    await writeFile(join(folder, filename), await readFile(join(northmill, filename)));
  }
  assert.equal((await cli([folder])).exit, 0);
  const strict = await cli([folder, "--policy", "strict", "--json"]);
  assert.equal(strict.exit, 2);
  const report = JSON.parse(strict.stdout);
  assert.equal(report.errors, 0);
  assert.deepEqual(report.policy.declarations.map(({ path, value }) => [path, value]), [
    ["/manifest/actions/agentTools/1", "charge_payment"]
  ]);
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
