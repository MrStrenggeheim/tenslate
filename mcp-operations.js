'use strict';
const {z} = require('zod');
const {TEMPLATES, SOURCE_PATH_BASES} = require('./model');
const {WIRE_KINDS, GATE_KINDS, MAX_CIRCUIT_COLUMN, MAX_CIRCUIT_WIRES} = require('./circuit-model');
const {roles, primitives} = require('./media/notation');
const {portDirections,portSlots} = require('./media/geometry');
const id = z.string().min(1);
const ids = z.array(id);
const cell = z.number().int();
const step = cell.nonnegative().describe('Zero-based frame index');
const dim = z.union([cell.positive(),id]);
const text = z.string();
const side = z.enum(portDirections);
const arrangementAxis = z.enum(['x','y']).describe('Horizontal (x) or vertical (y) canvas coordinates.');
const pair = z.tuple([z.number(),z.number()]);
const offset = {dx:cell.optional(),dy:cell.optional()};
const at = {x:cell.optional(),y:cell.optional()};
const shape = z.enum(['square','round']);
const endpoint = z.object({node:id,side,axis:id.optional()});
const port = z.union([
  z.strictObject({angle:z.number().min(0).lt(360).describe('Degrees clockwise from the top.')}),
  z.strictObject({side,slot:cell.min(1).max(portSlots)
    .describe('Attachment position within the chosen direction (1–9).')}),
]);
const axis = z.looseObject({id,index:id,side,port:port.optional()});
const notation = z.looseObject({id,label:text,role:z.enum(Object.keys(roles)).optional(),
  shape:z.enum(['rect','ellipse','diamond','triangle','polygon']),points:z.array(pair).optional()});
const circuitId = id.regex(/\S/);
const column = cell.nonnegative().max(MAX_CIRCUIT_COLUMN).describe('Zero-based circuit column.');
const wire = z.looseObject({id:circuitId,label:text,kind:z.enum(WIRE_KINDS),input:text.optional(),output:text.optional()});
const wireValue = z.looseObject({wire:circuitId,value:z.union([z.literal(0),z.literal(1)])});
const gate = z.looseObject({id:circuitId,kind:z.enum(GATE_KINDS),col:column,targets:z.array(circuitId).min(1),
  controls:z.array(wireValue).optional().describe('Quantum controls on this gate.'),
  condition:wireValue.optional().describe('Classical condition for this gate.'),label:text.optional(),
  bit:circuitId.optional().describe('Classical destination wire for a measurement.')});
const stage = z.looseObject({col:column,label:text});
const circuit = {wires:z.array(wire).max(MAX_CIRCUIT_WIRES).optional(),gates:z.array(gate).optional(),stages:z.array(stage).optional(),
  columns:cell.min(1).max(MAX_CIRCUIT_COLUMN + 1).optional().describe('Explicit circuit column count, including empty columns.')};
const stageIndex = cell.nonnegative().describe('Zero-based index in the stored stages array.');
const wireId = circuitId.describe('ID of the wire in this circuit.');
const gateId = circuitId.describe('ID of the gate in this circuit.');
const wireChanges = z.strictObject({label:text.optional(),input:text.nullish(),output:text.nullish()});
const gateChanges = z.strictObject({kind:gate.shape.kind.optional(),col:column.optional(),targets:gate.shape.targets.optional(),
  controls:z.array(wireValue).nullish(),condition:wireValue.nullish(),bit:circuitId.nullish(),label:text.nullish()});
const fields = {label:text, x:cell,y:cell,w:cell.positive(),h:cell.positive(),text,
  path:text,pathBase:z.enum(SOURCE_PATH_BASES),symbol:text,line:cell.positive(),points:z.array(pair),
  xLabel:text,yLabel:text,xColumn:text,yColumn:text,notation:text};
const optional = z.object(fields).partial().shape;
const node = z.looseObject({id,kind:id,...optional,...circuit,axes:z.array(axis).optional()});
const fragment = z.object({schemaVersion:z.literal(1),grid:cell,nodes:z.array(node),
  indices:z.array(z.looseObject({id,dim})),output:ids,notations:z.array(notation)});
