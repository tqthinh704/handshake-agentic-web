
# Handshake

Handshake checks what an Open Agentic Web site publishes before an agent calls it. The bakery demo, validator and keyless peer examples work without an account or model key. The publication checks target [Open Agentic Web MVP Profile 0.3, 18 November 2026](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md).

## For judges

1. Open the app and select **Check both suppliers**. QuickBulk Supply leaves out required instructions, so its quote call stops. Its card shows that finding before the payment and messaging declarations, with the paths and spec link below the verdict. Handshake calculates the advertised total from QuickBulk's public manifest and labels it **Advertised price, not verified**.
2. In NorthMill Flour's card, select **Approve quote request** to let the bakery's agent ask for a quote. For 25 kg it returns $45.00 USD, 80 kg in stock and Friday delivery. The receipt records the destination, the approval, the action and the supplier that was stopped before its action was called.
3. Select **Try the hold example (fictional demo)** to check QuickBulk with its instructions fixed. The card says **Needs your decision** and names the payment and messaging capabilities. Approve the quote read or skip the supplier.
4. Continue down the page to **Ask**, **Verify**, **Directory** and **Peer calls**. Try **Trail Planner** in Verify, save it to the directory and search for `trail`. In Peer calls, approve both read actions for Trail Planner. The receipt records Trail Planner delegating to Field Units and returning 8.04672 km.

A conformance error stops the call before approval is offered. A conforming supplier that declares payment or messaging beyond the price request goes on hold for the owner's decision. A conforming supplier with neither declaration gets the normal approval. In both approval paths, the runtime permits only the reviewed read action with the approved arguments. The policy checks declarations and published structure. Publisher identity and business behavior remain unverified.

## Run locally

Use Node.js 22.16 or later. From the checkout, run:

```sh
node serve.mjs
```

Open `http://127.0.0.1:8080/`. The development server serves the files with CORS headers and resolves the three older demos' bundled peer links on the local origin. The deployed app needs only static hosting.

1. In **Verify**, select **Field Units**, **Batch Kitchen**, or **Trail Planner**. Each should report 100/100. Select **Save to directory**.
2. In **Directory**, search for the demo you saved and export the saved sites as JSON.
3. In **Peer calls**, run Field Units and approve the read action. Five miles returns 8.04672 km. Batch Kitchen scales 250 g of flour from 4 servings to 10 and returns 625 g. Trail Planner totals two legs and delegates conversion to Field Units, with a review for each action.
4. Open any demo page and choose **Call Handshake validator**. The demo delegates its own published bundle to Handshake’s front agent and returns a cited report.
5. For a cross-origin call, run `node serve.mjs 8081` in a second terminal. Choose **Custom peer** and enter `http://127.0.0.1:8081/demo-sites/unit-converter/unit_converter` with `{"value":5,"from":"mi","to":"km"}` as the arguments. Approve the origin and then review the action.

## Supplier sites

Host either [NorthMill Flour](demo-sites/northmill-flour/) or [QuickBulk Supply](demo-sites/quickbulk-supply/) as its own static project root. Each folder has its own action bridge. Its `vercel.json` adds CORS headers to GET requests for the three public JSON files. Use HTTPS outside local development.

Set the hosted site bases or exact network URLs in [suppliers.mjs](suppliers.mjs). The shipped defaults use the bundled folders. Visitors can override either URL and edit the quantity in the demo. A failed connection or server error at the configured URL can use the bundled copy. The result shows the origin that served the checked files. A reached publication that fails the checks still stops the call. Replacement suppliers need a single network, or an exact network URL, with a deterministic read action that accepts `{ quantityKg }` and returns `{ quantityKg, totalCents, currency, stockKg, deliveryDay }` in the same format as the example.

## Ask Handshake

The chat below the bakery demo runs the published network in `handshake.network.json`. Ask about any agentic site by URL. The front agent `validator` can hand off to `inspector`, `directory` and `handshake`, and each answer shows the agents and read actions that ran.

- **No key:** a script on the page (`chat.mjs`) picks the same published agents and read actions. The badge reads "Scripted mode".
- **Your key:** enter it under the chat. The page sends each agent's published instructions and tools to the OpenAI-compatible endpoint named in the key notice and runs the tool calls in your browser. The key goes only to that endpoint.

