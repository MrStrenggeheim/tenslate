'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createBoard,apply} = require('../model');

test('captures at any position and keeps the same frame through reordering', () => {
  const board = apply(createBoard(),[
    {op:'createSequence',id:'s',label:'Growth'},
    {op:'grid',size:64},
    {op:'appendStep',id:'s',label:'Last'},
    {op:'grid',size:48},
    {op:'insertStep',id:'s',step:1,label:'Middle'},
    {op:'insertStep',id:'s',step:0,label:'Prelude'},
    {op:'moveStep',id:'s',from:0,to:3},
    {op:'moveStep',id:'s',from:2,to:0}
  ]);
  const seq = board.sequences[0];
  assert.deepEqual(seq.frames.map(f => f.label),['Last','Start','Middle','Prelude']);
  assert.equal(seq.position,3);
  const changed = apply(board,[{op:'grid',size:96},{op:'deleteStep',id:'s',step:2}]);
  assert.equal(changed.grid,96);
  assert.equal(changed.sequences[0].position,2);
  assert.throws(()=>apply(changed,[{op:'deleteStep',id:'s',step:2}]),/Capture/);
  assert.throws(()=>apply(board,[{op:'moveStep',id:'s',from:0,to:4}]),/existing/);
  assert.throws(()=>apply(board,[{op:'insertStep',id:'s',step:-1}]),/insertion/);
  const saved = apply(changed,[{op:'insertStep',id:'s',step:3,label:'Saved'}]);
  const restored = apply(saved,[{op:'deleteStep',id:'s',step:3}]);
  assert.equal(restored.grid,48);
  assert.equal(restored.sequences[0].position,2);
  assert.equal(saved.grid,96);
});

test('deleting the selected step restores its successor and protects the last frame', () => {
  const board=apply(createBoard(),[
    {op:'createSequence',id:'s',label:'Grid'},
    {op:'grid',size:64},{op:'insertStep',id:'s',step:1},
    {op:'seekSequence',id:'s',step:0},{op:'deleteStep',id:'s',step:0}
  ]);
  assert.equal(board.grid,64);
  assert.throws(()=>apply(board,[{op:'deleteStep',id:'s',step:0}]),/at least one/);
});

test('rename and duplicate sequences without replacing uncaptured edits',()=>{
  const edited = apply(createBoard(),[{op:'createSequence',id:'path',label:'Path'},
    {op:'grid',size:48},{op:'appendStep',id:'path',label:'Coarse'},{op:'grid',size:64}]);
  const result = apply(edited,[{op:'renameSequence',id:'path',label:' Routing '},
    {op:'duplicateSequence',id:'path',newId:'copy'},
    {op:'renameStep',id:'copy',step:0,label:' Baseline '}]);
  const [original,copy] = result.sequences;
  assert.equal(result.grid,64);
  assert.equal(original.label,'Routing');
  assert.equal(copy.label,'Routing (copy)');
  assert.equal(copy.frames[0].label,'Baseline');
  assert.equal(original.frames[0].label,'Start');
  assert.equal(copy.position,original.position);
  assert.deepEqual(copy.frames.map(f=>f.state),edited.sequences[0].frames.map(f=>f.state));
  assert.notEqual(copy.frames[1].state,original.frames[1].state);
  assert.throws(()=>apply(result,[{op:'seekSequence',id:'copy',step:0}]),/edits/);
  assert.throws(()=>apply(result,[{op:'duplicateSequence',id:'copy',newId:'path'}]),/unique/);
  assert.throws(()=>apply(result,[{op:'renameStep',id:'copy',step:5,label:'Unknown'}]),/existing sequence step/);
  assert.throws(()=>apply(result,[{op:'renameSequence',id:'path',label:'  '}]),/nonempty/);
});
