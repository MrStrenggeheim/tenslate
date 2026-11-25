# Axonquill

Draw a tensor network, change its representation, and keep the equation, source code and experiment results beside it in VS Code.
Each board lives in a `*.board.json` file in your research repository.

## Try a contraction

1. Run **Axonquill: Open Example Board** from the Command Palette and save a copy in your workspace.
2. Select **W**, then Shift-click **A** to select both tensors.
3. Choose **Contract** in the inspector. The shared four-dimensional bond disappears. The physical and state indices remain.
4. Undo to recover the original network and its layout.

Run **Axonquill: New Scientific Board** to start from an empty canvas.
Use **Insert** to add a network, a tensor component, a Markdown note, a plot, or a code reference.
The editor works offline, including mathematical typesetting.

## Draw on the grid

Objects store position, width and height in whole cells.
Set a node to 3 × 5 cells and drag it across the canvas. All four edges stay aligned.
The toolbar grid control changes the cell size from its 32 px default.
Use the arrow keys for one-cell moves, Shift + arrows for five cells, and **F** to fit the drawing.
Drag across empty canvas to select an area; hold Shift to add another area.
Right-click a tensor, a selection or an index for its actions.
Inspector fields preview valid edits as you type and commit them automatically.
The Undo button and Ctrl/Cmd+Z both step through the board's edit history.
Ctrl/Cmd+A selects board objects on the canvas and text inside an editing field.
Copy, cut, paste and duplicate work on a selection of tensors with their internal connections.
**Sequences**, **Export SVG**, and **JSON** are directly available in the header.
SVG export preserves text source for Markdown and LaTeX.

## Draw indices on the canvas

Select a tensor to reveal an insertion handle on each of its four edges.
Click a handle for an open leg, or drag it onto another tensor to connect the two in one edit.
Click a dimension beside a wire to change it, including symbolic sizes such as `χ`.
The ruler button hides dimension labels for an uncluttered view and restores them when needed.

New ordinary tensors and MPS sites occupy two-by-two grid cells.
In **Canvas settings**, choose **Square** or **Round** for ordinary tensors throughout a board.
The choice travels with the JSON and exported SVG; authored outlines and specialized symbols take precedence.
Tensor symbols and leg count remain readable without color.
The palette distinguishes sage state tensors, blue operators, jade isometries, plum unitaries, graphite COPY nodes and ochre spectra.
Use **Insert → Tensor components** for a scalar, vector, matrix, order-3 tensor, identity wire, COPY node, isometry or unitary with ready-to-connect legs.

## Write a scientific note

Mix Markdown text and LaTeX in the same **Note**.
Use `$…$` for inline math or put `$$` on separate lines around a displayed equation.
Existing equation cards continue to render their original LaTeX source.

## Use an existing project

Open the research folder in VS Code and save boards anywhere inside it.
Insert a code reference to jump to a workspace file and optional symbol.
Import numeric columns from local CSV or JSON results to plot a snapshot with its source path.
The researcher or coding agent runs the experiment using the project's own commands.

## Work with an agent

Open a board in a trusted workspace.
For **native Claude Code**, run **Axonquill: Connect Claude Code** once from the Command Palette, then start a new Claude session in that research project and check `/mcp`.
The command registers a private, project-local stdio server through the Claude CLI.
Use Node.js 22+ and Claude Code on the same machine and operating-system account as the workspace extension host.
For Remote SSH, that means running Claude on the remote host.
If two VS Code windows have the same project open, close the duplicate so the agent can identify the correct editor.
To disconnect, run `claude mcp remove --scope local axonquill` from the project.

For **VS Code chat**, start Axonquill through **MCP: List Servers**.
The server exposes `get_board`, `get_selection` and `apply_operations`.
Read the board first, then send its URI and revision with a batch of semantic operations.
The editor rejects a stale revision or a changed active board.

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
Run `npm run package` to create an installable VSIX under `artifacts/`.
With a desktop VS Code executable and Claude CLI available, set `VSCODE_EXECUTABLE` and run `npm run test:native` to check native MCP discovery and live editing.

## License

Axonquill uses the PolyForm Noncommercial License 1.0.0.
Redistributors must carry Florian Hunecke's attribution notice and the license terms or their URL.
Bundled third-party components have their own licenses.