The challenge also provides its own checker. Run `node conformance/check_site.mjs <site-url>` from a checkout of the [official challenge repository](https://github.com/cognizant-ai-labs/agentic-web).

## Command line and CI

```sh
node cli.mjs demo-sites/northmill-flour --policy strict
node cli.mjs demo-sites/quickbulk-supply --json --policy strict
node cli.mjs demo-sites/quickbulk-hold --policy strict
node cli.mjs https://tqthinh704.github.io/handshake-agentic-web/
```

The CLI and GitHub Action use exit code 1 for a validation or load error. With strict policy, they use 2 for a hold when a conforming publication declares payment or messaging beyond a read request. The CLI returns 0 for a successful check and 64 for invalid arguments. It prints structural findings with JSON pointers and MVP sections and lists the flagged declarations in strict mode. A local check reads files under the supplied folder. A live check uses credential-free GETs. Use the browser to check cross-origin access and calls.

After checking out your repository in a workflow, call the composite action at your chosen Handshake revision.

```yaml
- uses: tqthinh704/handshake-agentic-web@YOUR_HANDSHAKE_REF
  with:
    site: ./demo-sites/northmill-flour
    policy: strict
```

## Public survey

Run `node tools/survey.mjs <sites.json>` with a JSON array of HTTPS site URLs to refresh the Markdown and JSON totals. The survey checks up to eight hosts concurrently and spaces requests to each host by at least one second. Add `--raw` to save per-site results locally in the ignored `tools/survey.raw.json` file. [Markdown report](docs/survey.md) · [JSON report](docs/survey.json) · [Official directory](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/agentic_websites.md)

Run `node tools/compare.mjs <results.csv> <sites-folder>` to compare Handshake with the official files-only results offline. The folder must contain the saved `row-NNNN.files.json` responses.

## Validate a publication

Use a site URL, exact named network URL, or direct JSON artifact URL. The loader reads `agent-manifest.json`, any published `links.json` and the declared definitions. If a host blocks CORS, paste a resolved network JSON for a partial check. An optional site base lets you save a valid pasted bundle with its pasted provenance. For manifest and reference checks without network access, paste this structure with your site’s files as values.

```json
{
  "manifest": { "networks": [] },
  "definitions": { "your_network_name": {} },
  "links": { "version": 1, "networks": {} }
}
```

Findings include a severity, JSON pointer, and link to the relevant MVP section. The score starts at 100 and deducts 15 points per error and 3 per warning, with a floor of zero. A definition-only check has an 85-point ceiling. Inspector flags are heuristic signals about declared payment, messaging, broad tool use, ownership/contact and rate limits. The structural score covers the supplied or fetched artifacts. Publisher identity, real-world behavior and other origins’ CORS access remain unverified.

The directory stores up to 100 reports per browser origin. Export contains the saved capability descriptions, signals, source URLs and timestamps. Remove entries with **Remove**.

## Optional model

In **Model settings**, enter a browser-CORS-enabled OpenAI-compatible base URL such as `https://api.openai.com/v1`, the model ID, and the provider key. For Local Ollama, use `http://127.0.0.1:11434/v1` and the installed model’s exact ID. Set `OLLAMA_ORIGINS` to allow the Handshake origin and restart Ollama. Ollama may load a model with a 4,096-token context by default, which is too short for long partner answers. Start it with `OLLAMA_CONTEXT_LENGTH=16384` if your computer has the memory. Browser local-network rules may also require permission. If a public page cannot reach loopback, run Handshake locally. [Ollama configuration](https://docs.ollama.com/faq)

**Ask model** sends the query and brief capability summaries to the chosen provider. For a model-driven peer, the caller’s selected router also processes the peer’s instructions and invocation arguments. Choose a tool-capable model for peer tool calls. The key lives in tab-scoped `sessionStorage` and is attached only to the selected provider’s authorization header. **Clear** removes the saved settings.

## Call Handshake’s validator from another agentic site

Use the exact network URL `https://tqthinh704.github.io/handshake-agentic-web/handshake`. In your manifest, use an open peer policy or add `https://tqthinh704.github.io` to `allowed_peers` under a closed policy. Declare `handshake_validator` in your agent’s `tools` list and bind it in your `links.json`, replacing `my_network` with your network name.

```json
{
  "version": 1,
  "networks": {
    "my_network": {
      "handshake_validator": "https://tqthinh704.github.io/handshake-agentic-web/handshake"
    }
  }
}
```

Resolve the link and send `{ request: JSON.stringify(publication) }` to the `validator` front agent. For a complete structural check, supply `publication` as `{ manifest, definitions, links }`, with resolved definitions keyed by network name. A resolved network alone gets a partial report. The serialized request limit is 512 KiB.

The caller loads Handshake’s public artifacts using credential-free CORS requests and runs the graph in its own browser. The public read action `website_validate_network` uses the `nsdeploy-actions-v1` iframe bridge. Allow the Handshake origin in your page’s `connect-src` and `frame-src` directives if you set a content security policy. Ask the visitor to approve cross-origin contact and review the read action. The bridge returns a `report` with the score and cited findings, plus an `inspection` with published capabilities and trust signals. Live URL checks and the directory are first-party actions.

In a caller using the bundled runtime, the call looks like this. Here `callerBundle` is your loaded publication and `ctx` is the browser operation configured for consent and action review.

```js
import { callNetworkPeer } from "./runtime.mjs";

const binding = callerBundle.links.networks.my_network.handshake_validator;
const target = new URL(binding, callerBundle.base).href;
const publication = { manifest: callerBundle.manifest, definitions: callerBundle.definitions, links: callerBundle.links };
const { report, inspection } = await callNetworkPeer(
  callerBundle, target, { request: JSON.stringify(publication) }, ctx
);
```

The shared demo script shows a working call, including the review dialog. The spec notes describe the keyless extensions and the scope of the validator. [Demo source](demo-sites/demo.mjs) · [Spec notes](SPEC_NOTES.md)

## Deploy on GitHub Pages

With a Pages workflow, upload the repository root (`.`) as the Pages artifact root. For branch publishing, publish from the root of the branch. Keep `.nojekyll` and the relative directory layout. In **Settings → Pages**, select the corresponding source and use HTTPS. [GitHub Pages publishing configuration](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

On the public URL, run the bakery demo and all three peer examples. Check that the manifest, definitions and link files return an applicable `Access-Control-Allow-Origin` header when fetched from another browser origin. Confirm that the host allows callers to frame the public read-action bridge. Field Units, Batch Kitchen and Trail Planner need the shared runtime files and updated links and peer policies if hosted separately.

## Tests

Run `node --test` from this directory. Where child-process creation is blocked, use `node --test --experimental-test-isolation=none`. The suite covers the bakery suppliers, approval and origin fallback, strict policy and CLI codes, valid and invalid fixtures, the keyless multi-hop call, budgets, ranking and provider request scoping.

[MIT License](LICENSE)
