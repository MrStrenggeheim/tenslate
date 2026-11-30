# TenSlate

Draw a tensor network, change its representation, and keep the equation, source code and experiment results beside it in VS Code.
Each board lives in a `*.board.json` file in your research repository.
TenSlate is the new display name for AxonQuill.
The Marketplace extension ID is `FlorianHunecke.tenslate`. Uninstall the previous AxonQuill VSIX before installing TenSlate to avoid duplicate editor registrations.
Board schema version 1, the `axonquill.board` editor, `axonquill.*` commands and settings, and the `axonquill-boards` icon theme ID retain their identifiers.
Choose **Seti + TenSlate** in VS Code’s **Preferences: File Icon Theme** to show the board mark in Explorer.
[Configure board file icons](file-icons.md).

## Try a contraction

1. Run **TenSlate: Create Board from Example** from the Command Palette and save a copy in your workspace.
2. Select **A11**, then Shift-click **A12** to select both tensors.
3. Choose **Contract** from the selection actions. The shared four-dimensional bond disappears. The external indices of the two sites remain.
4. Undo to recover the original network and its layout.

Run **TenSlate: New Scientific Board** to start from an empty canvas.
Open **Insert**, press **I**, or right-click an empty spot on the canvas to add something there.
The editor works offline, including mathematical typesetting.

## Choose what to insert

| Collection | Use it for |
| --- | --- |
| **Components** | Add one object. Choose **Tensor** for a general tensor or a preset such as Matrix. Notes, plots, code references and blank circuits are peer object types. |
| **Examples** | Start from a ready-made network or a worked circuit, such as a matrix product state or quantum teleportation. |
| **Custom blocks** | Create, insert, edit, or remove reusable tensor shapes defined on this board. |

The picker stays centered in the exposed canvas while you browse. Long lists scroll inside it.
Type a name or abbreviation such as **Matrix** or **MPO** to search across collections.
A custom definition travels with the board file. Remove its live and saved-step usages before deleting the definition.

## Draw on the grid

Objects store position, width and height in whole cells.
Set a node to 3 × 5 cells and drag it across the canvas. All four edges stay aligned.
Open the zoom percentage menu for grid size, tensor shape, index dimensions, and the zoom slider.
Use the arrow keys for one-cell moves, Shift + arrows for five cells, and **F** or the dock’s corner icon to fit the current view.
With a selection, the corner icon gains a dot and frames the selected objects or the tensors attached to the selected index. With no selection, it frames the whole board. Use **F2** to edit a selected object.
Drag across empty canvas to select an area; hold Shift to add another area.
Right-click a tensor, a selection or an index for its actions.
Select an object to see its actions beside **Insert**.
Select multiple objects to align them or distribute their spacing in whole grid cells.
A click selects an object.
Choose **Edit**, double-click the object, or press **F2** to edit it.
An inspector opened for an edit closes when you deselect.
Open **Inspect** to keep the sidebar available between selections.
Press **Escape**, click **×**, or toggle **Inspect** to close it.
Geometry and Indices start expanded in Properties. Collapse either section to remember its state in this editor.
On narrow screens, Properties opens as a bottom sheet.
If opening Properties would obscure an otherwise fully visible diagram, the editor makes room for it.
Closing Properties restores the earlier view unless you have navigated during editing.
Inspector fields preview valid edits as you type and commit them automatically.
The Undo button and Ctrl/Cmd+Z both step through the board's edit history.
Ctrl/Cmd+A selects board objects on the canvas and text inside an editing field.
Copy, cut, paste and duplicate work on a selection of tensors with their internal connections.
Click the board name beside the logo for export, board JSON, and shortcuts. Undo and Redo appear just before Inspect when space permits and in the board menu on narrow screens.
**Insert** and **Fit board** are directly reachable from the workspace.
Before opening JSON from the canvas, TenSlate saves the current board.
Discarding later changes in the JSON editor returns to that saved canvas.
SVG export preserves text source for Markdown and LaTeX.

## Draw indices on the canvas

Click an existing index or its free end to select it. Drag the free end to another tensor to connect it.
Select a tensor to reveal an insertion handle on each of its four edges.
Click a handle for an open leg, or drag it onto another tensor to connect the two in one edit.
If the selected edge already has an index, a click adds the new leg on a neighboring diagonal.
Drop on an existing open tip to use that leg, or drop on the tensor to add a new axis.
Double-click the index label beside a wire to rename it, or double-click its dimension to change its size.
Select an unnamed bond to reveal **Add label**. Labels can name a quantity such as `k`, while dimensions can be numeric or symbolic, such as `χ`.
The stable index ID keeps the same tensors connected when its label changes.
Target a wire to work with its index. Open **Indices** when editing individual connections in Properties.
Select or focus an index row to highlight its wire on the canvas.
Edit the index label, dimension, or angle in the row, or use its Connect, Disconnect, and Delete controls.
Drag a selected wire’s attachment handle to pin it in 15° steps.
Drag farther out or hold Shift for 5° steps, or type an exact angle in the inspector.
The reset icon returns a pinned anchor to Auto.
Use **Cut bond** or Ctrl/Cmd+X to leave open legs, and **Delete index** or Delete to remove the selected wire and all its attached legs.
Board edits save automatically, including agent changes, undo, and redo.
**Show index dimensions** in the zoom menu controls dimension labels.
Open legs on a round tensor attach to its outline and end on a straight line along each side.
The PEPS template uses horizontal and vertical lattice bonds and bottom-right physical legs.

