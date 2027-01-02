# Build and test a game system

Choose **Create → Tabletop RPG → System builder**. Pick the primary language for rule names. Use **+** if you want to add translations. If you see no builder, check that the project is not set to Narrative.

You can try checks before drawing a graph. These are practice rolls: they do not choose a story branch, spend resources or change a character. Start each exercise with a fresh draft.

## The Sunken Keep: convince the knight

Lyra wants a spectral knight to lower a bridge. She needs a total of 15, including her Persuasion bonus. You only need the rules for this exercise, not a saved adventure.

1. Duplicate **5e (2024)**. The original preset stays unchanged.
2. Open **Checks → Persuasion**. Set **Test target** to **15**. Leave Advantage and Disadvantage off.
3. Choose **Manual**, enter **11** for the die and press **Calculate**. Lyra succeeds: 11 + 4 = 15.
4. Choose **Reset roll** and try **10**. The total is 14, a failure. The target counts as a success on a tie.

Why +4? Charisma 14 gives a modifier of +2. Proficiency adds another +2. On a single d20, ten of the twenty faces pass.

## Add the check to a story

1. In a Tabletop RPG project using the 5e copy, create Lyra as a Character. Add three events to the same flow: **Meet the knight**, **Bridge lowered** and **Find a ford**.
2. Save a **Branch** or **Optional** transition from the encounter to the bridge. Leave a separate way to retreat without a roll. Automatic and default routes do not offer checks.
3. Reopen the transition editor. Under **Game check**, click **+**. Choose **Persuasion**, **Lyra** and target **15**. For a check against a field, the system supplies the target instead.
4. Choose **Bridge lowered** for success and **Find a ford** for failure. **End here** ends that path. Optionally add a requirement for an equipped signet or decrease a resource on failure. Starting values are examples, not changes to Lyra's sheet.
5. Save the check. Hover over the die on the transition in Graph or Flow, or read the summary in Story. Undo removes the last change.

On a saved dialogue reply, choose continuations in that dialogue. On a quest branch with a story route, choose an outgoing route of that branch. Selecting a party member later leaves the actor open. Using the recorded dice total includes the dice bonus but not the character's modifier.

## Rehearse the outcome

1. Start **Playback** and choose the action with the check. If you left the actor open, pick an eligible character. In rehearsal, all project characters form the temporary party.
2. Choose **Virtual → Roll dice**, or **Manual** if the system allows physical dice. Enter each face without bonuses and press **Calculate**. **Cancel** leaves the choice untouched. Checks without dice do not ask for a roll.
3. Read the result and destination. For Lyra, try a manual **10**, then **Back** and **11**. Back restores the previous resources. Opening the trace shows the original result without rolling again.
4. To rehearse only a dialogue or quest, use **Playtest** in its editor. Starting partway through skips node entry checks and effects. A quest playtest shows the destination but stops before entering the next story node.

**Restart** clears rehearsal progress, not the adventure. If the destination is blocked, no rewards or resource changes apply. Go back or restart to try again. Export is not yet available for flows with game checks.

## Play The Sunken Keep

Select **Approach the knight**. Choose **Defend the village's claim** to try Persuasion. An 11 lowers the bridge. A 10 sends you through the crypt. Both the dry stones and the pool lead to the reliquary, but the pool triggers a trap. Choose **Return the stone** to restore the well.

For a route without dice, choose **Search the shield** instead. Lyra can show the signet or give it to Torren. After the handoff only **Torren shows the signet** works.

## Dark City: read the forbidden book

In a new blank system, name the system **Dark City**. This time a **low** roll is good. No attributes or skills are required.

1. In **Resources**, add **Sanity**. Set minimum 0, initial 80 and maximum 100.
2. In **Dice**, add **Percentile**. Choose one d100, sum all, bonus 0. Allow physical dice.
3. In **Checks**, add **Read the book**. Select Percentile, leave the modifier at 0, choose **<=** and select **Sanity** as the target rather than typing 80.
4. Expect an 80% chance. In **Manual**, calculate **80** (success), reset and try **81** (failure). Sanity starts at 80 even after a failed trial.
5. In your story, send success to the clue. On failure, decrease Sanity by 10 and enter **Whispers**. Attach a second check to the next choice with no dice: **Sanity <= 20**. Success enters a hallucination; otherwise end the scene. Try a starting value of 30 and roll 31 to see it happen.

## Fix a formula

In **Formulas**, select attributes by name. With an attribute abbreviated CHA, try `floor(([CHA]-10)/2)`. Set the test value to 14 for 2, then 9 for −1. Expand the calculation steps to see where the result changes.

- **Missing field:** replace the old reference with the current attribute. Renaming a different field to match is not a repair.
- **Division by zero:** check the denominator with your smallest allowed values. Change the formula or the allowed range.
- **Invalid range:** make sure the initial value fits between the minimum and the calculated maximum. Test the lowest maximum too.

Choose **Keep draft**, then create the project or save its settings. To reuse rules elsewhere, see [Share rules and update a project](game-templates.en.md).
