# Reading and editing tensor diagrams

For ordinary pairwise contractions, a reader can reconstruct the index expression by tracing each line.
For example, in $C_{ik}=\sum_j A_{ij}B_{jk}$, the line between $A$ and $B$ represents $j$ and the two free ends represent $i$ and $k$.
Each tensor has two legs even though only one joins the two tensors. [Glen Evenbly, tutorial 1, §1.1](https://www.tensors.net/tutorial-1)

## What researchers draw

| Question | Evidence from research notation |
| --- | --- |
| Which axes participate? | Each leg represents one tensor axis. Joining two legs specifies their contraction. Dummy labels can disappear once axis order is understood. [Evenbly, §1.1](https://www.tensors.net/tutorial-1) |
| What does the arrangement mean? | In a matrix product state, the sites form a chain. Each carries a physical index, and neighboring sites share a bond whose dimension can vary along the chain. [Tensor Network, MPS](https://tensornetwork.org/mps/) |
| How large is a bond? | Evenbly sometimes draws higher-dimensional indices thicker. Exact dimensions matter when comparing contraction costs. [Evenbly, §§1.2, 1.4](https://www.tensors.net/tutorial-1) |
| When do special marks matter? | In ITensor's quantum-number notation, an arrow gives the sign of an index's contribution to flux. A link matrix can denote an orthogonality center in a canonical form. [ITensor, block-sparse tensors](https://itensor.org/docs.cgi?page=book%2Fblock_sparse) · [Evenbly, tutorial 4, §4.2](https://www.tensors.net/tutorial-4) |
| How do people inspect a dense diagram? | quimb can emphasize selected indices or tensors and display index labels on demand. Its examples use different highlighting for different questions. [quimb, drawing, §§3.2–3.4](https://quimb.readthedocs.io/en/latest/tensor/tensor-drawing.html) |

## Proposed editor behavior

A new board displays ordinary tensor sites as circles.
The number of legs gives the order; a different outline can convey an author's convention.
TensorNetwork.org illustrates a vector, a matrix and a three-index tensor with the same circular outline and one, two and three legs respectively. [Illustrated examples](https://tensornetwork.org/diagrams/tensor_diagrams.png)
Its rules allow authors to choose the shapes and shading; the sources here do not establish a field-wide frequency ranking for circles versus squares. [Tensor Diagram Rules](https://tensornetwork.org/diagrams/)
An identity can be drawn as a wire, a COPY tensor as a filled dot, an isometry as a wedge, and a unitary as a box. [Evenbly, tutorial 2, §2.1](https://www.tensors.net/tutorial-2)

These are design proposals inferred from the examples above and the [board format](board-format.md).

| Situation | What the editor should show |
| --- | --- |
| Reading a network | Use a compact tensor symbol, a leg for each axis and a visible free end for each open leg. Place repeated sites consistently so the chain, lattice or tree can be recognized. |
| Tracing a contraction | Keep parallel bonds apart and draw a trace as a loop attached at both axes. Mark a junction where three or more occurrences share one index. Leave ordinary crossings unmarked. |
| Reading a retained shared index | Give the junction one outgoing leg for the retained result index. In $C_b=A_b B_b$, a lone ordinary bond would incorrectly suggest summing over $b$. |
| Checking a shape or equation | On focus or selection, highlight every occurrence of the index and show its name, dimension and output status. List tensor axes and result axes in their stored order. |
| Connecting or moving | Reveal connection targets and resize handles during the corresponding edit. Keep free legs, author-chosen symbols and boundary connections visible after deselection. |
| Communicating a convention | Let authors choose meaningful labels and outlines. Reserve arrowheads for a declared direction convention and optional thickness for a documented dimension scale. |

The sources describe notation and drawing tools.
The proposed interactions still need testing with researchers editing their own diagrams.

TenSlate shows editable dimensions by default and provides a view-only ruler toggle for presentation or dense networks.
Selecting a tensor reveals insertion and connection handles; deselecting it leaves its physical legs and bonds visible.
