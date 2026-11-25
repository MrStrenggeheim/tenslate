'use strict';

const { randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const SIDES = ['top', 'right', 'bottom', 'left'];
const TEMPLATES = ['empty', 'mps', 'mpo', 'peps', 'ring', 'ttn', 'tucker', 'cp', 'mera', 'circuit'];
const SIZES = { tensor: [3, 2], note: [7, 4], equation: [8, 3], code: [7, 3], plot: [9, 5] };
const SHAPES = ['rect', 'ellipse', 'triangle', 'diamond', 'polygon'];
const identities = prefix => prefix + '-' + randomUUID();
const assert = (condition, message) => { if (!condition) throw new Error(message); };
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const integer = value => Number.isSafeInteger(value) && Math.abs(value) <= 1000000;
const dimension = value => (Number.isSafeInteger(value) && value > 0) || (typeof value === 'string' && value.trim().length > 0);
const isTensor = node => Array.isArray(node.axes);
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
  assert(record(board) && board.schemaVersion === 1, 'Use an Axonquill board with schemaVersion 1.');
  assert(Number.isInteger(board.grid) && board.grid >= 8 && board.grid <= 128, 'Grid size must be an integer from 8 to 128 pixels.');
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
    assert(dimension(index.dim), 'Index ' + index.id + ' needs a positive or symbolic dimension.');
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
        assert(SIDES.includes(axis.side), 'Axis ' + axis.id + ' needs a side: ' + SIDES.join(', '));
        used.add(axis.index);
      }
    } else {
      assert(node.axes === undefined, 'Only tensor notations can carry axes.');
    }
    if (['note', 'equation'].includes(node.kind)) assert(typeof node.text === 'string', 'Text and equation objects need text.');
    if (['code', 'plot'].includes(node.kind)) assert(typeof node.path === 'string', 'Code and plot objects need a path string.');
    if (node.line !== undefined) assert(Number.isSafeInteger(node.line) && node.line >= 1, 'Code line numbers begin at 1.');
    for (const key of ['symbol', 'xLabel', 'yLabel']) if (node[key] !== undefined) assert(typeof node[key] === 'string', key + ' must be text.');
    if (node.points !== undefined) assert(Array.isArray(node.points) && node.points.every(p => Array.isArray(p) && p.length === 2 && p.every(Number.isFinite)), 'Plot points must be pairs of finite numbers.');
  }
  for (const index of indexIds) assert(used.has(index), 'Unused index: ' + index);
  assert(new Set(board.output).size === board.output.length && board.output.every(id => indexIds.has(id)), 'Output must list existing index IDs once, in axis order.');
  return board;
}

const frameFields = ['grid', 'nodes', 'indices', 'output', 'notations'];

function canvasState(board) {
  return Object.fromEntries(frameFields.map(key => [key,board[key]]));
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
  const fallback = {tensor: 'T' + ordinal, note: 'Note', equation: 'Equation', code: 'Code reference', plot: 'Plot'};
  const node = { id: spec.id ?? identities('n'), kind, label: spec.label ?? (Object.hasOwn(fallback, kind) ? fallback[kind] : kind),
    x: spec.x ?? 2, y: spec.y ?? 2, w: spec.w ?? sizes[0], h: spec.h ?? sizes[1] };
  if (kind === 'tensor' || !Object.hasOwn(SIZES, kind)) node.axes = spec.axes ? structuredClone(spec.axes) : [];
  if (kind === 'note' || kind === 'equation') node.text = spec.text ?? '';
  if (kind === 'code' || kind === 'plot') node.path = spec.path ?? '';
  for (const key of ['symbol', 'line', 'points', 'xLabel', 'yLabel', 'notation']) if (spec[key] !== undefined) node[key] = structuredClone(spec[key]);
  board.nodes.push(node);
  return node;
}

