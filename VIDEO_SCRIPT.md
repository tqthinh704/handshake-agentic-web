
# Handshake walkthrough

**Target length** · About 90 seconds with time for browser actions. Read only the quoted lines.

**0:00–0:14 · Open Handshake in the browser**

> When an agent finds a new website, how does it tell what that site can do? I built Handshake to make that first check easier for people and agents.

**0:14–0:36 · Verify Field Units, point to the report, save it**

> I’ll start with Field Units. Handshake reads the site’s published files and checks them against the Open Agentic Web spec. Findings point to the exact field and spec section. I can also see what the site says its agents do. The score tells me how the files checked out. I’d still want to verify who runs the site and how it behaves.

**0:36–0:49 · Search the directory**

> I’ll save Field Units and ask which site can convert miles to kilometers. The directory finds it locally, and I can export the list.

**0:49–1:10 · Run the Field Units peer and approve the read**

> Now I’ll call Field Units. Here’s the read action and exactly what it receives. I’ll approve it. Five miles comes back as 8.04672 kilometers. You can see the network and the action in the receipt. This runs in the browser without a model key.

**1:10–1:30 · Open Batch Kitchen and call Handshake’s validator**

> It works in the other direction, too. Batch Kitchen can call Handshake’s validator with its own publication and get a report back. The validator, fixtures and both demos are open source, so other teams can use them to check their own agent sites.
