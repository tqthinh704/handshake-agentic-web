import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { checkSite } from "../cli.mjs";
import { publicUrl } from "../validator.mjs";

export function parseCsv(input) {
  const rows = [];
  let row = [];
  let value = "";
  let quoted = false;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (char === '"') {
      if (quoted && input[i + 1] === '"') {
        value += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && (char === "," || char === "\r" || char === "\n")) {
      row.push(value);
      value = "";
      if (char !== ",") {
        rows.push(row);
        row = [];
        if (char === "\r" && input[i + 1] === "\n") i++;
      }
    } else value += char;
  }
  if (quoted) throw new Error("Unclosed quoted field in results CSV.");
  if (row.length || value) rows.push([...row, value]);
  const headers = rows.shift() ?? [];
  if (headers.length) headers[0] = headers[0].replace(/^\uFEFF/u, "");
  if (!["row", "url", "result", "failed_checks"].every(key => headers.includes(key))) {
    throw new Error("Expected row, url, result and failed_checks columns in the results CSV.");
  }
  return rows.filter(fields => fields.some(Boolean)).map(fields => {
    if (fields.length !== headers.length) throw new Error("Unexpected field count in results CSV.");
    return Object.fromEntries(headers.map((key, i) => [key, fields[i]]));
  });
}

function savedFetch(files) {
  if (!Array.isArray(files)) throw new Error("Expected an array of saved responses.");
  const responses = new Map(files.map(file => [new URL(file.requested).href, file]));
  return async (address, options) => {
    if (options.method !== "GET") throw new Error("Comparison only replays saved GET responses.");
    const file = responses.get(new URL(address).href);
    if (!file) return new Response(null, { status: 404 });
    if (file.status == null || file.redirects?.length) throw new TypeError("The saved request did not return a direct response.");
    const body = [204, 205, 304].includes(file.status) ? null : file.text ?? null;
    return new Response(body, { status: file.status, headers: { "Content-Type": file.content_type ?? "" } });
  };
}

export async function compare(csvPath, sitesFolder) {
  const rows = parseCsv(await readFile(csvPath, "utf8"));
  const totals = Object.fromEntries(["PASS", "FAIL", "REVIEW"].map(result => [result, { clear: 0, errors: 0 }]));
  const disagreements = [];
  for (const row of rows) {
    if (!/^[1-9]\d*$/u.test(row.row) || !Object.hasOwn(totals, row.result)) throw new Error("Invalid row or result in results CSV.");
    const filename = "row-" + row.row.padStart(4, "0") + ".files.json";
    const files = JSON.parse(await readFile(join(sitesFolder, filename), "utf8"));
    const report = await checkSite(publicUrl(row.url).href, { fetcher: savedFetch(files) });
    const errors = report.errors > 0;
    totals[row.result][errors ? "errors" : "clear"]++;
    if ((row.result === "PASS" && errors) || (row.result === "FAIL" && !errors)) disagreements.push({ row, report });
  }
  return { totals, disagreements };
}

async function run(args) {
  if (args.length !== 2) throw new Error("Usage: node tools/compare.mjs <results.csv> <sites-folder>");
  const { totals, disagreements } = await compare(...args);
  console.log("Official | Handshake no errors | Handshake errors");
  for (const [result, counts] of Object.entries(totals)) console.log(`${result} | ${counts.clear} | ${counts.errors}`);
  console.log(`Disagreements: ${disagreements.length} (official REVIEW is undecided)`);
  for (const { row, report } of disagreements) {
    console.log(`Row ${row.row} ${row.url} | official ${row.result} ${row.failed_checks} | Handshake ${report.errors} errors`);
    if (row.first_problem) console.log("  Official", row.first_problem);
    for (const issue of report.issues.filter(item => item.severity === "error")) console.log("  Handshake", issue.code, issue.path, issue.message);
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try { await run(process.argv.slice(2)); }
  catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
