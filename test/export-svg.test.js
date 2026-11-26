'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createBoard,apply}=require('../model');
const {ports,outline}=require('../media/geometry');
const {exportSvg}=require('../export-svg');
const example=require('../examples/contraction.board.json');

test('standalone SVG preserves semantic content and uses no active resources',()=>{
  const board=apply(example,[{op:'add',kind:'note',x:-5,y:-5,text:'<script>alert(&)</script>'}]);
  const svg=exportSvg(board,'Example & export');
  assert.match(svg,/Example &amp; export/);
  assert.match(svg,/&lt;script&gt;/);
  assert.doesNotMatch(svg,/<script|foreignObject|href=|NaN|Infinity/);
  assert.match(svg,/Iteration × Residual/);
  assert.match(svg,/dimension 4/);
  assert.match(svg,/Basis expansion/);
  assert.match(svg,/viewBox="-/);
  assert.equal(exportSvg(board,'Example & export'),svg);
});

test('custom triangular ports reach the sloped sides and loop routes go around the node',()=>{
  const n=example.nodes[0];
  const [left,right]=ports(n,'triangle',32);
  assert.equal(left.x,(n.x+n.w*.25)*32);
  assert.equal(right.x,(n.x+n.w*.75)*32);
  const b=createBoard();
  b.grid=32;
  b.nodes.push({id:'a',kind:'tensor',label:'A',x:0,y:0,w:3,h:5,axes:[
    {id:'in',index:'trace',side:'right'},{id:'out',index:'trace',side:'left'}]});
  b.indices.push({id:'trace',dim:8});
  const svg=exportSvg(b);
  assert.match(svg,/M96 80L118\.4 80L118\.4 182\.4L-22\.4 182\.4L-22\.4 80L0 80/);
  assert.doesNotMatch(exportSvg(createBoard()),/NaN|Infinity/);
});

test('declarative polygon outline and ports use the same transformed perimeter',()=>{
  const notation={shape:'polygon',points:[[.5,0],[1,.5],[.5,1],[0,.5]]};
  const n={x:1,y:2,w:4,h:6,axes:[{side:'left'},{side:'left'},{side:'right'}]};
  const form=outline(notation,10,20,40,60);
  assert.deepEqual(form,{tag:'polygon',attrs:{points:'30,20 50,50 30,80 10,50'}});
  const [a,b,c]=ports(n,notation,10);
  assert.ok(Math.abs(a.x-(10+40/6))<1e-10);
  assert.ok(Math.abs(a.x-b.x)<1e-10);
  assert.equal(c.x,50);
});

test('export bounds include long dimension labels beyond the tensor outline', () => {
  const board = apply(createBoard(), [
    {op:'add',id:'tensor',kind:'tensor',x:0,y:0},
    {op:'leg',id:'tensor',side:'right',dim:'very_long_symbolic_dimension'.repeat(3)},
  ]);
  const svg = exportSvg(board);
  const [left,,width] = svg.match(/viewBox="([^"]+)"/)[1].split(' ').map(Number);
  const label = svg.match(/<text x="([^"]+)"[^>]*font-size="11"[^>]*>([^<]+)<\/text>/);
  assert.ok(left + width > Number(label[1]) + label[2].length * 5.5);
});

test('circuit export embeds the static renderer at the board position', () => {
  const {renderCircuit} = require('../media/circuit');
  const board = createBoard('circuit');
  const node = board.nodes.find(n => n.kind === 'circuit');
  node.x = -4;
  node.y = 3;
  node.gates.find(gate => gate.kind === 'cx').label = 'Bell';
  const svg = exportSvg(board);
  assert.match(svg, /viewBox="-132 36 792 384"/);
  assert.match(svg, /<g transform="translate\(-96 72\)"><g class="circuit"[^>]*><title>Quantum teleportation<\/title>/);
  assert.ok(svg.includes(renderCircuit(node, board.grid)));
  assert.match(svg, /Quantum wire, q₀, input \|ψ⟩/);
  assert.match(svg, /Z, on q₂, if b = 1/);
  assert.match(svg, /Bell<\/text>/);
  assert.doesNotMatch(svg, /data-circuit-gate=|tabindex=|role="button"|NaN|Infinity/);
});
