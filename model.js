'use strict';

const { randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { primitives, roles, notationUsage } = require('./media/notation');
const { portDirections, portSlots, arrangement } = require('./media/geometry');
const { CIRCUIT_FIELDS, validateCircuit, circuitChanges, teleportation } = require('./circuit-model');
const TEMPLATES = ['empty', 'mps', 'mpo', 'peps', 'ring', 'ttn', 'tucker', 'cp', 'mera', 'circuit'];
const SIZES = { tensor: [2, 2], note: [7, 4], equation: [8, 3], code: [7, 3], plot: [9, 5], circuit: [30, 13] };
const SOURCE_PATH_BASES = ['workspace', 'board', 'absolute'];
const SHAPES = ['rect', 'ellipse', 'triangle', 'diamond', 'polygon'];
const identities = prefix => prefix + '-' + randomUUID();
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const integer = value => Number.isSafeInteger(value) && Math.abs(value) <= 1000000;
const dimension = value => (Number.isSafeInteger(value) && value > 0) || (typeof value === 'string' && value.trim().length > 0);
const isTensor = node => Array.isArray(node.axes);
function validatePort(port) {
  if (record(port) && Object.hasOwn(port,'angle')) {
    assert(Object.keys(port).length === 1 && Number.isFinite(port.angle) && port.angle >= 0 && port.angle < 360,
      'Choose a port angle from 0 up to 360 degrees.');
    return;
  }
  assert(record(port) && Object.keys(port).length === 2 && portDirections.includes(port.side) &&
    Number.isInteger(port.slot) && port.slot >= 1 && port.slot <= portSlots,
  'Choose a port side and a whole-number slot from 1 to ' + portSlots + '.');
}
const allAxes = board => board.nodes.flatMap(node => node.axes || []);
const find = (array, id, noun) => {
  const item = array.find(value => value.id === id);
  assert(item, 'Unknown ' + noun + ': ' + String(id));
  return item;
};
const findNode = (board, id) => find(board.nodes, id, 'object');
const tensor = (board, id) => {
  const item = findNode(board, id);
  assert(isTensor(item), 'Select a tensor for this operation.');
  return item;
};

function validatePolygon(points) {
  assert(Array.isArray(points) && points.length >= 3 && points.length <= 32,
    'A polygon needs 3 to 32 vertices in perimeter order.');
  assert(points.every(p => Array.isArray(p) && p.length === 2 &&
    p.every(v => Number.isFinite(v) && v >= 0 && v <= 1)),
    'Polygon vertices must be pairs of coordinates between 0 and 1.');
  for (let axis = 0; axis < 2; axis++) {
    const coords = points.map(point => point[axis]);
    assert(Math.min(...coords) === 0 && Math.max(...coords) === 1,
      'Scale the polygon outline to span 0 to 1 on both axes so its bounds align to the grid.');
  }
  // Every remaining vertex must lie strictly on the same side of each edge.
  // Testing consecutive turns alone would accept a self-intersecting star.
  let orientation;
  for (let i = 0; i < points.length; i++) {
    const next = (i + 1) % points.length;
    const [x, y] = points[i];
    const [ex, ey] = points[next];
    for (let j = 0; j < points.length; j++) {
      if (j === i || j === next) continue;
      const [px, py] = points[j];
      const cross = (ex-x)*(py-y) - (ey-y)*(px-x);
      const sign = Math.sign(cross);
      assert(Math.abs(cross)>1e-12 && (!orientation || orientation === sign),
        'Use a strictly convex perimeter without crossed edges, repeated points or collinear vertices.');
      orientation = sign;
    }
  }
}

function validateCore(board) {
  assert(record(board) && board.schemaVersion === 1, 'Use a TenSlate board with schemaVersion 1.');
  assert(Number.isInteger(board.grid) && board.grid >= 8 && board.grid <= 128, 'Grid size must be an integer from 8 to 128 pixels.');
  assert(board.tensorShape === undefined || ['square','round'].includes(board.tensorShape), 'Choose square or round tensor outlines.');
  for (const key of ['nodes', 'indices', 'output', 'notations']) assert(Array.isArray(board[key]), key + ' must be an array.');
  const ids = new Set();
  function unique(item, type) {
    assert(record(item) && typeof item.id === 'string' && item.id.trim().length, 'Each ' + type + ' needs a nonempty string id.');
    assert(!ids.has(item.id), 'Duplicate id: ' + item.id);
    ids.add(item.id);
  }
  const kinds = new Set(Object.keys(SIZES));
  for (const notation of board.notations) {
    unique(notation, 'notation');
    assert(!kinds.has(notation.id) && SHAPES.includes(notation.shape) && typeof notation.label === 'string', 'A notation needs a distinct kind, label and supported shape.');
    if (notation.shape === 'polygon') validatePolygon(notation.points);
    kinds.add(notation.id);
  }
  const indexIds = new Set();
  for (const index of board.indices) {
    unique(index, 'index');
    assert(index.label === undefined || typeof index.label === 'string', 'An index label must be text.');
    assert(dimension(index.dim), 'Index ' + index.id + ' needs a positive or symbolic dimension.');
    assert(index.attachment === undefined || index.attachment === 'center', 'Unknown index attachment: ' + index.attachment);
    indexIds.add(index.id);
  }
  const used = new Set();
  for (const node of board.nodes) {
    unique(node, 'object');
    assert(kinds.has(node.kind), 'Unknown notation: ' + node.kind);
    assert(typeof node.label === 'string', 'Object ' + node.id + ' needs a label.');
    assert([node.x, node.y, node.w, node.h].every(integer) && node.w > 0 && node.h > 0, 'Use whole grid cells for position and positive whole cells for width and height.');
    if (node.kind === 'tensor' || !Object.hasOwn(SIZES, node.kind)) {
      assert(isTensor(node), 'A tensor needs an ordered axes array.');
      for (const axis of node.axes) {
        unique(axis, 'axis');
        assert(indexIds.has(axis.index), 'Axis ' + axis.id + ' references an unknown index.');
        assert(portDirections.includes(axis.side), 'Axis ' + axis.id + ' needs a direction: ' + portDirections.join(', '));
        if (axis.port !== undefined) validatePort(axis.port);
        used.add(axis.index);
      }
    } else {
      assert(node.axes === undefined, 'Only tensor notations can carry axes.');
    }
    if (node.kind === 'circuit') validateCircuit(node);
    else assert(node.columns === undefined, 'Only circuits can have a column count.');
    if (['note', 'equation'].includes(node.kind)) assert(typeof node.text === 'string', 'Text and equation objects need text.');
    if (['code', 'plot'].includes(node.kind)) assert(typeof node.path === 'string', 'Code and plot objects need a path string.');
    if (node.pathBase !== undefined) {
      assert(['code', 'plot'].includes(node.kind) && SOURCE_PATH_BASES.includes(node.pathBase),
        'Only code and plot sources can specify a path base of workspace, board, or absolute.');
    }
    if (node.line !== undefined) assert(Number.isSafeInteger(node.line) && node.line >= 1, 'Code line numbers begin at 1.');
    for (const key of ['symbol', 'xLabel', 'yLabel', 'xColumn', 'yColumn']) if (node[key] !== undefined) assert(typeof node[key] === 'string', key + ' must be text.');
    if (node.points !== undefined) assert(Array.isArray(node.points) && node.points.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)), 'Plot points must be pairs of finite numbers.');
  }
  for (const index of indexIds) assert(used.has(index), 'Unused index: ' + index);
  assert(new Set(board.output).size === board.output.length && board.output.every(id => indexIds.has(id)), 'Output must list existing index IDs once, in axis order.');
  return board;
}

