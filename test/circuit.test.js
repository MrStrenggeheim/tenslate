'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const vm = require('node:vm');
const {renderCircuit, layoutCircuit} = require('../media/circuit');

const grid = 32;
const node = {
  id:'circuit', kind:'circuit', label:'Quantum circuit', x:-4, y:3, w:30, h:13,
  wires:[
    {id:'q0', kind:'quantum', label:'q₀', input:'|ψ⟩'},
    {id:'q1', kind:'quantum', label:'q₁', output:'|0⟩'},
    {id:'c', kind:'classical', label:'c'},
  ],
  gates:[
    {id:'phase', kind:'rz', col:0, targets:['q0'], label:'Rz(π/4)'},
    {id:'controlled', kind:'cx', col:1, targets:['q1'], controls:[{wire:'q0', value:0}]},
    {id:'swap', kind:'swap', col:2, targets:['q0', 'q1']},
    {id:'measure', kind:'measure', col:3, targets:['q1'], bit:'c'},
    {id:'correct', kind:'x', col:4, targets:['q0'], condition:{wire:'c', value:0}},
    {id:'barrier', kind:'barrier', col:5, targets:['q0', 'q1']},
  ],
  stages:[{col:0, label:'Preparation'}, {col:3, label:'Measurement'}],
};

test('slot mapping is local, zero-based and leaves a trailing column inside the node', () => {
  const layout = layoutCircuit(node, grid);
  assert.equal(layout.columnCount, 7);
  assert.equal(layoutCircuit({...node, stages:[{col:63,label:'Last'}]}, grid).columnCount, 64);
  const explicit = layoutCircuit({...node, columns:6}, grid);
  assert.equal(explicit.columnCount, 6);
  assert.equal(explicit.columnAt(explicit.xForColumn(5)), 5);
  assert.equal(explicit.xForColumn(6), null);
  for (let col = 0; col <= 6; col++) assert.equal(layout.columnAt(layout.xForColumn(col)), col);
  for (let index = 0; index < node.wires.length; index++) {
    assert.equal(layout.wireAt(layout.yForWire(index)), index);
  }
  assert.ok(layout.xForColumn(5) > node.w * grid * .7);
  assert.ok(layout.xForColumn(6) < node.w * grid);
  assert.equal(layout.xForColumn(7), null);
  assert.equal(layout.xForColumn(1.5), null);
  assert.equal(layout.columnAt(grid), null);
  assert.equal(layout.columnAt(node.w * grid), null);
  assert.equal(layout.wireAt(-1), null);
  assert.equal(layout.wireAt(node.h * grid), null);
  assert.equal(layout.yForWire(3), null);

  const empty = layoutCircuit({...node, gates:[], wires:[], stages:[]}, grid);
  assert.equal(empty.columnAt(empty.xForColumn(5)), 5);
  assert.equal(empty.xForColumn(6), null);
  assert.equal(empty.wireAt(100), null);
  const farStage = layoutCircuit({...node, stages:[{col:26, label:'Late stage'}]}, grid);
  assert.equal(farStage.columnAt(farStage.xForColumn(27)), 27);
});

test('interactive title, headers, wire fields and slots have separate hit regions', () => {
  const svg = renderCircuit(node, grid, {interactive:true});
  assert.match(svg, /data-circuit-part="title"[^>]+aria-label="Circuit title, Quantum circuit"/);
  assert.equal((svg.match(/data-circuit-part="stage"/g) || []).length, 7);
  assert.match(svg, /data-circuit-stage="0"[^>]+aria-label="Column 1, Preparation"/);
  assert.match(svg, /data-circuit-stage="1"[^>]+aria-label="Column 2"/);
  assert.match(svg, /q₀<\/text>/);
  assert.match(svg, /\|ψ⟩<\/text>/);
  assert.match(svg, /\|0⟩<\/text>/);
  assert.match(svg, /<g aria-hidden="true" pointer-events="none">(?:<line [^>]+\/>){2}<\/g><g data-circuit-part="wire" data-circuit-wire="c"/);
  for (const wire of node.wires) {
    for (const field of ['label', 'input', 'output']) {
      assert.ok(svg.includes('data-circuit-part="wire" data-circuit-wire="' + wire.id + '" data-circuit-field="' + field + '"'));
    }
  }
  assert.match(svg, /data-circuit-wire="q0" data-circuit-field="output"[^>]*><title>[^<]*<\/title><rect class="circuit-hit circuit-wire-hit"[^>]+pointer-events="all"\/><g class="circuit-affordance" opacity="0"/);
  const slots = [...svg.matchAll(/<g data-circuit-part="slot"[^>]+>/g)].map(match => match[0]);
  assert.equal(slots.filter(slot => slot.includes('tabindex="0"')).length, 1);
  assert.equal(slots.filter(slot => slot.includes('tabindex="-1"')).length, slots.length - 1);
  assert.ok(slots.some(slot => slot.includes('data-circuit-column="6" data-circuit-row="q0"')));
  assert.ok(!slots.some(slot => slot.includes('data-circuit-column="1" data-circuit-row="q0"')));
  assert.ok(!slots.some(slot => slot.includes('data-circuit-row="c"')));
  assert.equal((svg.match(/class="circuit-plus-body"/g) || []).length, slots.length);
});

