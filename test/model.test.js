'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createBoard, validate, apply, TEMPLATES} = require('../model');
const {ports, routeIndex} = require('../media/geometry');
const {exportSvg} = require('../export-svg');

test('all templates survive JSON save and reopen, aligned on all four edges', () => {
  for (const name of TEMPLATES) {
    const board = createBoard(name);
    assert.deepEqual(validate(JSON.parse(JSON.stringify(board))),board);
    for (const node of board.nodes) {
      for (const edge of [node.x,node.y,node.x+node.w,node.y+node.h]) assert.ok(Number.isInteger(edge));
    }
    if (name !== 'empty') assert.ok(board.nodes.length>0);
  }
});

test('PEPS templates keep lattice bonds straight and physical legs diagonal in both shapes', () => {
  const board = createBoard('peps');
  assert.equal(board.output.length, 9);
  assert.equal(board.indices.length - board.output.length, 12);
  for (const [shape,form] of [['square','rect'],['round','ellipse']]) {
    const markup = exportSvg({...board,tensorShape:shape});
    const endpoints = board.nodes.flatMap(node => ports(node,form,board.grid));
    for (const {id} of board.indices) {
      const ends = endpoints.filter(port => port.a.index === id);
      const physical = board.output.includes(id);
      const {paths,openEnd} = routeIndex(ends,board.grid,physical);
      const [a,b] = ends;
      if (physical) {
        assert.equal(ends.length,1);
        assert.equal(a.side,'bottom-right');
        assert.ok(openEnd.x > a.x && openEnd.y > a.y);
        assert.ok(Math.abs(openEnd.x - a.x - (openEnd.y - a.y)) < 1e-9);
      } else {
        assert.equal(ends.length,2);
        assert.ok(a.x === b.x || a.y === b.y);
        assert.deepEqual(paths,[`M${a.x} ${a.y}L${b.x} ${b.y}`]);
      }
      assert.ok(markup.includes(`d="${paths[0]}"`));
    }
  }
});

function graph(tensors, output) {
  const board = createBoard();
  const indices = new Set();
  for (const [id,refs] of Object.entries(tensors)) {
    const axes = refs.map((index,i) => {
      indices.add(index);
      return {id:id+i, index, side:'right'};
    });
    board.nodes.push({id,kind:'tensor',label:id,x:1,y:2,w:3,h:5,axes});
  }
  board.indices = [...indices].map(id=>({id,dim:4}));
  board.output = output;
  return validate(board);
}

test('multi-bond contraction preserves output order, outside hyperedges and retained shared indices', () => {
  const before = graph({A:['a','k','l','h','batch'],B:['b','k','l','h','batch'],C:['h','c']}, ['batch','c','a','b']);
  const board = apply(before,[{op:'contract',ids:['A','B'],newId:'AB'}]);
  assert.deepEqual(board.output,before.output);
  assert.deepEqual(board.nodes.find(n=>n.id==='AB').axes.map(a=>a.index),['a','h','batch','b']);
  assert.deepEqual(new Set(board.indices.map(i=>i.id)),new Set(['batch','a','b','c','h']));
  assert.deepEqual(board.nodes.find(n=>n.id==='C'),before.nodes[2]);
});

test('self-loops trace out internal indices and diagonalize retained indices', () => {
  const b = graph({A:['i','i','j','j']},['j']);
  const out = apply(b,[{op:'contract',ids:['A']}]);
  assert.deepEqual(out.nodes[0].axes,[b.nodes[0].axes[2]]);
  assert.deepEqual(out.output,['j']);
});

test('deleting a site opens the boundary while cloning detaches a subnet', () => {
  const b = graph({A:['i','k'],B:['k','j']},['j','i']);
  const copy = apply(b,[{op:'clone',ids:['A']}]);
  assert.equal(copy.output.length,4);
  assert.ok(copy.nodes[2].axes.every(a=>!['i','k'].includes(a.index)));
  const deleted = apply(b,[{op:'delete',ids:['A']}]);
  assert.deepEqual(deleted.output,['j','k']);
});