const frameFields = ['grid', 'nodes', 'indices', 'output', 'notations', 'tensorShape'];

function canvasState(board) {
  // Canonicalize the original square convention for preexisting sequence frames.
  return Object.fromEntries(frameFields.filter(key => key !== 'tensorShape' || board.tensorShape === 'round')
    .map(key => [key,board[key]]));
}

function validate(board) {
  validateCore(board);
  if (board.sequences === undefined) return board;
  assert(Array.isArray(board.sequences),'Sequences must be an array.');
  const ids = new Set();
  for (const seq of board.sequences) {
    assert(record(seq) && typeof seq.id === 'string' && seq.id.trim() && !ids.has(seq.id),'Each sequence needs a unique string ID.');
    ids.add(seq.id);
    assert(typeof seq.label === 'string' && seq.label.trim(),'Name each sequence.');
    assert(Array.isArray(seq.frames) && seq.frames.length > 0,'Each sequence needs a starting frame.');
    assert(Number.isInteger(seq.position) && seq.position >= 0 && seq.position < seq.frames.length,'Sequence position must reference a frame.');
    for (const frame of seq.frames) {
      assert(record(frame) && typeof frame.label === 'string' && frame.label.trim() && record(frame.state),'Each frame needs a label and a saved canvas.');
      assert(Object.keys(frame.state).every(key => frameFields.includes(key)),'A sequence frame may contain only canvas fields.');
      validateCore({schemaVersion:1,...frame.state});
    }
  }
  return board;
}

function addNode(board, spec) {
  const kind = spec.kind || 'tensor';
  const sizes = Object.hasOwn(SIZES, kind) ? SIZES[kind] : SIZES.tensor;
  const ordinal = board.nodes.filter(n => n.kind === kind).length + 1;
  const fallback = {tensor: 'T' + ordinal, note: 'Note', equation: 'Equation', code: 'Code reference', plot: 'Plot', circuit: 'Quantum circuit'};
  const defaultLabel = Object.hasOwn(fallback, kind) ? fallback[kind] : board.notations.find(item => item.id === kind)?.label;
  const node = { id: spec.id ?? identities('n'), kind, label: spec.label ?? defaultLabel ?? kind,
    x: spec.x ?? 2, y: spec.y ?? 2, w: spec.w ?? sizes[0], h: spec.h ?? sizes[1] };
  if (kind === 'tensor' || !Object.hasOwn(SIZES, kind)) node.axes = spec.axes ? structuredClone(spec.axes) : [];
  if (kind === 'note' || kind === 'equation') node.text = spec.text ?? '';
  if (kind === 'code' || kind === 'plot') node.path = spec.path ?? '';
  if (kind === 'circuit') {
    assert(spec.axes === undefined, 'Only tensor notations can carry axes.');
    node.wires = ['q0', 'q1'].map(id => ({id, label:id, kind:'quantum'}));
    node.gates = [];
    for (const key of CIRCUIT_FIELDS) if (spec[key] !== undefined) node[key] = structuredClone(spec[key]);
  } else {
    assert(CIRCUIT_FIELDS.every(key => spec[key] === undefined),
      'Only circuits can be added with wires, gates, stages or a column count.');
  }
  for (const key of ['pathBase', 'symbol', 'line', 'points', 'xLabel', 'yLabel', 'xColumn', 'yColumn', 'notation']) if (spec[key] !== undefined) node[key] = structuredClone(spec[key]);
  board.nodes.push(node);
  return node;
}

