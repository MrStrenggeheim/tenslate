'use strict';

const {circuitColumnCount, validColumnCount, MAX_CIRCUIT_COLUMN} = require('./media/circuit');

const CIRCUIT_FIELDS = ['wires', 'gates', 'stages', 'columns'];
const WIRE_KINDS = ['quantum', 'classical'];
const GATE_KINDS = ['h', 'x', 'y', 'z', 's', 't', 'rx', 'ry', 'rz', 'u', 'cx', 'cz', 'swap', 'measure', 'reset', 'barrier'];
const MAX_CIRCUIT_WIRES = 32;

const assert = (condition, message) => { if (!condition) throw new Error(message); };
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const id = value => typeof value === 'string' && value.trim().length > 0;
const column = value => Number.isInteger(value) && value >= 0 && value <= MAX_CIRCUIT_COLUMN;
const optionalText = value => value === undefined || typeof value === 'string';

function validateCircuit({wires, gates, stages, columns:count}) {
  assert(Array.isArray(wires) && Array.isArray(gates), 'A circuit needs wires and gates arrays.');
  assert(wires.length <= MAX_CIRCUIT_WIRES, `A circuit can have at most ${MAX_CIRCUIT_WIRES} wires.`);
  assert(count === undefined || validColumnCount(count),
    `A circuit needs a column count from 1 through ${MAX_CIRCUIT_COLUMN + 1}.`);

  const ids = new Set();
  function addId(item, name) {
    assert(record(item) && id(item.id), `Each circuit ${name} needs a nonempty string ID.`);
    assert(!ids.has(item.id), `Duplicate circuit ID: ${item.id}.`);
    ids.add(item.id);
  }

  const wireKinds = new Map();
  const initializedBits = new Set();
  for (const wire of wires) {
    addId(wire, 'wire');
    assert(WIRE_KINDS.includes(wire.kind), `Wire ${wire.id} must be quantum or classical.`);
    assert(typeof wire.label === 'string' && optionalText(wire.input) && optionalText(wire.output),
      `Wire ${wire.id} needs a string label and optional string input and output labels.`);
    wireKinds.set(wire.id, wire.kind);
    if (wire.kind === 'classical' && (wire.input === '0' || wire.input === '1')) initializedBits.add(wire.id);
  }

  function checkReference(reference, kind, label) {
    assert(record(reference) && wireKinds.get(reference.wire) === kind &&
      (reference.value === 0 || reference.value === 1), `${label} needs a ${kind} wire and value 0 or 1.`);
  }

  const columns = new Map();
  const measurements = new Map();
  for (const gate of gates) {
    addId(gate, 'gate');
    const {kind, col, targets, controls, condition, label, bit} = gate;
    const name = `Gate ${gate.id}`;
    assert(GATE_KINDS.includes(kind), `${name} has an unknown kind.`);
    assert(column(col), `${name} needs a nonnegative integer column through ${MAX_CIRCUIT_COLUMN}.`);
    assert(count === undefined || col < count, `${name} must be within the circuit's ${count} columns.`);
    assert(Array.isArray(targets) && targets.length > 0, `${name} needs at least one target wire.`);
    const occupied = new Set();
    for (const target of targets) {
      assert(wireKinds.get(target) === 'quantum' && !occupied.has(target), `${name} needs distinct quantum targets.`);
      occupied.add(target);
    }
    if (kind === 'swap') assert(targets.length === 2, `${name} needs two targets.`);
    else if (kind !== 'barrier' && kind !== 'u') assert(targets.length === 1, `${name} needs one target.`);

    if (controls !== undefined) {
      assert(Array.isArray(controls), `${name} controls must be an array.`);
      for (const control of controls) {
        checkReference(control, 'quantum', `${name} control`);
        assert(!occupied.has(control.wire), `${name} controls must be distinct from one another and from targets.`);
        occupied.add(control.wire);
      }
    }
    if (kind === 'cx' || kind === 'cz') assert(controls?.length > 0, `${name} needs at least one quantum control.`);
    if (condition !== undefined) checkReference(condition, 'classical', `${name} condition`);
    assert(bit === undefined || (kind === 'measure' && wireKinds.get(bit) === 'classical'),
      `${name} can specify a classical destination wire only for measurement.`);
    assert(optionalText(label), `${name} label must be text.`);

    if (!columns.has(col)) columns.set(col, new Set());
    const used = columns.get(col);
    for (const wire of occupied) {
      assert(!used.has(wire), `Qubit ${wire} is already occupied in column ${col + 1}.`);
      used.add(wire);
    }
    if (bit !== undefined) {
      assert(!measurements.has(bit), `Classical wire ${bit} already has a measurement writer.`);
      measurements.set(bit, gate);
    }
  }

  for (const gate of gates) {
    if (!gate.condition || initializedBits.has(gate.condition.wire)) continue;
    const writer = measurements.get(gate.condition.wire);
    assert(writer && writer.col < gate.col && writer.condition === undefined,
      `Gate ${gate.id} needs an earlier unconditional measurement or a 0 or 1 input on classical wire ${gate.condition.wire}.`);
  }

  if (stages === undefined) return;
  assert(Array.isArray(stages), 'Circuit stages must be an array.');
  for (const stage of stages) {
    assert(record(stage) && column(stage.col) && typeof stage.label === 'string',
      `Each circuit stage needs a nonnegative integer column through ${MAX_CIRCUIT_COLUMN} and a string label.`);
    assert(count === undefined || stage.col < count, `Stage labels must be within the circuit's ${count} columns.`);
  }
}

