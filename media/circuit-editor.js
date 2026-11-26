(() => {
  'use strict';

  const gateTypes = [
    ['h', 'H · Hadamard'], ['x', 'X · Pauli X'], ['y', 'Y · Pauli Y'], ['z', 'Z · Pauli Z'],
    ['s', 'S · Phase'], ['t', 'T · π/8 phase'], ['rx', 'Rₓ · X rotation'], ['ry', 'Rᵧ · Y rotation'],
    ['rz', 'R𝓏 · Z rotation'], ['u', 'U · Custom unitary'], ['cx', 'CX · Controlled X'],
    ['cz', 'CZ · Controlled Z'], ['swap', 'SWAP'], ['measure', 'Measure'], ['reset', 'Reset'], ['barrier', 'Barrier'],
  ];
  const isFixedControl = kind => kind === 'cx' || kind === 'cz';
  const makeId = () => crypto.randomUUID?.() || Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16)).join('-');
  const choices = wires => wires.map(wire => [wire.id, wire.label]);

  window.createAxonquillCircuitEditor = function ({html, button, field, modal, close, getBoard, transact}) {
    function edit(title, label, node, build, collect) {
      modal(title, body => {
        const form = html('form', 'circuit-form fields');
        const inputs = build(form);
        const status = html('p', 'field-error');
        status.setAttribute('role', 'alert');
        status.hidden = true;
        const actions = html('div', 'circuit-actions');
        const submit = html('button', 'primary', label);
        submit.type = 'submit';
        actions.append(submit, button('Cancel', close));
        form.append(status, actions);
        body.append(form);
        form.addEventListener('submit', e => {
          e.preventDefault();
          status.hidden = true;
          try {
            const current = getBoard().nodes.find(item => item.id === node.id);
            if (!current || ['gates','wires','stages','columns'].some(key => JSON.stringify(node[key]) !== JSON.stringify(current[key]))) {
              throw new Error('This circuit changed. Close and reopen the editor to use the latest version.');
            }
            const changes = collect(inputs, current);
            if (Object.entries(changes).every(([key,value]) => JSON.stringify(current[key]) === JSON.stringify(value))) {
              close();
              return;
            }
            if (transact(node.id, changes, message => {
              submit.disabled = false;
              status.textContent = message;
              status.hidden = false;
            })) submit.disabled = true;
          } catch (error) {
            status.textContent = error.message;
            status.hidden = false;
          }
        });
      });
    }

    function editGate(node, gate, placement = {}) {
      const quantum = node.wires.filter(wire => wire.kind === 'quantum');
      const classical = node.wires.filter(wire => wire.kind === 'classical');
      if (!quantum.length) return;
      const last = node.gates.reduce((max, item) => Math.max(max,item.col), -1);
      const initial = gate?.kind ?? placement.kind ?? 'h';
      edit(gate ? 'Edit gate' : 'Add gate', gate ? 'Save gate' : 'Add gate', node, form => {
        const gatePosition = html('div','row circuit-gate-position');
        const kind = field(gatePosition, 'Gate', initial, 'select', gateTypes);
        const column = field(gatePosition, 'Column', (gate?.col ?? placement.column ?? last + 1) + 1, 'number');
        column.min = '1';
        column.max = '64';
        column.required = true;
        form.append(gatePosition);
        const fields = html('div','fields circuit-gate-fields');
        const optional = [['','None'], ...choices(quantum)];
        const target = field(fields, 'Target qubit', gate?.targets[0] ?? placement.wire ?? quantum[0].id, 'select', choices(quantum));
        const second = field(fields, 'Second target', gate?.targets[1] ?? '', 'select', optional);
        const extraTargets = html('fieldset','fields circuit-checks');
        extraTargets.append(html('legend','', 'Additional targets'));
        const extra = quantum.map(wire => {
          const label = html('label','check-row');
          const input = html('input');
          input.type = 'checkbox';
          input.value = wire.id;
          input.checked = gate?.targets.slice(1).includes(wire.id) ?? false;
          label.append(input,wire.label);
          extraTargets.append(label);
          return input;
        });
        fields.append(extraTargets);
        const bit = field(fields, 'Write measurement to', gate?.bit ?? classical[0]?.id ?? '', 'select',
          classical.length ? choices(classical) : [['','Add a classical bit first']]);
        const label = field(fields, 'Gate label', gate?.label ?? '');
        label.maxLength = 40;
        label.placeholder = 'Optional, for example Rₓ(θ)';
        const advanced = html('details','geometry-fields');
        advanced.open = !!gate?.controls?.length || isFixedControl(initial);
        advanced.append(html('summary','','Quantum controls'));
        const controlList = html('div','fields circuit-controls');
        advanced.append(controlList);
        const controls = [];
        function addControl(control) {
          const row = html('div','row');
          const wire = field(row,'Control qubit',control?.wire ?? '', 'select',optional);
          const value = field(row,'Control value',String(control?.value ?? 1),'select',[['1','1'],['0','0']]);
          controls.push({wire,value});
          controlList.append(row);
        }
        if (gate?.controls?.length) gate.controls.forEach(addControl);
        else addControl();
        const add = button('Add control qubit', () => addControl());
        advanced.append(add);
        const classicalFields = html('div','row circuit-classical-condition');
        const condition = field(classicalFields, 'Classical condition', gate?.condition?.wire ?? '', 'select',
          [['','Always apply'], ...choices(classical)]);
        const conditionValue = field(classicalFields, 'Bit equals', String(gate?.condition?.value ?? 1), 'select', [['1','1'],['0','0']]);
        function updateType() {
          const measure = kind.value === 'measure', barrier = kind.value === 'barrier', reset = kind.value === 'reset';
          second.parentElement.hidden = kind.value !== 'swap';
          extraTargets.hidden = !['u','barrier'].includes(kind.value);
          for (const input of extra) {
            input.parentElement.hidden = input.value === target.value;
          }
          bit.parentElement.hidden = !measure;
          label.parentElement.hidden = measure || barrier;
          advanced.hidden = measure || barrier || reset;
          classicalFields.hidden = measure || barrier || !classical.length;
          conditionValue.parentElement.hidden = !condition.value;
          if (isFixedControl(kind.value)) advanced.open = true;
        }
        kind.addEventListener('change', updateType);
        condition.addEventListener('change', updateType);
        target.addEventListener('change', updateType);
        updateType();
        form.append(fields, advanced, classicalFields);
        return {kind,column,target,second,extra,bit,label,controls,condition,conditionValue};
      }, (input, current) => {
        const kind = input.kind.value;
        const col = input.column.valueAsNumber - 1;
        const targets = [input.target.value];
        if (kind === 'swap') {
          if (!input.second.value) throw new Error('Choose a second target qubit for SWAP.');
          targets.push(input.second.value);
        }
        if (kind === 'u' || kind === 'barrier') {
          const additional = input.extra.filter(item => item.checked && item.value !== targets[0]).map(item => item.value);
          const selected = new Set([...targets, ...additional]);
          targets.splice(0, targets.length, ...quantum.filter(wire => selected.has(wire.id)).map(wire => wire.id));
        }
        const controls = ['measure','barrier','reset'].includes(kind) ? [] :
          input.controls.filter(item => item.wire.value).map(item => ({wire:item.wire.value,value:Number(item.value.value)}));
        if (isFixedControl(kind) && !controls.length) throw new Error('Choose a control qubit.');
        const used = [...targets, ...controls.map(control => control.wire)];
        if (new Set(used).size !== used.length) throw new Error('Use a different qubit for each target and control.');
        const next = {id:gate?.id ?? makeId(),kind,col,targets};
        if (controls.length) next.controls = controls;
        if (input.condition.value && !['measure','barrier'].includes(kind)) {
          next.condition = {wire:input.condition.value,value:Number(input.conditionValue.value)};
        }
        if (!input.label.parentElement.hidden && input.label.value.trim()) next.label = input.label.value.trim();
        if (kind === 'measure') {
          if (!input.bit.value) throw new Error('Add a classical bit before adding a measurement.');
          next.bit = input.bit.value;
        }
        return {gates:gate ? current.gates.map(item => item.id === gate.id ? next : item) : [...current.gates,next]};
      });
    }

    return {editGate};
  };
})();
