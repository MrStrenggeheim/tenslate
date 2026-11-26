'use strict';

(() => {
  const gateLabels = new Map([
    ['h', 'H'], ['x', 'X'], ['y', 'Y'], ['z', 'Z'], ['s', 'S'], ['t', 'T'],
    ['rx', 'Rx'], ['ry', 'Ry'], ['rz', 'Rz'], ['u', 'U'], ['cx', 'CX'], ['cz', 'CZ'],
    ['swap', 'SWAP'], ['measure', 'Measure'], ['reset', 'Reset'], ['barrier', 'Barrier'],
  ]);
  const array = value => Array.isArray(value) ? value : [];
  const columnIndex = col => Number.isSafeInteger(col) && col >= 0;
  const MAX_CIRCUIT_COLUMN = 63;
  const MAX_CIRCUIT_WIRES = 32;
  const validColumnCount = count => Number.isInteger(count) && count >= 1 && count <= MAX_CIRCUIT_COLUMN + 1;

  function circuitColumnCount(node) {
    if (validColumnCount(node.columns)) return node.columns;
    let count = 6;
    for (const item of [...array(node.gates), ...array(node.stages)]) {
      if (columnIndex(item?.col)) count = Math.max(count, item.col + 2);
    }
    return Math.min(MAX_CIRCUIT_COLUMN + 1, count);
  }

  const xml = value => String(value ?? '')
    .replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
    .replace(/[&<>"'\t\n\r]/g, ch => ({
      '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&apos;',
      '\t':'&#9;', '\n':'&#10;', '\r':'&#13;',
    })[ch]);

  // Each band maps local pixel coordinates to zero-based slots. Its upper edge is exclusive.
  function slots(start, size, count) {
    const step = count ? size / count : 0;
    return {
      step,
      center: index => columnIndex(index) && index < count ? start + (index + .5) * step : null,
      at: point => Number.isFinite(point) && point >= start && point < start + size && step > 0
        ? Math.min(count - 1, Math.floor((point - start) / step)) : null,
    };
  }

  function geometry(node, grid) {
    const width = node.w * grid;
    const height = node.h * grid;
    const gutter = Math.min(3 * grid, width / 4);
    const top = Math.min(2 * grid, height / 3);
    const bottom = Math.min(grid / 2, height / 8);
    const columnsWidth = width - 2 * gutter;
    const columnCount = circuitColumnCount(node);
    const wireCount = array(node.wires).length;
    const availableHeight = height - top - bottom;
    const rowsHeight = Math.min(availableHeight, wireCount * grid * 2);
    const columns = slots(gutter, columnsWidth, columnCount);
    const rows = slots(top + (availableHeight - rowsHeight) / 2, rowsHeight, wireCount);
    return {width, height, gutter, top, columnCount, columns, rows, rowEnd:top + (availableHeight + rowsHeight) / 2};
  }

  function layoutCircuit(node, grid) {
    const {columns, rows, columnCount} = geometry(node, grid);
    return {
      columnCount,
      xForColumn: columns.center,
      yForWire: rows.center,
      columnAt: columns.at,
      wireAt: rows.at,
    };
  }

  // Presentation attributes provide paint in SVG viewers that lack CSS custom properties.
  const ink = 'fill="#1b2926" style="fill:var(--ink,#1b2926)"';
  const wirePaint = 'stroke="#547569" style="stroke:var(--wire,#547569)"';
  const accent = 'fill="#0d6554" style="fill:var(--accent,#0d6554)"';
  const panel = 'fill="#fff" stroke="#d2d9d3" style="fill:var(--panel,#fff);stroke:var(--line,#d2d9d3)"';
  const gatePaint = 'fill="#fff" stroke="#1b2926" style="fill:var(--panel,#fff);stroke:var(--ink,#1b2926)"';
  const solid = 'fill="#1b2926" stroke="#1b2926" style="fill:var(--ink,#1b2926);stroke:var(--ink,#1b2926)"';
  const outline = 'fill="none" stroke="#1b2926" style="stroke:var(--ink,#1b2926)"';

  function line(x1, y1, x2, y2, paint = '', extra = '') {
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" ${paint}${extra}/>`;
  }

  function text(value, x, y, size, width, anchor = 'middle', paint = ink) {
    if (!value || width <= 0) return '';
    const chars = Array.from(String(value).replace(/\s+/g, ' '));
    const limit = Math.max(1, Math.floor(width / (size * .55)));
    const label = chars.length > limit ? chars.slice(0, limit - 1).join('') + '…' : chars.join('');
    const fitted = Math.min(size, width / (Array.from(label).length * .75));
    return `<text x="${x}" y="${y}" font-size="${fitted}" text-anchor="${anchor}" dominant-baseline="central" ${paint}>${xml(label)}</text>`;
  }

  function hitRect(x, y, width, height, className = '') {
    return `<rect class="circuit-hit${className ? ` ${className}` : ''}" x="${x}" y="${y}" width="${width}" height="${height}" fill="transparent" stroke="none" pointer-events="all"/>`;
  }

  function part(kind, attributes, label, hit, content = '', tabIndex = 0) {
    const tab = tabIndex === null ? '' : ` tabindex="${tabIndex}" role="button"`;
    return `<g data-circuit-part="${kind}"${attributes}${tab} aria-label="${xml(label)}" pointer-events="none"><title>${xml(label)}</title>${hit}${content}</g>`;
  }

  function affordance(x, y, size, plus = false, opacity = 0, body = '') {
    const horizontal = line(x - size, y, x + size, y, wirePaint);
    return `<g class="circuit-affordance" opacity="${opacity}" aria-hidden="true">${body}${horizontal}${plus ? line(x, y - size, x, y + size, wirePaint) : ''}</g>`;
  }

  function wireMarkup(wire, y, width, gutter, size, interactive) {
    const classical = wire.kind === 'classical';
    const label = wire.label ?? wire.id;
    const left = [label, wire.input].filter(value => value != null && value !== '').join('  ');
    const gap = size / 7;
    const tracks = classical ? [y - gap, y + gap] : [y];
    const wireName = classical ? 'Classical wire' : 'Quantum wire';
    const aria = [wireName, label,
      wire.input != null ? 'input ' + wire.input : '', wire.output != null ? 'output ' + wire.output : '']
      .filter(Boolean).join(', ');
    const right = String(wire.output ?? '');
    const labelWidth = gutter - gap * 5;
    const trackMarkup = `<g aria-hidden="true" pointer-events="none">` +
      tracks.map(track => line(gutter, track, width - gutter, track, wirePaint)).join('') + '</g>';
    const image = content => `<g data-circuit-wire="${xml(wire.id)}" role="img" aria-label="${xml(aria)}"><title>${xml(aria)}</title>${content}</g>`;
    if (interactive !== undefined) {
      const inputWidth = labelWidth * .48;
      const fields = [
        ['label', label, gap * 2, labelWidth - inputWidth],
        ['input', wire.input, gap * 2 + labelWidth - inputWidth, inputWidth],
        ['output', wire.output, width - gutter + gap * 3, labelWidth],
      ];
      const fieldMarkup = fields.map(([field, value, x, span]) => {
        const content = value ? text(value, x + (field === 'output' ? 0 : span - gap), y, size, span - gap,
          field === 'output' ? 'start' : 'end') : '';
        if (!interactive) return content;
        const name = `${wireName} ${field}, ${label}` + (field !== 'label' && value ? `, ${value}` : '');
        return part('wire', ` data-circuit-wire="${xml(wire.id)}" data-circuit-field="${field}"`, name,
          hitRect(x, y - size, span, size * 2, 'circuit-wire-hit'),
          content || affordance(x + span / 2, y, Math.min(size / 4, span / 4)));
      }).join('');
      return trackMarkup + (interactive ? fieldMarkup : image(fieldMarkup));
    }
    return trackMarkup + image(text(left, gutter - gap * 3, y, size, labelWidth, 'end') +
      text(right, width - gutter + gap * 3, y, size, labelWidth, 'start'));
  }

  function measurement(x, y, bit, radius) {
    const r = radius * .57;
    const meter = `<path d="M${x-r} ${y+r/2} Q${x} ${y-r} ${x+r} ${y+r/2} M${x} ${y+r/2} l${r*.68} ${-r*1.05}" ${outline}/>`;
    if (!bit || bit.y === y) return meter;
    const direction = Math.sign(bit.y - y);
    const end = bit.y - direction * radius * .18;
    const arrow = radius * .42;
    return meter + line(x, y + direction * radius, x, end - direction * arrow, outline) +
      `<path d="M${x} ${end} l${-arrow*.65} ${-direction*arrow} h${arrow*1.3} Z" ${solid}/>`;
  }

  function gateMarkup(gate, x, wires, radius, columnWidth, rowHeight, interactive) {
    const name = gateLabels.get(gate.kind);
    if (!name || x === null) return '';
    const targets = array(gate.targets).map((id, index) => ({wire:wires.get(id), index})).filter(target => target.wire);
    const controls = array(gate.controls).map((control, index) => ({...control, index})).filter(control => wires.has(control.wire));
    if (!targets.length) return '';
    const condition = wires.get(gate.condition?.wire);
    const bit = gate.kind === 'measure' ? wires.get(gate.bit) : null;
    const controlWires = controls.map(control => wires.get(control.wire));
    const rows = [...targets.map(target => target.wire), ...controlWires].map(wire => wire.y);
    const min = Math.min(...rows);
    const max = Math.max(...rows);
    const label = gate.label || name;
    const isBox = !['cx', 'swap', 'barrier', 'measure'].includes(gate.kind) && !(gate.kind === 'cz' && controls.length);
    const labelWidth = isBox && gate.label ? Math.min(2.3, Array.from(label).length * .3) : 0;
    const halfWidth = Math.min(columnWidth * .48, radius * Math.max(1.12, labelWidth));
    const describe = wire => wire.label ?? wire.id;
    const details = [gate.label && gate.label !== name && !gate.label.startsWith(name + '(') ? name + ' ' + label : label,
      'on ' + targets.map(target => describe(target.wire)).join(', '),
      ...controls.map(({wire, value}) => 'control ' + describe(wires.get(wire)) + ' = ' + value),
      condition && 'if ' + describe(condition) + ' = ' + gate.condition.value,
      bit && 'to ' + describe(bit),
    ].filter(Boolean).join(', ');
    const gateAttr = ` data-circuit-gate="${xml(gate.id)}"`;
    const circle = (y, r, paint) => `<circle cx="${x}" cy="${y}" r="${r}" ${paint}/>`;
    let markup = '';
    if (gate.kind === 'barrier') {
      markup += line(x, min - radius, x, max + radius, wirePaint, ' stroke-dasharray="3 3"');
    } else if (min < max) {
      markup += line(x, min, x, max, outline);
    }
    if (condition) {
      const nearest = Math.min(max, Math.max(min, condition.y));
      const offset = radius * .13;
      for (const dx of [-offset, offset]) markup += line(x + dx, nearest, x + dx, condition.y, wirePaint);
      markup += circle(condition.y, radius * .42, gatePaint);
      markup += text(String(gate.condition.value), x, condition.y, radius * .65, radius * .75);
      if (!interactive) markup += text(describe(condition) + ' = ' + gate.condition.value,
        x, min - radius * 1.65, radius * .85, radius * 6, 'middle', accent);
    }
    for (const {wire, value} of controls) {
      markup += circle(wires.get(wire).y, radius * .29, value === 0 ? gatePaint : solid);
    }
    for (const {wire:{y}} of targets) {
      if (gate.kind === 'cx') {
        const r = radius * .66;
        markup += circle(y, r, gatePaint) + line(x - r, y, x + r, y, outline) + line(x, y - r, x, y + r, outline);
      } else if (gate.kind === 'cz' && controls.length) {
        markup += circle(y, radius * .29, solid);
      } else if (gate.kind === 'swap') {
        const r = radius * .51;
        markup += line(x - r, y - r, x + r, y + r, outline) + line(x - r, y + r, x + r, y - r, outline);
      } else if (gate.kind !== 'barrier') {
        const shown = gate.label || (gate.kind === 'reset' ? '|0⟩' : gate.kind === 'cz' ? 'Z' : name);
        markup += `<rect x="${x-halfWidth}" y="${y-radius}" width="${halfWidth*2}" height="${radius*2}" rx="${radius*.14}" ${gatePaint}/>`;
        markup += gate.kind === 'measure' ? measurement(x, y, bit, radius)
          : text(shown, x, y, radius * (gate.label ? .64 : .85), halfWidth * 1.85);
      }
    }
    const primaryY = targets[0].wire.y;
    const connectorTop = Math.min(min, condition?.y ?? min, bit?.y ?? min);
    const connectorBottom = Math.max(max, condition?.y ?? max, bit?.y ?? max);
    // Place the caption between rows, on the other side of a connector where possible.
    const captionDirection = connectorBottom > primaryY && connectorTop >= primaryY ? -1 : 1;
    const captionY = primaryY + captionDirection * rowHeight / 2;
    const captionHeight = Math.min(radius, rowHeight - radius * 2);
    const captionWidth = columnWidth * .92;
    const caption = !isBox && gate.label ? text(label, x, captionY, captionHeight * .8, captionWidth) : '';
    if (!interactive) return `<g${interactive === false ? gateAttr : ''} role="img" aria-label="${xml(details)}"><title>${xml(details)}</title>${markup}${caption}</g>`;

    const primaryWidth = halfWidth * .72;
    function endpoint(kind, index, wire, name, primary = false) {
      const attrs = `${gateAttr} data-circuit-endpoint="${kind}" data-circuit-endpoint-index="${index}"`;
      const width = primary ? primaryWidth : halfWidth;
      return part('endpoint', attrs, name + ' ' + describe(wire),
        hitRect(x - width, wire.y - radius * .8, width * 2, radius * 1.6, 'circuit-gate-hit'), '', primary ? null : 0);
    }
    const hits = targets.map(({wire, index}, i) => endpoint('target', index, wire, 'Target', i === 0)).join('') +
      controls.map(({wire, index, value}) => endpoint('control', index, wires.get(wire), `Control ${value} on`)).join('') +
      (condition ? endpoint('condition', 0, condition, `Condition ${gate.condition.value} on`) : '') +
      (bit ? endpoint('bit', 0, bit, 'Measurement destination') : '');
    let connectorHits = '';
    if (connectorTop < connectorBottom) {
      let from = connectorTop;
      for (const {y} of wires.values()) {
        if (y <= connectorTop || y > connectorBottom) continue;
        // Leave each wire center available to its endpoint or empty slot.
        connectorHits += hitRect(x - radius / 3, from + radius, radius * 2 / 3, y - from - radius * 2, 'circuit-gate-connector');
        from = y;
      }
    }
    const edge = Math.min(columnWidth * .48, Math.max(halfWidth, radius * 1.45));
    const glyphHit = hitRect(x + primaryWidth, primaryY - radius, edge - primaryWidth, radius * 2, 'circuit-gate-body');
    const gateGroup = part('gate', gateAttr, details, glyphHit + connectorHits, markup + hits);
    if (!caption) return gateGroup;
    return gateGroup + part('gate', `${gateAttr} data-circuit-gate-label="true"`, details,
      hitRect(x - captionWidth / 2, captionY - captionHeight / 2, captionWidth, captionHeight), caption, -1);
  }

  function editorStageLabel(label, x, y, step, headerSize) {
    return text(label, x, y, Math.min(headerSize * .82, step / 3), step * .9, 'middle', accent);
  }

  function interactiveHeaders(node, stages, layout, grid, headerSize) {
    const {width, gutter, top, columnCount, columns} = layout;
    const titleX = Math.min(grid / 2, gutter / 2);
    const titleWidth = width - gutter;
    const title = part('title', '', `Circuit title${node.label ? ', ' + node.label : ''}`,
      hitRect(titleX, 0, titleWidth, top / 2), text(node.label, titleX, top / 4, headerSize, titleWidth, 'start'));
    const stageAt = new Map(stages.map(stage => [stage.col, stage]));
    const headerY = top * .76;
    const headers = Array.from({length:columnCount}, (_, col) => {
      const x = columns.center(col);
      const label = stageAt.get(col)?.label;
      const name = `Column ${col + 1}${label ? ', ' + label : ''}`;
      const header = label ? editorStageLabel(label, x, headerY, columns.step, headerSize)
        : affordance(x, headerY, Math.min(headerSize / 4, columns.step / 4));
      return part('stage', ` data-circuit-stage="${col}"`, name,
        hitRect(x - columns.step / 2, top / 2, columns.step, top / 2), header);
    }).join('');
    const addColumn = columnCount <= MAX_CIRCUIT_COLUMN ? part('add-column', '', 'Add column',
      hitRect(width - gutter, top / 2, gutter, top / 2),
      affordance(width - gutter / 2, headerY, Math.min(headerSize / 3, gutter / 4), true, .5)) : '';
    return title + headers + addColumn;
  }

  function interactiveSlots(gates, wires, layout) {
    const {columnCount, columns, rows} = layout;
    const occupied = new Map();
    for (const gate of gates) {
      if (!occupied.has(gate.col)) occupied.set(gate.col, new Set());
      const used = occupied.get(gate.col);
      for (const wire of array(gate.targets)) used.add(wire);
      for (const control of array(gate.controls)) used.add(control?.wire);
    }
    const width = columns.step * .96;
    const height = rows.step * .9;
    const size = Math.min(24, columns.step * .9, height);
    const mark = size / 6;
    const slots = [];
    for (const wire of wires.values()) {
      if (wire.kind !== 'quantum') continue;
      for (let col = 0; col < columnCount; col++) {
        if (occupied.get(col)?.has(wire.id)) continue;
        const x = columns.center(col);
        const attrs = ` data-circuit-column="${col}" data-circuit-row="${xml(wire.id)}"`;
        const body = `<rect class="circuit-plus-body" x="${x - size / 2}" y="${wire.y - size / 2}" width="${size}" height="${size}" rx="${mark}" fill="transparent" stroke="none"/>`;
        slots.push(part('slot', attrs, `Place gate on ${wire.label ?? wire.id}, column ${col + 1}`,
          hitRect(x - width / 2, wire.y - height / 2, width, height), affordance(x, wire.y, mark, true, 0, body),
          slots.length ? -1 : 0));
      }
    }
    return slots.join('');
  }

  function renderCircuit(node, grid, {interactive} = {}) {
    const layout = geometry(node, grid);
    const {width, height, gutter, top, columns, rows, rowEnd} = layout;
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return '';
    const stroke = Math.min(1.45, width / 100, height / 50, columns.step / 10, rows.step / 10 || 1.45);
    const radius = Math.min(grid * .36, columns.step * .42, rows.step * .4);
    const wires = new Map(array(node.wires).map((wire, index) => [wire.id, {...wire, y: rows.center(index)}]));
    const allStages = array(node.stages).filter(stage => columns.center(stage.col) !== null)
      .sort((a, b) => a.col - b.col);
    const stages = interactive === undefined ? allStages : [...new Map(allStages.map(stage => [stage.col, stage])).values()];
    const headerSize = Math.min(16, grid * .48, top * .36);
    const wireSize = Math.min(13, grid * .46, rows.step * .44);
    const inset = stroke / 2;
    const panelMarkup = `<g class="circuit" font-family="system-ui,sans-serif" stroke="none" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">` +
      `<title>${xml(node.label)}</title>` +
      `<rect x="${inset}" y="${inset}" width="${width-stroke}" height="${height-stroke}" rx="${Math.min(5,grid/5)}" ${panel}/>`;
    const gates = array(node.gates);
    const wireLayer = [...wires.values()].map(wire => wireMarkup(wire, wire.y, width, gutter, wireSize, interactive)).join('');
    const gateLayer = gates.map(gate => gateMarkup(gate, columns.center(gate.col), wires, radius, columns.step, rows.step, interactive)).join('');
    if (interactive) {
      const addWire = wires.size < MAX_CIRCUIT_WIRES ? part('add-wire', '', 'Add wire', hitRect(0, rowEnd, gutter, height - rowEnd),
        affordance(gutter / 2, (height + rowEnd) / 2, Math.min(headerSize / 3, (height - rowEnd) / 4), true, .5)) : '';
      return panelMarkup + interactiveHeaders(node, stages, layout, grid, headerSize) + wireLayer + addWire +
        interactiveSlots(gates, wires, layout) + gateLayer + '</g>';
    }
    return panelMarkup + text(node.label, Math.min(grid / 2, gutter / 2), top / 4, headerSize, width - gutter, 'start') +
      stages.map((stage, index) => {
        if (interactive === false) {
          const label = editorStageLabel(stage.label, columns.center(stage.col), top * .76, columns.step, headerSize);
          return `<g><title>${xml(stage.label)}</title>${label}</g>`;
        }
        const left = columns.center(stage.col) - columns.step * .42;
        const next = stages[index + 1];
        const span = columns.step * (next ? Math.max(1, next.col - stage.col) : 3);
        const size = Math.min(headerSize * .82, columns.step / 3);
        const label = text(stage.label, left, top * .76, size, Math.min(span * .92, width - gutter - left), 'start', accent);
        return `<g><title>${xml(stage.label)}</title>${label}</g>`;
      }).join('') +
      wireLayer + gateLayer + '</g>';
  }

  const circuit = {renderCircuit, layoutCircuit, circuitColumnCount, validColumnCount, MAX_CIRCUIT_COLUMN};
  if (typeof module !== 'undefined' && module.exports) module.exports = circuit;
  else window.AxonquillCircuit = circuit;
})();