function itemIndex(items, itemId, name) {
  const index = items.findIndex(item => item.id === itemId);
  assert(index !== -1, `Unknown circuit ${name}: ${itemId}.`);
  return index;
}

function splice(items, index, count, ...inserted) {
  const next = items.slice();
  next.splice(index, count, ...inserted);
  return next;
}

function patch(item, changes, required, optional = []) {
  assert(record(changes), 'Provide circuit changes as an object.');
  const next = {...item};
  for (const [key, value] of Object.entries(changes)) {
    const clearable = optional.includes(key);
    assert(clearable || required.includes(key), `Cannot edit circuit field ${key}.`);
    if (clearable && value === null) delete next[key];
    else if (value !== undefined) next[key] = value;
  }
  return next;
}

function editColumn(node, col, insert) {
  const {gates, stages} = node;
  const count = circuitColumnCount(node);
  const columns = count + (insert ? 1 : -1);
  assert(validColumnCount(columns), insert
    ? `A circuit can have at most ${MAX_CIRCUIT_COLUMN + 1} columns.` : 'Keep at least one circuit column.');
  const last = insert ? count : count - 1;
  assert(Number.isInteger(col) && col >= 0 && col <= last, `Choose a circuit column from 0 through ${last}.`);
  const shift = items => {
    const remaining = insert ? items : items.filter(item => item.col !== col);
    return remaining.map(item => item.col < col ? item : {...item, col:item.col + (insert ? 1 : -1)});
  };
  const changes = {columns, gates:shift(gates)};
  if (stages !== undefined) changes.stages = shift(stages);
  return changes;
}