function indexFor(board, dim, attachment) {
  const index = { id: identities('i'), dim };
  if (attachment) index.attachment = attachment;
  board.indices.push(index);
  return index.id;
}

function attach(node, index, side) {
  const axis = { id: identities('a'), index, side };
  node.axes.push(axis);
  return axis;
}

function leg(board, node, side = 'bottom', dim = 2) {
  const index = indexFor(board, dim);
  board.output.push(index);
  return attach(node, index, side);
}

function bond(board, a, sideA, b, sideB, dim = 4, attachment) {
  const index = indexFor(board, dim, attachment);
  attach(a, index, sideA);
  attach(b, index, sideB);
}

function template(board, name, x, y) {
  assert(TEMPLATES.includes(name), 'Choose an available network template.');
  const site = (col, row, label, notation) => addNode(board, {kind:'tensor', x:x+col, y:y+row, label, notation});
  if (name === 'empty') return;
  if (name === 'mps' || name === 'mpo') {
    let prev;
    for (let i = 0; i < 5; i++) {
      const cell = site(5*i, 0, (name === 'mps' ? 'A' : 'W') + (i+1), name === 'mps' ? 'state' : 'operator');
      if (prev) bond(board, prev, 'right', cell, 'left');
      leg(board, cell);
      if (name === 'mpo') leg(board, cell, 'top');
      prev = cell;
    }
  } else if (name === 'peps') {
    const cells = [];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      const cell = site(c*6, r*5, 'A' + (r+1) + (c+1), 'state');
      if (c) bond(board, cells.at(-1), 'right', cell, 'left');
      if (r) bond(board, cells[(r-1)*3+c], 'bottom', cell, 'top');
      leg(board, cell, 'bottom-right');
      cells.push(cell);
    }
  } else if (name === 'ring') {
    // A four-cell run and seven-cell rise approximates 60° on the snap grid.
    const sites = [[4,0],[12,0],[16,7],[12,14],[4,14],[0,7]].map(([c,r],i) => site(c,r,'A'+(i+1),'state'));
    const outgoing = ['right','bottom','bottom','left','top','top'];
    const incoming = ['bottom','left','top','top','right','bottom'];
    const outward = ['top','top','right','bottom','bottom','left'];
    sites.forEach((cell,i) => {
      const next = (i+1) % sites.length;
      bond(board,cell,outgoing[i],sites[next],incoming[next],4,'center');
      leg(board,cell,outward[i]);
    });
  } else if (name === 'ttn') {
    let level = [site(9,0,'W1')];
    for (let depth = 1; depth <= 2; depth++) {
      const count = 2**depth;
      level = Array.from({length:count}, (_,i) => {
        const cell = site((i+0.5)*24/count-3,depth*5,'W'+(count+i));
        bond(board,level[Math.floor(i/2)],'bottom',cell,'top');
        if (depth === 2) { leg(board,cell); leg(board,cell); }
        return cell;
      });
    }
  } else if (name === 'cp' || name === 'tucker') {
    const core = site(9,0,name === 'cp' ? 'δ' : 'G');
    if (name === 'cp') {core.notation = 'copy'; core.w = core.h = 1; core.x++;}
    for (let i = 0; i < 4; i++) {
      const factor = site(i*6,5,'A'+(i+1));
      bond(board,core,'bottom',factor,'top'); leg(board,factor);
    }
  } else if (name === 'mera') {
    const left = site(2,0,'W1','isometry'), right = site(10,0,'W2','isometry'), unitary = site(6,5,'U','unitary');
    for (const cell of [left,right]) { leg(board,cell,'top',4); leg(board,cell,'bottom',4); bond(board,cell,'bottom',unitary,'top'); }
    leg(board,unitary,'bottom',4); leg(board,unitary,'bottom',4);
  } else if (name === 'circuit') {
    addNode(board, {kind:'circuit', x, y, ...teleportation()});
  }
}

function createBoard(name = 'empty') {
  const board = {schemaVersion:1, grid:24, tensorShape:'round', nodes:[], indices:[], output:[], notations:[]};
  template(board, name, 2, 2);
  return validate(board);
}

