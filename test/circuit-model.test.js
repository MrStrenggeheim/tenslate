'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {apply, createBoard, extractSelection, validate} = require('../model');
const {operation} = require('../mcp-operations');
const {circuitColumnCount} = require('../circuit-model');
const {layoutCircuit, renderCircuit} = require('../media/circuit');

test('the circuit template inserts an ordered teleportation circuit', () => {
  const board = createBoard('circuit');
  const [node] = board.nodes;
  assert.equal(board.nodes.length, 1);
  assert.equal(node.kind, 'circuit');
  assert.equal(node.axes, undefined);
  assert.deepEqual(board.indices, []);
  assert.deepEqual([node.w,node.h], [30,13]);
  assert.deepEqual(node.wires.map(wire => wire.kind), ['quantum','quantum','quantum','classical','classical']);
  assert.equal(node.wires[0].input, node.wires[2].output);
  assert.deepEqual(node.gates.map(gate => gate.kind), ['h','cx','cx','h','measure','measure','x','z']);
  assert.deepEqual(node.gates.map(gate => gate.col), [0,1,2,3,4,5,6,7]);
  assert.deepEqual(new Map(node.gates.slice(4,6).map(gate => [gate.targets[0],gate.bit])), new Map([['q0','c0'],['q1','c1']]));
  assert.deepEqual(node.gates.slice(6).map(gate => [gate.targets[0],gate.condition]),
    [['q2',{wire:'c1',value:1}],['q2',{wire:'c0',value:1}]]);
  assert.deepEqual(validate(JSON.parse(JSON.stringify(board))), board);

  const inserted = apply(board, [operation.parse({op:'template',template:'circuit',x:11,y:25})]).nodes[1];
  assert.notEqual(inserted.id, node.id);
  assert.deepEqual(inserted, {...node,id:inserted.id,x:11,y:25});
});

test('circuit add, update and paste use the existing typed operations', () => {
  const wires = [{id:'q',kind:'quantum',label:'Q',input:'|0⟩'}];
  const gates = [{id:'prepare',kind:'u',col:0,targets:['q'],label:'U(θ)'}];
  const board = apply(createBoard(), [operation.parse({op:'add',kind:'circuit',id:'custom',wires,gates})]);
  assert.deepEqual(board.nodes[0].gates, gates);
  const nextWires = [{...wires[0],id:'new-q',output:'|ψ⟩'}];
  const nextGates = [{...gates[0],targets:['new-q']}];
  const stages = [{col:0,label:'Prepare'}];
  const before = structuredClone(board);

  assert.throws(() => apply(board, [{op:'update',id:'custom',changes:{wires:nextWires}}]), /quantum targets/);
  assert.deepEqual(board, before);
  const updated = apply(board, [operation.parse({op:'update',id:'custom',changes:{wires:nextWires,gates:nextGates,stages}})]);
  assert.deepEqual(updated.nodes[0], {...before.nodes[0],wires:nextWires,gates:nextGates,stages});
  assert.deepEqual(board, before);
  assert.deepEqual(apply(updated, [{op:'update',id:'custom',changes:{stages:[]}}]).nodes[0].stages, []);

  const fragment = extractSelection(updated, ['custom']);
  const pasted = apply(updated, [operation.parse({op:'paste',fragment,dx:0,dy:15})]).nodes[1];
  assert.notEqual(pasted.id, 'custom');
  assert.deepEqual(pasted, {...updated.nodes[0],id:pasted.id,y:17});
});