function indexFor(board, dim) {
  const index = { id: identities('i'), dim };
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

function bond(board, a, sideA, b, sideB, dim = 4) {
  const index = indexFor(board, dim);
  attach(a, index, sideA);
  attach(b, index, sideB);
}

function template(board, name, x, y) {
  assert(TEMPLATES.includes(name), 'Choose an available network template.');
  const site = (col, row, label) => addNode(board, {kind:'tensor', x:x+col, y:y+row, label});
  if (name === 'empty') return;
  if (name === 'mps' || name === 'mpo') {
    let prev;
    for (let i = 0; i < 5; i++) {
      const cell = site(5*i, 0, (name === 'mps' ? 'A' : 'W') + (i+1));
      if (prev) bond(board, prev, 'right', cell, 'left');
      leg(board, cell);
      if (name === 'mpo') leg(board, cell, 'top');
      prev = cell;
    }
  } else if (name === 'peps') {
    const cells = [];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
      const cell = site(c*6, r*5, 'A' + (r+1) + (c+1));
      if (c) bond(board, cells.at(-1), 'right', cell, 'left');
      if (r) bond(board, cells[(r-1)*3+c], 'bottom', cell, 'top');
      leg(board, cell);
      cells.push(cell);
    }
  } else if (name === 'ring') {
    const sites = [[3,0],[9,0],[12,4],[9,8],[3,8],[0,4]].map(([c,r],i) => site(c,r,'A'+(i+1)));
    const routing = [['right','left'],['right','top'],['bottom','right'],['left','right'],['left','bottom'],['top','left']];
    sites.forEach((cell,i) => { bond(board,cell,routing[i][0],sites[(i+1)%6],routing[i][1]); leg(board,cell); });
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
    if (name === 'cp') core.notation = 'copy';
    for (let i = 0; i < 4; i++) {
      const factor = site(i*6,5,'A'+(i+1));
      bond(board,core,'bottom',factor,'top'); leg(board,factor);
    }
  } else if (name === 'mera') {
    const left = site(2,0,'W1'), right = site(10,0,'W2'), unitary = site(6,5,'U');
    for (const cell of [left,right]) { leg(board,cell,'top',4); leg(board,cell,'bottom',4); bond(board,cell,'bottom',unitary,'top'); }
    leg(board,unitary,'bottom',4); leg(board,unitary,'bottom',4);
  } else {
    const h = site(0,0,'H'), c = site(6,2,'CX'), u = site(12,4,'U');
    leg(board,h,'left'); bond(board,h,'right',c,'left',2); leg(board,c,'left');
    leg(board,c,'right'); bond(board,c,'right',u,'left',2); leg(board,u,'right');
  }
}

function createBoard(name = 'empty') {
  const board = {schemaVersion:1, grid:32, nodes:[], indices:[], output:[], notations:[]};
  template(board, name, 2, 2);
  return validate(board);
}

