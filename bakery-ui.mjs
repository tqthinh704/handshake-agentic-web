import { runBakery } from "./bakery.mjs";
import { holdSupplier, suppliers } from "./suppliers.mjs";
import { $, element } from "./ui.mjs";
import { SPEC, sections } from "./validator.mjs";

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

function priceText({ totalCents, quantityKg }) {
  return dollars.format(totalCents / 100) + " USD for " + quantityKg + " kg";
}

function capabilityWarning({ declarations }, lead) {
  const capabilities = [];
  if (declarations.some(({ flag }) => flag === "Payment")) capabilities.push("charge payments");
  if (declarations.some(({ flag }) => flag === "Messaging")) capabilities.push("send messages");
  return capabilities.length ? lead + capabilities.join(" and ") + ", which a price request does not need." : "";
}

function stopReason({ findings }) {
  return findings.some(({ code }) => code === "agent-instructions")
    ? "It leaves out instructions the spec requires."
    : "Its published files failed the required checks.";
}

function supplierCard(supplier, check) {
  const card = element("article", undefined, "panel bakery-card");
  card.append(element("h3", check.inspection?.label ?? supplier.name));
  if (check.error) {
    card.append(element("p", "No call. The published files could not be checked.", "bakery-stop"),
      element("p", check.error, "help"));
    return card;
  }
  const { publication, policy, report, compatible, fallbackUsed } = check;
  const source = element("a", new URL(publication.base).origin);
  source.href = supplier === holdSupplier ? new URL("agent-manifest.json", publication.base).href : publication.base;
  const sourceLine = element("p", fallbackUsed ? "Bundled copy at " : "Files read from ", "help");
  sourceLine.append(source);
  if (fallbackUsed) sourceLine.append(". Could not reach " + check.requested + ".");
  const summary = policy.stopped ? ["Stopped before the call. " + stopReason(policy), "bakery-stop"] :
    !compatible ? ["No compatible quote action", "bakery-stop"] :
    policy.held ? ["Needs your decision", "bakery-hold"] : ["Ready for your approval", "bakery-pass"];
  card.append(element("p", ...summary));
  const warning = capabilityWarning(policy, policy.stopped ? "It can also " : "This site's agent can also ");
  if (warning) card.append(element("p", warning, "help"));
  if (check.advertisedPrice) {
    const offer = element("p", undefined, "bakery-offer");
    offer.append(element("span", "Advertised price, not verified"), element("strong", priceText(check.advertisedPrice)));
    card.append(offer);
  }
  if (policy.stopped || policy.held) {
    const findings = element("ul", undefined, "findings");
    for (const finding of policy.findings) {
      const message = finding.code === "agent-instructions" ? "The site leaves out instructions that tell its agent what to do." : finding.message;
      const item = element("li", message + " ");
      const link = element("a", "Spec §" + finding.section);
      link.href = SPEC + "#" + sections[finding.section];
      item.append(element("code", finding.path), " · ", link);
      findings.append(item);
    }
    for (const declaration of policy.declarations) {
      const item = element("li", declaration.flag === "Payment" ? "Declares it can charge payments: " : "Declares it can send messages: ");
      item.append(element("code", declaration.value), " at ", element("code", declaration.path));
      findings.append(item);
    }
    card.append(findings);
  }
  if (!policy.stopped && !compatible) {
    card.append(element("p", "Use a site with one published network and a direct, deterministic read action.", "help"));
  }
  sourceLine.append(" · " + report.score + "/100 for the published files");
  card.append(sourceLine);
  return card;
}

function quoteResult(result) {
  const area = element("div", undefined, "bakery-quote");
  if (result.declined || result.error) {
    area.append(element("p", result.declined ? "You declined the quote request." : "No quote returned. " + result.error));
    return area;
  }
  const { quote, receipt } = result;
  area.append(element("h4", receipt.supplier + " quote"),
    element("p", priceText(quote), "bakery-total"),
    element("p", quote.stockKg + " kg in stock · Delivery " + quote.deliveryDay));
  if (quote.quantityKg > quote.stockKg) area.append(element("p", "The reported stock is short of your request.", "bakery-stop"));
  area.append(element("p", "Price and stock are as reported by the supplier.", "help"));
  const details = element("details");
  details.open = true;
  const destination = element("a", receipt.destination);
  destination.href = receipt.destination;
  const location = element("p", "Called ");
  location.append(destination);
  const trace = element("ol", undefined, "trace");
  for (const step of receipt.trace) trace.append(element("li", step.step + " · " + step.detail));
  details.append(element("summary", "Call receipt"),
    element("p", receipt.caller + " requested a quote for " + receipt.quantityKg + " kg."),
    location, element("p", "Published files scored " + receipt.score + "/100. Quote received " +
      new Date(receipt.receivedAt).toLocaleString(), "help"));
  if (receipt.policy.held) {
    details.append(element("p", "You approved only the read action after reviewing the extra capabilities. " +
      capabilityWarning(receipt.policy, "This site's agent can also ")));
  }
  for (const { label, policy } of receipt.stoppedSuppliers) {
    details.append(element("p", label + " was stopped before the call. " + stopReason(policy), "bakery-stop"));
    const warning = capabilityWarning(policy, "It can also ");
    if (warning) details.append(element("p", warning, "help"));
  }
  details.append(trace);
  area.append(details);
  return area;
}

