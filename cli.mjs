import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { pathToFileURL } from "node:url";
import { strictPolicy } from "./policy.mjs";
import { inspect, loadPublication } from "./publication.mjs";
import { MAX_JSON, SPEC, sections, validateBundle } from "./validator.mjs";

const localBase = "https://local-publication.invalid/";
const usage = "Usage: node cli.mjs <site-url-or-folder> [--json] [--policy strict]";
const cite = finding => ({ ...finding, spec: SPEC + "#" + sections[finding.section] });

function inside(root, file) {
  const path = relative(root, file);
  return path !== ".." && !path.startsWith(".." + sep) && !isAbsolute(path);
}

async function folderFetch(folder) {
  const root = await realpath(folder);
  if (!(await stat(root)).isDirectory()) throw new Error("Local input must be a publication folder.");
  return async address => {
    const url = new URL(address);
    if (url.origin !== new URL(localBase).origin) return new Response(null, { status: 403 });
    const path = resolve(root, "." + decodeURIComponent(url.pathname));
    if (!inside(root, path)) return new Response(null, { status: 403 });
    try {
      const file = await realpath(path);
      if (!inside(root, file)) return new Response(null, { status: 403 });
      const info = await stat(file);
      if (!info.isFile()) return new Response(null, { status: 404 });
      if (info.size > MAX_JSON) return new Response(null, { status: 413 });
      return new Response(Readable.toWeb(createReadStream(file)));
    } catch (error) {
      if (error.code === "ENOENT" || error.code === "ENOTDIR") return new Response(null, { status: 404 });
      throw error;
    }
  };
}

export async function checkSite(input, { strict = false, fetcher = fetch, timeout = 90000 } = {}) {
  const remote = /^[a-z][a-z\d+.-]*:\/\//i.test(input);
  const env = { contact: () => {}, signal: AbortSignal.timeout(timeout) };
  try {
    env.fetch = remote ? fetcher : await folderFetch(input);
    const bundle = await loadPublication(remote ? input : localBase, env);
    const report = validateBundle(bundle);
    const inspection = inspect(bundle);
    const policy = strict ? strictPolicy(report, inspection) : null;
    return { target: input, label: inspection.label, ...report, source: remote ? "live" : "folder",
      issues: report.issues.map(cite), policy: policy && { ...policy, findings: policy.findings.map(cite) } };
  } catch (error) {
    const networkFailure = error.code === "artifact-unreachable";
    const message = networkFailure
      ? "Could not fetch the publication. Check reachability, timeouts and redirects."
      : error.message;
    const issue = cite({ severity: "error", code: networkFailure ? "artifact-unreachable" : "publication-load",
      path: "/manifest", message, section: networkFailure ? "3.4" : "3.3" });
    return { target: input, source: remote ? "live" : "folder", complete: false, score: null,
      errors: 1, warnings: 0, issues: [issue],
      policy: strict ? strictPolicy({ issues: [issue] }, { declarations: [] }) : null };
  }
}

function parseArgs(args) {
  let input;
  let json = false;
  let strict = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--json" && !json) json = true;
    else if (arg === "--policy" && !strict && args[i + 1] === "strict") {
      strict = true;
      i++;
    } else if (!arg.startsWith("-") && !input) input = arg;
    else throw new Error(usage);
  }
  if (!input) throw new Error(usage);
  return { input, json, strict };
}

export async function runCli(args, output = console) {
  let options;
  try { options = parseArgs(args); }
  catch (error) {
    output.error(error.message);
    return 64;
  }
  const result = await checkSite(options.input, options);
  if (options.json) output.log(JSON.stringify(result, null, 2));
  else {
    output.log(result.target + " | " + (result.score === null ? "No score" : result.score + "/100") +
      " | " + result.errors + " errors, " + result.warnings + " warnings");
    for (const finding of result.issues) {
      output.log(finding.severity.toUpperCase(), finding.path, finding.message, "(MVP §" + finding.section + ")", finding.spec);
    }
    if (result.policy?.stopped || result.policy?.held) {
      output.log(result.policy.stopped ? "STOP: conformance error" : "HOLD: needs your decision before a read call");
      for (const finding of result.policy.declarations) output.log(finding.flag, finding.path, JSON.stringify(finding.value));
    }
  }
  return result.errors ? 1 : result.policy?.held ? 2 : 0;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  process.exitCode = await runCli(process.argv.slice(2));
}
