# Quests

Use a Quest for an objective with intermediate stages and possible results,
rather than putting the entire task into a description or a free-form tag.

## Define the objective

The editor fills the workspace. Use the back arrow to return to your previous
view. Save, discard pending edits or cancel to keep editing. Discard does not
undo actions you already saved.

The undo and redo buttons cover the last ten draft edits. Open **Details**
on the relevant item for effects and export identifiers. Escape closes
the panel without clearing your input.

Quests open on the **Stage map**. Set the objective, giver, requirements and
rewards on the left. The flag marks the entry. Stages without a path from it
are marked unreachable. Open **Stage list** for detailed editing.

Select a stage title to edit it. Drag from the header to another stage to
create a branch, or drag from a branch to change its target. With the keyboard,
use **Add branch** and choose **Internal target**. Multiple branches may share
one stage. Review the affected connection counts before deleting a stage.

Select a stage or branch and open the list. Focus moves to the same item.
Edit its description or target and return to the map. Moving a stage up or down
in the list never changes the route.

If a branch points to a Dialogue, select it and choose **Open dialogue**.
Use the quest name at the top to return. Saving or discarding dialogue edits
leaves the quest draft intact. Opening a dialogue for editing does not trigger
it in the story.

1. Create a Quest and open it by double-clicking.
2. Write its general text and **Objective**. Select a **Quest giver** when useful.
3. Use the searchable **Requirements** and **Rewards** lists to select existing
   elements. Create missing story elements on Graph before selecting them.
4. Add stages, give them names and descriptions and choose the entry stage.

## Author branches

1. Add a branch to a stage and give it a meaningful label, such as *Find the key*.
2. Set a condition when the route should require an earlier action.
3. Choose either an internal target stage or an external outcome/ending.
4. For an external result, choose an existing target or create a new node.
5. Use the outcome's Story Flow action if it should continue the executable story.
6. Choose **Save quest** and resolve messages beneath incomplete branches.

Reordering stages helps organise the editor; explicit branch targets determine
the path. Removing a stage or outcome can affect routes that refer to it, so
review the warning before confirming deletion.

## Rewards and state

Selecting an Item as a reward describes the reward. If completing a branch must
actually transfer it during Playback, add a **State effect** at that result and
choose the Item and its old/new holder. Test the transfer in Playback state.

Style assistance can help with Objective and stage descriptions. Review any
proposed text before accepting; it does not design correct branches for you.

## Test a condition

Use the button beside the branch condition. Set temporary values to see what blocks the choice without changing the story state. Apply the rule or close the panel to leave it unchanged. For text-only rules, edit the original expression directly in the field.

## Transfer an item once

Listing a reward does not change who holds it. Save the branch and open its details. To give an item on a transition, add a transfer effect on the branch or its outcome, not both. Choose the current and new holders. Effects within a list run from top to bottom. Use the once policy for a one-time reward.

## Redirect a branch

On the **Stage map**, drag the plus in the header to the white input on the left of another stage to create a branch. To change one, drag its arrowhead or the dot beside its name. Alternatively, click the arrow and change **Internal target**. Clear that target before adding an external outcome. **Requirements** and **Rewards** above the map focus their search fields.

## Playtest the draft

Starting at the authored beginning runs the node's entry checks and effects.
Choosing a later stage skips those checks and effects, not the branch rules.
Earlier actions are not replayed. For example, if Mara hands over a key on
entry, a jump will not transfer it. Start from the beginning to test the handover.

Choose **Playtest**, select a starting point and choose **Start playtest**. To test `flags.permit`, check `permit` before starting. Unavailable options show why they are locked.

Click a visited branch or the pencil beside an option to edit it. Check the old and new holders below the result. **Back** reverses one step and its effects. **Restart** returns to the starting point and flag selection. Playtest ends at the edge of this node. To check a transition to another node, play the whole flow.

## Example: Project Aurora · Gate

On the start screen, choose **Open** and select **Project Aurora · Gate** in the default project folder. The desktop app adds this editable example once. You can save your changes. Deleting the project removes it permanently.

With the main flow selected, open **Smuggler Route**. Choose **Playtest** and start from **Secure the sealed ledger**. Check `map` then start and choose **Take the tunnel**. Look for one transfer of the ledger from Ilya to the party. Go back and repeat the choice: there should still be only one transfer. Without the flag the tunnel is locked.

## Right-click menu

A new card appears where you opened the menu. Its position resets when you auto-arrange the map or reopen the editor.

Right-click a stage or branch to see its actions. Drag the stage plus or a branch port to empty space. Choose a new stage, an existing internal target or an external outcome. Escape cancels the choice. Undo removes a newly linked stage and its connection in one step.

In the list, right-click a card outside its text fields. Text fields keep the native editing menu.
