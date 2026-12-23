import assert from "node:assert/strict";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { formatSurvey, summarizeSurvey, surveySites } from "../tools/survey.mjs";

const date = "2026-12-24";
const issue = {
  code: "link-url", severity: "error", section: "3.2",
  path: "/links/networks/private-site/peer", message: "A message naming Private Site",
  spec: "https://private-site.example/"
};
const reports = [
  { target: "https://private-site.example/", label: "Private Site", score: 70, errors: 2, warnings: 0, issues: [issue, issue] },
  { target: "https://another-site.example/", score: 85, errors: 1, warnings: 0, issues: [issue] },
  { target: "https://clean-site.example/", score: 100, errors: 0, warnings: 0, issues: [] },
  { target: "https://offline.example/", score: null, errors: 1, warnings: 0, issues: [{ ...issue, code: "artifact-unreachable" }] }
];

test("survey totals distinguish scored and unscored sites", () => {
  const summary = summarizeSurvey(date, reports);
  assert.deepEqual(summary.totals, { sites: 4, scored: 3, unscored: 1, withFindings: 2, withoutFindings: 1, errors: 3, warnings: 0 });
});

test("survey reports expose only totals and keep the survey history in Markdown", () => {
  const summary = summarizeSurvey(date, reports);
  for (const output of [JSON.stringify(summary), formatSurvey(summary)]) {
    assert.doesNotMatch(output, /\.example|Private Site|link-url|Common findings|70\/100|85\/100/);
  }
  assert.match(formatSurvey(summary), /five sites.*174 sites.*toolbox tools/);
});

test("survey spaces same-host requests and runs at most eight host groups concurrently", async () => {
  const sites = Array.from({ length: 9 }, (_, index) => `https://site-${index}.example/`);
  sites.push("https://site-0.example:8443/folder/");
  const requests = [];
  let active = 0;
  let peak = 0;
  const results = await surveySites(sites, async (url, options) => {
    assert.equal(options.method, "GET");
    assert.equal(options.credentials, "omit");
    requests.push({ url, time: performance.now() });
    peak = Math.max(peak, ++active);
    await wait(15);
    active--;
    return new Response(null, { status: 404 });
  });
  const sameHost = requests.filter(({ url }) => new URL(url).hostname === "site-0.example");
  assert.equal(sameHost.length, 2);
  assert.ok(sameHost[1].time - sameHost[0].time >= 1000);
  assert.equal(peak, 8);
  assert.deepEqual(results.map(({ target }) => target), sites);
});