test('connections reject dimension differences and batches leave the input untouched', () => {
  const b = graph({A:['i'],B:['j']},['i','j']);
  b.indices[1].dim=3;
  const original = structuredClone(b);
  assert.throws(()=>apply(b,[{op:'move',id:'A',x:20,y:10},{op:'connect',a:'A0',b:'B0'}]),/dimensions/);
  assert.deepEqual(b,original);
  b.indices[1].dim=4;
  const joined = apply(b,[{op:'connect',a:'A0',b:'B0'}]);
  assert.deepEqual(joined.output,[]);
  const opened = apply(joined,[{op:'disconnect',axis:'A0'}]);
  assert.equal(opened.output.length,2);
});

test('SVD and QR partitions preserve ordered external legs and pass validation', () => {
  const b = graph({A:['i','j','k']},['k','i','j']);
  for (const method of ['svd','qr']) {
    const split = apply(b,[{op:'split',id:'A',method,left:['A0','A2']}]);
    assert.equal(split.nodes.length,method==='qr'?2:3);
    assert.deepEqual(split.output,b.output);
    assert.deepEqual(split.nodes[0].axes.slice(0,2),[b.nodes[0].axes[0],b.nodes[0].axes[2]]);
    assert.deepEqual(apply(split,[{op:'contract',ids:split.nodes.map(n=>n.id)}]).output,b.output);
  }
});

test('fuse and unfuse restore nonadjacent axes and explicit output order', () => {
  const b = graph({A:['i','j','k'],B:['b']},['b','k','j','i']);
  const fused = apply(b,[{op:'fuse',id:'A',axes:['A2','A0']}]);
  assert.equal(fused.indices.find(i=>i.id===fused.nodes[0].axes[0].index).dim,16);
  const restored = apply(fused,[{op:'unfuse',id:'A',axis:fused.nodes[0].axes[0].id}]);
  assert.deepEqual(restored.nodes,b.nodes);
  assert.deepEqual(restored.output,b.output);
});

test('custom block renames preserve graph identity, custom labels and earlier checkpoints', () => {
  const notation = {id:'projector',label:'Projector',shape:'rect'};
  const start = apply(createBoard(),[
    {op:'defineNotation',notation}, {op:'add',kind:notation.id,id:'default'},
    {op:'add',kind:notation.id,id:'named',label:'P₁'}, {op:'leg',id:'default'},
    {op:'createSequence',id:'seq',label:'Edits'},
  ]);
  const changes = {label:'Filter',shape:'diamond',role:'operator'};
  const edited = apply(start,[{op:'recordStep',id:'seq',operations:[{op:'updateNotation',id:notation.id,changes}]}]);
  const loaded = validate(JSON.parse(JSON.stringify(edited)));
  assert.deepEqual(loaded.notations,[{...notation,...changes}]);
  assert.deepEqual(loaded.nodes,[{...start.nodes[0],label:'Filter'},start.nodes[1]]);
  assert.deepEqual(loaded.indices,start.indices);
  assert.deepEqual(loaded.output,start.output);
  const earlier = apply(loaded,[{op:'seekSequence',id:'seq',step:0}]);
  assert.deepEqual(earlier.notations,[notation]);
  assert.equal(earlier.nodes[0].label,'Projector');
  assert.deepEqual(apply(earlier,[{op:'seekSequence',id:'seq',step:1}]),loaded);
  assert.throws(()=>apply(start,[{op:'updateNotation',id:notation.id,changes:{id:'other'}}]),/updates accept/);
  assert.throws(()=>apply(start,[{op:'defineNotation',notation}]),/Duplicate id/);
  assert.deepEqual(start.notations,[notation]);
});