function selection(board, ids, min = 1) {
  assert(Array.isArray(ids) && ids.length >= min && ids.length === new Set(ids).size, 'Select at least ' + min + ' distinct object(s).');
  return ids.map(id => findNode(board,id));
}

function arrangeNodes(board, op) {
  assert(['x', 'y'].includes(op.axis), 'Choose the x or y arrangement axis.');
  if (op.op === 'align') {
    assert(['start', 'center', 'end'].includes(op.anchor), 'Choose the start, center or end alignment.');
  }
  const nodes = selection(board, op.ids, op.op === 'align' ? 2 : 3);
  const changes = arrangement(nodes, op);
  assert(changes, 'There is not enough space between the outer objects to distribute without overlap.');
  const byId = new Map(nodes.map(node => [node.id, node]));
  for (const {id, position} of changes) byId.get(id)[op.axis] = position;
}

function cleanIndices(board) {
  const used = new Set(allAxes(board).map(axis => axis.index));
  board.indices = board.indices.filter(i => used.has(i.id));
  board.output = board.output.filter(id => used.has(id));
}

function remove(board, ids) {
  const nodes = selection(board, ids);
  const removed = new Set(nodes.flatMap(n => n.axes || []).map(a => a.index));
  board.nodes = board.nodes.filter(n => !nodes.includes(n));
  cleanIndices(board);
  for (const id of removed) if (!board.output.includes(id) && board.indices.some(i => i.id === id)) board.output.push(id);
}

function contract(board, op) {
  const nodes = selection(board,op.ids,1);
  assert(nodes.every(isTensor), 'Contraction requires tensors.');
  const selected = new Set(nodes);
  const outside = new Set(board.nodes.filter(n => !selected.has(n)).flatMap(n => n.axes || []).map(a => a.index));
  const output = new Set(board.output);
  const inside = new Set(nodes.flatMap(n=>n.axes.map(a=>a.index)));
  const internal = new Set([...inside].filter(id=>!outside.has(id) && !output.has(id)));
  if (op.sum !== undefined) {
    assert(Array.isArray(op.sum) && op.sum.every(id=>internal.has(id)) && new Set(op.sum).size===op.sum.length,
      'Sum only distinct internal indices. Shared boundary and output indices must survive contraction.');
    const sum = new Set(op.sum);
    for (const id of internal) if (!sum.has(id)) { output.add(id); board.output.push(id); }
  }
  const seen = new Set();
  const axes = [];
  for (const node of nodes) for (const axis of node.axes) {
    if (!seen.has(axis.index) && (outside.has(axis.index) || output.has(axis.index))) {
      seen.add(axis.index);
      axes.push(axis);
    }
  }
  const x = Math.round(nodes.reduce((s,n) => s + n.x,0)/nodes.length);
  const y = Math.round(nodes.reduce((s,n) => s + n.y,0)/nodes.length);
  board.nodes = board.nodes.filter(n => !selected.has(n));
  addNode(board, { kind:'tensor', id:op.newId, label:op.label ?? nodes.map(n=>n.label).join('·'), x, y, axes });
  cleanIndices(board);
}

function extractSelection(board, ids) {
  const nodes = selection(board, ids);
  const included = new Set(nodes);
  const used = new Set(nodes.flatMap(n => n.axes || []).map(a => a.index));
  const kinds = new Set(nodes.map(n => n.kind));
  const output = new Set(board.output.filter(id => used.has(id)));
  for (const node of board.nodes) {
    if (included.has(node)) continue;
    for (const axis of node.axes || []) if (used.has(axis.index)) output.add(axis.index);
  }
  const fragment = structuredClone({schemaVersion:1, grid:board.grid, nodes,
    indices:board.indices.filter(index => used.has(index.id)), output:[...output],
    notations:board.notations.filter(n => kinds.has(n.id))});
  // Fused axes remember where their factors used to sit in the output. Project
  // those positions onto the copied subset so an unfuse can restore its order.
  function projectFactors(axis, sourceOrder, selectedOutput) {
    if (!Array.isArray(axis.factors)) return;
    const restored = sourceOrder.filter(id => id !== axis.index);
    const keep = new Set(selectedOutput);
    for (const factor of [...axis.factors].sort((a,b)=>a.outputPosition-b.outputPosition)) {
      restored.splice(factor.outputPosition,0,factor.index.id);
      keep.add(factor.index.id);
    }
    const subset = restored.filter(id=>keep.has(id));
    for (const factor of axis.factors) {
      factor.outputPosition = subset.indexOf(factor.index.id);
      projectFactors(factor.axis,restored,keep);
    }
  }
  for (const axis of allAxes(fragment)) projectFactors(axis,board.output,output);
  return fragment;
}

