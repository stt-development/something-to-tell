import type { StyleRecommendationLaunch } from "../style/StyleRecommendationRequest";
import type { CopyField } from "./storyCopy";

/** Story membership is not visual placement: let the runtime resolve or ask for a Scene. */
export function storyStyle(nodeId: string, label: string, field: CopyField, sourceText: string): StyleRecommendationLaunch | null {
  if (field.kind === "branch") return null;
  const target: StyleRecommendationLaunch["target"] = "elementId" in field
    ? { kind: "dialogue_field", node_id: nodeId, element_id: field.elementId,
        option_id: field.kind === "option" ? field.optionId : null,
        field_kind: field.kind === "option" ? "option_text" : field.kind === "prompt" ? "choice_prompt" : "line_text" }
    : { kind: "quest_field", node_id: nodeId,
        field_kind: field.kind === "stage" ? "stage_description" : "objective",
        stage_id: field.kind === "stage" ? field.stageId : null };
  return { actionId: "story-style", nodeId, label, placementId: null, target, sourceText };
}