test('deleting a definition checks live and saved instances atomically across sequences', () => {
  const {notationUsage} = require('../media/notation');
  const notation = {id:'projector',label:'Projector',shape:'rect'};
  const remove = {op:'deleteNotation',id:notation.id};
  const empty = apply(createBoard(),[{op:'defineNotation',notation},{op:'createSequence',id:'empty',label:'Empty'}]);
  const live = apply(empty,[{op:'add',kind:notation.id,id:'p'}]);
  assert.deepEqual(notationUsage(live,notation.id),{liveInstances:1,savedInstances:0});
  assert.throws(()=>apply(live,[remove]),/instances/);
  const saved = apply(live,[{op:'createSequence',id:'used',label:'Used'},
    {op:'recordStep',id:'used',operations:[{op:'delete',ids:['p']}]}]);
  assert.deepEqual(notationUsage(saved,notation.id),{liveInstances:0,savedInstances:1});
  const original = structuredClone(saved);
  assert.throws(()=>apply(saved,[{op:'deleteSequence',id:'empty'},remove]),/saved steps/);
  assert.deepEqual(saved,original);
  const removed = apply(saved,[{op:'deleteSequence',id:'used'},remove]);
  assert.deepEqual(removed.notations,[]);
  assert.deepEqual(removed.sequences[0].frames[0].state.notations,[notation]);
  assert.deepEqual(validate(JSON.parse(JSON.stringify(removed))),removed);
});

test('a data-defined notation behaves as a tensor across grid changes', () => {
  const b = apply(createBoard(),[{op:'defineNotation',notation:{id:'isometry',label:'Isometry',shape:'triangle'}},
    {op:'add',id:'W',kind:'isometry',w:3,h:5},{op:'leg',id:'W',dim:'χ',side:'top'},{op:'grid',size:40}]);
  assert.equal(b.nodes[0].h*b.grid,200);
  assert.equal(b.indices[0].dim,'χ');
  assert.throws(()=>apply(b,[{op:'move',id:'W',x:.5,y:0}]),/grid cells/);
  assert.throws(()=>apply(b,[{op:'add',id:'W',kind:'tensor'}]),/Duplicate id/);
});

test('a selected sum can retain an internal index but cannot eliminate a boundary', () => {
  const b = graph({A:['i','k','l'],B:['k','l','j']},['j','i']);
  const result = apply(b,[{op:'contract',ids:['A','B'],sum:['k']}]);
  assert.deepEqual(result.output,['j','i','l']);
  assert.throws(()=>apply(b,[{op:'contract',ids:['A','B'],sum:['j']}]),/must survive/);
});

test('an agent can construct a hyperedge and set its output role', () => {
  const b = graph({A:['i'],B:['j'],C:['k']},['i','j','k']);
  const result = apply(b,[{op:'connect',a:'A0',b:'B0'}, {op:'joinIndex',axis:'C0',index:'i'}, {op:'setOutput',indices:['i']}]);
  assert.ok(result.nodes.every(n=>n.axes[0].index==='i'));
  assert.deepEqual(result.output,['i']);
});

test('the shipped worked example contracts to its stated result', () => {
  const b = require('../examples/contraction.board.json');
  const result = apply(b,[{op:'contract',ids:['basis','amplitude'],newId:'C'}]);
  assert.deepEqual(result.output,['physical','state']);
  assert.deepEqual(result.nodes.find(n=>n.id==='C').axes.map(a=>a.index),result.output);
});

test('saved sequence replay keeps generated IDs, topology and layout through JSON reload', () => {
  const base = graph({A:['i','k'],B:['k','j']},['i','j']);
  const recorded = apply(base,[
    {op:'createSequence',id:'algorithm',label:'Algorithm'},
    {op:'recordStep',id:'algorithm',label:'Contraction',operations:[{op:'contract',ids:['A','B']}]}
  ]);
  const generated = recorded.nodes[0].id;
  const moved = apply(recorded,[{op:'move',id:generated,x:12,y:3}, {op:'appendStep',id:'algorithm',label:'Place result'}]);
  const early = apply(JSON.parse(JSON.stringify(moved)),[{op:'seekSequence',id:'algorithm',step:0}]);
  assert.deepEqual(early.nodes,base.nodes);
  assert.deepEqual(early.output,base.output);
  const middle = apply(early,[{op:'seekSequence',id:'algorithm',step:1}]);
  assert.equal(middle.nodes[0].id,generated);
  const final = apply(middle,[{op:'seekSequence',id:'algorithm',step:2}]);
  assert.deepEqual(final,moved);
  assert.equal(final.sequences[0].frames[2].state.sequences,undefined);
});

