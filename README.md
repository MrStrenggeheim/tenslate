# TenSlate

Draw tensor networks and quantum circuits in VS Code. Keep the equation, source, and experimental results on the same board.

![Nine round PEPS tensors on a square lattice beside a typeset note and an example residual plot](docs/marketplace/PEPS.png)

**Try the board above.** Run **TenSlate: Create Board from Example** from the Command Palette. Select **A11**, Shift-click **A12**, and choose **Contract** to sum over their shared virtual bond.

## Build a tensor network

![Five round tensor sites in a matrix product state with one physical leg per site](docs/marketplace/matrix-product-state.png)

Start from a lattice, ring, or matrix product state. Drag between tensors to connect indices, then split, fuse, or contract your network. Save intermediate steps and revisit them from the inspector.

## Edit a quantum circuit

![Quantum teleportation circuit showing Bell pair preparation, measurement, and classically controlled corrections](docs/marketplace/teleportation.png)

Choose **Insert → Examples → Quantum teleportation**. Move a gate, edit its controls, or add a qubit wire directly on the canvas.

Boards are ordinary `*.board.json` files you can version with your research. Export a diagram as SVG or let a coding agent edit the board through MCP.

[Editor guide](docs/editor-guide.md) · [Agent integration](docs/mcp-bridge.md) · [Board format](docs/board-format.md) · [Noncommercial license](LICENSE)
