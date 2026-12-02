# Your first story

Start with a small event and two possible endings. You do not need a Scene to
write a story; add Scenes later when grouping becomes useful.

## Install on Windows

Windows11 x64 needs the **Microsoft Visual C++ v14 Redistributable (x64)**.
If the installer reports that it is missing or outdated, choose **Yes** to open
[Microsoft's download page](https://learn.microsoft.com/en-us/cpp/windows/latest-supported-vc-redist).
Download and install the latest **x64** package, then run the app installer again.
The x86 package alone is not enough. You do not need to install Visual Studio.

Choosing **No** stops installation without opening the browser. The app installer
does not download or install this prerequisite for you. Once it is installed,
local projects can be used offline.

The installer uses **Microsoft WebView2 Runtime** already present on Windows.
If it is missing, the installer downloads it from Microsoft; this requires an
internet connection. Read the separate Microsoft terms and select the acceptance
checkbox to continue, or cancel. Those terms apply to WebView2, not to the app
licensed under the GPL. WebView2 includes Microsoft Defender SmartScreen,
which collects and sends information to Microsoft. See
[Microsoft privacy](https://aka.ms/privacy) and
[SmartScreen details](https://learn.microsoft.com/en-us/microsoft-edge/privacy-whitepaper#smartscreen).
WebView2 can continue to receive updates from Microsoft.

## Create a project

![Start menu with Create, Open and User guides](assets/getting-started/start.en.png)

1. On the start screen, choose **Create**.
2. Enter a name, such as **The Locked Gate**, and an optional description.
3. Keep the suggested parent directory or choose another folder. For a first
   project, keep local storage; AI assistance is optional.
4. Choose **Create**. The workspace opens on your new project.

## Add the first action

1. Open the project sidebar and create a Story Flow named **The Gate**.
2. Switch to **Flow**. Use an offered starter action to add an Event.
3. Name it **Arrive at the gate** and write what the reader sees.
4. Use **Continue from** on that element. Create a new Event named **Enter**.
5. Continue again from the first element to a second Event named **Leave**.
6. Give the two transitions meaningful labels. Use branching transitions for
   alternatives rather than drawing ordinary relationships.

The first element is the flow entry. Follow the arrows to check the order.

## Read and try the result

- **Graph** is the workspace for arranging the story's elements and relationships.
- **Flow** shows the selected story's order and branches.
- **Story** presents that story as text.
- The Play button starts **Playback**, where you can try available choices.

Try both endings. Use Back or Restart in Playback to explore another route.
Playback does not rewrite your authored story. Return to authoring to edit it.

## Save and continue

Choose **Save** in the header. When closing a changed project, choose Save to keep
the changes, Discard to return to the last save, or Cancel to keep working.

Next: [projects and saving](projects.en.md) and [working on the graph](canvas.en.md).
