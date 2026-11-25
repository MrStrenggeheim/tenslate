# Editing an Axonquill board

Open [the basis expansion example](../examples/contraction.board.json) to see two tensors, an equation and an illustrative residual plot together.
Select **W** and **A** and contract them.
Their four-dimensional shared index disappears, leaving the eight-dimensional physical index and the three-dimensional state index in that order.
Undo restores the two tensors and their original positions.

## Document fields

| Field | Meaning |
| --- | --- |
| `schemaVersion` | Integer document version, currently 1. |
| `grid` | Cell size in pixels at 100% zoom, from 8 to 128. |
| `tensorShape` | Optional board convention for ordinary tensors: `square` (default) or `round`. |
| `nodes` | Tensor, equation, note, code, plot and custom notation objects. |
| `indices` | Index IDs and their positive integer or symbolic dimensions. |
| `output` | Index IDs retained in the result, in axis order. |
| `notations` | Board-local names and shapes for custom tensor kinds. |
| `sequences` | Optional named sequences with saved frames and a current position. |

Store each object's position and size as integer cell counts in `x`, `y`, `w` and `h`.
A 3-by-5 component on the default 32-pixel grid occupies 96 by 160 pixels.
Changing the grid size preserves every object's cell coordinates.

Each tensor's `axes` array records axis order.
An axis has its own stable `id`, an `index` reference and a `side` for drawing the port.
Two occurrences of one index on the same tensor form a trace when that index is summed.
An index appearing on three or more axes forms a hyperedge.
Any shared index listed in `output` survives contraction once, as in batched matrix multiplication.
Removing an index from `output` designates it for summation when its last occurrences are inside the contracted region.

Store Markdown and LaTeX together in the `text` of a `note` node.
For example, `"text":"**Bond dimension** $\\chi = 4$"` mixes Markdown emphasis and inline math.
Legacy `equation` nodes accept raw TeX.
Code references carry a workspace-relative `path`, with an optional `symbol` or one-based `line`.
Plots carry a source `path`, optional `xLabel` and `yLabel`, and a snapshot of numeric `[x,y]` pairs in `points`.
The example CSV contains illustrative data.

## Add a graphical notation

For a standard component, use `{"op":"primitive","name":"isometry","id":"W","x":2,"y":4,"dim":"χ"}`.
Supported names are `scalar`, `vector`, `matrix`, `order3`, `operator`, `identity`, `copy`, `isometry` and `unitary`.
The set of symbols, shapes, ordered legs and color roles is defined in `media/notation.js`.

For a tensor with a distinct outline, define a board-local kind and use its ID on each instance.
The following batch adds a three-by-five isometry with two physical legs and one symbolic bond leg.

```json
[
  {"op":"defineNotation","notation":{"id":"isometry","label":"Isometry","shape":"triangle"}},
  {"op":"add","kind":"isometry","id":"W","label":"W","x":3,"y":4,"w":3,"h":5},
  {"op":"leg","id":"W","dim":2,"side":"bottom"},
  {"op":"leg","id":"W","dim":2,"side":"bottom"},
  {"op":"leg","id":"W","dim":"χ","side":"top"}
]
```

Apply the batch to a board that has yet to define the `isometry` kind.
Built-in outlines are `rect`, `ellipse`, `triangle` and `diamond`.
Each new kind inherits tensor axes, connections, contraction and grid geometry.
The kind describes the author's intended notation.
Numerical verification of an isometry belongs in the research code.

For a custom outline, add a polygon to the board's `notations` array and use its ID as a node kind.
This example defines a hexagonal tensor.

```json
{"id":"hex","label":"Hexagonal tensor","shape":"polygon",
 "points":[[0.25,0],[0.75,0],[1,0.5],[0.75,1],[0.25,1],[0,0.5]]}
```

Give 3 to 32 vertices around a strictly convex outline in clockwise or counterclockwise order.
Use normalized coordinates from 0 to 1, with y increasing downward.
Span both extremes on each axis so the outline meets the component's grid bounds.
Omit repeated endpoints and vertices along straight edges.
The editor scales the outline to each instance's width and height.
An optional `role` on a notation definition selects a named palette entry.
An instance can override that role using its `notation` field and still retain the definition's outline.

## Operations

Use `apply(board, operations)` from the CommonJS model to validate a batch and return a new board.
The original remains available for undo or recovery if validation fails.
Use the extension host's revision check when editing a live document.
Supply explicit object IDs when later operations in the same batch must refer to a new object.
Read generated axis and index IDs from the resulting document.