function pasteNodes(board, fragment, dx, dy) {
  validateCore(fragment);
  assert(fragment.nodes.length > 0, 'The copied selection is empty.');
  const occupied = new Set([...board.nodes,...allAxes(board),...board.indices,...board.notations].map(n => n.id));
  const kinds = new Map();
  for (const notation of fragment.notations) {
    let id = notation.id, suffix = 1;
    while (occupied.has(id)) {
      const existing = board.notations.find(n => n.id === id);
      if (isDeepStrictEqual(existing,{...notation,id})) break;
      id = notation.id + '-' + (++suffix);
    }
    if (!occupied.has(id)) board.notations.push({...structuredClone(notation),id});
    occupied.add(id);
    kinds.set(notation.id,id);
  }
  if (dx === undefined && dy === undefined) {
    const positions = new Set(board.nodes.map(n => n.x + ',' + n.y));
    dx = dy = 0;
    while (fragment.nodes.some(n => positions.has((n.x+dx) + ',' + (n.y+dy)))) { dx++; dy++; }
  }
  const indices = new Map();
  for (const index of fragment.indices) {
    const id = identities('i');
    indices.set(index.id,id);
    board.indices.push({...structuredClone(index),id});
  }
  function rekeyAxis(axis, index) {
    axis.id = identities('a');
    axis.index = index;
    if (!Array.isArray(axis.factors)) return;
    for (const factor of axis.factors) {
      factor.outputPosition += board.output.length;
      factor.index.id = identities('i');
      rekeyAxis(factor.axis,factor.index.id);
    }
  }
  for (const node of fragment.nodes) {
    const copy = structuredClone(node);
    copy.id = identities('n');
    copy.kind = kinds.get(node.kind) || node.kind;
    copy.x += dx ?? 0;
    copy.y += dy ?? 0;
    for (const axis of copy.axes || []) rekeyAxis(axis,indices.get(axis.index));
    board.nodes.push(copy);
  }
  board.output.push(...fragment.output.map(id => indices.get(id)));
}

function cloneNodes(board, op) {
  const fragment = extractSelection(board,op.ids);
  const top = Math.min(...fragment.nodes.map(n => n.y));
  const bottom = Math.max(...fragment.nodes.map(n => n.y+n.h));
  pasteNodes(board,fragment,op.dx ?? 0,op.dy ?? bottom-top+2);
}

function connect(board, op) {
  const axes = allAxes(board);
  const a = find(axes,op.a,'axis'), b = find(axes,op.b,'axis');
  assert(a.index !== b.index, 'Choose two distinct open indices.');
  for (const axis of [a,b]) assert(axes.filter(other => other.index === axis.index).length === 1 && board.output.includes(axis.index), 'Connect requires two open legs.');
  const index = find(board.indices,a.index,'index');
  const target = find(board.indices,b.index,'index');
  assert(index.dim === target.dim, 'The two indices have different dimensions.');
  if (!index.label && target.label) index.label = target.label;
  if (op.attachment !== undefined) index.attachment = op.attachment;
  const old = b.index;
  b.index = a.index;
  board.output = board.output.filter(id => id !== old && (op.retain || id !== a.index));
  if (index.attachment === 'center' && !op.retain) {
    // Preserve routing precedence when an older open leg is reused for a new bond.
    board.indices.splice(board.indices.indexOf(index),1);
    board.indices.push(index);
  }
  cleanIndices(board);
}

function connectEdges(board, op) {
  const axes = allAxes(board);
  function endpoint(spec) {
    assert(record(spec) && portDirections.includes(spec.side), 'Choose a port direction.');
    const node = tensor(board,spec.node);
    const onSide = node.axes.filter(a => (spec.axis ? a.id === spec.axis : a.side === spec.side)
      && board.output.includes(a.index)
      && axes.filter(other => other.index === a.index).length === 1);
    if (spec.axis) assert(onSide.some(a => a.id === spec.axis), 'The selected leg is no longer open on this edge.');
    return {node, side:spec.side, available:spec.axis || op.reuseOpen !== false ? onSide : []};
  }
  const a = endpoint(op.from), b = endpoint(op.to);
  const dim = axis => find(board.indices,axis.index,'index').dim;
  let left = a.available[0], right = b.available.find(axis => axis !== left);
  if (a.node === b.node && a.side === b.side && (!op.from.axis || !op.to.axis)) {
    throw new Error('Choose another edge or two distinct open legs to create a trace.');
  }
  if (left && right) {
    for (const candidate of a.available) {
      const match = b.available.find(axis => axis !== candidate && dim(axis) === dim(candidate));
      if (match) { left = candidate; right = match; break; }
    }
  }
  assert(!op.to.axis || right, 'Choose two distinct open legs.');
  const dimension = left ? dim(left) : right ? dim(right) : 2;
  const preserveTarget = !left && !!right;
  left ??= leg(board,a.node,a.side,dimension);
  right ??= leg(board,b.node,b.side,dimension);
  connect(board,{...(preserveTarget ? {a:right.id,b:left.id} : {a:left.id,b:right.id}),attachment:op.attachment});
}

function joinIndex(board, op) {
  const axes = allAxes(board);
  const axis = find(axes,op.axis,'axis');
  const old = find(board.indices,axis.index,'index');
  const target = find(board.indices,op.index,'index');
  assert(old.id !== target.id && axes.filter(a=>a.index===old.id).length===1 && board.output.includes(old.id),
    'Join requires an open leg and a different target index.');
  assert(old.dim === target.dim,'The two indices have different dimensions.');
  axis.index = target.id;
  cleanIndices(board);
}

