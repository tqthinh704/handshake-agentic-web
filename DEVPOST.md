# Handshake

**Tagline** Handshake checks what an agent site publishes before your agent calls it.

## Inspiration

Agents will soon contact sites they have never seen, and a small shop has no time to read those sites' published files first. We built Handshake to make that first check quick enough to use before an agent asks another site to do something.

A bakery's agent needs 25 kg of flour by Friday. QuickBulk Supply advertises 30.00 USD, but its published files omit required agent instructions, so Handshake stops the call. The files also declare payment and messaging capabilities beyond what the price request needs. After the bakery owner approves a request, NorthMill Flour quotes 45.00 USD. The suppliers and prices are fictional, and the bundled suppliers share Handshake's origin.

## What it does

The call receipt shows where the approved request went, the quantity sent, which action ran, and that QuickBulk's action was never called. The supplier cards show the verdict, distinguish the advertised price from the returned quote, and point to the fields and spec section behind the stop. The owner sees the destination and amount of flour before approving the NorthMill request.

Ask runs Handshake's published agent network in scripted mode without a model key, with an option to use your own provider key. Verify checks another site's published files and explains its findings. Directory saves reports in a searchable, exportable list in the browser. Peer calls shows one agent handing a task to another and records the steps in a receipt.

## How we built it

Handshake is a static HTML, CSS, and JavaScript app. A conformance error stops the call before approval. If the files conform but declare payment or messaging beyond the price request, the call goes on hold. The owner sees those capabilities and can approve the quote read or skip the supplier. The fictional QuickBulk variant shows that decision with its required instructions restored. The iframe bridge runs only the reviewed read action with the approved arguments.

Other publishers can run the CLI on a local folder or a live URL and use the composite GitHub Action to put the same checks in CI. This gives a team a way to catch a missing instruction or a newly declared payment tool before publishing. Our own repository runs the tests and the action on every push. NorthMill passes, and the run confirms that QuickBulk is stopped.

## Challenges

Some hosts block browsers from reading their files across origins, so Verify also accepts pasted JSON. The policy checks declarations and file structure. It leaves publisher identity and site safety unverified.

## Accomplishments

All 142 Node tests pass. We also ran the page with a small open model on our own computer (qwen3:14b) and asked agents on live sites built by other teams. The early runs exposed a bad failure: when a partner gave no answer, the model sometimes made one up. The page now records each partner call itself. It shows the partner's own words, or says plainly that no answer came. In our last 22 questions we found no invented partner answers. Some calls still failed or timed out on our computer. One question, which body enforces air passenger rights in Germany, got an answer in five of seven tries, each time naming the same two bodies. We ran Handshake on all 290 sites in the challenge directory and found a serious mistake of our own. It reported errors on 174 sites that pass the organizers' files-only check, mostly because it treated toolbox tools as agents. We corrected the rules against that list. On the same saved files, the two checkers now agree on every pass or fail verdict. [Survey report](https://github.com/tqthinh704/handshake-agentic-web/blob/main/docs/survey.md)

## What's next

Host the supplier sites on separate origins. Track changes in what a site declares between checks.

[Live demo](https://tqthinh704.github.io/handshake-agentic-web/) · [Source code](https://github.com/tqthinh704/handshake-agentic-web)
