export function strictPolicy(report, inspection) {
  const findings = report.issues.filter(issue => issue.severity === "error");
  // The policy reviews read requests, which need neither of these capabilities.
  const declarations = inspection.declarations.filter(({ flag }) => flag === "Payment" || flag === "Messaging");
  const stopped = findings.length > 0;
  return { stopped, held: !stopped && declarations.length > 0, findings, declarations };
}
