import { mkdir, readFile, writeFile } from "node:fs/promises";
import { setTimeout as wait } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { checkSite } from "../cli.mjs";
import { publicUrl } from "../validator.mjs";

const source = "https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/agentic_websites.md";
const history = "An earlier version was tested on five sites. On the full list it reported errors on 174 sites that pass the organizers' own files-only check, mostly because it treated toolbox tools as agents. We corrected the rules against that same list. On the files saved from that run, both checkers now agree on every pass or fail verdict.";

export function summarizeSurvey(date, reports) {
  const totals = { sites: reports.length, scored: 0, unscored: 0, withFindings: 0, withoutFindings: 0, errors: 0, warnings: 0 };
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
  }
  return { date, source, totals };
}

export function formatSurvey({ date, source, totals }) {
  return [
    "# Public publication survey",
    "",
    history,
    "",
    "Run date (UTC) **" + date + "**. [Official agentic website directory](" + source + ")",
    "",
    "Handshake checked public files with credential-free GET requests spaced at least one second apart per host, checking up to eight hosts at once. Counts reflect the files available during this run. Browser CORS, publisher identity and actions remain unverified.",
    "",
    "## Totals",
    "",
    "- Checked " + totals.sites + " sites.",
    "- Scored " + totals.scored + " sites (" + totals.withFindings + " with findings and " + totals.withoutFindings + " without findings).",
    "- Could not score " + totals.unscored + " sites.",
    "- Reported " + totals.errors + " errors and " + totals.warnings + " warnings across scored sites.",
    ""
  ].join("\n");
}

export async function surveySites(sites, fetcher = fetch) {
  if (!Array.isArray(sites) || !sites.length) throw new Error("The list file must contain a nonempty JSON array of HTTPS URLs.");
  const groups = new Map();
  const urls = [...new Set(sites.map(input => {
    const url = publicUrl(input);
    if (url.protocol !== "https:") throw new Error("Survey entries must be public HTTPS URLs.");
    return url.href;
  }))];
  urls.forEach((url, index) => {
    const host = new URL(url).hostname;
    if (!groups.has(host)) groups.set(host, []);
    groups.get(host).push({ url, index });
  });
  const reports = new Array(urls.length);
  const lastRequest = new Map();
  async function politeGet(url, options) {
    const { protocol, hostname } = new URL(url);
    if (options.method !== "GET" || protocol !== "https:") throw new Error("The survey only reads public HTTPS files with GET.");
    // An artifact may be on a host already used by another site's check.
    const previous = lastRequest.get(hostname);
    const request = (async () => {
      if (previous) {
        const delay = Math.ceil((await previous) - performance.now());
        if (delay > 0) await wait(delay, undefined, { signal: options.signal });
      }
      options.signal.throwIfAborted();
      return fetcher(url, options);
    })();
    const cooldown = () => performance.now() + 1000;
    lastRequest.set(hostname, request.then(cooldown, cooldown));
    return request;
  }
  const pending = groups.values();
  async function checkHosts() {
    for (const group of pending) {
      for (const { url, index } of group) reports[index] = await checkSite(url, { fetcher: politeGet });
    }
  }
  await Promise.all(Array.from({ length: Math.min(8, groups.size) }, checkHosts));
  return reports;
}

async function runSurvey(args) {
  const files = args.filter(arg => !arg.startsWith("-"));
  const raw = args.includes("--raw");
  if (files.length !== 1 || args.length !== 1 + Number(raw)) throw new Error("Usage: node tools/survey.mjs <sites.json> [--raw]");
  const sites = JSON.parse((await readFile(files[0], "utf8")).replace(/^\uFEFF/u, ""));
  const date = new Date().toISOString().slice(0, 10);
  const reports = await surveySites(sites);
  const summary = summarizeSurvey(date, reports);
  const docs = new URL("../docs/", import.meta.url);
  await mkdir(docs, { recursive: true });
  await writeFile(new URL("survey.md", docs), formatSurvey(summary));
  await writeFile(new URL("survey.json", docs), JSON.stringify(summary, null, 2) + "\n");
  if (raw) {
    await writeFile(new URL("./survey.raw.json", import.meta.url), JSON.stringify({ date, reports }, null, 2) + "\n");
  }
  console.log("Surveyed " + summary.totals.sites + " sites (" + summary.totals.scored + " scored).");
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { await runSurvey(process.argv.slice(2)); }
  catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
