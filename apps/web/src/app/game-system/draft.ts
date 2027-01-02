import type { GameSystemV1, SystemDefinition } from "@something-to-tell/contracts/game-system";
import { exampleSkills, toSkill, type SkillDraft } from "./skills";
import { labels } from "./definitionFields";
import { exampleDice, toDice, type DiceDraft } from "./dice";
import { exampleChecks, toCheck, type CheckDraft } from "./checks";
import { exampleResources, toResource, type ResourceDraft } from "./resources";

type Attribute = Extract<SystemDefinition, { kind: "attribute" }>;
type AttributeSystem = Omit<GameSystemV1, "definitions"> & {
  definitions: readonly Attribute[]; skills?: SkillDraft[]; resources?: ResourceDraft[];
  dice?: DiceDraft[];
  checks?: CheckDraft[];
};
export const numbers = ["minimum", "maximum", "default"] as const;
type Numeric = typeof numbers[number];
export type FormulaPart = string | { fieldId: string; original: string };
// Keep incomplete numbers editable. Empty input must not turn into zero.
export type Field = Omit<Attribute, Numeric> & Record<Numeric, string>;
export type Locale = keyof Attribute["name"];
// Language visibility belongs to the editor, not the v1 system document.
export type Draft = Omit<AttributeSystem, "definitions"> & {
  definitions: Field[];
  skills: SkillDraft[];
  resources: ResourceDraft[];
  dice: DiceDraft[];
  checks: CheckDraft[];
  language: Locale;
  bilingual: boolean;
  expression?: FormulaPart[];
  owner?: "library" | "project";
};

export const example: AttributeSystem = {
  schema_version: 1, semantics_version: 1, system_id: "example-attributes", revision_id: "v1",
  name: { en: "City adventures", ru: "Городские приключения" },
  skills: exampleSkills,
  resources: exampleResources,
  dice: exampleDice,
  checks: exampleChecks,
  definitions: [
    { id: "a1", kind: "attribute", name: { en: "Agility", ru: "Ловкость" },
      abbreviation: "AGI", minimum: 1, maximum: 20, default: 10 },
    { id: "a2", kind: "attribute", name: { en: "Charisma", ru: "Харизма" },
      abbreviation: "CHA", minimum: 1, maximum: 20, default: 14 },
    { id: "a3", kind: "attribute", name: { en: "Intelligence", ru: "Интеллект" },
      abbreviation: "INT", minimum: 1, maximum: 20, default: 10 }
  ]
};

export function newField(): Field {
  return { kind: "attribute", id: crypto.randomUUID(), name: { en: "", ru: "" },
    abbreviation: "", minimum: "0", maximum: "20", default: "10" };
}

/** A copy retains scoped field IDs, never the source system or revision identity. */
export function startDraft(source?: AttributeSystem, language: Locale = "en"): Draft {
  return {
    language, bilingual: false, skills: structuredClone(source?.skills ?? []),
    resources: structuredClone(source?.resources ?? []),
    dice: structuredClone(source?.dice ?? []),
    checks: structuredClone(source?.checks ?? []),
    schema_version: 1, semantics_version: 1, system_id: crypto.randomUUID(),
    revision_id: crypto.randomUUID(), name: source?.name ?? { en: "", ru: "" },
    ...(source && { origin: { system_id: source.system_id, revision_id: source.revision_id } }),
    definitions: source?.definitions.map(field => ({
      ...field, minimum: String(field.minimum), maximum: String(field.maximum), default: String(field.default)
    })) ?? []
  };
}

export function moveField(draft: Draft, index: number, offset: -1 | 1): Draft {
  const definitions = draft.definitions.slice();
  const item = definitions[index];
  if (!item || !definitions[index + offset]) return draft;
  definitions.splice(index, 1);
  definitions.splice(index + offset, 0, item);
  return { ...draft, definitions };
}

type ErrorKey = "builder.required" | "builder.integerError" | "builder.range" |
  "builder.defaultRange" | "gameSystem.abbreviation";
type Errors = Partial<Record<Numeric | "name" | "abbreviation", ErrorKey>>;

export function validateFields(fields: Field[], language: Locale = "en"): Errors[] {
  const codes = fields.map(field => field.abbreviation.trim().toLowerCase());
  return fields.map((field, index) => {
    const errors: Errors = {};
    if (!field.name[language].trim()) errors.name = "builder.required";
    const code = codes[index];
    if (!code) errors.abbreviation = "builder.required";
    else if (codes.indexOf(code) !== codes.lastIndexOf(code)) errors.abbreviation = "gameSystem.abbreviation";
    for (const key of numbers) {
      const value = Number(field[key]);
      if (!/^-?\d+$/.test(field[key]) || value < -(2 ** 31) || value >= 2 ** 31)
        errors[key] = "builder.integerError";
    }
    if (!errors.minimum && !errors.maximum) {
      if (+field.minimum > +field.maximum) errors.maximum = "builder.range";
      else if (!errors.default && (+field.default < +field.minimum || +field.default > +field.maximum))
        errors.default = "builder.defaultRange";
    }
    return errors;
  });
}

export function toAttribute(field: Field): Attribute {
  return { ...field, name: labels(field.name), abbreviation: field.abbreviation.trim(),
    minimum: +field.minimum, maximum: +field.maximum, default: +field.default };
}

export function finishDraft({ language, bilingual: _bilingual, expression: _scratch, owner: _owner,
  skills, resources, dice, checks, ...draft }: Draft): GameSystemV1 | null {
  const name = labels(draft.name);
  if (!draft.name[language].trim() || draft.definitions.length + skills.length + resources.length + dice.length + checks.length > 256 ||
    validateFields(draft.definitions, language).some(errors => Object.keys(errors).length)) return null;
  const ids = new Set(draft.definitions.map(field => field.id));
  const definitions: SystemDefinition[] = draft.definitions.map(toAttribute);
  for (const skill of skills) {
    const definition = toSkill(skill, language, ids);
    if (!definition) return null;
    definitions.push(definition);
  }
  for (const resource of resources) {
    const definition = toResource(resource, language, ids);
    if (!definition) return null;
    definitions.push(definition);
  }
  for (const row of dice) {
    const definition = toDice(row, language);
    if (!definition) return null;
    definitions.push(definition);
  }
  for (const row of checks) {
    const definition = toCheck(row, { language, definitions: draft.definitions, skills, resources, dice });
    if (!definition) return null;
    definitions.push(definition);
  }
  return { ...draft, name, definitions };
}
