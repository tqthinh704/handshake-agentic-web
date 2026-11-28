
# Handshake

Handshake helps people and agents inspect an Open Agentic Web publication before relying on it. Verify a site, inspect what it declares, save useful networks in a browser-local directory, and try a real peer call with a receipt. The validator and both demo peers work without an account or model key.

## Run locally

Use Node.js 22.16 or later. From the checkout, run:

```sh
cd agentic-web
node serve.mjs
```

Open `http://127.0.0.1:8080/`. The development server serves the static files with CORS headers. The deployed app needs only static hosting.

1. In **Verify**, select **Field Units** or **Batch Kitchen**. Both should report 100/100. Select **Save to directory**.
2. In **Directory**, try “which site can convert miles to kilometers?” and export the saved sites as JSON.
3. In **Peer calls**, run Field Units and approve the read action. Five miles returns 8.04672 km. Batch Kitchen scales 250 g of flour from 4 servings to 10 and returns 625 g.
4. Open either demo page and choose **Call Handshake validator**. The demo delegates its own published bundle to Handshake’s front agent and returns a cited report.
5. For a cross-origin call, run `node serve.mjs 8081` in a second terminal. Choose **Custom peer** and enter `http://127.0.0.1:8081/demo-sites/unit-converter/unit_converter` with `{"value":5,"from":"mi","to":"km"}` as the arguments. Approve the origin and then review the action.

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

## Call Handshake from another agent site

The peer URL is the deployed site base followed by `handshake`, such as `https://OWNER.github.io/REPO/handshake`. Link that exact URL and allow its origin in the caller’s peer policy. The front agent `validator` accepts `{"request":"<resolved JSON or bundle serialized as a string>"}`. The public read action `website_validate_network` returns structured `report` and `inspection` objects via the `nsdeploy-actions-v1` bridge. Live URL checks and the directory are first-party actions.

Handshake loads an exact peer graph and runs it in the caller tab under origin policy and consent. The demo graphs declare their keyless routes through `x-handshake-action`. Model-driven callers can follow the graph’s instructions and invoke the declared site action. The runtime supports consent-gated, bounded Streamable HTTP MCP reads. It rejects peer code, redirects on public artifact fetches, write actions and unsupported invocation schema keywords. Private `sly_data` stays with the caller. See [spec notes](SPEC_NOTES.md) for the profile and coverage.

## Deploy on GitHub Pages

With a Pages workflow, upload `agentic-web/` as the Pages artifact root. For branch publishing, put the **contents** of `agentic-web/` at the root of a dedicated publishing branch or in the configured `/docs` folder. Keep `.nojekyll` and the relative directory layout. In **Settings → Pages**, select the corresponding source and use HTTPS. [GitHub Pages publishing configuration](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site)

On the public URL, run both peers and check that the manifest, definitions and link files return an applicable `Access-Control-Allow-Origin` header when fetched from a different browser origin. Confirm that the host allows callers to frame the public read-action bridge. A separate deployment of either demo also needs the shared runtime files and updated links for its new layout.

## Tests

Run `node --test` from this directory. Where child-process creation is blocked, use `node --test --experimental-test-isolation=none`. The suite covers valid and invalid fixtures, all shipped publications, consent, policy, budgets, ranking and provider request scoping.

[MIT License](LICENSE)
