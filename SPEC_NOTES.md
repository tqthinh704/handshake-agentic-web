# Handshake spec notes

Target is Cognizant AI Lab’s [MVP Profile 0.3, 18 November 2026](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md). The [challenge README](https://github.com/cognizant-ai-labs/agentic-web#agentic-websites) links the community directory and illustrates peer linking through the pizza, guesthouse and harbor tours sites.

| Contract | Requirement and implementation |
| --- | --- |
| Publication (§2, §3.3) | Publish `agent-manifest.json` with a `networks` array. Each entry contains “name, front_man, and hocon”. Include router and peer-policy metadata. Resolve `hocon` against the site base. Handshake uses the conventional `<network>.network.json` filename and resolved, data-only Neuro SAN JSON. Publish `links.json` with `version` and `networks` for symbolic bindings. |
| Network (§2.1–2.2) | Use `metadata.description` and a top-level `tools` array. Agent fields include unique `name`, `function.description`, `function.parameters` (JSON Schema), `instructions` for inference, and an agent-level `tools` list. Resolve local references and declare peer links or MCP descriptors explicitly. Structured output schemas are recommended. |
| Runtime (§3–3.1) | “execute the published graph in JavaScript”. Validate before execution, delegate via the graph, propagate errors, bound calls and time, and validate action arguments. MCP contacts need approval. Handshake uses `runtime.mjs` and offers read actions. |
| Discovery (§3.2–3.4) | An exact peer URL is the base directory plus the network name. Fetch the manifest, select the exact entry and fetch its definition. `.well-known/nsdeploy/` is optional. Production uses HTTPS and public artifacts must permit credential-free cross-origin reads. |
| Peer calls (§3.2, §4–5) | “The peer's agents run in the caller's browser.” Obtain consent before third-party contact, apply policy at each hop, keep `sly_data` private by default and scope BYOK credentials to the selected router. Return the peer front agent’s result through the caller’s tool path. Cross-origin site actions are an extension. |

Handshake’s keyless default is a deterministic extension. Its action catalog and read bridge use the reference wire protocol. The selected model drives portable peers that require inference. The validator grades the observable JSON publication and available fetch evidence. A structural score leaves host-wide CORS, publisher identity, runtime behavior and official conformance unverified.

Trail Planner uses `x-handshake-forward-to` alongside `x-handshake-action`. The caller runs the declared read action, then passes its output as arguments to the declared tool slot bound in `links.json`. The normal peer loader enforces policy, consent, and call budgets at that hop. The caller validates the downstream result against Trail Planner’s output schema.
