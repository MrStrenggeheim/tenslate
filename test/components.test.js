'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createBoard, apply} = require('../model');
const {primitives, appearance} = require('../media/notation');
const {exportSvg} = require('../export-svg');

test('standard components carry explicit ordered legs, dimensions and visual roles', () => {
  for (const [name, spec] of Object.entries(primitives)) {
    const b = apply(createBoard(), [{op:'primitive', name, dim:'χ', x:2, y:4}]);
    const [n] = b.nodes;
    assert.deepEqual(n.axes.map(a => a.side), spec.sides);
    assert.deepEqual(n.axes.map(a => a.index), b.output);
    assert.ok(b.indices.every(index => index.dim === 'χ'));
    const style = appearance(n);
    assert.equal(style.role, spec.role);
    assert.ok(exportSvg(b).includes(style.light[0]));
  }
  assert.equal(appearance(createBoard('mps').nodes[0]).shape, 'rect');
  for (const n of createBoard('ring').nodes) assert.equal(n.w, n.h);
});

test('an authored outline survives changing the color role', () => {
  const definition = {id:'stateGlyph',role:'state',shape:'ellipse',label:'State'};
  const n = {kind:'stateGlyph'};
  assert.equal(appearance(n,definition).role, 'state');
  assert.equal(appearance({...n,notation:'operator'},definition).shape, definition);
});
