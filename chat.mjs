// Scripted answers for visitors without a key. They use the same published agents and read actions.
const URL_PATTERN = /https?:\/\/[^\s<>"']+/iu;
const UNITS = "km|cm|mi|ft|in|m";
const NAMES = { miles: "mi", mile: "mi", kilometers: "km", kilometres: "km", kilometer: "km", feet: "ft", foot: "ft", inches: "in", inch: "in", meters: "m", metres: "m", centimeters: "cm" };

export function formatChatSteps(steps) {
  const counts = new Map();
  for (const step of steps) counts.set(step, (counts.get(step) ?? 0) + 1);
  return [...counts].map(([step, count]) => count > 1 ? `${step} (×${count})` : step).join(" → ");
}

export function parseConversion(message) {
  const text = message.toLowerCase().replace(/\b[a-z]+\b/gu, word => NAMES[word] ?? word);
  const match = new RegExp(String.raw`(-?\d+(?:\.\d+)?)\s*(${UNITS})\s+(?:to|in|into|as)\s+(${UNITS})\b`, "u").exec(text);
  return match ? { value: Number(match[1]), from: match[2], to: match[3] } : null;
}

export function parseTarget(message) {
  const match = URL_PATTERN.exec(message);
  return match ? match[0].replace(/[),.;!?]+$/u, "") : null;
}

export function describe(report, inspection) {
  const lines = [`Structure score: ${report.score}/100, with ${report.errors} errors and ${report.warnings} warnings.`];
  for (const issue of report.issues.slice(0, 2)) lines.push(`• ${issue.message} (${issue.path})`);
  const agents = inspection.networks.flatMap(net => net.agents);
  if (agents.length) lines.push("", "Its agents:", ...agents.slice(0, 6).map(agent => `• ${agent.name}: ${agent.description || "no description"}`));
  lines.push("", inspection.risks.length
    ? "Look at this before you call it: " + inspection.risks.slice(0, 3).map(risk => `${risk.flag} (${risk.evidence})`).join("; ")
    : "No payment, messaging or broad-tool declarations were flagged.");
  lines.push("This covers what the site publishes. It does not verify who runs it.");
  return lines.join("\n");
}

export async function scriptedReply(message, agents) {
  const target = parseTarget(message);
  if (target) return describe(await agents.validate(target), await agents.inspect(target));
  const conversion = parseConversion(message);
  if (conversion) {
    const result = await agents.convert(conversion);
    return `Field Units, a partner site, answered: ${conversion.value} ${conversion.from} = ${result.value} ${result.unit}.`;
  }
  if (/\b(find|search|which|directory|saved)\b/iu.test(message)) {
    const query = message.replace(/\b(find|search|for|which|site|sites|can|directory|saved|me|a|the|my)\b/giu, " ").replace(/[?.!]/gu, " ").replace(/\s+/gu, " ").trim();
    const found = query ? await agents.search(query) : [];
    return found.length ? "Saved sites that match:\n" + found.slice(0, 5).map(item => `• ${item.label} (${item.score}/100)`).join("\n")
      : "No saved site matches. Give me a site URL and I'll check it, then you can save it below.";
  }
  return "I check agentic websites before your agents call them. Paste a site URL, ask \"5 mi to km\" to try a partner call, or ask me to find a saved site. Add a key in Model settings for open questions.";
}
