(() => {
  'use strict';
  const api = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const ns = 'http://www.w3.org/2000/svg';
  const world = $('world'),
    canvas = $('canvas'),
    inspector = $('inspector');
  const prior = api.getState() || {};
  let board,
    revision,
    selection = new Set(prior.ids || []),
    firstPort,
    drag,
    pending = false;
  let tool = 'select',
    space = false,
    camera = prior.camera || { x: 50, y: 60, z: 1 };
  let invalid = false,
    insertAt,
    editSelectionAfter,
    lastNotice = '',
    autoFitAfter = false;
  const shapes = {
    more: 'M4 12h1m6 0h1m6 0h1',
    plus: 'M12 5v14M5 12h14',
    down: 'm6 9 6 6 6-6',
    cursor: 'm5 3 14 12-7 1-3 6z',
    hand: 'M6 12V7a1.5 1.5 0 0 1 3 0v5-8a1.5 1.5 0 0 1 3 0v8-9a1.5 1.5 0 0 1 3 0v9-6a1.5 1.5 0 0 1 3 0v8c0 6-2 8-6 8-3 0-5-2-7-5l-2-3a1.5 1.5 0 0 1 2-2l2 2',
    undo: 'M9 5 3 11l6 6M4 11h10a6 6 0 0 1 6 6',
    redo: 'm15 5 6 6-6 6m5-6H10a6 6 0 0 0-6 6',
    grid: 'M4 8h16M4 16h16M8 4v16M16 4v16',
    help: 'M9 9a3 3 0 1 1 4 3c-1 .6-1 1.3-1 2m0 3h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0',
    fit: 'M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6',
    close: 'm6 6 12 12M18 6 6 18',
    code: 'm8 7-5 5 5 5m8-10 5 5-5 5m-3-13-2 16',
    network: 'M3 12h4m10 0h4M12 3v5m0 8v5M7 8h10v8H7z',
    note: 'M5 3h14v13l-5 5H5zM8 8h8m-8 4h6',
    equation: 'M18 4H6l7 8-7 8h12',
    plot: 'M4 3v17h17M7 15l4-6 4 3 5-7',
    mps: 'M2 11h20M5 15v4m7-4v4m7-4v4M3 8h4v6H3zm7 0h4v6h-4zm7 0h4v6h-4z',
    peps: 'M5 5h14v14H5zm0 7h14M12 5v14',
    ttn: 'M12 3v5L5 13v6m7-11 7 5v6',
    ring: 'm12 3 8 4v10l-8 4-8-4V7z',
    layers: 'm3 9 9-6 9 6-9 6zM3 13l9 6 9-6',
  };
  const templates = {
    mps: 'Matrix product state',
    mpo: 'Matrix product operator',
    peps: 'PEPS lattice',
    ttn: 'Tree tensor network',
    ring: 'Tensor ring',
    tucker: 'Tucker',
    cp: 'CP decomposition',
    mera: 'MERA',
    circuit: 'Quantum circuit',
  };
  function html(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }
  function svg(tag, attrs, parent) {
    const e = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    if (parent) parent.append(e);
    return e;
  }
  function icon(key) {
    const s = svg('svg', { viewBox: '0 0 24 24', class: 'icon', 'aria-hidden': 'true' });
    svg(
      'path',
      {
        d: shapes[key] || shapes.network,
        fill: 'none',
        stroke: 'currentColor',
        'stroke-width': 1.7,
        'stroke-linejoin': 'round',
        'stroke-linecap': 'round',
      },
      s,
    );
    return s;
  }
  document.querySelectorAll('[data-icon]').forEach((e) => e.append(icon(e.dataset.icon)));
  function post(type, extra = {}) {
    api.postMessage({ type, ...extra });
  }
  function saveView() {
    api.setState({ camera, ids: [...selection] });
  }
  function notice(msg, error = false) {
    lastNotice = msg;
    $('notice').textContent = msg;
    $('notice').classList.toggle('error', error);
    $('notice').title = msg;
  }
  function apply(operations, opts = {}) {
    if (!board || invalid || pending) return;
    pending = true;
    editSelectionAfter = opts.selectNew ? new Set(board.nodes.map((n) => n.id)) : undefined;
    autoFitAfter = !!opts.fit;
    post('apply', { revision, operations });
  }
  function selected(ids) {
    selection = new Set(ids);
    if (!selection.size) firstPort = null;
    post('selection', { ids: [...selection] });
    saveView();
    draw();
    properties();
    keepSelectionInView();
  }
  function keepSelectionInView() {
    if (selection.size !== 1) return;
    const n = board.nodes.find((n) => selection.has(n.id));
    if (!n) return;
    const scale = camera.z * board.grid;
    const constrain = (origin, pos, size, available) => {
      const start = origin + pos * scale,
        end = start + size * scale;
      if (size * scale + 32 > available) return origin;
      if (end > available - 16) return origin + available - 16 - end;
      if (start < 16) return origin + 16 - start;
      return origin;
    };
    camera.x = constrain(camera.x, n.x, n.w, canvas.clientWidth);
    camera.y = constrain(camera.y, n.y, n.h, canvas.clientHeight);
    cameraView();
  }
  function cell(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left - camera.x) / (camera.z * board.grid),
      y: (e.clientY - rect.top - camera.y) / (camera.z * board.grid),
    };
  }
  function cameraView() {
    if (!board) return;
    const step = board.grid * camera.z;
    const dots = $('dots');
    dots.setAttribute('width', step);
    dots.setAttribute('height', step);
    dots.setAttribute('x', (camera.x % step) - 1.5);
    dots.setAttribute('y', (camera.y % step) - 1.5);
    dots.firstElementChild.setAttribute('cx', 1.5);
    dots.firstElementChild.setAttribute('cy', 1.5);
    world.setAttribute('transform', 'translate(' + camera.x + ' ' + camera.y + ') scale(' + camera.z + ')');
    $('zoom').textContent = Math.round(camera.z * 100) + '%';
    saveView();
  }
  function zoom(z, x = canvas.clientWidth / 2, y = canvas.clientHeight / 2) {
    z = Math.max(0.1, Math.min(4, z));
    const ratio = z / camera.z;
    camera = { x: x - (x - camera.x) * ratio, y: y - (y - camera.y) * ratio, z };
    cameraView();
  }
  function fit() {
    if (!board?.nodes.length) {
      camera = { x: 50, y: 60, z: 1 };
      cameraView();
      return;
    }
    const g = board.grid,
      pad = 1.2;
    const x = Math.min(...board.nodes.map((n) => n.x)) - pad,
      y = Math.min(...board.nodes.map((n) => n.y)) - pad;
    const w = Math.max(...board.nodes.map((n) => n.x + n.w)) - x + pad,
      h = Math.max(...board.nodes.map((n) => n.y + n.h)) - y + pad;
    const z = Math.max(
      0.1,
      Math.min(1.15, (canvas.clientWidth - 24) / (w * g), (canvas.clientHeight - 56) / (h * g)),
    );
    camera = {
      z,
      x: canvas.clientWidth / 2 - (x + w / 2) * g * z,
      y: (canvas.clientHeight - 24) / 2 - (y + h / 2) * g * z,
    };
    cameraView();
  }
  function ports(n) {
    return window.AxonquillGeometry.ports(n, shape(n), board.grid);
  }
  function connectPort(id) {
    if (!firstPort) {
      firstPort = id;
      notice('Choose a second open index to connect.');
      draw();
      properties();
      return;
    }
    const a = firstPort;
    firstPort = null;
    if (id !== a) apply([{ op: 'connect', a, b: id }]);
    else notice('Connection canceled.');
    draw();
    properties();
  }
  function pathD(a, b) {
    const g = board.grid;
    const stub = Math.max(12, g * 0.58);
    if (a.n.id !== b.n.id) {
      return `M${a.x} ${a.y}C${a.x + a.dx * stub} ${a.y + a.dy * stub} ${b.x + b.dx * stub} ${b.y + b.dy * stub} ${b.x} ${b.y}`;
    }
    // Route a trace outside its tensor even when the two axes are on opposite sides.
    const n = a.n,
      offset = stub + (n.axes.indexOf(a.a) % 4) * 4;
    const left = n.x * g - offset,
      top = n.y * g - offset,
      right = (n.x + n.w) * g + offset,
      bottom = (n.y + n.h) * g + offset;
    const side = ['top', 'right', 'bottom', 'left'];
    const start = side.indexOf(a.a.side),
      end = side.indexOf(b.a.side);
    const corners = [
      [right, top],
      [right, bottom],
      [left, bottom],
      [left, top],
    ];
    const outer = (p, i) =>
      [
        [p.x, top],
        [right, p.y],
        [p.x, bottom],
        [left, p.y],
      ][i];
    const points = [[a.x, a.y], outer(a, start)];
    const clockwise = (end - start + 4) % 4 <= 2;
    for (let i = start; i !== end; i = (i + (clockwise ? 1 : 3)) % 4)
      points.push(corners[clockwise ? i : (i + 3) % 4]);
    points.push(outer(b, end), [b.x, b.y]);
    return 'M' + points.map((p) => p.join(' ')).join('L');
  }
  function shape(n) {
    return (board.notations || []).find((t) => t.id === n.kind) || n.shape || 'rect';
  }
  function nodeBody(n, g, x, y, w, h) {
    const { tag, attrs } = window.AxonquillGeometry.outline(shape(n), x, y, w, h);
    return svg(tag, { ...attrs, class: 'body' }, g);
  }
  function chart(container, n) {
    const points = (n.points || []).filter(
      (p) => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]),
    );
    if (!points.length) return;
    let lo = Infinity,
      hi = -Infinity,
      bottom = Infinity,
      top = -Infinity;
    for (const [x, y] of points) {
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
      bottom = Math.min(bottom, y);
      top = Math.max(top, y);
    }
    const width = Math.max(96, n.w * board.grid - 20),
      height = Math.max(70, n.h * board.grid - 58);
    const s = svg(
      'svg',
      {
        viewBox: '0 0 ' + width + ' ' + height,
        class: 'plot-chart',
        role: 'img',
        'aria-label': (n.yLabel || 'Y') + ' by ' + (n.xLabel || 'X'),
      },
      container,
    );
    const number = (v) => Number(v.toPrecision(3)).toString();
    const left = Math.min(
        width * 0.38,
        Math.max(24, Math.max(number(top).length, number(bottom).length) * 6 + 7),
      ),
      right = width - 10,
      y0 = 12,
      y1 = height - 30;
    const sx = (x) => (lo === hi ? (left + right) / 2 : left + ((right - left) * (x - lo)) / (hi - lo));
    const sy = (y) => (bottom === top ? (y0 + y1) / 2 : y1 - ((y1 - y0) * (y - bottom)) / (top - bottom));
    function label(x, y, value, anchor = 'start', cls = 'tick-label') {
      svg('text', { x, y, 'text-anchor': anchor, class: cls }, s).textContent = value;
    }
    svg('path', { class: 'chart-axis', d: 'M' + left + ' ' + y0 + 'V' + y1 + 'H' + right }, s);
    for (const value of new Set([bottom, top])) {
      const y = sy(value);
      svg('path', { class: 'chart-axis', d: 'M' + (left - 3) + ' ' + y + 'h3' }, s);
      label(left - 5, y + 3, number(value), 'end');
    }
    for (const value of new Set([lo, hi])) {
      const x = sx(value);
      svg('path', { class: 'chart-axis', d: 'M' + x + ' ' + y1 + 'v3' }, s);
      label(x, y1 + 14, number(value), 'middle');
    }
    if (points.length === 1)
      svg('circle', { cx: sx(points[0][0]), cy: sy(points[0][1]), r: 2.5, class: 'chart-point' }, s);
    else
      svg(
        'polyline',
        { class: 'chart-line', points: points.map(([x, y]) => [sx(x), sy(y)].join(',')).join(' ') },
        s,
      );
    label((left + right) / 2, height - 1, n.xLabel || 'X', 'middle', 'chart-title');
  }
  function nodeContent(n, g, x, y, w, h) {
    if (!['equation', 'note', 'code', 'plot'].includes(n.kind)) {
      const size = Math.max(8, Math.min(16, (w - 8) / Math.max(1, n.label.length * 0.61)));
      const t = svg('text', { x: x + w / 2, y: y + h / 2, class: 'node-label' }, g);
      t.style.fontSize = size + 'px';
      t.textContent = n.label.length > 60 ? n.label.slice(0, 59) + '…' : n.label;
      return;
    }
    const fo = svg('foreignObject', { x, y, width: w, height: h, 'pointer-events': 'none' }, g);
    const content = html('div', 'object-content');
    fo.append(content);
    const label = html('div', 'caption', n.label);
    content.append(label);
    const v = html('div', 'value');
    content.append(v);
    if (n.kind === 'equation' && window.katex)
      window.katex.render(n.text || 'x', v, {
        output: 'htmlAndMathml',
        throwOnError: false,
        trust: false,
        strict: 'ignore',
      });
    else if (n.kind === 'plot') {
      v.textContent = n.yLabel || 'Y';
      v.classList.add('chart-title');
      chart(content, n);
    } else v.textContent = n.kind === 'code' ? [n.path, n.symbol].filter(Boolean).join(' · ') : n.text;
  }
  function draw() {
    if (!board) return;
    const focused = document.activeElement?.closest?.('[data-node]')?.dataset.node;
    world.replaceChildren();
    const all = board.nodes.map((n) => {
      if (!drag || !drag.ids?.has(n.id) || !drag.moved) return n;
      return drag.mode === 'resize'
        ? { ...n, w: Math.max(1, n.w + drag.dx), h: Math.max(1, n.h + drag.dy) }
        : { ...n, x: n.x + drag.dx, y: n.y + drag.dy };
    });
    const wires = svg('g', {}, world),
      objects = svg('g', {}, world),
      pins = svg('g', {}, world),
      g = board.grid;
    const byIndex = new Map();
    for (const n of all)
      for (const p of ports(n)) {
        if (!byIndex.has(p.a.index)) byIndex.set(p.a.index, []);
        byIndex.get(p.a.index).push(p);
      }
    for (const [id, pts] of byIndex) {
      if (pts.length === 1) {
        const p = pts[0];
        svg(
          'path',
          { class: 'bond', d: 'M' + p.x + ' ' + p.y + 'l' + p.dx * g * 0.65 + ' ' + p.dy * g * 0.65 },
          wires,
        );
      } else if (pts.length === 2) {
        svg('path', { class: 'bond', d: pathD(pts[0], pts[1]) }, wires);
        if (board.output.includes(id)) {
          const x = (pts[0].x + pts[1].x) / 2,
            y = (pts[0].y + pts[1].y) / 2;
          svg('circle', { cx: x, cy: y, r: 3.5, class: 'junction' }, wires);
          svg('path', { class: 'bond', d: 'M' + x + ' ' + y + 'v-' + g * 0.5 }, wires);
        }
      } else {
        const x = pts.reduce((s, p) => s + p.x, 0) / pts.length,
          y = pts.reduce((s, p) => s + p.y, 0) / pts.length;
        for (const p of pts)
          svg('path', { class: 'bond', d: 'M' + p.x + ' ' + p.y + 'L' + x + ' ' + y }, wires);
        svg('circle', { cx: x, cy: y, r: 4, class: 'junction' }, wires);
        if (board.output.includes(id))
          svg('path', { class: 'bond', d: 'M' + x + ' ' + y + 'v-' + g * 0.5 }, wires);
      }
      for (const p of pts) {
        const open = pts.length === 1,
          x = p.x + p.dx * (open ? g * 0.65 : 0),
          y = p.y + p.dy * (open ? g * 0.65 : 0);
        svg(
          'circle',
          { cx: x, cy: y, r: open ? 3.4 : 2.4, class: p.a.id === firstPort ? 'active-pin' : 'pin' },
          pins,
        );
        if (open && !/^i-[0-9a-f]{8}-/i.test(id)) {
          const label = svg(
            'text',
            {
              x: x + (p.dy ? 5 : 0),
              y: y + (p.dy > 0 ? 13 : -7),
              'text-anchor': p.dy ? 'start' : 'middle',
              class: 'index-label',
            },
            pins,
          );
          label.textContent = id.length > 14 ? id.slice(0, 13) + '…' : id;
        }
        if (open) {
          const hit = svg('circle', { cx: x, cy: y, r: 9, class: 'axis-hit', 'data-port': p.a.id }, pins);
          svg('title', {}, hit).textContent = 'Connect ' + id;
        }
      }
    }
    for (const n of all) {
      const x = n.x * g,
        y = n.y * g,
        w = n.w * g,
        h = n.h * g,
        chosen = selection.has(n.id);
      const node = svg(
        'g',
        {
          'data-node': n.id,
          tabindex: 0,
          role: 'button',
          'aria-label': n.kind + ' ' + n.label,
          'aria-pressed': chosen,
          class: ['object', chosen ? 'selected' : '', n.axes ? '' : 'non-tensor'].join(' '),
        },
        objects,
      );
      svg('title', {}, node).textContent = n.label;
      svg('rect', { x: x - 4, y: y - 4, width: w + 8, height: h + 8, rx: 7, class: 'outline' }, node);
      nodeBody(n, node, x, y, w, h);
      nodeContent(n, node, x, y, w, h);
      if (chosen && selection.size === 1)
        svg(
          'rect',
          {
            x: x + w - 4,
            y: y + h - 4,
            width: 9,
            height: 9,
            rx: 1,
            class: 'resize-handle',
            'data-resize': n.id,
          },
          node,
        );
    }
    if (focused)
      [...world.querySelectorAll('[data-node]')]
        .find((e) => e.dataset.node === focused)
        ?.focus({ preventScroll: true });
    $('empty').hidden = !!board.nodes.length || invalid;
    $('gridValue').textContent = board.grid + ' px';
    $('count').textContent =
      board.nodes.length +
      ' object' +
      (board.nodes.length === 1 ? '' : 's') +
      (selection.size ? ' · ' + selection.size + ' selected' : '');
    cameraView();
  }
  function button(label, fn, cls = '', tip = label) {
    const b = html('button', cls, label);
    b.type = 'button';
    b.title = tip;
    b.addEventListener('click', fn);
    return b;
  }
  function group(parent, title) {
    const s = html('section', 'group');
    s.append(html('h3', '', title));
    parent.append(s);
    return s;
  }
  function field(parent, label, value, type = 'text', options) {
    const wrap = html('label', '', label);
    const i = html(options ? 'select' : type === 'textarea' ? 'textarea' : 'input');
    if (options)
      for (const [value, name] of options) {
        const option = html('option', '', name);
        option.value = value;
        i.append(option);
      }
    else if (type === 'textarea') i.rows = 3;
    else i.type = type;
    i.setAttribute('aria-label', label);
    i.dataset.initial = String(value);
    i.value = value;
    wrap.append(i);
    parent.append(wrap);
    return i;
  }
  function modal(title, content) {
    const d = $('popup');
    $('popupTitle').textContent = title;
    const body = $('popupBody');
    body.replaceChildren();
    content(body);
    if (!d.open) d.showModal();
  }
  function close() {
    if ($('popup').open) $('popup').close();
  }
  function submitForm(parent, submitLabel, build, commit) {
    const f = html('form', 'fields');
    parent.append(f);
    const data = build(f) || {};
    const b = html('button', 'primary', submitLabel);
    b.type = 'submit';
    f.append(b);
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      commit(data);
    });
    return f;
  }
  function place() {
    if (insertAt) {
      const pt = insertAt;
      insertAt = null;
      return pt;
    }
    let x = Math.round((canvas.clientWidth * 0.38 - camera.x) / (camera.z * board.grid)),
      y = Math.round((canvas.clientHeight * 0.38 - camera.y) / (camera.z * board.grid));
    while (board.nodes.some((n) => x < n.x + n.w + 1 && x + 4 > n.x && y < n.y + n.h + 1 && y + 2 > n.y))
      y += 3;
    return { x, y };
  }
  function insertMenu() {
    if (invalid || !board) return;
    modal('Insert', (body) => {
      function choices(title, entries) {
        body.append(html('h3', 'group-title', title));
        const list = html('div', 'insert-grid');
        body.append(list);
        for (const [id, label, ico, fn] of entries) {
          const b = button(label, () => {
            close();
            fn(id);
          });
          b.prepend(icon(ico));
          list.append(b);
        }
      }
      choices('Objects', [
        [
          'tensor',
          'Tensor',
          'network',
          (id) => apply([{ op: 'add', kind: id, ...place() }], { selectNew: true }),
        ],
        [
          'equation',
          'Equation',
          'equation',
          (id) => apply([{ op: 'add', kind: id, text: 'E = mc^2', ...place() }], { selectNew: true }),
        ],
        [
          'note',
          'Note',
          'note',
          (id) => apply([{ op: 'add', kind: id, text: '', ...place() }], { selectNew: true }),
        ],
        ['plot', 'Plot from data', 'plot', () => post('importPlot', { revision, ...place() })],
        ['code', 'Code reference', 'code', () => post('addCode', { revision, ...place() })],
      ]);
      choices(
        'Networks',
        Object.entries(templates).map(([id, name]) => [
          id,
          name,
          ['mps', 'mpo'].includes(id) ? 'mps' : shapes[id] ? id : 'layers',
          () => {
            const op = { op: 'template', template: id };
            if (insertAt) Object.assign(op, place());
            apply([op], { fit: true });
          },
        ]),
      );
      const customs = (board.notations || []).map((n) => [
        n.id,
        n.label,
        'network',
        (kind) => apply([{ op: 'add', kind, label: n.label, ...place() }], { selectNew: true }),
      ]);
      choices('Notation', [...customs, ['new', 'Define notation', 'plus', defineNotation]]);
    });
  }
  function defineNotation() {
    modal('Define notation', (body) =>
      submitForm(
        body,
        'Create notation',
        (form) => {
          const label = field(form, 'Display name', '');
          label.required = true;
          const id = field(form, 'Kind identifier', '');
          id.required = true;
          label.addEventListener('input', () => {
            if (!id.dataset.edited)
              id.value = label.value
                .toLowerCase()
                .trim()
                .replace(/[^a-z0-9]+/g, '-');
          });
          id.addEventListener('input', () => (id.dataset.edited = 1));
          return {
            label,
            id,
            shape: field(form, 'Shape', 'rect', 'select', [
              ['rect', 'Rectangle'],
              ['ellipse', 'Ellipse'],
              ['triangle', 'Triangle'],
              ['diamond', 'Diamond'],
            ]),
          };
        },
        ({ label, id, shape }) => {
          if (!label.value.trim() || !id.value.trim()) return;
          close();
          apply(
            [
              {
                op: 'defineNotation',
                notation: { id: id.value.trim(), label: label.value.trim(), shape: shape.value },
              },
              { op: 'add', kind: id.value.trim(), label: label.value.trim(), ...place() },
            ],
            { selectNew: true },
          );
        },
      ),
    );
  }
  function axisDetails(n, a) {
    const dim = board.indices.find((i) => i.id === a.index)?.dim;
    const peers = board.nodes.filter((o) => o.axes?.some((t) => t.id !== a.id && t.index === a.index));
    return {
      label: a.side + ' ' + (n.axes.indexOf(a) + 1),
      info: (peers.length ? peers.map((o) => o.label).join(', ') : 'open') + ' · ' + dim,
      open: !peers.length && board.output.includes(a.index),
    };
  }
  function axisDialog(n, mode) {
    modal(mode === 'split' ? 'Split tensor' : 'Fuse open axes', (body) => {
      submitForm(
        body,
        mode === 'split' ? 'Split tensor' : 'Fuse axes',
        (form) => {
          const method =
            mode === 'split'
              ? field(form, 'Factorization', 'svd', 'select', [
                  ['svd', 'SVD'],
                  ['qr', 'QR'],
                ])
              : null;
          form.append(
            html(
              'p',
              'panel-hint',
              mode === 'split'
                ? 'Select the axes for the left factor. The other axes go to the right factor.'
                : 'Select at least two open axes.',
            ),
          );
          const inputs = [];
          for (const a of n.axes) {
            const v = axisDetails(n, a);
            if (mode === 'fuse' && !v.open) continue;
            const label = html('label', 'check-row'),
              cb = html('input');
            cb.type = 'checkbox';
            cb.value = a.id;
            inputs.push(cb);
            label.append(cb, document.createTextNode(v.label + ' · ' + v.info));
            form.append(label);
          }
          return { method, inputs };
        },
        ({ method, inputs }) => {
          const ids = inputs.filter((i) => i.checked).map((i) => i.value);
          if (
            (mode === 'split' && (ids.length === 0 || ids.length === n.axes.length)) ||
            (mode === 'fuse' && ids.length < 2)
          ) {
            const target = inputs[0];
            if (target) {
              target.setCustomValidity(
                'Choose ' + (mode === 'split' ? 'some, but not all, axes.' : 'at least two axes.'),
              );
              target.reportValidity();
              target.setCustomValidity('');
            }
            return;
          }
          close();
          apply(
            [
              mode === 'split'
                ? { op: 'split', id: n.id, left: ids, method: method.value }
                : { op: 'fuse', id: n.id, axes: ids },
            ],
            { selectNew: mode === 'split', fit: mode === 'split' },
          );
        },
      );
    });
  }
  function addLeg(n) {
    modal('Add open index', (body) =>
      submitForm(
        body,
        'Add index',
        (f) => {
          const side = field(
            f,
            'Side',
            'bottom',
            'select',
            ['top', 'right', 'bottom', 'left'].map((s) => [s, s[0].toUpperCase() + s.slice(1)]),
          );
          const dim = field(f, 'Dimension', '2');
          dim.required = true;
          return { side, dim };
        },
        ({ side, dim }) => {
          const value = dim.value.trim();
          if (!value) return;
          close();
          apply([
            { op: 'leg', id: n.id, side: side.value, dim: /^[0-9]+$/.test(value) ? Number(value) : value },
          ]);
        },
      ),
    );
  }
  function details(n) {
    submitForm(
      inspector,
      'Apply changes',
      (f) => {
        const fields = { label: field(f, 'Label', n.label) };
        if (n.kind === 'note' || n.kind === 'equation')
          fields.text = field(f, n.kind === 'note' ? 'Text' : 'LaTeX', n.text, 'textarea');
        if (n.kind === 'code') {
          fields.path = field(f, 'Workspace path', n.path);
          fields.symbol = field(f, 'Symbol', n.symbol || '');
        }
        if (n.kind === 'plot') {
          fields.xLabel = field(f, 'Horizontal axis', n.xLabel || '');
          fields.yLabel = field(f, 'Vertical axis', n.yLabel || '');
        }
        for (const [a, b] of [
          ['w', 'h'],
          ['x', 'y'],
        ]) {
          const row = html('div', 'row');
          f.append(row);
          for (const k of [a, b]) {
            const label = { w: 'Width (cells)', h: 'Height (cells)', x: 'X (cells)', y: 'Y (cells)' }[k];
            fields[k] = field(row, label, n[k], 'number');
            fields[k].step = '1';
            fields[k].required = true;
            if (k === 'w' || k === 'h') fields[k].min = '1';
          }
        }
        return fields;
      },
      (fields) => {
        const changes = {};
        for (const [k, v] of Object.entries(fields)) {
          const value = v.type === 'number' ? v.valueAsNumber : v.value;
          if (value !== n[k]) changes[k] = value;
        }
        if (Object.keys(changes).length) apply([{ op: 'update', id: n.id, changes }]);
        else notice('Properties are up to date.');
      },
    );
  }
  function properties() {
    inspector.replaceChildren();
    const nodes = board?.nodes.filter((n) => selection.has(n.id)) || [];
    inspector.hidden = nodes.length === 0 || invalid;
    if (inspector.hidden) return;
    const n = nodes[0],
      single = nodes.length === 1;
    const head = html('div', 'sectionhead');
    head.append(
      html(
        'h2',
        '',
        single
          ? board.notations.find((t) => t.id === n.kind)?.label || n.kind[0].toUpperCase() + n.kind.slice(1)
          : nodes.length + ' selected',
      ),
    );
    const dismiss = button(
      '×',
      () => {
        selected([]);
        canvas.focus();
      },
      'square',
      'Deselect',
    );
    dismiss.setAttribute('aria-label', 'Deselect');
    head.append(dismiss);
    inspector.append(head);
    if (single) {
      details(n);
      if (n.kind === 'code')
        inspector.append(button('Open code', () => post('openCode', { id: n.id }), 'field-apply'));
      if (n.axes) {
        const axes = group(inspector, 'Indices · ' + n.axes.length);
        if (n.axes.length)
          axes.append(
            html(
              'p',
              'panel-hint',
              firstPort ? 'Choose another open index.' : 'Select an open index to connect it.',
            ),
          );
        for (const a of n.axes) {
          const { label, info, open } = axisDetails(n, a);
          const row = button(
            label,
            () => {
              if (open) {
                connectPort(a.id);
                return;
              }
              modal('Connected index', (b) => {
                b.append(
                  html('p', 'panel-hint', info),
                  button(
                    'Disconnect this axis',
                    () => {
                      close();
                      apply([{ op: 'disconnect', axis: a.id }]);
                    },
                    'field-apply',
                  ),
                );
              });
            },
            'axis-row',
          );
          row.append(html('small', '', info));
          row.setAttribute('aria-pressed', String(firstPort === a.id));
          axes.append(row);
          if (a.factors)
            axes.append(
              button('Unfuse ' + label, () => apply([{ op: 'unfuse', id: n.id, axis: a.id }]), 'field-apply'),
            );
        }
        axes.append(button('Add index', () => addLeg(n), 'field-apply'));
        if (n.axes.length >= 2) {
          const s = group(inspector, 'Transform'),
            actions = html('div', 'actions');
          s.append(actions);
          actions.append(button('Split', () => axisDialog(n, 'split')));
          if (n.axes.filter((a) => axisDetails(n, a).open).length >= 2)
            actions.append(button('Fuse', () => axisDialog(n, 'fuse')));
          if (new Set(n.axes.map((a) => a.index)).size < n.axes.length)
            actions.append(
              button('Trace', () => apply([{ op: 'contract', ids: [n.id] }], { selectNew: true })),
            );
        }
      }
    }
    const groupEl = group(inspector, 'Selection'),
      actions = html('div', 'actions');
    groupEl.append(actions);
    if (!single && nodes.every((n) => n.axes))
      actions.append(
        button('Contract', () => apply([{ op: 'contract', ids: [...selection] }], { selectNew: true })),
      );
    actions.append(
      button('Duplicate', () =>
        apply([{ op: 'clone', ids: [...selection] }], { selectNew: true, fit: true }),
      ),
      button('Delete', () => apply([{ op: 'delete', ids: [...selection] }]), 'danger'),
    );
  }
  function setTool(value) {
    tool = value;
    canvas.classList.toggle('hand', tool === 'hand' || space);
    for (const id of ['select', 'hand']) $(id).setAttribute('aria-pressed', String(tool === id));
  }
  function focusNode(id) {
    [...world.querySelectorAll('[data-node]')]
      .find((e) => e.dataset.node === id)
      ?.focus({ preventScroll: true });
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (!board || invalid || drag || e.button === 2) return;
    const id = e.target.closest('[data-node]')?.dataset.node,
      port = e.target.closest('[data-port]')?.dataset.port;
    if (tool === 'hand' || space || e.button === 1) {
      drag = { mode: 'pan', camera: { ...camera } };
    } else if (port) {
      connectPort(port);
      return;
    } else if (id) {
      const resizing = !!e.target.closest('[data-resize]');
      const ids = selection.has(id) ? new Set(selection) : new Set([id]);
      drag = { mode: resizing ? 'resize' : 'move', id, ids, extend: e.shiftKey || e.ctrlKey || e.metaKey };
    } else {
      selected([]);
      canvas.focus();
      return;
    }
    Object.assign(drag, {
      clientX: e.clientX,
      clientY: e.clientY,
      dx: 0,
      dy: 0,
      moved: false,
      pointer: e.pointerId,
    });
    canvas.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointer) return;
    const dx = e.clientX - drag.clientX,
      dy = e.clientY - drag.clientY;
    if (!drag.moved && Math.hypot(dx, dy) < 4) return;
    drag.moved = true;
    canvas.classList.add('dragging');
    if (drag.mode === 'pan') {
      camera.x = drag.camera.x + dx;
      camera.y = drag.camera.y + dy;
      cameraView();
      return;
    }
    drag.dx = Math.round(dx / (camera.z * board.grid));
    drag.dy = Math.round(dy / (camera.z * board.grid));
    draw();
  });
  function finishDrag(e, cancel = false) {
    if (!drag || e.pointerId !== drag.pointer) return;
    const d = drag;
    drag = null;
    canvas.classList.remove('dragging');
    if (d.mode === 'pan') return;
    if (cancel) {
      draw();
      return;
    }
    if (d.moved) {
      const ops = board.nodes
        .filter((n) => d.ids.has(n.id))
        .map((n) =>
          d.mode === 'resize'
            ? { op: 'update', id: n.id, changes: { w: Math.max(1, n.w + d.dx), h: Math.max(1, n.h + d.dy) } }
            : { op: 'move', id: n.id, x: n.x + d.dx, y: n.y + d.dy },
        );
      if (d.dx || d.dy) apply(ops);
      selected(d.ids);
    } else {
      const next = d.extend ? new Set(selection) : new Set();
      if (d.extend && next.has(d.id)) next.delete(d.id);
      else next.add(d.id);
      selected(next);
    }
    focusNode(d.id);
  }
  canvas.addEventListener('pointerup', (e) => finishDrag(e));
  canvas.addEventListener('pointercancel', (e) => finishDrag(e, true));
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (!board) return;
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const r = canvas.getBoundingClientRect();
        zoom(camera.z * Math.exp(-e.deltaY * 0.003), e.clientX - r.left, e.clientY - r.top);
      } else {
        camera.x -= e.shiftKey ? e.deltaY : e.deltaX;
        camera.y -= e.shiftKey ? 0 : e.deltaY;
        cameraView();
      }
    },
    { passive: false },
  );
  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (!board || invalid) return;
    const p = cell(e);
    insertAt = { x: Math.round(p.x), y: Math.round(p.y) };
    insertMenu();
  });
  function gridMenu() {
    modal('Snap grid', (body) =>
      submitForm(
        body,
        'Apply grid size',
        (f) => {
          const size = field(f, 'Cell size (pixels)', board.grid, 'number');
          size.min = 8;
          size.max = 128;
          size.step = 1;
          size.required = true;
          f.append(
            html('p', 'panel-hint', 'Position and size use whole cells, so all four edges stay aligned.'),
          );
          return { size };
        },
        ({ size }) => {
          close();
          apply([{ op: 'grid', size: size.valueAsNumber }], { fit: true });
        },
      ),
    );
  }
  function boardActions() {
    modal('Board actions', (body) => {
      const list = html('div', 'action-list');
      body.append(list);
      list.append(
        button('Open board JSON', () => {
          close();
          post('editJson');
        }),
      );
      if (!board || invalid) return;
      list.append(
        button('Export SVG', () => {
          close();
          post('exportSvg');
        }),
        button('Operation sequences', () => sequences()),
      );
    });
  }
  function sequences() {
    modal('Operation sequences', (body) => {
      for (const seq of board.sequences || []) {
        const section = group(body, seq.label),
          frame = seq.frames[seq.position];
        section.append(
          html(
            'p',
            'panel-hint',
            'Step ' + (seq.position + 1) + ' of ' + seq.frames.length + ' · ' + frame.label,
          ),
        );
        const actions = html('div', 'actions');
        section.append(actions);
        for (const [label, delta] of [
          ['Previous', -1],
          ['Next', 1],
        ]) {
          const step = seq.position + delta;
          const b = button(label, () => {
            close();
            apply([{ op: 'seekSequence', id: seq.id, step }], { fit: true });
          });
          b.disabled = step < 0 || step >= seq.frames.length;
          actions.append(b);
        }
        const capture = button('Capture step', () =>
          modal('Capture step', (panel) =>
            submitForm(
              panel,
              'Capture current board',
              (f) => {
                const label = field(f, 'Step name', 'Step ' + (seq.frames.length + 1));
                label.required = true;
                return { label };
              },
              ({ label }) => {
                close();
                apply([{ op: 'appendStep', id: seq.id, label: label.value.trim() }]);
              },
            ),
          ),
        );
        capture.disabled = seq.position !== seq.frames.length - 1;
        actions.append(capture);
      }
      body.append(
        html(
          'p',
          'panel-hint',
          'Start a sequence with the current board, then capture each change you want to revisit.',
        ),
      );
      submitForm(
        body,
        'Start sequence',
        (f) => {
          const label = field(f, 'Sequence name', '');
          label.required = true;
          return { label };
        },
        ({ label }) => {
          close();
          apply([{ op: 'createSequence', label: label.value.trim() }]);
        },
      );
    });
  }
  const bindings = {
    repair: () => post('editJson'),
    insert: () => {
      insertAt = null;
      insertMenu();
    },
    first: insertMenu,
    select: () => setTool('select'),
    hand: () => setTool('hand'),
    undo: () => post('undo'),
    redo: () => post('redo'),
    source: boardActions,
    out: () => zoom(camera.z / 1.25),
    in: () => zoom(camera.z * 1.25),
    fit,
    zoom: () => zoom(1),
    grid: gridMenu,
    close,
    help: () =>
      modal('Keyboard shortcuts', (body) => {
        const list = html('div', 'shortcuts');
        body.append(list);
        for (const [label, key] of [
          ['Insert an object', 'I'],
          ['Select / pan tool', 'V / H'],
          ['Pan temporarily', 'Hold Space + drag'],
          ['Fit board', 'F'],
          ['Select focused object', 'Enter'],
          ['Extend selection', 'Shift + click / Enter'],
          ['Move selection', 'Arrow keys'],
          ['Move five cells', 'Shift + arrows'],
          ['Deselect / cancel', 'Esc'],
          ['Delete selection', 'Delete'],
          ['Zoom', 'Ctrl + scroll'],
        ])
          list.append(html('span', '', label), html('kbd', '', key));
      }),
  };
  for (const [id, fn] of Object.entries(bindings)) $(id).addEventListener('click', fn);
  $('popup').addEventListener('click', (e) => {
    if (e.target === $('popup')) {
      const r = e.target.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) close();
    }
  });
  window.addEventListener('keydown', (e) => {
    if (!board || invalid || $('popup').open || e.target.closest?.('input,textarea,select') || e.altKey)
      return;
    const key = e.key.toLowerCase(),
      mod = e.ctrlKey || e.metaKey;
    if (mod && key === 'z') {
      e.preventDefault();
      post(e.shiftKey ? 'redo' : 'undo');
      return;
    }
    if (mod && key === 'a' && canvas.contains(e.target)) {
      e.preventDefault();
      selected(board.nodes.map((n) => n.id));
      return;
    }
    if (mod) return;
    if (key === 'escape') {
      if (firstPort) {
        firstPort = null;
        notice('Connection canceled.');
        draw();
        properties();
      } else selected([]);
      canvas.focus();
      return;
    }
    if (e.target.closest?.('button') && (key === 'enter' || key === ' ')) return;
    if (key === ' ') {
      e.preventDefault();
      space = true;
      setTool(tool);
      return;
    }
    if (key === 'i') {
      e.preventDefault();
      insertAt = null;
      insertMenu();
      return;
    }
    if (key === 'v' || key === 'h') {
      setTool(key === 'v' ? 'select' : 'hand');
      return;
    }
    if (key === 'f') {
      fit();
      return;
    }
    if (key === 'enter') {
      const id = e.target.closest?.('[data-node]')?.dataset.node;
      if (id) {
        e.preventDefault();
        const ids = e.shiftKey ? new Set(selection) : new Set();
        if (ids.has(id)) ids.delete(id);
        else ids.add(id);
        selected(ids);
        focusNode(id);
      }
      return;
    }
    if (!selection.size) return;
    if (key === 'delete' || key === 'backspace') {
      e.preventDefault();
      apply([{ op: 'delete', ids: [...selection] }]);
      return;
    }
    const d = { arrowup: [0, -1], arrowdown: [0, 1], arrowleft: [-1, 0], arrowright: [1, 0] }[key];
    if (d && canvas.contains(e.target)) {
      e.preventDefault();
      const step = e.shiftKey ? 5 : 1;
      apply(
        board.nodes
          .filter((n) => selection.has(n.id))
          .map((n) => ({ op: 'move', id: n.id, x: n.x + d[0] * step, y: n.y + d[1] * step })),
      );
    }
  });
  window.addEventListener('keyup', (e) => {
    if (e.key === ' ') {
      space = false;
      setTool(tool);
    }
  });
  window.addEventListener('blur', () => {
    space = false;
    setTool(tool);
  });
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (m.type === 'state') {
      const oldSelection = [...selection].join(),
        active = document.activeElement;
      const drafts = [...inspector.querySelectorAll('input,textarea,select')]
        .filter((f) => f.value !== f.dataset.initial)
        .map((f) => ({
          label: f.getAttribute('aria-label'),
          value: f.value,
          previous: f.dataset.initial,
          focused: f === active,
          start: f.selectionStart,
          end: f.selectionEnd,
        }));
      const first = !board,
        changed = m.revision !== revision;
      pending = false;
      invalid = false;
      drag = null;
      $('invalid').hidden = true;
      board = m.board;
      revision = m.revision;
      $('filename').textContent = m.filename || 'Scientific board';
      selection = new Set(
        board.nodes
          .filter((n) => (editSelectionAfter ? !editSelectionAfter.has(n.id) : selection.has(n.id)))
          .map((n) => n.id),
      );
      if (editSelectionAfter) {
        editSelectionAfter = undefined;
        post('selection', { ids: [...selection] });
      }
      if (changed && firstPort && !board.nodes.some((n) => n.axes?.some((a) => a.id === firstPort)))
        firstPort = null;
      properties();
      draw();
      if (autoFitAfter || (first && !prior.camera)) fit();
      autoFitAfter = false;
      if (changed && lastNotice) notice('');
      if (drafts.length && oldSelection === [...selection].join()) {
        for (const input of inspector.querySelectorAll('input,textarea,select')) {
          const draft = drafts.find((d) => d.label === input.getAttribute('aria-label'));
          if (!draft || input.value === draft.value) continue;
          if (input.value !== draft.previous)
            notice(
              draft.label + ' changed on the board. Your draft is preserved. Review before applying.',
              true,
            );
          input.value = draft.value;
          if (draft.focused) {
            input.focus();
            if (draft.start !== null) input.setSelectionRange(draft.start, draft.end);
          }
        }
      }
      if (firstPort) notice('Choose a second open index to connect.');
      for (const id of ['insert', 'grid', 'select', 'hand']) $(id).disabled = false;
    } else if (m.type === 'error') {
      pending = false;
      editSelectionAfter = undefined;
      autoFitAfter = false;
      notice(m.message, true);
      if (m.invalid) {
        invalid = true;
        $('invalid').hidden = false;
        $('invalidReason').textContent = m.message;
        world.replaceChildren();
        inspector.hidden = true;
        $('empty').hidden = true;
        $('count').textContent = 'Invalid board';
        for (const id of ['insert', 'grid', 'select', 'hand']) $(id).disabled = true;
      }
    } else if (m.type === 'notice') notice(m.message);
  });
  setTool('select');
  post('ready');
})();
