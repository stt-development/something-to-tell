# Create an adventure with checks

A check lets one choice lead to different places. For example, a guard opens the gate on success and sends the party through a tunnel on failure. To play first, [try The Sunken Keep](sunken-keep.en.md).

## Prepare the campaign

1. Choose **Create → Tabletop RPG**. Give the project a name and [choose or build a system](game-system.en.md) with a Persuasion check. Finish creating the project.
2. Add a character, open their sheet and set the values the check uses. [Character sheets and rules](game-templates.en.md) explains how to adjust them.
3. Create three events in one story flow: **At the gate**, **Courtyard** and **Tunnel**. Mark the gate as the start. Draw a story transition from the gate to the courtyard and label it **Ask to enter**. A relationship alone does not move the party.

## Choose the outcomes

1. Open the gate event. Expand **Outgoing transitions**, select **Ask to enter** and choose **Edit Story Flow transition → Add check**.
2. Select **Persuasion**. Choose the character or let the group choose a member during play. Set **Target** to **15**.
3. For **Success**, select the courtyard. For **Failure**, select the tunnel. Use **End here** only when that outcome should stop play.
4. Save the check and review the transition in Story. No dice are rolled when you save.

## Test, then play

- In Playback choose **Ask to enter → Manual**. With a +4 bonus, enter **10** for the die and press **Calculate**. You should reach the tunnel. Go back and try **11** to reach the courtyard.
- Save the project. Open **GM mode**, enter a new party name, choose the adventure and check the participating characters. Press **Start session**. Playback decisions do not carry over.
- Each party plays the version it started with. To use revised story branches, save the edits and start a new party. To resume an existing game, [open the same party](sunken-keep.en.md).