test('playback and recorded batches protect intervening human edits', () => {
  const base = apply(createBoard('mps'),[{op:'createSequence',id:'seq',label:'Variant'}]);
  const op = {op:'move',id:base.nodes[0].id,x:88,y:77};
  const edited = apply(base,[op]);
  assert.throws(()=>apply(edited,[{op:'seekSequence',id:'seq',step:0}]),/edits/);
  assert.throws(()=>apply(edited,[{op:'recordStep',id:'seq',operations:[op]}]),/changed/);
  assert.throws(()=>apply(base,[{op:'recordStep',id:'seq',operations:[op,{op:'move',id:'missing',x:0,y:0}]}]),/Unknown/);
  assert.throws(()=>apply(base,[{op:'recordStep',id:'seq',operations:[{op:'deleteSequence',id:'seq'}]}]),/sequence management/);
  assert.equal(base.sequences[0].frames.length,1);
  const captured = apply(edited,[{op:'appendStep',id:'seq'}]);
  const start = apply(captured,[{op:'seekSequence',id:'seq',step:0}]);
  assert.throws(()=>apply(start,[op,{op:'appendStep',id:'seq'}]),/branch/);
  const noSequence = apply(edited,[{op:'deleteSequence',id:'seq'}]);
  assert.deepEqual(noSequence.nodes,edited.nodes);
});

test('playback can switch between named branches after saving the current branch', () => {
  const b = apply(graph({A:['i']},['i']),[
    {op:'createSequence',id:'one',label:'First'},
    {op:'recordStep',id:'one',operations:[{op:'move',id:'A',x:4,y:4}]},
    {op:'seekSequence',id:'one',step:0},
    {op:'createSequence',id:'two',label:'Second'},
    {op:'recordStep',id:'two',operations:[{op:'move',id:'A',x:7,y:7}]},
    {op:'seekSequence',id:'one',step:1}
  ]);
  assert.equal(b.nodes[0].x,4);
  assert.equal(apply(b,[{op:'seekSequence',id:'two',step:1}]).nodes[0].x,7);
});

test('custom polygon notations accept either winding and preserve geometry', () => {
  const points = [[.25,0],[.75,0],[1,.5],[.75,1],[.25,1],[0,.5]];
  for (const outline of [points,[...points].reverse()]) {
    const b = apply(createBoard(),[
      {op:'defineNotation',notation:{id:'hex',label:'Hexagonal',shape:'polygon',points:outline}},
      {op:'add',id:'H',kind:'hex',x:1,y:4,w:3,h:5},{op:'leg',id:'H',side:'left'}
    ]);
    assert.deepEqual(validate(JSON.parse(JSON.stringify(b))).notations[0].points,outline);
    assert.equal(b.nodes[0].kind,'hex');
  }
});

test('invalid polygon definitions leave the document intact', () => {
  const malformed = [
    [], [[0,0],[1,1],[NaN,1]], [[0,-1],[1,0],[0,1]], [[0,0],[1,1],[.5,.5]],
    [[0,0],[1,1],[0,1],[1,0]], [[0,0],[1,0],[.4,.4],[1,1],[0,1]],
    [[0,0],[1,0],[0,1],[0,0]], [[0,0],[1,0],[0,.5]],
    [[.5,0],[.8,1],[0,.4],[1,.4],[.2,1]]
  ];
  const b = createBoard();
  for (const points of malformed) {
    assert.throws(()=>apply(b,[{op:'defineNotation',notation:{id:'broken',label:'Broken',shape:'polygon',points}}]));
  }
  assert.equal(b.notations.length,0);
});
