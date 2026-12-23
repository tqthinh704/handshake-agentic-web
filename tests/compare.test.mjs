import assert from "node:assert/strict";
import { mkdtemp, rmdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { compare, parseCsv } from "../tools/compare.mjs";

test("comparison reads CSV fields with commas, escaped quotes and newlines", () => {
  const rows = parseCsv('\uFEFFrow,url,result,failed_checks,first_problem\r\n2,https://site.example/,FAIL,manifest.networks,"Part ""one"",\r\npart two"');
  assert.equal(rows[0].first_problem, 'Part "one",\r\npart two');
});

test("comparison replays saved page and artifact responses and reports disagreements", async t => {
  const folder = await mkdtemp(join(tmpdir(), "handshake-compare-"));
  const base = "https://site.example/";
  const files = new Map();
  const response = (path, data) => ({
    requested: base + path, url: base + path, status: 200, redirects: [],
    content_type: "application/json", text: JSON.stringify(data)
  });
  const manifest = response("agent-manifest.json", {
    networks: [{ name: "guide", front_man: "guide", hocon: "guide.network.json" }],
    peer_policy: "closed"
  });
  const network = response("guide.network.json", {
    metadata: { description: "Fixture guide" },
    tools: [{ name: "guide", instructions: "Greet visitors." }, { name: "lookup", toolbox: "website_lookup" }]
  });
  const page = { ...response("welcome", null), content_type: "text/html", text: "<p>Fixture page</p>" };
  files.set("results.csv", [
    "row,url,result,failed_checks",
    "2," + base + "welcome,PASS,",
    "3," + base + ",FAIL,manifest.networks",
    "4," + base + ",PASS,"
  ].join("\n"));
  const optionalLinks = { ...page, requested: base + "links.json", url: base + "links.json" };
  files.set("row-0002.files.json", JSON.stringify([manifest, network, page, optionalLinks]));
  files.set("row-0003.files.json", JSON.stringify([response("agent-manifest.json", { networks: ["guide"] })]));
  files.set("row-0004.files.json", JSON.stringify([manifest]));
  const written = [];
  t.after(async () => {
    await Promise.all(written.map(file => unlink(file)));
    await rmdir(folder);
  });
  for (const [name, content] of files) {
    const file = join(folder, name);
    await writeFile(file, content);
    written.push(file);
  }
  const { totals, disagreements } = await compare(join(folder, "results.csv"), folder);
  assert.deepEqual(totals, { PASS: { clear: 1, errors: 1 }, FAIL: { clear: 0, errors: 1 }, REVIEW: { clear: 0, errors: 0 } });
  assert.deepEqual(disagreements.map(({ row }) => row.row), ["4"]);
});
