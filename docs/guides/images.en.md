# Images and portraits

In a fresh **Project Aurora · Gate** example, open Glass Harbor on the opening
scene, the portrait on Ilya Voss or the book on Sealed Ledger. Existing projects
are never overwritten when examples change.

## Add a picture

1. Double-click a character on the graph. Click the grey square at the top left. If a thumbnail is already there, click it and choose **Images** in the viewer.
2. Select an existing picture or import, drop or paste a file into the window.
   Use a still PNG, JPEG or WebP up to 20 MiB, 24 megapixels and 8192 pixels per side.
3. Use the star to choose the main picture. The arrows change viewing order.
   Save the gallery. To adjust framing, reopen it and use **Thumbnail crop**.
   The original stays unchanged. Cancel to leave assignments as they were.
4. Save the project. Images travel with a local project copy made with **Save As**.

Try a scene or location cover, an item icon, a faction emblem or an illustration
on lore, an event or a quest. Save a new quest stage before adding its picture.
Dialogue uses the characters' portraits.

## Generate and refine an image

1. Open **Project settings → Image generator**. Use the shared OpenAI profile or choose a separate one. Select a GPT Image model and save the settings. Clear the model to disable generation.
2. In a node gallery or the image library, choose **Generate** next to **Import image**. Describe the subject, for example: “A ruined watchtower in fog, watercolor, wide landscape.” Select **Generate**.
3. Review the preview. Enter a change such as “Keep the tower, add warm light in the upper window” and choose **Apply changes**. Each change starts from the latest preview.
4. Choose **Use image**. In the library this imports the picture immediately. In a node gallery, choose the main picture if needed and **Save** the gallery. **Cancel** in the generator discards the preview.

OpenAI receives your prompt and, for corrections, the current preview. Node text is not added automatically. Each request may incur a charge, even if you close the window before it finishes.

## Find the original files

For a local project, open the `.narrative` folder, then **assets** and the folder
starting with **images-**. You can copy pictures out. Change **Name** in the image
library and select **Save** to rename the local file, for example `Glass Harbor-7b21e493.jpg`.
The suffix keeps pictures with the same title distinct. Use the library to replace
or delete pictures: renaming or editing files in place can break links.
Older projects move their pictures here automatically on open. Back up the entire
project folder. With PostgreSQL, originals stay on the server. Use **Save As**
to make a local copy with pictures.

## View or hide

Click a thumbnail or focus it and press Enter. Drag to pan, use the arrows to
browse and the percentage to return to actual size. Download keeps the original.
Escape leaves fullscreen first, then closes the viewer.

Story and the library show the full picture, even when the graph thumbnail is cropped.
In Story, switch **Show illustrations** off for text alone. The choice stays
on this device and does not change the story, playback choices or text exports.

## Replace or recover

Open **Image library** in the top bar. Search by name and check the uses before
choosing **Replace everywhere**. Record creator, source and license here.
To change just one use, unlink the picture in that gallery and attach another.

If an original is missing, keep working with the text. Replace the missing file
from your copy or open an intact backup of the entire project. Filter by
**Unused only** to remove an unassigned picture. Undo can restore a recent
change; saved versions may still need the file, so space may not free immediately.
