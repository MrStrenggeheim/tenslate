'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createBoard,apply,validate,extractSelection} = require('../model');
const example = require('../examples/contraction.board.json');

test('copying a selection preserves ordered outputs, cut boundaries, content and custom notation', () => {
  const piece=extractSelection(example,['basis','expansion']);
  assert.deepEqual(piece.output,['physical','bond']);
  assert.deepEqual(piece.indices.map(i=>i.dim),[8,4]);
  assert.deepEqual(piece.notations,example.notations);
  piece.nodes[1].label='Independent';
  assert.notEqual(example.nodes.find(n=>n.id==='expansion').label,'Independent');
  const destination=createBoard();
  destination.notations.push({id:'isometry',label:'My rectangle',shape:'rect'});
  const pasted=apply(destination,[{op:'paste',fragment:piece}]);
  assert.deepEqual(pasted.notations.map(n=>n.id),['isometry','isometry-2']);
  assert.equal(pasted.nodes[0].kind,'isometry-2');
  assert.equal(pasted.nodes[1].text,piece.nodes[1].text);
  assert.equal(pasted.nodes[0].axes.length,2);
  const again=apply(pasted,[{op:'paste',fragment:piece}]);
  assert.equal(again.notations.length,2);
  assert.equal(new Set(again.nodes.map(n=>n.id)).size,4);
  assert.notEqual(again.nodes[0].x,again.nodes[2].x);
  assert.deepEqual(again.output.map(id=>again.indices.find(i=>i.id===id).dim),[8,4,8,4]);
  validate(again);
});

test('copy/paste detaches shared indices and keeps the pasted pair connected', () => {
  const piece=extractSelection(example,['basis','amplitude']);
  const board=apply(example,[{op:'paste',fragment:piece}]);
  const [a,b]=board.nodes.slice(-2);
  assert.equal(a.axes[1].index,b.axes[0].index);
  assert.notEqual(a.axes[1].index,'bond');
  assert.notEqual(a.axes[0].id,'w-left');
  assert.equal(board.output.includes(a.axes[1].index),false);
  assert.deepEqual(board.output.slice(-2),[a.axes[0].index,b.axes[1].index]);
  assert.deepEqual(apply(example,[{op:'delete',ids:['basis']}]).output,['state','bond']);
  assert.throws(()=>apply(example,[{op:'paste',fragment:{}}]));
});

test('unfusing a pasted leg restores independent factor IDs after existing outputs', () => {
  let source=apply(createBoard(),[{op:'add',id:'A',kind:'tensor'},
    {op:'leg',id:'A',dim:3},{op:'leg',id:'A',dim:5}]);
  source=apply(source,[{op:'fuse',id:'A',axes:source.nodes[0].axes.map(a=>a.id)}]);
  const dest=apply(example,[{op:'paste',fragment:extractSelection(source,['A'])}]);
  const pasted=dest.nodes.at(-1);
  const restored=apply(dest,[{op:'unfuse',id:pasted.id,axis:pasted.axes[0].id}]);
  assert.deepEqual(restored.output.slice(0,2),example.output);
  assert.deepEqual(restored.output.slice(2).map(id=>restored.indices.find(i=>i.id===id).dim),[3,5]);
  assert.notEqual(pasted.axes[0].factors[0].index.id,source.nodes[0].axes[0].factors[0].index.id);
});