test('invalid circuit structure and wire references fail validation', () => {
  const invalid = [
    [node => { delete node.wires; }, /wires and gates arrays/],
    [node => { node.axes = []; }, /Only tensor/],
    [node => { node.wires[1].id = 'q0'; }, /Duplicate circuit ID/],
    [node => { node.gates[0].id = 'q0'; }, /Duplicate circuit ID/],
    [node => { node.wires[0].input = 0; }, /optional string/],
    [node => { node.gates[0].kind = 'H'; }, /unknown kind/],
    [node => { node.gates[0].col = -1; }, /nonnegative integer column/],
    [node => { node.gates[0].targets = ['missing']; }, /quantum targets/],
    [node => { node.gates[0].targets = ['c0']; }, /quantum targets/],
    [node => { node.gates[1].controls = [{wire:'q2',value:0}]; }, /distinct/],
    [node => { delete node.gates[1].controls; }, /at least one quantum control/],
    [node => { node.gates[1].controls[0].wire = 'c0'; }, /quantum wire/],
    [node => { node.gates[4].bit = 'q2'; }, /classical destination/],
    [node => { node.gates[6].condition.value = 2; }, /value 0 or 1/],
    [node => { node.gates[7].condition.wire = 'q0'; }, /classical wire/],
    [node => { node.stages[0].col = 0.5; }, /nonnegative integer column/]
  ];
  for (const [mutate, message] of invalid) {
    const board = createBoard('circuit');
    mutate(board.nodes[0]);
    assert.throws(() => validate(board), message);
  }
  assert.equal(operation.safeParse({op:'update',id:'c',changes:{gates:[
    {id:'g',kind:'x',col:0,targets:['q'],condition:{wire:'c',value:2}}
  ]}}).success, false);
});

test('legacy tensor circuit drawings retain their original representation', () => {
  const saved = apply(createBoard(), [
    {op:'add',id:'h',kind:'tensor',notation:'unitary',label:'H'},
    {op:'add',id:'cx',kind:'tensor',notation:'unitary',label:'CX',x:8},
    {op:'connectEdges',from:{node:'h',side:'right'},to:{node:'cx',side:'left'},dim:2}
  ]);
  const reopened = validate(JSON.parse(JSON.stringify(saved)));
  assert.deepEqual(reopened, saved);
  assert.throws(() => apply(reopened, [{op:'update',id:'h',changes:{gates:[]}}]), /for this object/);
});

test('a bare circuit starts with two qubits and explicit blank wires are supported', () => {
  const wires = [{id:'signal',label:'Signal',kind:'quantum'}];
  const {nodes:[blank, custom]} = apply(createBoard(), [
    operation.parse({op:'add',kind:'circuit'}),
    operation.parse({op:'add',kind:'circuit',wires,gates:[]}),
  ]);
  assert.deepEqual(blank.wires, ['q0','q1'].map(id => ({id,label:id,kind:'quantum'})));
  assert.deepEqual(blank.gates, []);
  assert.deepEqual(custom.wires, wires);
  assert.deepEqual(custom.gates, []);
});

test('circuit limits and occupancy apply to gate targets, controls and measurements', () => {
  const wires = Array.from({length:32}, (_, i) => ({id:`q${i}`,label:`q${i}`,kind:'quantum'}));
  const gate = {id:'controlled',kind:'cx',col:63,targets:['q1'],controls:[{wire:'q0',value:1}]};
  const valid = {op:'add',kind:'circuit',wires,gates:[gate,{id:'parallel',kind:'h',col:63,targets:['q2']}]};
  assert.doesNotThrow(() => apply(createBoard(), [operation.parse(valid)]));
  const tooManyWires = {...valid,wires:[...wires,{id:'extra',label:'Extra',kind:'quantum'}]};
  const lateGate = {...valid,gates:[{...gate,col:64}]};
  const lateStage = {...valid,stages:[{col:64,label:'Late'}]};
  for (const op of [tooManyWires, lateGate, lateStage]) {
    assert.equal(operation.safeParse(op).success, false);
    assert.throws(() => apply(createBoard(), [op]), /at most 32 wires|column through 63/);
  }
  for (const wire of ['q0','q1']) {
    const gates = [gate,{id:'overlapping',kind:'h',col:63,targets:[wire]}];
    assert.throws(() => apply(createBoard(), [{...valid,gates}]), /already occupied/);
  }

  const bit = {id:'bit',label:'Bit',kind:'classical'};
  const writer = {id:'write',kind:'measure',col:1,targets:['q0'],bit:'bit'};
  const reader = {id:'read',kind:'x',col:2,targets:['q1'],condition:{wire:'bit',value:1}};
  const add = (gates, classical = bit) => apply(createBoard(), [{...valid,wires:[...wires.slice(0,2),classical],gates}]);
  assert.doesNotThrow(() => add([reader,writer]));
  assert.doesNotThrow(() => add([reader], {...bit,input:'0'}));
  for (const gates of [[reader], [reader,{...writer,col:2}], [reader,{...writer,col:3}]])
    assert.throws(() => add(gates), /earlier unconditional measurement/);
  assert.throws(() => add([writer,{...writer,id:'write-again',col:3}]), /already has a measurement writer/);
});

