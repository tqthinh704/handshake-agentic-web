
import { $, browserOperation, element } from "./ui.mjs";
import { localActions, validationInput } from "./actions.mjs";
import { inspect, loadPeer, loadPublication } from "./publication.mjs";
import { callNetworkPeer, modelDirectory, runNetwork } from "./runtime.mjs";
import { entryUrl, object, parsePasted, publicUrl, SPEC, sections, validateBundle } from "./validator.mjs";
import { providerUrl } from "./transport.mjs";

const base = new URL("./", location.href);
const address = new URL("handshake", base).href;
const STORAGE = "handshake.directory.v1";
const SETTINGS = "handshake.provider.v1";
const examples = {
  unit: { folder: "demo-sites/unit-converter/", name: "unit_converter", args: { value: 5, from: "mi", to: "km" } },
  recipe: { folder: "demo-sites/recipe-scaler/", name: "recipe_scaler", args: { ingredient: "flour (g)", amount: 250, originalServings: 4, targetServings: 10 } },
  trail: { folder: "demo-sites/trail-planner/", name: "trail_planner", args: { outboundMiles: 2, returnMiles: 3 } }
};

function readStorage(access, key, fallback) {
  try { return JSON.parse(access().getItem(key)) ?? fallback; } catch { return fallback; }
}
const saved = readStorage(() => localStorage, STORAGE, []);
let records = Array.isArray(saved) ? saved.filter(item => object(item) && typeof item.id === "string" && Array.isArray(item.networks)) : [];
const defaultSettings = { kind: "openai", base: "https://api.openai.com/v1", model: "", key: "" };
let settings = { ...defaultSettings, ...readStorage(() => sessionStorage, SETTINGS, {}) };
let ownBundle;
let running = false;

function status(id, value, error = false) {
  const node = $(id);
  node.textContent = value;
  node.classList.toggle("error", error);
}

async function work(id, busyText, task, trace) {
  if (running) { status(id, "Another operation is in progress."); return; }
  running = true;
  status(id, busyText);
  const ctx = browserOperation(base, { ...settings }, trace);
  try {
    await task(ctx);
  } catch (error) {
    status(id, error.message || "The operation failed.", true);
    if (id === "peer-status") $("peer-badge").textContent = "Call failed";
  } finally {
    for (const release of ctx.cleanup.splice(0).reverse()) release();
    running = false;
  }
}

async function getLocal(ctx) {
  ownBundle ??= await loadPeer(address, ctx);
  return ownBundle;
}

function setMode(paste) {
  $("url-form").hidden = paste;
  $("paste-form").hidden = !paste;
  $("mode-url").setAttribute("aria-pressed", String(!paste));
  $("mode-paste").setAttribute("aria-pressed", String(paste));
}

$("mode-url").onclick = () => setMode(false);
$("mode-paste").onclick = () => setMode(true);

function renderReport(bundle, report, inspection) {
  $("report-empty").hidden = true;
  const area = $("report-content");
  area.hidden = false;
  area.replaceChildren();
  $("report-badge").textContent = report.errors ? "Issues found" : report.complete ? "Checks passed" : "Partial check";
  const score = element("div", undefined, "score");
  score.append(element("strong", report.score + "/100"), element("span", report.errors + " errors · " + report.warnings + " warnings"));
  const evidence = report.source === "live" ? "Fetched in your browser. Structural score only." : "Pasted data. Structural checks only.";
  area.append(score, element("p", evidence + " Publisher identity and behavior remain unverified.", "help"));
  if (report.issues.length) {
    const list = element("ul", undefined, "findings");
    for (const issue of report.issues.slice(0, 80)) {
      const item = element("li");
      const link = element("a", "MVP §" + issue.section);
      link.href = SPEC + "#" + sections[issue.section];
      item.append(element("strong", issue.severity === "error" ? "Error" : "Warning"), " ", element("code", issue.path), " · " + issue.message + " ", link);
      list.append(item);
    }
    area.append(list);
    if (report.issues.length > 80) area.append(element("p", "Showing the first 80 findings.", "help"));
  }
  const details = element("details");
  details.open = true;
  details.append(element("summary", "Published capabilities"));
  for (const info of inspection.networks.slice(0, 12)) {
    details.append(element("p", info.description || info.name));
    const agents = element("ul", undefined, "agent-list");
    for (const agent of info.agents.slice(0, 30)) {
      const item = element("li");
      item.append(element("strong", agent.name + (agent.front ? " · front agent" : "")), element("small", agent.description));
      if (agent.tools.length) item.append(element("small", "Tools: " + agent.tools.join(", ")));
      agents.append(item);
    }
    details.append(agents);
  }
  area.append(details);
  const risks = element("details");
  risks.open = Boolean(inspection.risks.length);
  risks.append(element("summary", "Trust signals · " + inspection.risks.length));
  if (inspection.risks.length) {
    const flags = element("ul", undefined, "agent-list");
    for (const item of inspection.risks) flags.append(element("li", item.flag + " — " + item.evidence));
    risks.append(flags);
  } else risks.append(element("p", "No flagged declarations in this report.", "help"));
  area.append(risks);
  if (bundle?.base && report.complete && inspection.networks.length) {
    const save = element("button", "Save to directory");
    save.type = "button";
    save.onclick = () => {
      if (save.getAttribute("aria-disabled") === "true") return;
      const id = bundle.selected ? entryUrl(bundle.base, { name: bundle.selected }) : bundle.base;
      const updated = [{ id, label: inspection.label, networks: inspection.networks, risks: inspection.risks, score: report.score, source: report.source, checkedAt: new Date().toISOString() },
        ...records.filter(record => record.id !== id)].slice(0, 100);
      if (persist(updated, "scan-status")) {
        save.setAttribute("aria-disabled", "true");
        save.textContent = "Saved to directory";
        status("scan-status", inspection.label + " saved to directory.");
      }
    };
    area.append(save);
  }
}

