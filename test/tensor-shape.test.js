'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createBoard,apply,validate} = require('../model');
const {appearance} = require('../media/notation');
const {exportSvg} = require('../export-svg');

test('a board convention changes only ordinary tensors without their own outline', () => {
  const tensor={kind:'tensor',axes:[]};
  assert.equal(appearance(tensor).shape,'rect');
  assert.equal(appearance(tensor,undefined,'round').shape,'ellipse');
  assert.equal(appearance({...tensor,notation:'state'},undefined,'round').shape,'ellipse');
  assert.equal(appearance({...tensor,shape:'diamond'},undefined,'round').shape,'diamond');
  assert.equal(appearance(tensor,{shape:'triangle'},'round').shape.shape,'triangle');
  for (const notation of ['unitary','copy','isometry','identity','operator','spectrum']) {
    assert.equal(appearance({...tensor,notation},undefined,'round').shape,appearance({...tensor,notation}).shape);
  }
  assert.equal(appearance({kind:'note'},undefined,'round').shape,'rect');
  const board=createBoard('mps');
  assert.equal(board.tensorShape,'round');
  assert.equal((exportSvg(board).match(/<ellipse /g)||[]).length,5);
  assert.deepEqual(JSON.parse(JSON.stringify(board)).nodes,board.nodes);
  assert.throws(()=>validate({...board,tensorShape:'rhombus'}));
});

test('legacy sequence frames and explicit square compare equally, and round frames replay', () => {
  const legacy=createBoard();
  delete legacy.tensorShape;
  const start=apply(legacy,[{op:'createSequence',id:'film',label:'Conventions'}]);
  assert.equal(Object.hasOwn(start.sequences[0].frames[0].state,'tensorShape'),false);
  start.tensorShape='square';
  const round=apply(start,[{op:'recordStep',id:'film',operations:[{op:'tensorShape',shape:'round'}]}]);
  assert.equal(round.sequences[0].frames[1].state.tensorShape,'round');
  const earlier=apply(JSON.parse(JSON.stringify(round)),[{op:'seekSequence',id:'film',step:0}]);
  assert.equal(earlier.tensorShape,undefined);
  assert.equal(apply(earlier,[{op:'seekSequence',id:'film',step:1}]).tensorShape,'round');
  assert.throws(()=>apply({...earlier,tensorShape:'round'},[{op:'seekSequence',id:'film',step:1}]));
});

test('the example board opens with nine circular PEPS sites and a valid corner contraction', () => {
  const board = validate(require('../examples/peps.board.json'));
  const sites = board.nodes.filter(n => n.kind === 'tensor');
  assert.equal(sites.length, 9);
  assert.equal(board.output.length, 9);
  assert.equal((exportSvg(board).match(/<ellipse /g) || []).length, 9);
  const ids = ['A11', 'A12'].map(label => sites.find(n => n.label === label).id);
  assert.equal(apply(board, [{op:'contract', ids}]).nodes.length, board.nodes.length - 1);
});
