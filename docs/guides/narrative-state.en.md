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

Use **Expression** for rules that cannot be shown as dropdowns. Switching
modes alone does not rewrite a rule. Preview values are never saved.

## Test a blocked action

Open Playback **Diagnostics**, then **State** or **Facts**. Compare expected and
actual values. A transfer expecting the wrong previous holder is blocked; fix
the earlier transfer, its order or the expected holder in the authoring editor.
Use **Open source** where offered. After editing, restart Playback to retest.
Back restores the earlier test state; Restart returns to the initial situation.
