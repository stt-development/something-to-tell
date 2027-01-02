/** Wire types only. The runtime validates untrusted JSON and resolves ID references. */
export type SystemLabels = Readonly<{ en: string; ru: string }>;
/** User library metadata stays outside the portable definition. */
export interface GameTemplate {
  system: GameSystemV1;
  language: keyof SystemLabels;
  bilingual: boolean;
}
/** Stored in the complete project document, never in the portable manifest. */
export interface ProjectTabletop extends GameTemplate {
  version: 1;
}
export interface ActorSheet {
  version: 1;
  level: number | null;
  character_class: string;
  ancestry: string;
  overrides: Record<string, number>;
}
export interface ActorEdit {
  revision_id: string;
  sheet: ActorSheet;
}
export type ActorScores = Record<string, {
  value?: number; maximum?: number; base?: number; target?: number; error?: GameSystemErrorCode;
}>;
export type ActorResolutions = Record<string, Record<string, number | null>>;
export interface ActorImpact {
  id: string;
  title: string;
  rows: { id: string; name: SystemLabels; previous: number | null; result: number | null;
    maximum: number | null; writable: boolean; removed: boolean; issue: boolean }[];
}
export interface RulesApproval {
  actor_values?: ActorResolutions;
  source?: { system_id: string; revision_id: string };
  decisions: Record<string, string>;
  fingerprint: string;
}
export interface RulesComparison {
  actors: ActorImpact[];
  fingerprint: string | null;
  common: boolean;
  invalid: boolean;
  history_revision: number;
  rows: {
    id: string;
    kind: SystemDefinition["kind"];
    before: SystemLabels | null;
    incoming: SystemLabels | null;
    status: "added" | "changed" | "removed" | "local" | "affected";
    reason: "conflict" | "removed" | "cap" | null;
    previous: string | null;
    result: string | null;
    cap: number | null;
    limit: number | null;
    targets: { id: string; name: SystemLabels }[];
  }[];
}
export interface TemplateSummary {
  system_id: string;
  revision_id: string;
  number: number;
  archived: boolean;
  name: SystemLabels;
}
/** A read-only .sttrules review, not a local library identity. */
export interface RulesReview {
  system: GameSystemV1;
  same_name: boolean;
  version: "same" | "different" | null;
}
/** Test result only; indices refer to the original order, even on ties. */
export interface DiceRoll {
  dice_id: string;
  source: "manual" | "virtual";
  faces: readonly number[];
  kept_indices: readonly number[];
  kept: readonly number[];
  bonus: number;
  total: number;
}
/** A check result is disposable. Destination bindings do not belong to a template. */
export interface CheckOutcome {
  success: boolean;
  overridden: boolean;
  total: number;
  roll: DiceRoll | null;
}
export interface CheckPreview {
  error: GameSystemErrorCode | null;
  value: number | null;
  target: number | null;
  odds: { favorable: string; possible: string } | null;
  outcome: CheckOutcome | null;
}
export type SystemFormula =
  | { readonly kind: "constant"; readonly value: number }
  | { readonly kind: "field"; readonly field_id: string }
  | {
      readonly kind: "unary";
      readonly op: "negate" | "floor" | "ceil";
      readonly operand: SystemFormula;
    }
  | {
      readonly kind: "binary";
      readonly op: "add" | "subtract" | "multiply" | "divide" | "min" | "max";
      readonly left: SystemFormula;
      readonly right: SystemFormula;
    };

export interface SkillBonus {
  readonly id: string;
  readonly name: SystemLabels;
  readonly amount: number;
  readonly enabled: boolean;
}

export interface SkillScore {
  base: number | null;
  total: number | null;
  error: GameSystemErrorCode | null;
}

