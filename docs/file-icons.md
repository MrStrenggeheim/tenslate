# Board icons in VS Code Explorer

Open the Command Palette, run **Preferences: File Icon Theme**, and select **Seti + TenSlate**.
Explorer shows the teal two-stroke mark beside files such as `contraction.board.json`.
Other files keep the bundled Seti icons, including its light-theme variants.
Choose your previous file icon theme in the same picker to switch back.

Installing TenSlate leaves the current icon theme selected.
VS Code uses one file icon theme at a time, so each other theme controls its own board-file appearance.
For example, stock Seti shows its JSON glyph, and **None** hides file icons.
The color theme is a separate preference.

The mapping uses the compound file extension `board.json`.
Boards retain the JSON language ID, board schema completion and validation, and the TenSlate custom editor.
VS Code generates Explorer classes for compound suffixes and resolves them through the active theme. [File icon theme guide](https://code.visualstudio.com/api/extension-guides/file-icon-theme) · [Filename matching source](https://github.com/microsoft/vscode/blob/661626d0e72f97806550790a98fb87116c9db825/src/vs/editor/common/services/getIconClasses.ts) · [Theme renderer](https://github.com/microsoft/vscode/blob/661626d0e72f97806550790a98fb87116c9db825/src/vs/workbench/services/themes/browser/fileIconThemeData.ts)

## Bundled Seti sources

The theme snapshots the Seti mappings and font from VS Code 1.148.0.
TenSlate adds one SVG definition and its board suffix association and adjusts the local font path. [VS Code source revision](https://github.com/microsoft/vscode/tree/661626d0e72f97806550790a98fb87116c9db825/extensions/theme-seti) · [Seti UI source revision](https://github.com/jesseweed/seti-ui/tree/2d6c5e68b4ded73c92dac291845ee44e1182d511)

The VS Code mappings and Jesse Weed’s Seti UI assets carry their upstream MIT licenses. [Microsoft license](../assets/seti/LICENSE-vscode.txt) · [Jesse Weed license](../assets/seti/LICENSE-seti.md) · [Upstream third-party notices](../assets/seti/ThirdPartyNotices.txt)

## Native verification

With a desktop VS Code executable, run `VSCODE_EXECUTABLE=/path/to/code node test/integration/file-icons.cjs` in a graphical session.
The test uses disposable profiles for stock Seti, Seti + TenSlate, and disabled icons.
It inspects Explorer’s rendered icons for a board, ordinary JSON, and JavaScript.
