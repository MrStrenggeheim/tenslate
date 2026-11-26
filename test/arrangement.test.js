'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {apply, createBoard} = require('../model');
const {operation} = require('../mcp-operations');

function example() {
  return apply(createBoard(), [
    {op:'add', id:'a', x:-6, y:2, w:2, h:6},
    {op:'add', id:'b', x:0, y:-4, w:5, h:1},
    {op:'add', id:'c', kind:'note', x:1, y:1, w:1, h:4},
    {op:'add', id:'d', kind:'equation', x:12, y:10, w:3, h:1},
    {op:'add', id:'other', x:4, y:4},
    {op:'connectEdges', from:{node:'a',side:'right'}, to:{node:'b',side:'left'}},
    {op:'leg', id:'b', side:'bottom', dim:'k'},
    {op:'createSequence', id:'before', label:'Before arrangement'},
  ]);
}

const ids = ['a','b','c','d'];

test('align uses the combined bounds, changes one coordinate, and preserves graph and frame data', () => {
  const board = example();
  const original = structuredClone(board);
  for (const [axis, anchor, positions] of [
    ['x','start',[-6,-6,-6,-6]],
    ['x','center',[4,2,4,3]],
    ['x','end',[13,10,14,12]],
    ['y','start',[-4,-4,-4,-4]],
    ['y','center',[1,3,2,3]],
    ['y','end',[5,10,7,10]],
  ]) {
    const op = {op:'align', ids:[...ids].reverse(), axis, anchor};
    const next = apply(board,[op]);
    const expected = structuredClone(board);
    expected.nodes.slice(0,4).forEach((node,index) => { node[axis] = positions[index]; });
    assert.deepEqual(next,expected,axis + ' ' + anchor);
    assert.deepEqual(apply(next,[op]),next);
  }
  assert.deepEqual(board,original);
});

test('distribute uses whole-cell edge gaps with unequal sizes and keeps the outer objects fixed', () => {
  const board = example();
  const horizontal = {op:'distribute', ids:['b','d','c','a'], axis:'x'};
  const vertical = {...horizontal, axis:'y'};
  for (const [op, positions] of [[horizontal,[-6,-1,8,12]], [vertical,[3,-4,-2,10]]]) {
    const next = apply(board,[op]);
    const expected = structuredClone(board);
    expected.nodes.slice(0,4).forEach((node,index) => { node[op.axis] = positions[index]; });
    assert.deepEqual(next,expected);
    assert.deepEqual(apply(next,[op]),next);
    assert.deepEqual(apply(board,[{...op,ids}]),next);
  }
  const tied = apply(board,[{op:'move',id:'c',x:0,y:1}]);
  assert.deepEqual(apply(tied,[horizontal]),apply(board,[horizontal]));
});

test('arrangement rejects invalid selections and crowded distributions atomically', () => {
  const board = example();
  const original = structuredClone(board);
  const align = {op:'align',ids,axis:'x',anchor:'start'};
  for (const [op, message] of [
    [{...align, axis:'z'}, /arrangement axis/],
    [{...align, anchor:'baseline'}, /start, center or end/],
    [{...align, ids:['a','a']}, /distinct/],
    [{...align, ids:['a','missing']}, /Unknown object/],
    [{op:'distribute', ids:['a','b'],axis:'x'}, /at least 3/],
  ]) assert.throws(() => apply(board,[op]),message);
  assert.throws(() => apply(board,[
    align,
    {op:'distribute',ids,axis:'x'},
  ]), /without overlap/);
  assert.deepEqual(board,original);
});

test('MCP accepts typed arrangement operations and sequences can record a batch', () => {
  const align = {op:'align', ids, axis:'y', anchor:'center'};
  const distribute = {op:'distribute', ids, axis:'x'};
  for (const op of [align, distribute]) assert.deepEqual(operation.parse(op),op);
  for (const op of [
    {...align, axis:'horizontal'},
    {...align, ids:['a']},
    {...align, anchor:'middle'},
    {...distribute, ids:['a','b']},
    {...distribute, anchor:'center'},
  ]) assert.equal(operation.safeParse(op).success,false);
  const batch = operation.parse({op:'recordStep',id:'before',operations:[align,distribute]});
  const board = example();
  const next = apply(board,[batch]);
  assert.deepEqual(next.nodes,apply(board,[align,distribute]).nodes);
  assert.deepEqual(next.sequences[0].frames[0].state.nodes,board.nodes);
  assert.deepEqual(next.sequences[0].frames[1].state.nodes,next.nodes);
});
