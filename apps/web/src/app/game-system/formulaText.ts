import type { Field, FormulaPart } from "./draft";
import type { FormulaSpan } from "@something-to-tell/contracts/game-system";

export function reference(field: Field) {
  return "[" + field.abbreviation.trim().replaceAll("]", "]]") + "]";
}

// Preserve malformed text verbatim. Only complete, known references acquire an ID.
export function bindText(text: string, fields: Field[]): FormulaPart[] {
  const aliases = new Map(fields.map(field => [reference(field).toLowerCase(), field.id]));
  return text.split(/(\[(?:[^\]]|\]\])+\])/u).filter(Boolean).map(original => {
    const fieldId = aliases.get(original.toLowerCase());
    return fieldId ? { fieldId, original } : original;
  });
}

export function renderText(parts: FormulaPart[], fields: Field[]) {
  const byId = new Map(fields.map(field => [field.id, field]));
  let missing = false;
  const text = parts.map(part => {
    if (typeof part === "string") return part;
    const field = byId.get(part.fieldId);
    if (!field) {
      missing = true;
      return part.original;
    }
    const token = reference(field);
    return token.toLowerCase() === part.original.toLowerCase() ? part.original : token;
  }).join("");
  return { text, missing };
}

/** Tokenization is for editing only; precedence and validation belong to runtime. */
export function tokens(text: string) {
  return Array.from(text.matchAll(/\[(?:[^\]]|\]\])+\]|[a-zA-Z_]+\(?|\d+|\s+|./gu),
    match => ({ text: match[0], start: match.index!, end: match.index! + match[0].length }));
}

export function segment(text: string, span: FormulaSpan) {
  return Array.from(text).slice(span.start, span.end).join("");
}
