
# Handshake

Handshake helps people and agents inspect an Open Agentic Web publication before relying on it. Verify a site, inspect what it declares, save useful networks in a browser-local directory, and try a real peer call with a receipt. The validator and all three demo peers work without an account or model key.

## For judges: 2-minute walkthrough

1. Open [Handshake](https://tqthinh704.github.io/handshake-agentic-web/). In the top navigation, click **Verify**. Under **Try a demo**, click **Trail Planner**. The conformance report should show **100/100**, with the `field_units` tool listed under **Published capabilities**. Click **Save to directory**.
2. Scroll to the top and click **Directory**. Type `trail` in the search field and click **Search directory**. The saved **Trail Planner** card shows the capability and score.
3. Scroll to the top and click **Peer calls**. Select **Trail Planner**, then click **Run peer agent**. In the `sum_trail_legs` dialog, click **Run read action** to add the two legs (2 and 3 miles). In the `convert_units` dialog, click **Run read action** again to convert 5 miles to kilometers. The **Call receipt** shows `8.04672` km. Under **Call trace**, look for `trail_planner`, **Forward to peer**, and `unit_converter`.
4. In the call receipt, click **Open Trail Planner**. Click **Call Handshake validator**, then **Run read action** in the `validate_network` dialog. The demo submits its own published bundle and receives a report with a score of `100`.

## Run locally

Use Node.js 22.16 or later. From the checkout, run:

```sh
cd agentic-web
node serve.mjs
```

Open `http://127.0.0.1:8080/`. The development server serves the static files with CORS headers. The deployed app needs only static hosting.

1. In **Verify**, select **Field Units**, **Batch Kitchen**, or **Trail Planner**. Each should report 100/100. Select **Save to directory**.
2. In **Directory**, search for the demo you saved and export the saved sites as JSON.
3. In **Peer calls**, run Field Units and approve the read action. Five miles returns 8.04672 km. Batch Kitchen scales 250 g of flour from 4 servings to 10 and returns 625 g. Trail Planner totals two legs and delegates conversion to Field Units, with a review for each action.
4. Open any demo page and choose **Call Handshake validator**. The demo delegates its own published bundle to Handshake’s front agent and returns a cited report.
5. For a cross-origin call, run `node serve.mjs 8081` in a second terminal. Choose **Custom peer** and enter `http://127.0.0.1:8081/demo-sites/unit-converter/unit_converter` with `{"value":5,"from":"mi","to":"km"}` as the arguments. Approve the origin and then review the action.

## Ask Handshake

The chat at the top of the page runs the published network in `handshake.network.json`. Ask about any agentic site by URL. The front agent `validator` can hand off to `inspector`, `directory` and `handshake`, and each answer shows the agents and read actions that ran.

- **No key:** a script on the page (`chat.mjs`) picks the same published agents and read actions. The badge reads "Scripted mode".
- **Your key:** enter it under the chat. The page sends each agent's published instructions and tools to your OpenAI-compatible provider, and runs the tool calls in your browser. The key goes only to that provider.

Check the published site with the challenge's own script: `node conformance/check_site.mjs https://tqthinh704.github.io/handshake-agentic-web/`.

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

In **Model settings**, enter a browser-CORS-enabled OpenAI-compatible base URL such as `https://api.openai.com/v1`, the model ID, and the provider key. For Local Ollama, use `http://127.0.0.1:11434/v1` and the installed model’s exact ID. Set `OLLAMA_ORIGINS` to allow the Handshake origin and restart Ollama. Browser local-network rules may also require permission. If a public page cannot reach loopback, run Handshake locally. [Ollama configuration](https://docs.ollama.com/faq)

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

With a Pages workflow, upload `agentic-web/` as the Pages artifact root. For branch publishing, put the **contents** of `agentic-web/` at the root of a dedicated publishing branch or in the configured `/docs` folder. Keep `.nojekyll` and the relative directory layout. In **Settings → Pages**, select the corresponding source and use HTTPS. [GitHub Pages publishing configuration](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

On the public URL, run all three peers and check that the manifest, definitions and link files return an applicable `Access-Control-Allow-Origin` header when fetched from a different browser origin. Confirm that the host allows callers to frame the public read-action bridge. A separate demo deployment needs the shared runtime files and updated links and peer policies for its new layout.

## Tests

Run `node --test` from this directory. Where child-process creation is blocked, use `node --test --experimental-test-isolation=none`. The suite covers valid and invalid fixtures, all shipped publications, the keyless multi-hop call and its approval checks, policy, budgets, ranking and provider request scoping.

[MIT License](LICENSE)
