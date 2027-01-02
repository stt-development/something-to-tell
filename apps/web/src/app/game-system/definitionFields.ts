import type { SystemFormula } from "@something-to-tell/contracts/game-system";

export { labels, validAmount } from "../../game-system/values";

export function missingField(formula: SystemFormula, fields: ReadonlySet<string>) {
  function missing(node: SystemFormula): boolean {
    switch (node.kind) {
      case "field": return !fields.has(node.field_id);
      case "unary": return missing(node.operand);
      case "binary": return missing(node.left) || missing(node.right);
      case "constant": return false;
    }
  }
  return missing(formula);
}

// Display the saved tree, not the current scratch expression or a second evaluator.
export function describe(node: SystemFormula, aliases: Map<string, string>): string {
  const part = (child: SystemFormula) => describe(child, aliases);
  if (node.kind === "constant") return String(node.value);
  if (node.kind === "field") return "[" + (aliases.get(node.field_id) ?? "?") + "]";
  if (node.kind === "unary") return (node.op === "negate" ? "-" : node.op) + "(" + part(node.operand) + ")";
  if (node.op === "min" || node.op === "max") return node.op + "(" + part(node.left) + ", " + part(node.right) + ")";
  const symbol = { add: "+", subtract: "-", multiply: "*", divide: "/" }[node.op];
  return "(" + part(node.left) + " " + symbol + " " + part(node.right) + ")";
}