| Operation | Arguments besides `op` | Effect |
| --- | --- | --- |
| `template` | `template`, optional `x,y` | Insert a network in whole grid cells. |
| `primitive` | `name`, optional `id,label,x,y,dim` | Insert a standard tensor component with its axes. |
| `add` | `kind`, optional `id,label,x,y,w,h` and kind-specific fields | Insert an object. |
| `defineNotation` | `notation:{id,label,shape,points?}` | Register a tensor kind on this board. |
| `move` | `id,x,y` | Move one object. |
| `update` | `id,changes` | Edit content, geometry, label or source fields. |
| `grid` | `size` | Set pixels per cell. |
| `leg` | `id`, optional `side,dim` | Add an open output axis. |
| `connectEdges` | `from,to` containing `node,side` and optional `axis` | Join tensor edges in one transaction, reusing eligible open axes. |
| `setDimension` | `index,dim` | Change the shared dimension across all occurrences. |
| `connect` | Axis IDs `a,b`, optional `retain:true` | Join equally sized open legs and optionally retain the result as an output. |
| `joinIndex` | `axis,index` | Attach an open leg to an existing index of the same dimension. |
| `disconnect` | `axis` | Detach an occurrence and expose both sides. |
| `setOutput` | `indices` | Replace the ordered list of retained index IDs. |
| `contract` | `ids`, optional `sum,newId,label` | Sum selected internal indices, preserving all shared boundaries and outputs. |
| `split` | `id,left,method`, optional `dim` | Symbolically split along the selected axis IDs with QR or SVD. |
| `permute` | `id,axes` | Reorder the complete list of axis IDs. |
| `fuse` | `id,axes` | Combine open axes on one tensor into one product dimension. |
| `unfuse` | `id,axis` | Restore an open fused axis's factors and their original ordering. |
| `clone` | `ids`, optional cell offsets `dx,dy` | Duplicate a selection with independent IDs and an exposed boundary. |
| `delete` | `ids` | Remove objects and expose surviving boundary indices. |

Omitting `sum` contracts every eligible internal index.
Passing an empty `sum` keeps those indices as outputs.
An outer product uses the same operation on tensors with disjoint indices.
For a trace, contract a single tensor with repeated occurrences of a summed index.
Split methods are `qr` and `svd`, with a symbolic rank of `χ` by default.
The model treats symbolic dimensions as equal when their strings match.

## Record and replay a sequence

Start on the worked example and apply the following batch.

```json
[
  {"op":"createSequence","id":"expand","label":"Expand the basis"},
  {"op":"recordStep","id":"expand","label":"Sum the shared index","operations":[
    {"op":"contract","ids":["basis","amplitude"],"newId":"C","label":"C"}
  ]},
  {"op":"seekSequence","id":"expand","step":0}
]
```

Switch to step 1 to recover the same result tensor ID, geometry and boundary order.
Frame zero stores the starting canvas.
Every frame stores a complete canvas snapshot, including plot data, so document size grows with the number of frames.
Playback checks that a sequence has saved the current canvas before replacing it.
If the canvas changed, undo those edits or capture them before seeking.

| Operation | Arguments besides `op` | Effect |
| --- | --- | --- |
| `createSequence` | `label`, optional `id,frameLabel` | Start a named sequence from the current canvas. |
| `recordStep` | Sequence `id`, `operations`, optional `label` | Apply a batch to the last checkpoint and append the result. |
| `appendStep` | Sequence `id`, optional `label` | Capture edits already made since the last checkpoint. |
| `seekSequence` | Sequence `id`, zero-based `step` | Restore the target frame from a saved current checkpoint, including another sequence's. |
| `deleteSequence` | Sequence `id` | Remove its saved frames and keep the current canvas. |

Start a new sequence on an earlier frame to branch.
All sequence commands participate in the same undo history as canvas edits.

## Templates

MPS and MPO create five-site open chains.
MPO adds input and output physical legs at every site.
PEPS creates a three-by-three open square lattice.
Ring closes a six-site chain.
TTN creates a binary tree.
Tucker uses a dense core and four factors.
CP uses a core labeled δ to denote equality of the four factor indices.
MERA illustrates **one binary layer** with two isometries and a disentangler.
Circuit illustrates **two wires** with single- and two-wire gates.
The objects describe symbolic connectivity for discussion and editing.
The researcher's code supplies gate values and numerical decompositions.