const edit = (board, ...actions) => apply(board, actions.map(action =>
  operation.parse({id:board.nodes[0].id, ...action})));

test('wire edits use row order and IDs while preserving existing references and fields', () => {
  const board = createBoard('circuit');
  const [node] = board.nodes;
  node.wires[0].custom = 'saved metadata';
  const inserted = edit(board, {
    op:'insertCircuitWire',index:1,wire:{id:'extra',kind:'classical',label:'Auxiliary',input:'0'}
  });
  assert.deepEqual(inserted.nodes[0].wires.map(wire => wire.id), ['q0','extra','q1','q2','c1','c0']);
  assert.deepEqual(inserted.nodes[0].gates, node.gates);
  assert.equal(inserted.nodes[0].h, 16);
  const changed = edit(inserted, {
    op:'updateCircuitWire',wireId:'q0',changes:{label:'State',input:null,output:'|ψ⟩'}
  }, {op:'deleteCircuitWire',wireId:'extra'});
  assert.deepEqual(changed.nodes[0].wires[0],
    {id:'q0',kind:'quantum',label:'State',output:'|ψ⟩',custom:'saved metadata'});
  assert.deepEqual(changed.nodes[0].wires.slice(1), node.wires.slice(1));
  assert.equal(changed.nodes[0].h, 16);
  assert.throws(() => edit(board, {op:'deleteCircuitWire',wireId:'q0'}), /used by gate alice-cx/);
  assert.throws(() => edit(board, {op:'deleteCircuitWire',wireId:'c0'}), /used by gate measure-q0/);
  assert.throws(() => edit(board, {
    op:'insertCircuitWire',index:8,wire:{id:'extra',kind:'quantum',label:'Auxiliary'}
  }), /wire insertion index/);
  assert.throws(() => edit(board, {
    op:'insertCircuitWire',index:0,wire:{id:'alice-cx',kind:'quantum',label:'Auxiliary'}
  }), /Duplicate circuit ID/);
});

test('wire edits preserve room on tall nodes and protect the last qubit', () => {
  const wire = {id:'bit',kind:'classical',label:'Bit'};
  const board = apply(createBoard(), [{op:'add',kind:'circuit',id:'c',h:22}]);
  const inserted = edit(board, {op:'insertCircuitWire',index:2,wire});
  assert.equal(inserted.nodes[0].h, 22);
  const reduced = edit(inserted, {op:'deleteCircuitWire',wireId:'q1'});
  assert.throws(() => edit(reduced, {op:'deleteCircuitWire',wireId:'q0'}), /at least one qubit/);
  const classicalOnly = apply(createBoard(), [{op:'add',kind:'circuit',wires:[wire]}]);
  assert.deepEqual(edit(classicalOnly, {op:'deleteCircuitWire',wireId:'bit'}).nodes[0].wires, []);
});

test('column edits shift circuit content together and reject orphaned readers or overflow', () => {
  const board = createBoard('circuit');
  const [node] = board.nodes;
  const before = structuredClone(board);
  const inserted = edit(board, {op:'insertCircuitColumn',col:4});
  assert.equal(inserted.nodes[0].columns, 10);
  assert.deepEqual(inserted.nodes[0].gates.map(gate => gate.col), [0,1,2,3,5,6,7,8]);
  assert.deepEqual(inserted.nodes[0].stages.map(stage => stage.col), [0,2,5,7]);
  assert.deepEqual(edit(inserted, {op:'deleteCircuitColumn',col:4}).nodes[0], {...node,columns:9});
  assert.throws(() => edit(board, {op:'deleteCircuitColumn',col:4}), /earlier unconditional measurement/);
  assert.deepEqual(board, before);

  const removed = edit(board, {op:'deleteCircuitColumn',col:6}).nodes[0];
  assert.equal(removed.columns, 8);
  assert.deepEqual(removed.gates, [...node.gates.slice(0,6), {...node.gates[7],col:6}]);
  assert.deepEqual(removed.stages, node.stages.slice(0,3));
  const last = edit(board, {op:'insertCircuitStage',stage:{col:63,label:'End'}});
  assert.throws(() => edit(last, {op:'insertCircuitColumn',col:0}), /at most 64 columns/);
  assert.equal(edit(last, {op:'deleteCircuitColumn',col:62}).nodes[0].stages.at(-1).col, 62);
});

