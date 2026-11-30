'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createBoard,apply} = require('../model');
const {exportSvg} = require('../export-svg');
const {operation} = require('../mcp-operations');

const base = () => apply(createBoard(),['A','B'].map((id,i)=>({op:'add',kind:'tensor',id,x:5*i,y:0})));
const leg = (id,side,dim) => ({op:'leg',id,side,dim});
const join = {op:'connectEdges',from:{node:'A',side:'right'},to:{node:'B',side:'left'}};

test('an edge drag makes one bond, reuses matching exposed legs and inherits dimensions',()=>{
  const bare = apply(base(),[join]);
  assert.deepEqual(bare.indices.map(i=>i.dim),[2]);
  assert.deepEqual(bare.output,[]);
  const old = apply(base(),[leg('B','left','χ')]);
  const linked = apply(old,[join]);
  assert.deepEqual(linked.nodes[1].axes,old.nodes[1].axes);
  assert.deepEqual(linked.indices.map(i=>i.dim),['χ']);
  const many = apply(base(),[leg('A','right',8),leg('A','right',4),leg('B','left',4)]);
  const match = apply(many,[join]);
  assert.equal(match.nodes[0].axes[1].index,match.nodes[1].axes[0].index);
  assert.equal(match.indices.length,2);
  const mismatch = {...join,from:{...join.from,axis:many.nodes[0].axes[0].id}};
  assert.throws(()=>apply(many,[mismatch]),/different dimensions/);
  assert.equal(many.indices.length,3);
  assert.throws(()=>apply(linked,[{...join,to:{...join.to,axis:linked.nodes[1].axes[0].id}}]),/no longer open/);
});

test('an inline edit updates the shared index and export; stale edits preserve the dimension',()=>{
  const board = apply(base(),[join]);
  const id=board.indices[0].id, change={op:'setDimension',index:id,expected:2,dim:'χ'};
  const next=apply(board,[change]);
  assert.equal(next.indices[0].dim,'χ');
  assert.deepEqual(next.nodes,board.nodes);
  assert.match(exportSvg(next),/>χ<\/text>/);
  assert.throws(()=>apply(next,[change]),/dimension changed/);
  assert.throws(()=>apply(board,[{...change,dim:0}]),/positive integer/);
});

test('dropping on a tensor edge creates a new bond unless an open tip was picked', () => {
  const board = apply(base(),[leg('B','left',8)]);
  const existing = board.nodes[1].axes[0];
  const op = {...join,reuseOpen:false,attachment:'center'};
  const added = apply(board,[op]);
  assert.deepEqual(added.output,[existing.index]);
  assert.equal(added.indices.find(index => index.id !== existing.index).attachment,'center');
  assert.equal(added.nodes[1].axes.length,2);

  const connected = apply(board,[{...op,to:{...op.to,axis:existing.id}}]);
  assert.deepEqual(connected.output,[]);
  assert.deepEqual(connected.nodes[1].axes,[existing]);
  assert.equal(connected.indices[0].dim,8);
});

test('name edits guard the original label while preserving index identity and links', () => {
  const board = apply(base(),[join]);
  const index = board.indices[0].id;
  const rename = {op:'setIndexLabel',index,label:'2',expected:''};
  assert.deepEqual(operation.parse(rename),rename);
  const next = apply(board,[rename]);
  assert.deepEqual(next.indices[0],{...board.indices[0],label:'2'});
  assert.deepEqual(next.nodes,board.nodes);
  assert.deepEqual(next.output,board.output);
  assert.match(exportSvg(next),/>2 · 2<\/text>/);
  assert.throws(() => apply(next,[rename]),/label changed/);
  const clear = {...rename,label:'',expected:'2'};
  assert.deepEqual(apply(next,[clear]),board);
  assert.throws(() => apply(board,[clear]),/label changed/);
});
