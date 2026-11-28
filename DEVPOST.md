
# Handshake

**Tagline** · Inspect an agentic website before your agent relies on it.

## Inspiration

A human can browse a site before deciding whether to use it. An agent needs an equivalent way to inspect what another website declares and how to call it. We wanted that first check to be fast, inspectable and available without a model key.

## What it does

Paste a site URL and Handshake checks its Open Agentic Web publication against the MVP profile. Findings show the affected JSON path and the spec section behind it. The Inspector explains the available agents and surfaces declarations worth reviewing, such as payment and messaging capabilities. Save validated sites to a local, searchable directory and export it as JSON.

The peer lab loads and runs three published networks, Field Units, Batch Kitchen and Trail Planner. Trail Planner totals two trail legs and delegates the unit conversion to Field Units. The call receipt shows each resolved network, agent and reviewed action. The demo pages can call Handshake’s published Validator. The verifier and demo calls are deterministic. An optional user-selected model adds semantic directory search and can drive compatible peer agents.

## How we built it

Handshake is a buildless static website written in HTML, CSS and JavaScript. Each site publishes a manifest, resolved Neuro SAN-shaped JSON, and peer bindings. The runtime resolves an exact peer network and executes it in the caller’s tab. The demo arithmetic and pasted-data Validator use a read-action bridge. The directory uses browser local storage, and provider credentials use tab-scoped session storage.

## Challenges

Browsers control which sites can read cross-origin files. We added a paste path that still provides useful findings when hosting prevents live validation. We also had to show what a report establishes. A clean score describes the artifacts that were checked. Capability flags are based on publisher declarations, and identity and behavior remain unverified.

## Accomplishments

The same runtime runs the Handshake graph and all three demo graphs. The Node test suite covers malformed publications, exact peer selection, denied contacts, multi-hop approvals and provider credential scoping. The MIT-licensed checker, fixtures and demo networks are available for other publishers to reuse.

## What's next

Exercise more independent runtimes, including callers that use a model to perform the same delegation shown by Trail Planner’s keyless route. Track changes to a site’s capabilities over time and explore publisher identity and evidence of capability provenance with community registries.

## Submission assets

- Public site URL [add after deployment]
- Public YouTube walkthrough [add after recording]
- Screenshots [add the verification report and a completed peer receipt]
- Open-source project [add repository URL]
