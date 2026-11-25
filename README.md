# Axonquill

Draw a tensor network, change its representation, and keep the equation, source code and experiment results beside it in VS Code.
Each board lives in a `*.board.json` file in your research repository.

## Try a contraction

1. Run **Axonquill: Open Example Board** from the Command Palette and save a copy in your workspace.
2. Select **W**, then Shift-click **A** to select both tensors.
3. Choose **Contract** in the inspector. The shared four-dimensional bond disappears. The physical and state indices remain.
4. Undo to recover the original network and its layout.

Run **Axonquill: New Scientific Board** to start from an empty canvas.
Use **Insert** to add a network, equation, note, plot, code reference or a tensor with a custom notation.
The editor works offline, including mathematical typesetting.

## Draw on the grid

Objects store position, width and height in whole cells.
Set a node to 3 × 5 cells and drag it across the canvas. All four edges stay aligned.
The toolbar grid control changes the cell size from its 32 px default.
Use the arrow keys for one-cell moves, Shift + arrows for five cells, and **F** to fit the drawing.
Use **Board actions → Operation sequences** to capture changes and revisit saved steps.
Choose **Export SVG** to save a standalone vector diagram. Equation cards export their LaTeX source as selectable text.

## Use an existing project

Open the research folder in VS Code and save boards anywhere inside it.
Insert a code reference to jump to a workspace file and optional symbol.
Import numeric columns from local CSV or JSON results to plot a snapshot with its source path.
The researcher or coding agent runs the experiment using the project's own commands.

## Work with an agent

An agent with file access can read and edit the board JSON.
For live selection and undoable edits, start **Axonquill** through VS Code's **MCP: List Servers** in a trusted workspace and open a board.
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

## License

Axonquill uses the PolyForm Noncommercial License 1.0.0.
Redistributors must carry Florian Hunecke's attribution notice and the license terms or their URL.
Bundled third-party components have their own licenses.