function focusResult(target, block = "nearest") {
  target.tabIndex = -1;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block, behavior: "auto" });
}

let cancelWaiting;

export const quoteIsWaiting = () => Boolean(cancelWaiting);

/** Ends a quote request that is waiting for the owner, so another operation can start. */
export function releaseWaitingQuote() {
  if (!cancelWaiting) return false;
  cancelWaiting();
  return true;
}

function confirmQuote(card, { origin, quantityKg, action }, signal) {
  signal.throwIfAborted();
  const area = element("div", undefined, "bakery-consent");
  const controls = element("div", undefined, "buttons");
  const approve = element("button", "Approve quote request");
  const decline = element("button", "Skip this supplier", "secondary");
  approve.type = decline.type = "button";
  controls.append(approve, decline);
  area.append(element("p", "Your agent will send " + quantityKg + " kg to " + origin + ". Approval covers only the read action " +
    action + "."), controls);
  card.append(area);
  return new Promise((resolve, reject) => {
    const abort = () => finish(false);
    function close() {
      cancelWaiting = undefined;
      signal.removeEventListener("abort", abort);
      area.remove();
    }
    function finish(approved) {
      close();
      resolve(approved);
    }
    cancelWaiting = () => {
      close();
      const verdict = card.querySelector(".bakery-pass, .bakery-hold");
      if (verdict) verdict.textContent = "Not called";
      reject(new Error("Quote request closed without a call. You started something else."));
    };
    approve.onclick = () => finish(true);
    decline.onclick = abort;
    signal.addEventListener("abort", abort, { once: true });
  });
}

export function mountBakery(base, work, status) {
  const form = $("bakery-form");
  const quantity = $("bakery-quantity");
  const start = $("bakery-start");
  const tryHold = $("bakery-try-hold");
  const checks = $("bakery-checks");
  const results = $("bakery-results");
  const resultsTitle = $("bakery-results-title");
  const urls = suppliers.map((supplier, i) => {
    const input = element("input");
    input.type = "url";
    input.maxLength = 2048;
    input.id = "bakery-supplier-" + i;
    input.placeholder = supplier.url || new URL(supplier.fallback, base).href;
    const label = element("label", supplier.name + " website");
    label.htmlFor = input.id;
    $("bakery-urls").append(label, input);
    return input;
  });
  quantity.oninput = () => {
    if (quantity.validity.valid) $("bakery-heading-quantity").textContent = quantity.valueAsNumber + " kg";
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (start.hasAttribute("aria-disabled") && !cancelWaiting) return;
    const demo = event.submitter === tryHold;
    const selected = demo ? [holdSupplier] : suppliers.map((supplier, i) => ({ ...supplier, url: urls[i].value.trim() || supplier.url }));
    const quantityKg = quantity.valueAsNumber;
    work("bakery-status", demo ? "Checking the fictional hold example…" : "Checking what both suppliers publish…", async ctx => {
      checks.replaceChildren();
      results.hidden = true;
      start.setAttribute("aria-disabled", "true");
      tryHold.setAttribute("aria-disabled", "true");
      for (const input of [quantity, ...urls]) input.disabled = true;
      let stopped = 0;
      let returned = 0;
      let lastResult;
      const cards = new Map();
      try {
        await runBakery({
          suppliers: selected, base, quantityKg, ctx,
          onCheck(supplier, check) {
            if (check.policy?.stopped) stopped++;
            const card = supplierCard(supplier, check);
            cards.set(supplier, card);
            checks.append(card);
          },
          onChecksComplete() {
            status("bakery-status", stopped ? stopped + " " + (stopped === 1 ? "supplier call stopped." : "supplier calls stopped.") : "");
            results.hidden = false;
            focusResult(resultsTitle, "start");
          },
          confirmQuote(request, supplier) {
            const card = cards.get(supplier);
            const decision = confirmQuote(card, request, ctx.signal);
            if (lastResult) focusResult(card.querySelector("h3"));
            return decision;
          },
          onQuote(supplier, result) {
            if (result.quote) returned++;
            const outcome = quoteResult(result);
            const verdict = cards.get(supplier).querySelector(".bakery-pass, .bakery-hold");
            if (verdict) {
              verdict.className = "bakery-pass";
              verdict.textContent = result.quote ? "Quote received" : result.declined ? "Skipped" : "No quote returned";
            }
            cards.get(supplier).append(outcome);
            lastResult = outcome.firstElementChild;
          }
        });
        ctx.signal.throwIfAborted();
        const summary = returned === 1 ? "One quote received. See the call receipt in the supplier card." :
          returned > 1 ? returned + " quotes received. See the call receipts in the supplier cards." : "No quotes received.";
        status("bakery-status", summary);
      } finally {
        start.removeAttribute("aria-disabled");
        tryHold.removeAttribute("aria-disabled");
        for (const input of [quantity, ...urls]) input.disabled = false;
        if (lastResult && document.activeElement === document.body) focusResult(lastResult);
      }
    });
  };
}