New ordinary tensors and MPS sites occupy two-by-two grid cells.
In the zoom menu, choose **Square** or **Round** for ordinary tensors throughout a board.
The choice travels with the JSON and exported SVG; authored outlines and specialized symbols take precedence.
Tensor symbols and leg count remain readable without color.
The palette distinguishes sage state tensors, blue operators, jade isometries, plum unitaries, graphite COPY nodes and ochre spectra.
Use **Insert → Components → Tensor** for a scalar, vector, matrix, order-3 tensor, identity wire, COPY node, isometry or unitary with ready-to-connect legs.

## Draw a quantum circuit

Choose **Quantum teleportation** under **Examples** to see a complete worked circuit or **Quantum circuit** under **Components** to start with two qubit wires.
Select a circuit and hover over a free qubit slot to place a gate.
With the keyboard, Tab to the first free slot, use the arrow keys to find another, and press Enter to open the gate picker.
Double-click a circuit, gate, column, or wire label to edit it in place, or focus it and press **F2**.
Drag a gate to move it, or drag its target, control, classical condition, or measurement destination to reassign that endpoint.
Use the plus controls below the wires and after the column headers to extend the circuit.
Select a gate, wire, or column to use its toolbar actions or press Delete.
Right-click a part for more actions, including gate settings.
Use **Fit selection** in the Properties header to frame the selected object.
The SVG export uses the same circuit drawing as the board.

## Write a scientific note

Mix Markdown text and LaTeX in the same **Note**.
Use `$…$` for inline math or put `$$` on separate lines around a displayed equation.
Existing equation cards continue to render their original LaTeX source.

## Record and revisit a sequence

Open the inspector and choose **Sequences** to review saved history.
History starts collapsed on first visit. The editor remembers your explicit panel choice.
Choose **New**, type a name in the sequence picker, and press Enter to capture the starting canvas. Escape cancels.
Open the **⋯** menu beside the sequence picker to rename, duplicate, or delete the selected sequence.
Rename the sequence in the picker row, or rename an individual step in its row.
Select a step or use **Previous** and **Next** to preview saved snapshots without changing the board file.
Choose **Back to current board** to leave a preview, or **Restore this step** to apply the saved state in one undoable edit.
After editing the canvas, insert a snapshot before or after a step.
Use a step's actions to rename, move, or delete it.
If the canvas has uncaptured changes, use **Capture step** beside the playback controls or undo the edits to resume playback.
When a board object is selected, switch between **Sequences** and **Properties** in the same sidebar.

## Use an existing project

Open a board on its own or open the research folder in VS Code.
Use **TenSlate: Open Board** in the Command Palette to open an existing `*.board.json` file.
Use **TenSlate: Create Board from Example** to save an editable copy of the worked example.
Pick a file when inserting a code reference or a plot, including when no folder is open.
Code references open the file beside the board and can jump to a symbol or line.
Plots import numeric columns from CSV or JSON and save a snapshot in the board.
Use **Open source file** to inspect the plot data and **Refresh from file** to update the snapshot using the saved columns and current axis labels.
Use **Choose source file…** on either object to replace or reauthorize its file.
External file picks are remembered for that board in your VS Code profile.
If you move or share the board, pick the external file again on the receiving board.
The researcher or coding agent runs the experiment using the project's own commands.

## Work with an agent

Open a trusted workspace containing your research project.
TenSlate automatically registers its private MCP server for native Claude Code with local project scope.
Start Claude in that project and look for `axonquill` in `/mcp`.
[Read the MCP bridge guide](mcp-bridge.md).
Reconnect MCP or start a new Claude session if it was already running during setup.
Run Claude Code on the same machine and operating-system account as the VS Code workspace extension host.
For Remote SSH, that means running Claude on the remote host.
If two VS Code windows have the same project open, close the duplicate so the agent can identify the correct editor.
To disconnect, disable **TenSlate › Claude: Auto Connect**, then run `claude mcp remove --scope local axonquill` from the project.

For **VS Code chat**, start TenSlate through **MCP: List Servers**.
Use `get_board`, `get_selection`, or `get_sequences` to inspect the live board.
Use `describe_operations` to discover the arguments for steps, indices, tensor transformations, and other board edits.
Read the board first, then send its URI and revision with a batch of semantic operations.
The editor rejects a stale revision or a changed active board.
Other tools cover opening and creating boards, selection, copying, plot import and refresh, code navigation, SVG, save, and undo/redo.

Try asking your agent: “Duplicate the selected tensors, move the copy six cells down, and contract its internal bonds. Keep the original diagram.”

## Extend the notation

Define a board-local kind with an ID, a label and a shape, then add instances with ordered tensor axes.
Custom kinds inherit the editor's inspector, grid placement and symbolic tensor operations.
An agent can define an entirely new convex outline by supplying its normalized polygon vertices in the board JSON.
The bundled `docs/board-format.md` describes each operation and includes a complete isometry example.
The JSON Schema in `schema/board.schema.json` supplies completions when editing a board as JSON.

## Develop and test

Use Node.js 22.12+ or 24 and VS Code 1.102 or newer.
Run `npm ci`, `npm run build` and `npm test`, then press **F5** to start an Extension Development Host.
Run `npm run test:host` for desktop integration tests, using `xvfb-run -a` on headless Linux.
Run `npm run package` to create `artifacts/TenSlate-<version>.vsix`.
With a desktop VS Code executable and Claude CLI available, set `VSCODE_EXECUTABLE` and run `npm run test:native` to check native MCP discovery and live editing.

## License

TenSlate uses the PolyForm Noncommercial License 1.0.0.
Redistributors must carry Florian Hunecke's attribution notice and the license terms or their URL.
Bundled third-party components have their own licenses.
