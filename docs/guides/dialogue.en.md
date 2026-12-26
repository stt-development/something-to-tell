# Branching dialogue

A Dialogue combines speakers, spoken lines, choices and results. Create the
participating Characters on Graph first, then create and double-click a Dialogue.

## Write the conversation

The editor fills the workspace. Use the back arrow to return to your previous
view. You can save the draft, discard pending edits or cancel to keep writing.
Discard does not undo actions you already saved.

The undo and redo buttons cover the last ten draft edits. Open **Details**
on the relevant item for effects and export identifiers. Escape closes
the panel without clearing your input.

In **Script**, press Enter in a line to insert a turn before its previous
continuation. With two speakers, the other participant speaks next.
Press Shift+Enter to start a new paragraph in the same line.

Select an answer in **Branches** to preview its continuation without choosing
for the player. **Go to** links lead to shared or repeated turns. Look at the
bottom of the list for sections unreachable from the entry.

Open **Dialogue map** to see how turns connect. On an empty map, choose a speaker and **Add line**, or start with **Add choice**.
Select the question to add answers. Each new turn has its own card.
**Compact blocks** groups consecutive lines without changing their order. Select a row and return to **Script** to reach
that exact line.

Drag from the right port of an answer to the left port of its continuation.
Drop on empty space to add a line or choice, or end the conversation. With
the keyboard, press Enter on the answer and choose **Next**. Cancelling
creates nothing.

Drag blocks by their headers. Use the controls at the bottom to zoom,
compact blocks or restore automatic layout. The highlighted path shows
a route to the selected answer without checking its availability.

Select a turn or answer on the map and choose **External outcomes** to open
its connections. Different answers can lead to the same event. Creating an
outcome also saves the current dialogue turns.

1. Find Characters in the participant search and add them to the conversation.
2. Choose **Add line**, select its **Speaker** and write the line's **Text**.
3. Add another line or **Add choice**. A choice contains a prompt and replies.
4. Give every reply readable text and choose its next conversation element or
   ending. Link the first line to the choice using its next-element control.
5. Set the intended opening element as entry. Reordering cards for readability
   does not replace explicit next-element choices.
6. Choose **Save dialogue**. Resolve validation messages beneath the affected
   elements before expecting the conversation to execute correctly.

## Connect a result to the story

For a reply such as *Please open the gate*, add an outcome pointing to an existing
Event or create an Event in the outcome editor. The result connection appears on
Graph. Use **Add to flow** to make it part of the current story's order, or choose
an existing/new side flow for a longer branch. A semantic-only outcome does not
automatically execute another story step.

## Try and revise

Play a flow containing the Dialogue. Follow its lines and choose replies. If a
reply is blocked, inspect its condition and current state instead of removing the
condition just to make it available. Return to authoring and save the Dialogue
after a correction; restart Playback to test the new version.

Reassign lines before removing a speaker used by them. Closing an editor is not
a replacement for **Save dialogue**. Style recommendations and issue messages
are available beside the relevant text or problem element.

## Test a condition

Use the button beside the answer condition. Set temporary values to see what blocks the choice without changing the story state. Apply the rule or close the panel to leave it unchanged. For text-only rules, edit the original expression directly in the field.

## Playtest the draft

Starting at the authored beginning runs the node's entry checks and effects.
Choosing a later line or prompt skips those checks and effects, not the branch rules.
Earlier actions are not replayed. For example, if Mara hands over a key on
entry, a jump will not transfer it. Start from the beginning to test the handover.
A final line still applies its own outcome when you start directly on it.

Choose **Playtest**, select a starting point and choose **Start playtest**. To test `flags.permit`, check `permit` before starting. Unavailable options show why they are locked.

Choose an answer. Click a line or the pencil beside a reply to edit it. **Back** reverses one step and its effects. **Restart** returns to the starting point and flag selection. Playtest ends at the edge of this node. To check a transition to another node, play the whole flow.

## Example: Project Aurora · Gate

On the start screen, choose **Open** and select **Project Aurora · Gate** in the default project folder. The desktop app adds this editable example once. You can save your changes. Deleting the project removes it permanently.

With the main flow selected, open **Dockmaster Warning**. Choose **Playtest** and start at the first line.

1. Check the temporary flag `permit` and choose **Show the permit**. Ilya lets you pass.
2. Close Playtest and start again without the flag. The permit is unavailable. Choose **Persuade Ilya** for the same result.
3. Choose **Restart**, start the playtest again and choose **Walk away**. The conversation ends without transferring the ledger.

Temporary Playtest flags do not carry over to full Playback. In a new Gate example,
play **Main Story** from Graph and choose **Collect a permit before inspection**,
then **Show the permit**, **Present the ledger** and **Embargo disproved**.
Restart and choose **Begin inspection** to try the conversation without a permit.

In an older copy without the permit route, add a **Set flag** state effect
with the name `permit` to the **Begin inspection** transition and restart Playback.

## Right-click menu

A new card appears where you opened the menu. Its position resets when you auto-arrange the map or reopen the editor.

Right-click empty map space to add a line or choice. Right-click a question to add an answer, or right-click an answer to choose its continuation or end the conversation.

In the list, right-click a card outside its text fields. Text fields keep the native editing menu.