test('empty columns persist and the renderer uses the same explicit and legacy bounds', () => {
  const blank = apply(createBoard(), [{op:'add',kind:'circuit'}]);
  const [legacy] = blank.nodes;
  assert.equal(circuitColumnCount(legacy), 6);
  assert.equal(layoutCircuit(legacy, blank.grid).columnCount, 6);
  assert.throws(() => edit(blank, {op:'insertCircuitColumn',col:7}), /from 0 through 6/);
  assert.throws(() => edit(blank, {op:'deleteCircuitColumn',col:6}), /from 0 through 5/);
  const appended = edit(blank, {op:'insertCircuitColumn',col:6});
  const saved = validate(JSON.parse(JSON.stringify(appended)));
  const [node] = saved.nodes;
  assert.equal(node.columns, 7);
  assert.equal(Object.hasOwn(node, 'stages'), false);
  assert.deepEqual(node.gates, legacy.gates);
  const layout = layoutCircuit(node, saved.grid);
  assert.equal(layout.columnCount, 7);
  assert.equal(layout.columnAt(layout.xForColumn(6)), 6);
  assert.equal(layout.xForColumn(7), null);
  assert.match(renderCircuit(node, saved.grid, {interactive:true}), /data-circuit-stage="6"/);
  assert.equal(edit(saved, {op:'deleteCircuitColumn',col:6}).nodes[0].columns, 6);
  assert.equal(edit(blank, {op:'deleteCircuitColumn',col:5}).nodes[0].columns, 5);

  const far = {...legacy,stages:[{col:63,label:'End'}]};
  const capped = layoutCircuit(far, blank.grid);
  assert.equal(capped.columnCount, 64);
  assert.equal(capped.columnAt(capped.xForColumn(63)), 63);
  assert.equal(capped.xForColumn(64), null);
  const almostFull = edit(blank, {op:'update',changes:{columns:63}});
  const full = edit(almostFull, {op:'insertCircuitColumn',col:63});
  assert.equal(full.nodes[0].columns, 64);
  assert.deepEqual(edit(full, {op:'deleteCircuitColumn',col:63}), almostFull);
});

test('explicit column counts apply to add, update and pasted fragments', () => {
  const add = {op:'add',kind:'circuit',id:'c',columns:1};
  const board = apply(createBoard(), [operation.parse(add)]);
  assert.equal(board.nodes[0].columns, 1);
  assert.throws(() => edit(board, {op:'deleteCircuitColumn',col:0}), /at least one circuit column/);
  const gate = {id:'h',kind:'h',col:1,targets:['q0']};
  assert.throws(() => edit(board, {op:'placeCircuitGate',gate}), /Gate h must be within/);
  assert.throws(() => edit(board, {op:'insertCircuitStage',stage:{col:1,label:'Late'}}), /Stage labels must be within/);
  const expanded = edit(board, {op:'update',changes:{columns:2,gates:[gate]}});
  assert.throws(() => edit(expanded, {op:'update',changes:{columns:1}}), /Gate h must be within/);
  assert.equal(edit(expanded, {op:'update',changes:{columns:1,gates:[]}}).nodes[0].columns, 1);
  const fragment = extractSelection(expanded, ['c']);
  assert.equal(apply(expanded, [operation.parse({op:'paste',fragment})]).nodes[1].columns, 2);
  for (const columns of [0, 65, 1.5, null]) {
    assert.equal(operation.safeParse({...add,columns}).success, false);
    assert.throws(() => apply(createBoard(), [{...add,columns}]), /column count from 1 through 64/);
  }
  const tensor = {...add,kind:'tensor'};
  assert.throws(() => apply(createBoard(), [tensor]), /Only circuits/);
  const tensorBoard = apply(createBoard(), [{op:'add',id:'t'}]);
  assert.throws(() => edit(tensorBoard, {op:'update',changes:{columns:1}}), /for this object/);
  tensorBoard.nodes[0].columns = 1;
  assert.throws(() => validate(tensorBoard), /Only circuits/);
});

