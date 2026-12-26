import type { NarrativeEffectDefinition } from "@something-to-tell/contracts/narrative-state";
import type { ConditionRule, PlaybackDefinition, PlaybackStateChange } from "../playback/contracts";

type Portable<T> = T extends unknown ? Omit<T, "project_id"> : never;
export type Consequence = { version: 1; kind: "Consequence"; steps: Portable<NarrativeEffectDefinition>[] };
export type Rule = Consequence | ConditionRule;
export type PreviewCommand = { rule: Consequence; definition: PlaybackDefinition };
export type PreviewResult = { problems: { step_id: string | null; code: string }[]; changes: PlaybackStateChange[] };