function selection(board, ids, min = 1) {
  assert(Array.isArray(ids) && ids.length >= min && ids.length === new Set(ids).size, 'Select at least ' + min + ' distinct object(s).');
  return ids.map(id => findNode(board,id));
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

function cloneNodes(board, op) {
  const nodes = selection(board, op.ids);
  const map = new Map();
  const boundary = new Set(board.nodes.filter(n=>!nodes.includes(n)).flatMap(n=>n.axes || []).map(a=>a.index));
  const originalOutput = [...board.output];
  const dy = op.dy ?? (Math.max(...nodes.map(n=>n.y+n.h))-Math.min(...nodes.map(n=>n.y))+2);
  for (const original of nodes) {
    const copy = structuredClone(original);
    copy.id = identities('n');
    copy.x += op.dx ?? 0;
    copy.y += dy;
    for (const axis of copy.axes || []) {
      if (!map.has(axis.index)) {
        const index = structuredClone(find(board.indices,axis.index,'index'));
        index.id = identities('i');
        board.indices.push(index);
        map.set(axis.index,index.id);
      }
      axis.index = map.get(axis.index);
      axis.id = identities('a');
    }
    board.nodes.push(copy);
  }
  for (const id of new Set([...originalOutput,...boundary])) if (map.has(id)) board.output.push(map.get(id));
}

function connect(board, op) {
  const axes = allAxes(board);
  const a = find(axes,op.a,'axis'), b = find(axes,op.b,'axis');
  assert(a.index !== b.index, 'Choose two distinct open indices.');
  for (const axis of [a,b]) assert(axes.filter(other => other.index === axis.index).length === 1 && board.output.includes(axis.index), 'Connect requires two open legs.');
  const aDim = find(board.indices,a.index,'index').dim;
  assert(aDim === find(board.indices,b.index,'index').dim, 'The two indices have different dimensions.');
  const old = b.index;
  b.index = a.index;
  board.output = board.output.filter(id => id !== old && (op.retain || id !== a.index));
  cleanIndices(board);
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
  const first = addNode(board,{label:op.method==='qr'?'Q':'U', x:node.x, y:node.y, axes:node.axes.filter(axis=>left.has(axis.id))});
  const last = addNode(board,{label:op.method==='qr'?'R':'V†', x:node.x+(op.method==='qr'?5:10), y:node.y, axes:node.axes.filter(axis=>!left.has(axis.id))});
  board.nodes = board.nodes.filter(n=>n!==node);
  if (op.method==='qr') bond(board,first,'right',last,'left',dim);
  else {
    const sigma = addNode(board,{label:'Σ',x:node.x+5,y:node.y});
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
  const canvas = canvasState(board);
  const current = seq.frames[seq.position];
  const atCheckpoint = isDeepStrictEqual(canvas,current.state);
  if (op.op === 'seekSequence') {
    assert(Number.isInteger(op.step) && op.step >= 0 && op.step < seq.frames.length,'Choose an existing sequence step.');
    const savedCanvas = atCheckpoint || board.sequences.some(other => isDeepStrictEqual(canvas,other.frames[other.position].state));
    assert(savedCanvas,'The canvas has edits since its last checkpoint. Save a new step or undo those edits before playback.');
    Object.assign(board,structuredClone(seq.frames[op.step].state));
    seq.position = op.step;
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
  assert(!isDeepStrictEqual(state,current.state),'Edit the canvas before adding a step.');
  seq.frames.push({label:op.label ?? 'Step ' + seq.frames.length, state:structuredClone(state)});
  seq.position = seq.frames.length-1;
}

const sequenceActions = new Set(['createSequence','appendStep','recordStep','seekSequence','deleteSequence']);
const editable = new Set(['label','x','y','w','h','text','line','symbol','path','points','xLabel','yLabel','notation']);
function run(board, op) {
  assert(record(op), 'Each operation must be an object.');
  switch (op.op) {
    case 'add': addNode(board,op); break;
    case 'template': template(board,op.template,op.x ?? 2,op.y ?? (board.nodes.length ? Math.max(...board.nodes.map(n=>n.y+n.h))+3 : 2)); break;
    case 'move': Object.assign(findNode(board,op.id),{x:op.x,y:op.y}); break;
    case 'update': {
      assert(record(op.changes) && Object.keys(op.changes).every(key=>editable.has(key)), 'Update accepts presentation, source, and content fields only.');
      Object.assign(findNode(board,op.id),structuredClone(op.changes)); break;
    }
    case 'grid': board.grid = op.size; break;
    case 'leg': leg(board,tensor(board,op.id),op.side,op.dim); break;
    case 'delete': remove(board,op.ids); break;
    case 'clone': cloneNodes(board,op); break;
    case 'contract': contract(board,op); break;
    case 'connect': connect(board,op); break;
    case 'joinIndex': joinIndex(board,op); break;
    case 'setOutput': board.output = structuredClone(op.indices); break;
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
    case 'createSequence': {
      const entry = {id:op.id ?? identities('s'), label:op.label, position:0,
        frames:[{label:op.frameLabel ?? 'Start',state:structuredClone(canvasState(board))}]};
      (board.sequences ??= []).push(entry); break;
    }
    case 'appendStep':
    case 'recordStep':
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

module.exports = {createBoard, validate, apply, TEMPLATES};