test('stage labels can be edited by stored index even when several share a column', () => {
  const board = apply(createBoard(), [{op:'add',kind:'circuit'}]);
  assert.throws(() => edit(board, {op:'deleteCircuitStage',index:0}), /existing circuit stage index/);
  const edited = edit(board,
    {op:'insertCircuitStage',stage:{col:3,label:'First',custom:'saved metadata'}},
    {op:'insertCircuitStage',stage:{col:3,label:'Second'}},
    {op:'updateCircuitStage',index:0,changes:{col:4,label:'Renamed'}});
  assert.deepEqual(edited.nodes[0].stages,
    [{col:4,label:'Renamed',custom:'saved metadata'},{col:3,label:'Second'}]);
  const removed = edit(edited, {op:'deleteCircuitStage',index:1});
  assert.deepEqual(removed.nodes[0].stages, [edited.nodes[0].stages[0]]);
  assert.deepEqual(validate(JSON.parse(JSON.stringify(removed))), removed);
});

test('gate moves and subpart edits validate the finished gate and preserve its identity', () => {
  const board = createBoard('circuit');
  const gate = {id:'custom',kind:'u',col:8,targets:['q0','q1'],controls:[{wire:'q2',value:1}],
    condition:{wire:'c0',value:1},label:'Custom',custom:'saved metadata'};
  const placed = edit(board, {op:'placeCircuitGate',gate});
  // Reassign a target and control together so neither temporarily occupies the same wire.
  const changes = {col:9,targets:['q0','q2'],controls:[{wire:'q1',value:0}],condition:null,label:null};
  const updated = edit(placed, {op:'updateCircuitGate',gateId:gate.id,changes});
  assert.deepEqual(updated.nodes[0].gates.at(-1), {id:gate.id,kind:'u',col:9,targets:['q0','q2'],
    controls:[{wire:'q1',value:0}],custom:'saved metadata'});
  assert.deepEqual(placed.nodes[0].gates.at(-1), gate);
  const before = structuredClone(placed);
  assert.throws(() => edit(placed,
    {op:'updateCircuitWire',wireId:'q1',changes:{label:'Changed'}},
    {op:'updateCircuitGate',gateId:gate.id,changes:{...changes,col:7}}), /already occupied/);
  assert.deepEqual(placed, before);
  assert.deepEqual(edit(updated, {op:'deleteCircuitGate',gateId:gate.id}), board);
});

test('classical input and measurement edits preserve the dependency of conditions', () => {
  const board = createBoard('circuit');
  const writer = {op:'updateCircuitGate',gateId:'measure-q1',changes:{bit:null}};
  const input = {op:'updateCircuitWire',wireId:'c1',changes:{input:'1',output:'Alice'}};
  assert.throws(() => edit(board, writer), /earlier unconditional measurement/);
  assert.throws(() => edit(board, {op:'deleteCircuitGate',gateId:'measure-q1'}), /earlier unconditional measurement/);
  const initialized = edit(board, input, writer);
  assert.equal(Object.hasOwn(initialized.nodes[0].gates[4], 'bit'), false);
  assert.deepEqual(initialized.nodes[0].wires[3],
    {id:'c1',kind:'classical',label:'a',input:'1',output:'Alice'});
  assert.throws(() => edit(initialized, {...input,changes:{input:null}}), /earlier unconditional measurement/);

  const restored = edit(initialized,
    {...writer,changes:{bit:'c1'}}, {...input,changes:{input:null,output:null}});
  assert.deepEqual(restored, board);
});

test('typed circuit edits can be recorded and reject unsupported changes', () => {
  const board = apply(createBoard(), [{op:'add',kind:'circuit',id:'c'}, {op:'createSequence',id:'s',label:'Build'}]);
  const place = {op:'placeCircuitGate',id:'c',gate:{id:'h',kind:'h',col:0,targets:['q0']}};
  const recorded = apply(board, [operation.parse({op:'recordStep',id:'s',operations:[place]})]);
  assert.deepEqual(recorded.sequences[0].frames[1].state.nodes[0].gates, [place.gate]);
  const changeId = {op:'updateCircuitGate',id:'c',gateId:'h',changes:{id:'other'}};
  assert.equal(operation.safeParse(changeId).success, false);
  assert.throws(() => apply(recorded, [changeId]), /Cannot edit circuit field id/);
  const tensorBoard = apply(createBoard(), [{op:'add',id:'c'}]);
  assert.throws(() => apply(tensorBoard, [place]), /Select a circuit/);
});