const templates = z.enum(TEMPLATES);
const catalogue = new Map();
function op(name, description, fields) {
  const schema = z.strictObject({op:z.literal(name),...fields}).describe(description);
  catalogue.set(name,{description,schema});
  return schema;
}
const canvas = [
  op('add','Add a tensor, quantum circuit, Markdown/LaTeX note, equation, code reference, plot snapshot or custom notation kind.',{...optional,...circuit,id:id.optional(),kind:id.optional(),axes:z.array(axis).optional()}),
  op('template','Insert a network or the quantum teleportation circuit. Coordinates are in grid cells.',{template:templates,...at}),
  op('primitive','Add a standard component, with its initial axes.',{name:z.enum(Object.keys(primitives)),id:id.optional(),label:text.optional(),dim:dim.optional(),...at}),
  op('move','Move an object to absolute cell coordinates.',{id,x:cell,y:cell}),
  op('align','Align selected objects to the start, center or end of their combined bounds.',{
    ids:ids.min(2),axis:arrangementAxis,anchor:z.enum(['start','center','end'])}),
  op('distribute','Space selected objects with equal edge gaps to within one cell, keeping the outer objects fixed.',{
    ids:ids.min(3),axis:arrangementAxis}),
  op('update','Change presentation, size, or content. Circuit columns and replacement arrays for wires, gates and stages can be set together.',{id,changes:z.strictObject({...optional,...circuit})}),
  op('insertCircuitWire','Insert a circuit wire at a zero-based row index and grow the node if needed.',{
    id,index:cell.min(0).max(MAX_CIRCUIT_WIRES - 1),wire}),
  op('updateCircuitWire','Change wire labels. Pass null to clear an input or output label.',{id,wireId,changes:wireChanges}),
  op('deleteCircuitWire','Remove an unused wire and retain at least one qubit if present.',{id,wireId}),
  op('insertCircuitColumn','Insert an empty column, shifting gates and labels right. Use the current count to append.',{id,col:column}),
  op('deleteCircuitColumn','Remove a column and its gates and labels, shifting later columns left. Keep at least one column.',{id,col:column}),
  op('insertCircuitStage','Add a stage label at a circuit column.',{id,stage}),
  op('updateCircuitStage','Relabel or reposition a stage label by its stored array index.',{
    id,index:stageIndex,changes:z.strictObject({col:column.optional(),label:text.optional()})}),
  op('deleteCircuitStage','Remove a stage label by its stored array index.',{id,index:stageIndex}),
  op('placeCircuitGate','Place a gate with its targets, controls and optional classical condition or destination.',{id,gate}),
  op('updateCircuitGate','Move or edit one gate and its wire references together. Pass null to clear optional fields.',{
    id,gateId,changes:gateChanges}),
  op('deleteCircuitGate','Remove a gate. Classical conditions must still have a valid input or writer.',{id,gateId}),
  op('grid','Change cell size in pixels; preserve positions and sizes in cells.',{size:cell.min(8).max(128)}),
  op('tensorShape','Set the board-wide ordinary tensor outline.',{shape}),
  op('leg','Create an open axis and add its index to outputs.',{id,side:side.optional(),dim:dim.optional()}),
  op('connectEdges','Join two sides. Set reuseOpen to false to reuse only explicitly selected legs.',{
    from:endpoint,to:endpoint,reuseOpen:z.boolean().optional(),attachment:z.literal('center').optional()}),
  op('setPort','Pin an axis by angle or by side and slot. Pass null to restore Auto.',{axis:id,port:port.nullable()}),
  op('setDimension','Change an index dimension shared by every occurrence.',{index:id,dim,expected:dim.optional()}),
  op('setIndexLabel','Name an index without changing its identity. Pass blank text to clear the label.',{index:id,label:text,expected:text.optional().describe('Previous label, or an empty string for an unnamed index.')}),
  op('delete','Remove selected objects and expose surviving boundary indices.',{ids:ids.min(1)}),
  op('clone','Duplicate an independent selection with fresh IDs.',{ids:ids.min(1),...offset}),
  op('paste','Insert a graph fragment returned by copy_selection.',{fragment,...offset}),
  op('contract','Contract tensors, preserve outputs and external hyperedges. sum defaults to all internal indices.',{ids:ids.min(1),sum:ids.optional(),newId:id.optional(),label:text.optional()}),
  op('connect','Join two open axis occurrences (a and b are axis IDs).',{
    a:id,b:id,retain:z.boolean().optional(),attachment:z.literal('center').optional()}),
  op('joinIndex','Attach an open leg to an existing index, allowing a hyperedge.',{axis:id,index:id}),
  op('setOutput','Set retained index IDs in output order.',{indices:ids}),
  op('deleteIndex','Remove one index and all its axis occurrences.',{index:id}),
  op('disconnect','Detach an axis from a shared index and expose both sides.',{axis:id}),
  op('split','Partition ordered tensor axes using symbolic SVD or QR. left contains axis IDs.',{id,left:ids.min(1),method:z.enum(['svd','qr']),dim:dim.optional()}),
  op('fuse','Fuse selected open axes on one tensor into a product dimension.',{id,axes:ids.min(2)}),
  op('unfuse','Restore a fused axis and its saved factors.',{id,axis:id}),
  op('permute','Reorder all tensor axes by ID.',{id,axes:ids}),
  op('defineNotation','Register a board-local tensor kind. Polygon points are normalized convex vertices.',{notation}),
  op('updateNotation','Edit a board-local block. Live instances using its old label follow a rename.',{
    id,changes:z.strictObject({label:text.optional(),shape:z.enum(['rect','ellipse','diamond','triangle']).optional(),
      role:notation.shape.role})}),
  op('deleteNotation','Remove a board-local block with no instances on the canvas or in saved steps.',{id})
];
const sequence = [
  op('renameSequence','Rename a sequence while preserving its ID, canvas and frames.',{id,label:z.string().trim().min(1)}),
  op('renameStep','Rename a saved frame at its zero-based position.',{id,step,label:z.string().trim().min(1)}),
  op('duplicateSequence','Copy every saved frame and the current position into an independent sequence.',{id,newId:id.optional(),label:z.string().trim().min(1).optional()}),
  op('createSequence','Create a named sequence with the current canvas as frame zero.',{id:id.optional(),label:id,frameLabel:text.optional()}),
  op('appendStep','Append current edited canvas after the last checkpoint.',{id,label:text.optional()}),
  op('recordStep','Apply a batch of canvas operations atomically and append a checkpoint.',{id,label:text.optional(),operations:z.array(z.discriminatedUnion('op',canvas)).min(1)}),
  op('seekSequence','Restore a frame from a saved checkpoint.',{id,step}),
  op('insertStep','Insert the current canvas at the specified position, up to frame count.',{id,step,label:text.optional()}),
  op('moveStep','Reorder a frame. to is its final zero-based index.',{id,from:step,to:step}),
  op('deleteStep','Remove a frame; retain at least one frame per sequence.',{id,step}),
  op('deleteSequence','Remove a saved sequence while keeping the canvas.',{id})
];
module.exports = {operation:z.discriminatedUnion('op',[...canvas,...sequence]),catalogue,templates};