function split(board, op) {
  const node = tensor(board, op.id);
  assert(['svd','qr'].includes(op.method), 'Choose an SVD or QR split.');
  assert(Array.isArray(op.left) && op.left.length && op.left.length < node.axes.length, 'Choose a nonempty, proper subset of axes for the left factor.');
  const left = new Set(op.left);
  assert(left.size === op.left.length && op.left.every(id=>node.axes.some(a=>a.id===id)), 'The split partition contains unknown or duplicate axes.');
  const dim = op.dim ?? 'χ';
  const first = addNode(board,{label:op.method==='qr'?'Q':'U', notation:'isometry', x:node.x, y:node.y, axes:node.axes.filter(axis=>left.has(axis.id))});
  const last = addNode(board,{label:op.method==='qr'?'R':'V†', x:node.x+(op.method==='qr'?5:10), y:node.y, axes:node.axes.filter(axis=>!left.has(axis.id))});
  board.nodes = board.nodes.filter(n=>n!==node);
  if (op.method==='qr') bond(board,first,'right',last,'left',dim);
  else {
    const sigma = addNode(board,{label:'Σ',notation:'spectrum',x:node.x+5,y:node.y});
    bond(board,first,'right',sigma,'left',dim);
    bond(board,sigma,'right',last,'left',dim);
  }
}

function fuse(board, op) {
  const node = tensor(board,op.id);
  assert(Array.isArray(op.axes) && op.axes.length >= 2 && new Set(op.axes).size === op.axes.length, 'Choose at least two distinct open axes.');
  const axes = allAxes(board);
  const factors = op.axes.map(id => {
    const axis = find(node.axes,id,'axis');
    assert(board.output.includes(axis.index) && axes.filter(a => a.index === axis.index).length === 1, 'Fuse supports open output axes on one tensor.');
    return { axis, index:find(board.indices,axis.index,'index'), axisPosition:node.axes.indexOf(axis), outputPosition:board.output.indexOf(axis.index) };
  });
  const dims = factors.map(f => f.index.dim);
  const product = dims.every(Number.isSafeInteger) ? dims.reduce((a,b) => a*b,1) : NaN;
  const dim = Number.isSafeInteger(product) ? product : dims.map(d=>typeof d==='number'?d:'('+d+')').join('×');
  const fused = {id:identities('a'),index:indexFor(board,dim),side:factors[0].axis.side,factors};
  const axisPosition = Math.min(...factors.map(f=>f.axisPosition));
  const outputPosition = Math.min(...factors.map(f=>f.outputPosition));
  node.axes = node.axes.filter(a=>!op.axes.includes(a.id));
  node.axes.splice(axisPosition,0,fused);
  board.output.splice(outputPosition,0,fused.index);
  cleanIndices(board);
}

function unfuse(board, op) {
  const node = tensor(board,op.id);
  const axis = find(node.axes,op.axis,'axis');
  assert(Array.isArray(axis.factors) && axis.factors.length>=2,'Choose a previously fused axis.');
  assert(board.output.includes(axis.index) && allAxes(board).filter(a=>a.index===axis.index).length===1,'Disconnect the fused leg before unfusing it.');
  node.axes = node.axes.filter(a=>a!==axis);
  cleanIndices(board);
  const ids = new Set([...board.nodes,...allAxes(board),...board.indices,...board.notations].map(el=>el.id));
  const restored = axis.factors.map(f => {
    assert(record(f.axis) && record(f.index) && integer(f.axisPosition) && integer(f.outputPosition),'Invalid fused-axis history.');
    const index = {...f.index,id:ids.has(f.index.id)?identities('i'):f.index.id};
    const restoredAxis = {...f.axis,id:ids.has(f.axis.id)?identities('a'):f.axis.id,index:index.id};
    ids.add(index.id); ids.add(restoredAxis.id);
    board.indices.push(index);
    return {...f,axis:restoredAxis,index};
  });
  for (const f of [...restored].sort((a,b)=>a.axisPosition-b.axisPosition)) node.axes.splice(f.axisPosition,0,f.axis);
  for (const f of [...restored].sort((a,b)=>a.outputPosition-b.outputPosition)) board.output.splice(f.outputPosition,0,f.index.id);
}