test('add controls have accessible titles and disappear at the model limits', () => {
  const svg = renderCircuit(node, grid, {interactive:true});
  assert.match(svg, /data-circuit-part="add-wire"[^>]+aria-label="Add wire"[^>]*><title>Add wire<\/title>/);
  assert.match(svg, /data-circuit-part="add-column"[^>]+aria-label="Add column"[^>]*><title>Add column<\/title>/);
  assert.equal((svg.match(/class="circuit-affordance" opacity="0.5"/g) || []).length, 2);
  const full = renderCircuit({...node, columns:64,
    wires:Array.from({length:32}, (_, index) => ({id:'q' + index, kind:'quantum'})),
  }, grid, {interactive:true});
  assert.doesNotMatch(full, /data-circuit-part="add-(wire|column)"/);
});

test('gates have one main tab stop, distinct endpoint hits and a symbolic caption', () => {
  const labeled = {...node, gates:node.gates.map(gate => gate.id === 'controlled' ? {...gate,label:'Bell'} : gate)};
  const svg = renderCircuit(labeled, grid, {interactive:true});
  const endpoint = (id, kind, index) => svg.match(new RegExp(
    'data-circuit-part="endpoint" data-circuit-gate="' + id + '" data-circuit-endpoint="' + kind +
    '" data-circuit-endpoint-index="' + index + '"[^>]*>'))[0];
  assert.match(svg, /Rz\(π\/4\)<\/text>/);
  assert.match(svg, /data-circuit-part="gate" data-circuit-gate="controlled" tabindex="0"[^>]+aria-label="CX Bell, on q₁, control q₀ = 0"/);
  assert.match(svg, /class="circuit-hit circuit-gate-connector"/);
  assert.match(svg, /class="circuit-hit circuit-gate-body"/);
  const caption = /<text [^>]*>Bell<\/text>/;
  const paintedCaption = svg.match(caption)[0];
  assert.match(svg, /data-circuit-part="gate" data-circuit-gate="controlled" data-circuit-gate-label="true" tabindex="-1"/);
  assert.equal(renderCircuit(labeled, grid, {interactive:false}).match(caption)[0], paintedCaption);
  assert.equal(renderCircuit(labeled, grid).match(caption)[0], paintedCaption);
  assert.doesNotMatch(endpoint('controlled', 'target', 0), /tabindex/);
  assert.match(endpoint('controlled', 'control', 0), /tabindex="0"/);
  assert.match(endpoint('swap', 'target', 1), /tabindex="0"/);
  assert.match(endpoint('measure', 'bit', 0), /tabindex="0"/);
  assert.match(endpoint('correct', 'condition', 0), /tabindex="0"/);
});

test('selection preserves wire and stage paint while export retains static notation', () => {
  const selected = renderCircuit(node, grid, {interactive:true});
  const passive = renderCircuit(node, grid, {interactive:false});
  const svg = renderCircuit(node, grid);
  assert.match(passive, /data-circuit-wire="q0"/);
  assert.match(passive, /data-circuit-gate="phase"/);
  assert.doesNotMatch(passive, /data-circuit-part=|role="button"|tabindex=|circuit-hit|circuit-affordance/);
  for (const label of ['Preparation','Measurement','q₀','q₁','c','|ψ⟩','|0⟩']) {
    const paint = markup => [...markup.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].find(match => match[1] === label)?.[0];
    assert.ok(paint(passive));
    assert.equal(paint(selected), paint(passive));
  }
  assert.match(svg, /Preparation<\/text>/);
  assert.match(svg, /q₀ \|ψ⟩<\/text>/);
  assert.match(svg, /stroke="#547569" style="stroke:var\(--wire,#547569\)"/);
  assert.match(svg, /stroke-dasharray=/);
});

test('browser global matches CommonJS and circuit content is escaped for SVG', () => {
  const context = {window:{}};
  vm.runInNewContext(readFileSync(require.resolve('../media/circuit'), 'utf8'), context);
  const hostile = {
    ...node,
    wires:[{id:'q"', kind:'quantum', label:'<script>&\u0000\ud800'}],
    gates:[{id:'gate" onclick="bad\t', kind:'h', col:0, targets:['q"'], label:'a<b'}],
    stages:[{col:0, label:'<foreignObject>'}],
  };
  const svg = renderCircuit(hostile, grid, {interactive:true});
  assert.equal(context.window.AxonquillCircuit.renderCircuit(hostile, grid, {interactive:true}), svg);
  assert.equal(context.window.AxonquillCircuit.layoutCircuit(hostile, grid).xForColumn(0), layoutCircuit(hostile, grid).xForColumn(0));
  assert.match(svg, /data-circuit-gate="gate&quot; onclick=&quot;bad&#9;"/);
  assert.match(svg, /data-circuit-wire="q&quot;"/);
  assert.match(svg, /&lt;foreignObject&gt;/);
  assert.match(svg, /a&lt;b/);
  assert.doesNotMatch(svg, /<script|<foreignObject|" onclick="|\u0000|\ud800|NaN|Infinity/);
});
