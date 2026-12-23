import assert from "node:assert/strict";
import test from "node:test";
import { formatSurvey, summarizeSurvey } from "../tools/survey.mjs";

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

test("survey counts each finding category by sites and occurrences and tracks unscored sites separately", () => {
  const summary = summarizeSurvey(date, reports);
  assert.deepEqual(summary.totals, { sites: 4, scored: 3, unscored: 1, withFindings: 2, withoutFindings: 1, errors: 3, warnings: 0 });
  assert.deepEqual(summary.commonFindings.map(({ code, sites, occurrences }) => [code, sites, occurrences]),
    [["link-url", 2, 3]]);
});

test("survey Markdown and JSON expose only aggregate results and public spec citations", () => {
  const summary = summarizeSurvey(date, reports);
  for (const output of [JSON.stringify(summary), formatSurvey(summary)]) {
    assert.match(output, /small sample/);
    assert.match(output, /worldwide_agentic_web_mvp_spec\.md#32-protocol-for-loading-a-peer-agent-site/);
    assert.doesNotMatch(output, /\.example|Private Site|\/links\/networks\/|70\/100|85\/100/);
  }
});