function sequence(board, op) {
  const seq = find(board.sequences || [],op.id,'sequence');
  const length = seq.frames.length;
  const validStep = step => Number.isInteger(step) && step >= 0 && step < length;
  if (op.op === 'renameSequence' || op.op === 'renameStep' || op.op === 'duplicateSequence') {
    const label = op.op === 'duplicateSequence' && op.label === undefined ? seq.label + ' (copy)' : op.label;
    assert(typeof label === 'string' && label.trim(), 'Enter a nonempty name.');
    if (op.op === 'duplicateSequence') {
      board.sequences.push({...structuredClone(seq),id:op.newId ?? identities('seq'),label:label.trim()});
    } else if (op.op === 'renameStep') {
      assert(validStep(op.step),'Choose an existing sequence step.');
      seq.frames[op.step].label = label.trim();
    } else seq.label = label.trim();
    return;
  }
  const canvas = canvasState(board);
  const current = seq.frames[seq.position];
  const atCheckpoint = isDeepStrictEqual(canvas,canvasState(current.state));
  function restore(step) {
    delete board.tensorShape;
    Object.assign(board,structuredClone(seq.frames[step].state));
    seq.position = step;
  }
  if (op.op === 'insertStep') {
    assert(validStep(op.step) || op.step === length,'Choose an insertion position from zero to the number of steps.');
    seq.frames.splice(op.step,0,{label:op.label ?? 'Step ' + (length+1),state:structuredClone(canvas)});
    seq.position = op.step;
    return;
  }
  if (op.op === 'moveStep') {
    assert(validStep(op.from) && validStep(op.to),'Choose existing steps to reorder.');
    const [moved] = seq.frames.splice(op.from,1);
    seq.frames.splice(op.to,0,moved);
    seq.position = seq.frames.indexOf(current);
    return;
  }
  if (op.op === 'deleteStep') {
    assert(validStep(op.step),'Choose an existing sequence step.');
    assert(length > 1,'Keep at least one step in a sequence.');
    if (op.step === seq.position) assert(atCheckpoint,'Capture canvas edits before deleting the current step.');
    seq.frames.splice(op.step,1);
    if (op.step === seq.position) restore(Math.min(op.step,seq.frames.length-1));
    else seq.position = seq.frames.indexOf(current);
    return;
  }
  if (op.op === 'seekSequence') {
    assert(validStep(op.step),'Choose an existing sequence step.');
    const savedCanvas = atCheckpoint || board.sequences.some(other => isDeepStrictEqual(canvas,canvasState(other.frames[other.position].state)));
    assert(savedCanvas,'The canvas has edits since its last checkpoint. Save a new step or undo those edits before playback.');
    restore(op.step);
    return;
  }
  assert(seq.position === seq.frames.length-1,'New steps extend the last frame. Start a new sequence here to branch.');
  if (op.op === 'recordStep') {
    assert(atCheckpoint,'The canvas changed since the last checkpoint. Capture those edits before applying a recorded operation.');
    assert(Array.isArray(op.operations) && op.operations.length>0,'Provide board operations to record.');
    for (const action of op.operations) {
      assert(!sequenceActions.has(action?.op),'Record canvas operations only. Keep sequence management outside a recorded step.');
      run(board,action);
      validateCore(board);
    }
  }
  const state = canvasState(board);
  assert(!isDeepStrictEqual(state,canvasState(current.state)),'Edit the canvas before adding a step.');
  seq.frames.push({label:op.label ?? 'Step ' + seq.frames.length, state:structuredClone(state)});
  seq.position = seq.frames.length-1;
}

const sequenceActions = new Set(['createSequence','renameSequence','renameStep','duplicateSequence',
  'appendStep','recordStep','insertStep','moveStep','deleteStep','seekSequence','deleteSequence']);