// Build a single patch; the board transaction validates all references after applying it.
function circuitChanges(node, op) {
  assert(node.kind === 'circuit', 'Select a circuit for this operation.');
  const {wires, gates, stages = []} = node;
  switch (op.op) {
    case 'insertCircuitWire': {
      assert(Number.isInteger(op.index) && op.index >= 0 && op.index <= wires.length,
        'Choose a wire insertion index from zero to the wire count.');
      const next = splice(wires, op.index, 0, op.wire);
      return {wires:next, h:Math.max(node.h, 4 + 2 * next.length)};
    }
    case 'updateCircuitWire': {
      const index = itemIndex(wires, op.wireId, 'wire');
      const wire = patch(wires[index], op.changes, ['label'], ['input', 'output']);
      return {wires:splice(wires, index, 1, wire)};
    }
    case 'deleteCircuitWire': {
      const index = itemIndex(wires, op.wireId, 'wire');
      const usedBy = gates.find(gate => gate.targets.includes(op.wireId) ||
        gate.controls?.some(control => control.wire === op.wireId) ||
        gate.condition?.wire === op.wireId || gate.bit === op.wireId);
      assert(!usedBy, `Wire ${op.wireId} is used by gate ${usedBy?.id}.`);
      assert(wires[index].kind !== 'quantum' || wires.some((wire, i) => i !== index && wire.kind === 'quantum'),
        'Keep at least one qubit when deleting wires.');
      return {wires:splice(wires, index, 1)};
    }
    case 'insertCircuitColumn':
      return editColumn(node, op.col, true);
    case 'deleteCircuitColumn':
      return editColumn(node, op.col, false);
    case 'insertCircuitStage':
      return {stages:[...stages, op.stage]};
    case 'updateCircuitStage':
    case 'deleteCircuitStage': {
      const {index} = op;
      assert(Number.isInteger(index) && index >= 0 && index < stages.length,
        'Choose an existing circuit stage index.');
      if (op.op === 'deleteCircuitStage') return {stages:splice(stages, index, 1)};
      const stage = patch(stages[index], op.changes, ['col', 'label']);
      return {stages:splice(stages, index, 1, stage)};
    }
    case 'placeCircuitGate':
      return {gates:[...gates, op.gate]};
    case 'updateCircuitGate': {
      const index = itemIndex(gates, op.gateId, 'gate');
      const gate = patch(gates[index], op.changes, ['kind', 'col', 'targets'],
        ['controls', 'condition', 'bit', 'label']);
      return {gates:splice(gates, index, 1, gate)};
    }
    case 'deleteCircuitGate':
      return {gates:splice(gates, itemIndex(gates, op.gateId, 'gate'), 1)};
    default:
      throw new Error(`Unknown circuit operation: ${op.op}.`);
  }
}

function teleportation() {
  return {
    label: 'Quantum teleportation',
    wires: [
      {id:'q0', label:'q₀', kind:'quantum', input:'|ψ⟩'},
      {id:'q1', label:'q₁', kind:'quantum', input:'|0⟩'},
      {id:'q2', label:'q₂', kind:'quantum', input:'|0⟩', output:'|ψ⟩'},
      {id:'c1', label:'a', kind:'classical'},
      {id:'c0', label:'b', kind:'classical'}
    ],
    gates: [
      {id:'bell-h', kind:'h', col:0, targets:['q1']},
      {id:'bell-cx', kind:'cx', col:1, targets:['q2'], controls:[{wire:'q1', value:1}]},
      {id:'alice-cx', kind:'cx', col:2, targets:['q1'], controls:[{wire:'q0', value:1}]},
      {id:'alice-h', kind:'h', col:3, targets:['q0']},
      {id:'measure-q1', kind:'measure', col:4, targets:['q1'], bit:'c1'},
      {id:'measure-q0', kind:'measure', col:5, targets:['q0'], bit:'c0'},
      {id:'correct-x', kind:'x', col:6, targets:['q2'], condition:{wire:'c1', value:1}},
      {id:'correct-z', kind:'z', col:7, targets:['q2'], condition:{wire:'c0', value:1}}
    ],
    stages: [
      {col:0, label:'Bell pair'},
      {col:2, label:'Bell basis'},
      {col:4, label:'Measure'},
      {col:6, label:'Correct'}
    ]
  };
}

module.exports = {CIRCUIT_FIELDS, WIRE_KINDS, GATE_KINDS, MAX_CIRCUIT_COLUMN, MAX_CIRCUIT_WIRES,
  validateCircuit, circuitColumnCount, circuitChanges, teleportation};
