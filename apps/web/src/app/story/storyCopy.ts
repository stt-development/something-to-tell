import type { StoryDocumentSection } from "../../story-flow/storyDocument";
import type { NarrativeNodeData } from "../../types";

/** Address local IDs under their owning aggregate; never write via a rendered section index. */
export type CopyField =
  | { kind: "line" | "prompt"; elementId: string }
  | { kind: "option"; elementId: string; optionId: string }
  | { kind: "objective" }
  | { kind: "stage"; stageId: string }
  | { kind: "branch"; stageId: string; branchId: string };

export function storyAddress(section: StoryDocumentSection, field: CopyField) {
  if (section.reference) return null;
  const nodeId = section.node.data.canonicalNodeId ?? section.node.id;
  return { nodeId, field, occurrence: JSON.stringify([section.flowId, section.callPath, nodeId]) };
}

/** A missing target must not fall through to a sibling with the same text. */
export function readCopy(data: NarrativeNodeData, field: CopyField) {
  if (field.kind === "objective" || field.kind === "stage" || field.kind === "branch") {
    const quest = data.kind === "Quest" ? data.questDocument : undefined;
    if (!quest) return null;
    if (field.kind === "objective") return { text: quest.objective };
    const stage = quest.stages.find(row => row.id === field.stageId);
    if (!stage) return null;
    if (field.kind === "stage") return { text: stage.title, description: stage.description };
    const branch = stage.branches.find(row => row.id === field.branchId);
    return branch ? { text: branch.label } : null;
  }
  const element = data.kind === "Dialogue" && data.dialogueDocument?.elements.find(row => row.id === field.elementId);
  if (!element) return null;
  if (field.kind === "line") return element.kind === "line" ? { text: element.text, speaker: element.speaker_node_id } : null;
  if (element.kind !== "choice") return null;
  if (field.kind === "option") {
    const option = element.options.find(row => row.id === field.optionId);
    return option ? { text: option.text } : null;
  }
  return { text: element.prompt };
}

/** Keep stage and branch IDs separate even when a project reuses the same string. */
export function copyOwner(field: CopyField) {
  switch (field.kind) {
    case "option": return field.optionId;
    case "line": case "prompt": return field.elementId;
    case "branch": return field.branchId;
    case "stage": return field.stageId;
    case "objective": return null;
  }
}
