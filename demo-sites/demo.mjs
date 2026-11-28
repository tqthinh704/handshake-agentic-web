
import { sharedActions } from "../actions.mjs";
import { loadPeer } from "../publication.mjs";
import { callNetworkPeer, runNetwork } from "../runtime.mjs";
import { $, browserOperation } from "../ui.mjs";

const base = new URL("./", location.href);
const root = new URL("../../", base);
const name = document.documentElement.dataset.network;
let busy = false;
const dialog = document.createElement("dialog");
dialog.setAttribute("aria-labelledby", "demo-approval-title");
dialog.setAttribute("aria-describedby", "demo-approval-text");
dialog.innerHTML = '<h2 id="demo-approval-title" tabindex="-1" autofocus>Approve contact</h2><p id="demo-approval-text"></p><pre tabindex="0" role="region" aria-label="Arguments to review" hidden></pre><form method="dialog" class="buttons"><button class="secondary" value="decline">Decline</button><button value="approve">Approve</button></form>';
document.body.append(dialog);

async function run(inbound) {
  if (busy) return;
  busy = true;
  $("demo-result").textContent = "Running…";
  const ctx = browserOperation(root, null, undefined, dialog);
  try {
    const bundle = await loadPeer(new URL(name, base).href, ctx);
    let result;
    if (inbound) {
      const request = JSON.stringify({ manifest: bundle.manifest, definitions: bundle.definitions, links: bundle.links });
      const peer = new URL(bundle.links.networks[name].handshake_validator, base).href;
      result = await callNetworkPeer(bundle, peer, { request }, ctx, [bundle.base + "::" + name]);
    } else result = await runNetwork(bundle, name, JSON.parse($("args").value), ctx, { local: sharedActions });
    $("demo-result").textContent = JSON.stringify(result, null, 2);
  } catch (error) { $("demo-result").textContent = error.message; }
  finally { busy = false; }
}
$("demo-form").onsubmit = event => { event.preventDefault(); run(false); };
$("verify-demo").onclick = () => run(true);
