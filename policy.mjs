export function strictPolicy(report, inspection) {
  const findings = report.issues.filter(issue => issue.severity === "error");
  const declarations = inspection.declarations.filter(({ flag }) => flag === "Payment" || flag === "Messaging");
  return { stopped: Boolean(findings.length || declarations.length), findings, declarations };
}