function verificationStatus(report) {
  status("scan-status", `Score ${report.score} out of 100. Errors: ${report.errors}. Warnings: ${report.warnings}.`);
}

function check(value, live, pastedBase = "") {
  return work("scan-status", "Checking publication…", async ctx => {
    const localBundle = await getLocal(ctx);
    let bundle;
    const provide = async (target, context) => bundle ??= await loadPublication(target, context);
    const actions = localActions(() => records, provide);
    actions.validate_publication = {
      inputSchema: validationInput,
      execute: async ({ request }, context) => validateBundle(await provide(request, context))
    };
    if (live) {
      const report = await runNetwork(localBundle, "handshake", { request: value }, ctx, { local: actions, action: "website_validate_publication" });
      const inspection = await runNetwork(localBundle, "handshake", { target: value }, ctx, { local: actions, route: "inspector" });
      renderReport(bundle, report, inspection);
      verificationStatus(report);
    } else {
      if (pastedBase) {
        const url = publicUrl(pastedBase);
        url.search = "";
        url.hash = "";
        bundle = { ...parsePasted(value), base: url.href.replace(/\/?$/u, "/") };
        actions.validate_network = {
          inputSchema: validationInput,
          execute: () => ({ report: validateBundle(bundle), inspection: inspect(bundle) })
        };
      }
      const { report, inspection } = await runNetwork(localBundle, "handshake", { request: value }, ctx, { local: actions });
      renderReport(bundle, report, inspection);
      verificationStatus(report);
    }
  });
}

$("url-form").onsubmit = event => { event.preventDefault(); check($("site-url").value.trim(), true); };
$("paste-form").onsubmit = event => { event.preventDefault(); check($("input-json").value, false, $("paste-base").value.trim()); };
for (const button of document.querySelectorAll("[data-scan]")) button.onclick = () => {
  setMode(false);
  const url = new URL(examples[button.dataset.scan].folder, base).href;
  $("site-url").value = url;
  check(url, true);
};

function persist(updated, statusId = "directory-status") {
  try { localStorage.setItem(STORAGE, JSON.stringify(updated)); }
  catch { status(statusId, "This browser could not save the directory.", true); return false; }
  records = updated;
  $("search").value = "";
  renderDirectory(records);
  return true;
}

function renderDirectory(items) {
  $("record-count").textContent = records.length + " saved";
  const output = $("directory-results");
  output.replaceChildren();
  if (!items.length) {
    output.append(element("p", records.length ? "No saved sites match this query." : "Your directory is empty. Verify a site above and save it here.", "help"));
    return;
  }
  for (const record of items) {
    const card = element("article", undefined, "record");
    const header = element("div", undefined, "report-header");
    header.append(element("h3", record.label), element("span", record.score + "/100", "badge"));
    card.append(header);
    if (record.source === "pasted") card.append(element("p", "Pasted publication · hosting unverified", "help"));
    for (const net of record.networks) {
      card.append(element("p", net.description || net.name));
      if (net.address) {
        const prepare = element("button", "Use in peer lab", "chip");
        prepare.type = "button";
        prepare.setAttribute("aria-label", "Use in peer lab: " + record.label + ", " + net.name);
        prepare.onclick = () => { choosePeer("custom", net.address); $("peer-url").focus(); };
        card.append(prepare, " ");
      }
    }
    const remove = element("button", "Remove", "chip");
    remove.type = "button";
    remove.setAttribute("aria-label", "Remove " + record.label);
    remove.onclick = () => {
      if (persist(records.filter(item => item.id !== record.id))) {
        $("search").focus();
        status("directory-status", record.label + " removed from the directory.");
      }
    };
    card.append(remove);
    output.append(card);
  }
}