const editable = new Set(['label','x','y','w','h','text','line','symbol','path','pathBase','points','xLabel','yLabel','xColumn','yColumn','notation']);
function run(board, op) {
  assert(record(op), 'Each operation must be an object.');
  switch (op.op) {
    case 'add': addNode(board,op); break;
    case 'template': template(board,op.template,op.x ?? 2,op.y ?? (board.nodes.length ? Math.max(...board.nodes.map(n=>n.y+n.h))+3 : 2)); break;
    case 'primitive': {
      assert(Object.hasOwn(primitives, op.name), 'Choose a standard tensor component.');
      const p = primitives[op.name];
      const node = addNode(board, {kind:'tensor', notation:p.role, label:op.label ?? p.symbol,
        id:op.id, x:op.x, y:op.y, w:p.size[0], h:p.size[1]});
      for (const side of p.sides) leg(board,node,side,op.dim ?? 2);
      break;
    }
    case 'move': Object.assign(findNode(board,op.id),{x:op.x,y:op.y}); break;
    case 'align':
    case 'distribute': arrangeNodes(board,op); break;
    case 'update': {
      const node = findNode(board,op.id);
      assert(record(op.changes) && Object.keys(op.changes).every(key =>
        editable.has(key) || (node.kind === 'circuit' && CIRCUIT_FIELDS.includes(key))),
      'Update accepts presentation, source, and content fields for this object.');
      Object.assign(node,structuredClone(op.changes)); break;
    }
    case 'insertCircuitWire':
    case 'updateCircuitWire':
    case 'deleteCircuitWire':
    case 'insertCircuitColumn':
    case 'deleteCircuitColumn':
    case 'insertCircuitStage':
    case 'updateCircuitStage':
    case 'deleteCircuitStage':
    case 'placeCircuitGate':
    case 'updateCircuitGate':
    case 'deleteCircuitGate': {
      const node = findNode(board, op.id);
      Object.assign(node, structuredClone(circuitChanges(node, op)));
      break;
    }
    case 'grid': board.grid = op.size; break;
    case 'tensorShape':
      assert(['square','round'].includes(op.shape), 'Choose square or round tensor outlines.');
      board.tensorShape = op.shape;
      break;
    case 'leg': leg(board,tensor(board,op.id),op.side,op.dim); break;
    case 'connectEdges': connectEdges(board,op); break;
    case 'setPort': {
      const axis = find(allAxes(board),op.axis,'axis');
      if (op.port === null) delete axis.port;
      else {
        validatePort(op.port);
        axis.port = structuredClone(op.port);
      }
      break;
    }
    case 'setDimension': {
      const index = find(board.indices,op.index,'index');
      assert(op.expected === undefined || index.dim === op.expected,'The index dimension changed. Edit its current value.');
      assert(dimension(op.dim),'Use a positive integer or a symbolic dimension.');
      assert(index.dim === op.dim || !allAxes(board).some(a=>a.index===op.index && a.factors), 'Unfuse this index before changing its dimension.');
      index.dim = op.dim;
      break;
    }
    case 'setIndexLabel': {
      const index = find(board.indices,op.index,'index');
      assert(op.expected === undefined || (index.label ?? '') === op.expected,'The index label changed. Edit its current value.');
      assert(typeof op.label === 'string','An index label must be text.');
      if (op.label.trim()) index.label = op.label.trim();
      else delete index.label;
      break;
    }
    case 'delete': remove(board,op.ids); break;
    case 'clone': cloneNodes(board,op); break;
    case 'paste': pasteNodes(board,op.fragment,op.dx,op.dy); break;
    case 'contract': contract(board,op); break;
    case 'connect': connect(board,op); break;
    case 'joinIndex': joinIndex(board,op); break;
    case 'setOutput': board.output = structuredClone(op.indices); break;
    case 'deleteIndex':
      find(board.indices, op.index, 'index');
      for (const node of board.nodes) {
        if (node.axes?.some(axis => axis.index === op.index)) {
          node.axes = node.axes.filter(axis => axis.index !== op.index);
        }
      }
      cleanIndices(board);
      break;
    case 'disconnect': {
      const axes = allAxes(board);
      const a = find(axes,op.axis,'axis');
      const old = a.index;
      assert(axes.some(other=>other!==a && other.index===old), 'This leg is already open.');
      a.index = indexFor(board,find(board.indices,old,'index').dim);
      if (!board.output.includes(old)) board.output.push(old);
      board.output.push(a.index); break;
    }
    case 'split': split(board,op); break;
    case 'fuse': fuse(board,op); break;
    case 'unfuse': unfuse(board,op); break;
    case 'permute': {
      const node = tensor(board,op.id);
      assert(Array.isArray(op.axes) && op.axes.length===node.axes.length && new Set(op.axes).size===op.axes.length, 'Permutation must include each axis exactly once.');
      node.axes = op.axes.map(id=>find(node.axes,id,'axis')); break;
    }
    case 'defineNotation': board.notations.push(structuredClone(op.notation)); break;
    case 'updateNotation': {
      const definition = find(board.notations,op.id,'custom block');
      const {changes} = op;
      assert(record(changes) && Object.keys(changes).every(key => ['label','shape','role'].includes(key)),
        'Custom block updates accept a label, shape or role.');
      if (Object.hasOwn(changes,'shape')) assert(['rect','ellipse','diamond','triangle'].includes(changes.shape),'Choose a supported custom block shape.');
      if (Object.hasOwn(changes,'role')) assert(Object.hasOwn(roles,changes.role),'Choose a supported custom block role.');
      if (Object.hasOwn(changes,'label')) {
        assert(typeof changes.label === 'string','A custom block label must be text.');
        for (const node of board.nodes) {
          if (node.kind === definition.id && node.label === definition.label) node.label = changes.label;
        }
      }
      Object.assign(definition,changes);
      break;
    }
    case 'deleteNotation': {
      const definition = find(board.notations,op.id,'custom block');
      const {liveInstances,savedInstances} = notationUsage(board,definition.id);
      assert(!liveInstances && !savedInstances,'Remove instances of this custom block from the canvas and saved steps before deleting it.');
      board.notations.splice(board.notations.indexOf(definition),1);
      break;
    }
    case 'createSequence': {
      const entry = {id:op.id ?? identities('s'), label:op.label, position:0,
        frames:[{label:op.frameLabel ?? 'Start',state:structuredClone(canvasState(board))}]};
      (board.sequences ??= []).push(entry); break;
    }
    case 'appendStep':
    case 'recordStep':
    case 'renameSequence':
    case 'renameStep':
    case 'duplicateSequence':
    case 'insertStep':
    case 'moveStep':
    case 'deleteStep':
    case 'seekSequence': sequence(board,op); break;
    case 'deleteSequence': {
      const seq = find(board.sequences || [],op.id,'sequence');
      board.sequences = board.sequences.filter(s => s !== seq); break;
    }
    default: throw new Error('Unknown board operation: ' + String(op.op));
  }
}

function apply(board, operations) {
  validate(board);
  assert(Array.isArray(operations), 'Pass an array of operations.');
  const next = structuredClone(board);
  for (const op of operations) { run(next, op); validate(next); }
  return next;
}

module.exports = {createBoard, validate, apply, TEMPLATES, extractSelection, SOURCE_PATH_BASES};
