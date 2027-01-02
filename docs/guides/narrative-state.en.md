# Conditions and effects

State records what has changed along the current route: a gate opening, an item
moving to another holder or a quest finishing. A relationship describes a fact
about the world; it does not execute a state change on its own.

## Set the starting situation

For an Item initially held by a Character, select their ownership relationship
on Graph. In **Initial holder**, choose the Story Flow, preview the proposed
Item/holder and confirm. Check that the starting owner is the one you intend.

## Add a change at the right step

1. Open the node, transition, Dialogue reply, Quest result or Flow exit where the
   change should happen.
2. Expand **State effects** and choose the action. For a transfer, use **Move item**.
3. Select the Item, **From holder** and **To holder**.
4. Add a readable explanation and choose **Add effect**.
5. If several effects happen there, order them with **Run earlier** / **Run later**.

For example, a guard agrees to help in Dialogue, then gives the key to the player.
Put the transfer on that reply/result, not on the opening conversation line.

## Equip the knight's signet

In a project with a game system, double-click the Item to enter its optional
value, weight, rarity and properties. These do not grant ownership.

1. Confirm Lyra as the initial holder. At the step where she puts on the
   ring, choose **Move item** from **Lyra** to **Equipped by Lyra**.
2. In a later condition choose **Item holder**, the signet and **Equipped by Lyra**.
   Selecting just **Lyra** checks possession, whether worn or not.
3. To give it away, move it from **Equipped by Lyra** to **Torren**.
   Torren now carries it but is not wearing it. Select **Equipped by Torren**
   instead if he puts it on immediately. A party can carry but cannot equip it.

Use the exact starting state for each move. Equipment requires Playback;
Ink and Yarn Spinner cannot reproduce these equipment checks and transfers.

## Require an earlier result

Give the later route a condition that checks the state you need. A condition
controls availability; it does not perform the action. An Item listed as a
reward or connected by an ownership edge is not automatically transferred.

## Choose a flag without typing a formula

1. On the transition where the player gets a permit, open **State effects**.
   Choose **Set flag**, then **Create new flag**. Enter `permit` and add the effect.
2. On a later dialogue reply, quest branch or transition, click the filter
   icon next to **Condition**.
3. Under **Choose a project flag**, select `permit` and **Is set**.
   For a route without a permit, choose **Is not set**.
4. Try both values with the temporary checkbox. It does not change the story.
   Choose **Apply condition**, then save the reply, branch or transition.

The list includes flags from initial states and project effects.
If it is empty, add an effect or type a condition manually.

In **Visual**, choose a type, an object and a check. For example, combine
the `permit` flag with the Sealed Ledger in inventory using **All conditions (AND)**.
Use **Any condition (OR)** if either one is enough. You can also check whether
a node was visited or a quest reached a particular status.

For a locked gate, select **All conditions (AND)**. Choose the key and Mara
as its holder, then add the Find Key quest with status Completed. In the
preview, try another holder to see which check fails. For a route that
depends on a previous answer, choose the dialogue and the specific reply.

Use **Expression** for rules that cannot be shown as dropdowns. Switching
modes alone does not rewrite a rule. Preview values are never saved.

## Save a reusable condition

Open a Requirement node and choose **Configure condition**. Build the check,
choose **Apply condition**, then **Save** the node. **Cancel** inside the
builder discards only the pending check. The description stays separate.
Saving a condition does not automatically block a route.

## Preview ordered consequences

Open an Outcome node and choose **Add step** under **Ordered consequences**.
For example, transfer the key from Mara to the guard, set the gate flag, then
mark the quest completed. Give each step a short explanation. Use the up and
down arrows to change the order.

Choose the flow whose starting state you want to test, then **Preview**.
If a transfer fails, check the expected holder on the highlighted step.
No partial changes are applied. **Save** stores the list on this node;
it does not change item ownership or automatically run the steps in Playback.

## Use one rule at several steps

1. Save a Requirement or Outcome as described above. Select the intended
   flow and open a saved step. On a transition, choose **Edit Story Flow transition**.
2. Under **Condition for this step** or **Consequences for this step**,
   select a rule, choose **Link rule** and confirm. Repeat on another step.
   Linking is a separate change with its own Undo. A default route cannot
   have a condition. For a quest, use a branch with an outgoing flow transition.
3. Choose **Edit shared rule** to review every affected step. Apply the
   condition or save the actions to update all uses. Cancel to leave them alone.
4. To change one use only, choose **Make rule independent**, confirm, then
   **Edit local rule**. **Unlink rule** removes that use, not the original
   node or the step's inline actions. Unlink or detach before clearing a rule.

In Project Aurora · Gate, open **Harbor Inspection**, expand **Outgoing
transitions** and select **Embargo disproved**. Edit the transition.
**Ledger Acquired** is also required by **Present the ledger**. In Playback
try **Begin inspection**, **Persuade Ilya**, then **Present the ledger** and
**Embargo disproved**. Check **State** for `route_open`. If a step is blocked,
check both the inline condition and the linked rule. If the editor shows no
available step, save it and check which flow is selected.

In Playtest, starting at a later line or stage skips the node's entry checks
and actions, not the selected branch's own rules. Start at the beginning to
verify the complete sequence.

## Inspect an event

Open the event and save any text edits before following a link. Participants
and locations describe the scene; a relationship alone never changes state.
Open **Incoming routes and their conditions** to inspect one approach in Flow.
For example, require a permit on the dock route but leave the tunnel open.
Use the entry effects for changes on every arrival, and **Outgoing transitions**
to select an existing continuation rather than drawing a second route.

## Read a rule without leaving the story

In Story, select the check beside a reply, branch or transition to read its
requirement. This describes what the story allows, not a result from a run.
For example, in Aurora choose **Begin inspection** without collecting the permit
in Playback. Open the check under **Show the permit** to see why it failed.
Close it or press Escape to return to the same reply without advancing the story.

## Test a blocked action

Open Playback **Diagnostics**, then **State** or **Facts**. Compare expected and
actual values. A transfer expecting the wrong previous holder is blocked; fix
the earlier transfer, its order or the expected holder in the authoring editor.
Use **Open source** where offered. After editing, restart Playback to retest.
Back restores the earlier test state; Restart returns to the initial situation.

## Exporting the gate

Select the flow containing the gate. JSON and YAML include the bound rule and
the nodes it reads, even when they are not flow members. A detached rule travels
inside its binding. For Ink and Yarn, try a route with `not flags.alarm` and a
shared guard `flags.permit`: both must pass. A per-visit flag action follows
inline actions. Entry checks, atomic quest choices, one-time actions and
item transfers cannot be lowered safely as reusable rules. Choose JSON or YAML
instead. If a dialogue is shared across flows, export one flow at a time.
