
import { operation } from "./runtime.mjs";
import { providerUrl } from "./transport.mjs";

export const $ = id => document.getElementById(id);
export function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function providerNotice(settings) {
  let destination;
  try { destination = providerUrl(settings); }
  catch { return "Enter a valid provider base URL to see the request destination."; }
  return settings.kind === "ollama"
    ? "Model requests go to " + destination + " without a key."
    : "The key stays in this tab and is sent only to " + destination + ".";
}

export function ask(dialog, { title, message, args, label }) {
  dialog.querySelector("h2").textContent = title;
  dialog.querySelector("p").textContent = message;
  const preview = dialog.querySelector("pre");
  preview.hidden = args === undefined;
  preview.textContent = args === undefined ? "" : JSON.stringify(args, null, 2);
  dialog.querySelector('[value="approve"]').textContent = label;
  dialog.returnValue = "decline";
  dialog.showModal();
  return new Promise(resolve => dialog.addEventListener("close", () => resolve(dialog.returnValue === "approve"), { once: true }));
}

export function browserOperation(base, settings, trace, approval = $("approval"), timeout = 90000) {
  const trustedBridges = new Set(["bridge/action-bridge.html", "demo-sites/unit-converter/bridge/action-bridge.html",
    "demo-sites/recipe-scaler/bridge/action-bridge.html", "demo-sites/trail-planner/bridge/action-bridge.html",
    "demo-sites/northmill-flour/bridge/action-bridge.html", "demo-sites/quickbulk-supply/bridge/action-bridge.html"]
    .map(path => new URL(path, base).href));
  const ctx = operation({
    timeout,
    origin: location.origin, settings, trustedBridges, trace,
    consent: (origin, purpose, url) => ask(approval, {
      title: "Approve contact", message: purpose + " at " + origin + ". This allows public file and bridge contacts to this origin for this operation.",
      args: { destination: url }, label: "Allow for this operation"
    }),
    review: (origin, action, args) => ask(approval, {
      title: "Review the read action", message: action + " at " + origin + " will receive these arguments.",
      args, label: "Run read action"
    })
  });
  ctx.signal.addEventListener("abort", () => { if (approval.open) approval.close("decline"); }, { once: true });
  return ctx;
}
