# Share rules and update a project

A template is a starting point. Each project keeps its own rules, so a change in the library cannot silently change an adventure.

## Send a template

1. While creating a Tabletop RPG project, open **System builder** and [build or copy a system](game-system.en.md).
2. Choose **Save to library**, give it a name and select **Save as new template**. To share rules already in a project, open its builder in settings and save them as a new template.
3. In the template library, find the saved version and choose **Export .sttrules**. Send the downloaded file. It contains the rules, not the story, characters or trial rolls.

## Use a file on another computer

Start a new Tabletop RPG project, open the builder, select **Import .sttrules** and choose the file. Check its name and version. Give your copy a distinct name if one already exists.

- **Use in project** loads the draft without adding a template to the library. Choose **Keep draft** and create the project. You can now work without the sender's library.
- **Import as copy** adds an independent template to your library. It does not replace the current draft. Duplicate the imported template when you want to use it.

## Edit just one character

Double-click a Character and expand **Character sheet**. In the Dark City example, leave Sanity blank to inherit 80, or enter 70 and save. Reopen the sheet to check the change. Other investigators still inherit 80.

Use **Trial resources** for temporary changes. They are not saved. To follow a calculated result, expand **Calculated values** and open the field. Change the inputs, not the result.

## Update an existing project

For a project-only edit, open **Project settings → System builder**, edit the rules and keep the draft. To review a newer library version instead, choose **Compare with library** in settings and select the template.

Review each conflict. If a maximum falls from 100 to 60, first ensure the template starts at 60 or less. A character with 70 still needs a decision: set a valid value or remove the override to inherit the new default. If there is no shared version, review this as a replacement.

For a library update, confirm **Apply this revision when saving settings**. Save settings, check the character sheets, then [save the project](projects.en.md). Use Undo immediately if the result is wrong.
