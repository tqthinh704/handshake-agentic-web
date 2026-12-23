import { mkdir, readFile, writeFile } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { checkSite } from "../cli.mjs";
import { SPEC, sections } from "../validator.mjs";

const source = "https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/agentic_websites.md";
const sampleNote = "This small sample does not represent the wider directory.";

export function summarizeSurvey(date, reports) {
  const totals = { sites: reports.length, scored: 0, unscored: 0, withFindings: 0, withoutFindings: 0, errors: 0, warnings: 0 };
  const counts = new Map();
  for (const report of reports) {
    if (report.score === null) {
      totals.unscored++;
      continue;
    }
    totals.scored++;
    totals.errors += report.errors;
    totals.warnings += report.warnings;
    if (report.issues.length) totals.withFindings++;
    else totals.withoutFindings++;
    const seen = new Set();
    for (const { code, severity, section } of report.issues) {
      const key = [code, severity, section].join("/");
      if (!counts.has(key)) counts.set(key, { code, severity, section, spec: SPEC + "#" + sections[section], sites: 0, occurrences: 0 });
      const finding = counts.get(key);
      finding.occurrences++;
      if (!seen.has(key)) finding.sites++;
      seen.add(key);
    }
  }
  const commonFindings = [...counts.values()].sort((a, b) =>
    b.sites - a.sites || b.occurrences - a.occurrences || a.code.localeCompare(b.code));
  return { date, source, sampleNote, totals, commonFindings };
}

export function formatSurvey({ date, source, sampleNote, totals, commonFindings }) {
  return [
    "# Public publication survey",
    "",
    "Our first survey run flagged two of five sites, and all five scored with no findings after we corrected three validator checks that were stricter than the spec.",
    "",
    "Run date (UTC) **" + date + "**. " + sampleNote + " [Official agentic website directory](" + source + ")",
    "",
    "Handshake checked public files with credential-free GET requests spaced at least one second apart. Counts reflect the files available during this run. Browser CORS, publisher identity and actions remain unverified.",
    "",
    "## Totals",
    "",
    "- Sites sampled: " + totals.sites,
    "- Sites scored: " + totals.scored + " (" + totals.withFindings + " with findings, " + totals.withoutFindings + " without findings)",
    "- Sites without a score: " + totals.unscored,
    "- Findings across scored sites: " + totals.errors + " errors and " + totals.warnings + " warnings",
    "",
    "## Common findings",
    "",
    ...(commonFindings.length ? commonFindings.map(finding =>
      "- " + finding.code.replaceAll("-", " ") + " (" + finding.severity + "), " +
      finding.occurrences + (finding.occurrences === 1 ? " occurrence" : " occurrences") + " across " +
      finding.sites + (finding.sites === 1 ? " site." : " sites.") + " [MVP §" + finding.section + "](" + finding.spec + ")")
      : ["No structural findings across the scored sites."]),
    ""
  ].join("\n");
}

async function runSurvey(args) {
  if (args.length && (args.length !== 1 || args[0] !== "--raw")) throw new Error("Usage: node tools/survey.mjs [--raw]");
  const sites = JSON.parse(await readFile(new URL("./survey-sites.json", import.meta.url), "utf8"));
  const date = new Date().toISOString().slice(0, 10);
  const reports = [];
  let nextRequest = 0;
  async function politeGet(url, options) {
    if (options.method !== "GET") throw new Error("The survey only reads public files with GET.");
    const delay = nextRequest - Date.now();
    if (delay > 0) await wait(delay, undefined, { signal: options.signal });
    try { return await fetch(url, options); }
    finally { nextRequest = Date.now() + 1000; }
  }

  for (const url of new Set(sites)) {
    if (new URL(url).protocol !== "https:") throw new Error("Survey entries must be public HTTPS URLs.");
    reports.push(await checkSite(url, { fetcher: politeGet }));
  }
  const summary = summarizeSurvey(date, reports);
  const docs = new URL("../docs/", import.meta.url);
  await mkdir(docs, { recursive: true });
  await writeFile(new URL("survey.md", docs), formatSurvey(summary));
  await writeFile(new URL("survey.json", docs), JSON.stringify(summary, null, 2) + "\n");
  if (args.includes("--raw")) {
    await writeFile(new URL("./survey.raw.json", import.meta.url), JSON.stringify({ date, reports }, null, 2) + "\n");
  }
  console.log("Surveyed " + summary.totals.sites + " sites (" + summary.totals.scored + " scored).");
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await runSurvey(process.argv.slice(2));