$("search-form").onsubmit = event => {
  event.preventDefault();
  const query = $("search").value.trim();
  if (!query) { renderDirectory(records); status("directory-status", ""); return; }
  work("directory-status", "Searching…", async ctx => {
    const localBundle = await getLocal(ctx);
    const result = await runNetwork(localBundle, "handshake", { query }, ctx, { local: localActions(() => records), route: "directory" });
    renderDirectory(result);
    status("directory-status", result.length + " matching sites.");
  });
};

$("ask-model").onclick = () => {
  const query = $("search").value.trim();
  if (!query) { status("directory-status", "Enter a capability to search for.", true); $("search").focus(); return; }
  work("directory-status", "Asking the selected model…", async ctx => {
    const result = await modelDirectory(records, query, ctx);
    renderDirectory(result);
    status("directory-status", result.length + " matches from " + new URL(providerUrl(ctx.settings)).origin + ".");
  });
};

$("export").onclick = () => {
  const url = URL.createObjectURL(new Blob([JSON.stringify({ version: 1, sites: records }, null, 2)], { type: "application/json" }));
  const link = element("a");
  link.href = url;
  link.download = "handshake-directory.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  status("directory-status", "Directory exported.");
};

function choosePeer(key, custom = "") {
  const item = examples[key];
  $("peer-url").value = item ? new URL(item.folder + item.name, base).href : custom;
  $("peer-args").value = JSON.stringify(item?.args ?? { request: "" }, null, 2);
  for (const button of document.querySelectorAll("[data-peer]")) button.setAttribute("aria-pressed", String(button.dataset.peer === key));
}

for (const button of document.querySelectorAll("[data-peer]")) button.onclick = () => choosePeer(button.dataset.peer);
$("peer-form").onsubmit = event => {
  event.preventDefault();
  const target = $("peer-url").value.trim();
  const raw = $("peer-args").value;
  work("peer-status", "Running peer…", async ctx => {
    $("peer-trace").replaceChildren();
    $("peer-details").hidden = true;
    $("peer-details").open = true;
    $("peer-badge").textContent = "Running";
    $("peer-output").textContent = "";
    if (raw.length > 524288) throw new Error("Invocation arguments exceed 512 KiB.");
    let args;
    try { args = JSON.parse(raw); } catch { throw new Error("Invocation arguments must be valid JSON."); }
    if (!object(args)) throw new Error("Invocation arguments must be a JSON object.");
    const bundle = await getLocal(ctx);
    const invoke = (peer, args, context) => callNetworkPeer(bundle, peer, args, context, [bundle.base + "::handshake"]);
    const result = await runNetwork(bundle, "handshake", { target, arguments: args }, ctx,
      { local: localActions(() => records, null, invoke), route: "handshake" });
    $("peer-output").textContent = typeof result === "string" ? result : JSON.stringify(result, null, 2);
    $("peer-badge").textContent = "Result returned";
    status("peer-status", "Peer execution complete. The result is in the call receipt.");
  }, (step, detail) => {
    $("peer-details").hidden = false;
    $("peer-trace").append(element("li", step + " · " + detail));
  });
};

function renderSettings() {
  $("provider-kind").value = settings.kind;
  $("provider-base").value = settings.base;
  $("model").value = settings.model;
  $("key").value = settings.key;
  $("key-field").hidden = settings.kind === "ollama";
}
$("open-settings").onclick = () => { renderSettings(); status("settings-status", ""); $("settings").showModal(); };
$("close-settings").onclick = () => $("settings").close();
$("provider-kind").onchange = () => {
  const local = $("provider-kind").value === "ollama";
  $("provider-base").value = local ? "http://127.0.0.1:11434/v1" : defaultSettings.base;
  $("key").value = "";
  $("key-field").hidden = local;
};
$("provider-base").oninput = () => { $("key").value = ""; };
$("settings-form").onsubmit = event => {
  event.preventDefault();
  const kind = $("provider-kind").value;
  const profile = { kind, base: $("provider-base").value.trim(), model: $("model").value.trim(), key: kind === "openai" ? $("key").value.trim() : "" };
  try {
    providerUrl(profile);
    if (!profile.model || (kind === "openai" && !profile.key)) throw new Error("Enter a model ID and any required provider key.");
    sessionStorage.setItem(SETTINGS, JSON.stringify(profile));
    settings = profile;
    status("settings-status", "Saved for this tab.");
  } catch (error) { status("settings-status", error.message, true); }
};
$("clear-settings").onclick = () => {
  try { sessionStorage.removeItem(SETTINGS); }
  catch (error) { status("settings-status", error.message, true); return; }
  settings = { ...defaultSettings };
  renderSettings();
  status("settings-status", "Provider settings cleared.");
};

choosePeer("unit");
renderDirectory(records);