export type SystemDefinition = Readonly<{ id: string; name: SystemLabels }> & Readonly<
  | { kind: "attribute"; abbreviation: string; minimum: number; maximum: number; default: number }
  | { kind: "derived"; formula: SystemFormula }
  | { kind: "skill"; formula: SystemFormula; bonuses?: readonly SkillBonus[]; default_check_id?: string | null }
  | {
      kind: "resource"; minimum: number; initial: number; maximum: SystemFormula;
      recovery_event?: Readonly<{ id: string; name: SystemLabels }> | null;
    }
  | {
      kind: "dice";
      count: number;
      sides: 4 | 6 | 8 | 10 | 12 | 20 | 100;
      mode: "sum" | "highest" | "lowest";
      manual_allowed: boolean;
      /** Fixed modifier, zero for older definitions. Never part of raw faces. */
      bonus?: number;
    }
  | {
      kind: "check";
      /** Total for deterministic checks, modifier for rolls. */
      value: SystemFormula;
      dice_id?: string | null;
      comparison: ">=" | "<=" | ">" | "<" | "=";
      target: SystemFormula | "caller";
      success_faces?: readonly number[];
      failure_faces?: readonly number[];
    }
>;

export interface GameSystemV1 {
  readonly schema_version: 1;
  readonly semantics_version: 1;
  readonly system_id: string;
  readonly revision_id: string;
  readonly parent_revision_id?: string | null;
  readonly origin?: Readonly<{ system_id: string; revision_id: string }> | null;
  readonly edition?: string | null;
  readonly credits?: readonly Readonly<{
    title: string;
    version: string;
    creator: string;
    source: string;
    license: string;
    changes: string;
    attribution: string;
  }>[];
  readonly name: SystemLabels;
  /** Display order only. Reordering never renumbers references. */
  readonly definitions: readonly SystemDefinition[];
}

export type GameSystemErrorCode =
  | "gameSystem.resourceInitial"
  | "gameSystem.resourceCurrent"
  | "gameSystem.resourceMaximum"
  | "gameSystem.resourceAmount"
  | "gameSystem.syntax"
  | "gameSystem.invalid"
  | "gameSystem.version"
  | "gameSystem.lineage"
  | "gameSystem.duplicateId"
  | "gameSystem.duplicateKey"
  | "gameSystem.reference"
  | "gameSystem.cycle"
  | "gameSystem.missingInput"
  | "gameSystem.integerInput"
  | "gameSystem.overflow"
  | "gameSystem.divisionByZero"
  | "gameSystem.roundingRequired"
  | "gameSystem.limit"
  | "gameSystem.bounds"
  | "gameSystem.abbreviation"
  | "gameSystem.faces";

export type ResourceOperation = "set" | "increase" | "decrease" | "restore" | "recover";

export interface ResourcePreview {
  template_maximum: number | null;
  template_error: GameSystemErrorCode | null;
  maximum: number | null;
  error: GameSystemErrorCode | null;
  change: { before: number; after: number; delta: number } | null;
}

/** Source ranges count Unicode code points, with an exclusive end. */
export interface FormulaSpan { start: number; end: number }
export interface FormulaPreview {
  formula: SystemFormula | null;
  result: number | null;
  steps: { span: FormulaSpan; value: string }[];
  error: GameSystemErrorCode | null;
  span: FormulaSpan | null;
}
/** Descriptive fields only. Custody and equipment belong to a flow's state. */
export interface ItemDetails {
  value?: number;
  weight?: number;
  rarity?: string;
  properties?: string;
}

/** Scoped authoring data only. No sample rolls, run counters or party state. */
export type CheckRequirement =
  | { kind: "field"; field_id: string; comparison: "<" | "<=" | "=" | ">=" | ">"; value: number }
  | { kind: "item"; item_id: string; custody: "held" | "equipped" | "party" }
  | { kind: "party"; member: boolean };
export interface CheckChange {
  resource_id: string;
  operation: ResourceOperation;
  recorded?: boolean;
  amount?: number | null;
  event_id?: string | null;
}
export interface CheckDestination {
  kind: "node" | "element" | "route" | "end";
  id?: string | null;
  effects: CheckChange[];
}
export interface CheckBinding {
  version: 1;
  flow_id: string;
  owner_kind: "flow_transition" | "dialogue_option" | "quest_branch";
  owner_id: string;
  context_node_id?: string | null;
  check_id: string;
  actor_id: string | null;
  target: number | null;
  requires: CheckRequirement[];
  success: CheckDestination;
  failure: CheckDestination;
}
