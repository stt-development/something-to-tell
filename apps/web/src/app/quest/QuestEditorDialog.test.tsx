import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Node } from "@xyflow/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { i18next } from "../../localization/i18n";
import type { QuestDocument } from "../../quest/contracts";
import type { RuntimeApiClient } from "../../runtime/apiClient";
import type { NarrativeNodeData } from "../../types";
import { QuestEditorDialog } from "./QuestEditorDialog";

const quest: QuestDocument = {
  quest_version: 1,
  objective: "Open the harbor route.",
  quest_giver_node_id: null,
  entry_stage_id: "stage-one",
  prerequisite_node_ids: [],
  reward_node_ids: [],
  stages: [{
    id: "stage-one",
    title: "Find the ledger",
    description: "Recover the forged embargo evidence.",
    branches: []
  }]
};

const node = {
  id: "quest-one",
  position: { x: 0, y: 0 },
  data: {
    canonicalNodeId: "quest-one",
    kind: "Quest",
    label: "Quest",
    summary: "The harbor route is blocked.",
    tags: [],
    title: "Smuggler Route"
  }
} satisfies Node<NarrativeNodeData>;

describe("QuestEditorDialog", () => {
  beforeEach(async () => { await i18next.changeLanguage("en"); });

  function workspace() {
    const actions = {
      onClose: vi.fn(), onSave: vi.fn(), onSaveNodeText: vi.fn(),
      onCreateTransition: vi.fn(), onDeleteTransition: vi.fn(), onUpdateTransition: vi.fn()
    };
    const view = render(<QuestEditorDialog {...actions} document={quest} node={node}
      nodes={[node]} transitions={[]} origin={{ project: "Aurora", mode: "story" }} />);
    return { ...actions, ...view };
  }

  it("separates saved branch and outcome effects and guards new branches", () => {
    const document = { ...quest, stages: [{ ...quest.stages[0]!, branches: [
      { id: "reply", condition: "", label: "Talk", target_stage_id: null }
    ] }] };
    render(<QuestEditorDialog document={document} node={node} nodes={[node]} transitions={[]}
      renderEffects={(owner) => <span>{owner.owner_kind}:{owner.owner_id}</span>}
      onSave={vi.fn()} onSaveNodeText={vi.fn()} onClose={vi.fn()}
      onCreateTransition={vi.fn()} onUpdateTransition={vi.fn()} onDeleteTransition={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Stage list" }));
    expect(screen.getByText(/Listing an item/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Details: Talk" }));
    expect(screen.getByText("quest_branch:reply")).toBeVisible();
    expect(screen.getByText("quest_outcome:reply")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Close details" }));
    fireEvent.click(screen.getByRole("button", { name: "Add branch" }));
    fireEvent.click(screen.getAllByRole("button", { name: /^Details:/ }).at(-1)!);
    expect(screen.getByText("Save this edit before adding effects.")).toBeVisible();
  });

  it("reports a missing external target without opening a different dialogue", () => {
    const onOpenDialogue = vi.fn();
    const document = { ...quest, stages: [{ ...quest.stages[0]!, branches: [
      { id: "reply", condition: "", label: "Talk", target_stage_id: null }
    ] }] };
    render(<QuestEditorDialog document={document} node={node} nodes={[node]}
      onOpenDialogue={onOpenDialogue} onSave={vi.fn()} onSaveNodeText={vi.fn()} onClose={vi.fn()}
      onCreateTransition={vi.fn()} onUpdateTransition={vi.fn()} onDeleteTransition={vi.fn()}
      transitions={[{ id: "link", source: node.id, target: "gone", data: {
        questBranchId: "reply", questStageId: "stage-one", label: "Talk", relationshipType: "leads_to"
      } }]} />);
    fireEvent.click(screen.getByRole("button", { name: "Stage list" }));
    expect(screen.getByRole("alert")).toHaveTextContent("no longer available");
    expect(onOpenDialogue).not.toHaveBeenCalled();
  });

  it("keeps edits and selection across list and map without a project command", () => {
    const actions = workspace();
    fireEvent.click(screen.getByRole("button", { name: "Stage list" }));
    fireEvent.click(screen.getByRole("button", { name: /1 Find the ledger/ }));
    const title = screen.getByDisplayValue("Find the ledger");
    expect(title.closest("article")).toHaveFocus();
    expect(screen.getByRole("button", { name: /1 Find the ledger/ })).toHaveAttribute("aria-current", "true");
    title.focus();
    fireEvent.change(title, { target: { value: "Find the permit" } });
    expect(title.closest("article")).toHaveAttribute("aria-current", "true");
    fireEvent.click(screen.getByRole("button", { name: "Stage map" }));
    fireEvent.click(screen.getByRole("button", { name: "Stage list" }));
    expect(screen.getByDisplayValue("Find the permit")).toBe(title);
    expect(actions.onSave).not.toHaveBeenCalled();
  });

  it("returns to the launcher without a write after cancel then explicit discard", () => {
    const launcher = document.body.appendChild(document.createElement("button"));
    launcher.focus();
    const view = workspace();
    fireEvent.change(screen.getByLabelText("Objective"), { target: { value: "New objective" } });
    fireEvent.click(screen.getByRole("button", { name: "Story" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByLabelText("Objective")).toHaveValue("New objective");
    expect(view.onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByLabelText("Objective"), { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(view.onClose).toHaveBeenCalledOnce();
    expect(view.onSave).not.toHaveBeenCalled();
    view.unmount();
    expect(launcher).toHaveFocus();
    launcher.remove();
  });

  it("retains a failed draft and retries only the unacknowledged document", async () => {
    const view = workspace();
    view.onSaveNodeText.mockResolvedValue(true);
    view.onSave.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "New summary" } });
    fireEvent.change(screen.getByLabelText("Objective"), { target: { value: "New objective" } });
    fireEvent.click(screen.getByRole("button", { name: "Back to workspace" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not save");
    expect(view.onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Objective")).toHaveValue("New objective");
    fireEvent.click(screen.getByRole("button", { name: "Save quest" }));
    await waitFor(() => expect(view.onClose).toHaveBeenCalledOnce());
    expect(view.onSaveNodeText).toHaveBeenCalledOnce();
    expect(view.onSave).toHaveBeenCalledTimes(2);
  });

  it("edits common Text and exposes style recommendations for all quest prose", () => {
    const onSaveNodeText = vi.fn();
    render(
      <QuestEditorDialog
        document={quest}
        node={node}
        nodes={[node]}
        onClose={vi.fn()}
        onCreateTransition={vi.fn()}
        onDeleteTransition={vi.fn()}
        onSave={vi.fn()}
        onSaveNodeText={onSaveNodeText}
        onUpdateTransition={vi.fn()}
        styleContext={{
          onApproved: vi.fn(),
          persistence: {} as RuntimeApiClient,
          providerConfigured: true,
          sessionId: "session-one"
        }}
        transitions={[]}
      />
    );

    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "The route can be reopened." } });
    fireEvent.click(screen.getByRole("button", { name: "Save: Text" }));
    expect(onSaveNodeText).toHaveBeenCalledWith("The route can be reopened.");

    expect(screen.getByRole("button", { name: "Get style recommendation: Text for Smuggler Route" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Get style recommendation: Objective for Smuggler Route" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Stage list" }));
    expect(screen.getByRole("button", { name: "Get style recommendation: Stage description for Find the ledger" })).toBeInTheDocument();
    expect(screen.getByText("Objective").closest(".dialogue-field-heading")).not.toBeNull();
    expect(screen.getByText("Quest giver").closest(".dialogue-field-heading")).not.toBeNull();
    expect(screen.getByText("Title").closest(".dialogue-field-heading")).not.toBeNull();
  });
});
