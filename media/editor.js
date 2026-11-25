(() => {
  'use strict';
  const api = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const ns = 'http://www.w3.org/2000/svg';
  const world = $('world'),
    canvas = $('canvas'),
    inspector = $('inspector');
  const prior = api.getState() || {};
  let dimensionsVisible = prior.dimensionsVisible !== false;
  function displayDimensions() {
    canvas.classList.toggle('hide-dimensions', !dimensionsVisible);
    $('dimensions').setAttribute('aria-pressed', String(dimensionsVisible));
  }
  displayDimensions();
  const noteCache = new Map();
  const drafts = new Map();
  let propertyTimer, propertyBatch, afterProperties = [];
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
  const icons = window.AxonquillIcons;
  const notation = window.AxonquillNotation;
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
    const image = svg('svg', {viewBox:'0 0 24 24', class:'icon', 'aria-hidden':'true',
      fill:'none', stroke:'currentColor', 'stroke-width':1.75, 'stroke-linecap':'round', 'stroke-linejoin':'round'});
    for (const [tag, attrs] of icons[key] || icons.network) svg(tag, attrs, image);
    return image;
  }
  document.querySelectorAll('[data-icon]').forEach((e) => e.append(icon(e.dataset.icon)));
  function post(type, extra = {}) {
    api.postMessage({ type, ...extra });
  }
  function saveView() {
    api.setState({ camera, ids: [...selection], dimensionsVisible });
  }
  function notice(msg, error = false) {
    lastNotice = msg;
    $('notice').textContent = msg;
    $('notice').classList.toggle('error', error);
    $('notice').title = msg;
  }
  function apply(operations, opts = {}) {
    if (!board || invalid) return;
    if (flushProperties() || propertyBatch) {
      afterProperties.push(() => apply(operations, opts));
      return;
    }
    if (pending) return;
    pending = true;
    editSelectionAfter = opts.selectNew ? new Set(board.nodes.map((n) => n.id)) : undefined;
    autoFitAfter = !!opts.fit;
    post('apply', { revision, operations });
  }
  function selected(ids) {
    flushProperties();
    selection = new Set(ids);
    if (!selection.size) firstPort = null;
    post('selection', { ids: [...selection] });
    saveView();
    draw();
    properties();
    keepSelectionInView();
  }
  function clipboardAction(action) {
    if (pending || flushProperties()) {
      afterProperties.push(() => clipboardAction(action));
      return;
    }
    if (action !== 'paste' && !selection.size) return;
    if (action === 'duplicate') {
      apply([{op:'clone', ids:[...selection]}], {selectNew:true, fit:true});
      return;
    }
    pending = action === 'cut' || action === 'paste';
    post(action, {ids:[...selection],revision});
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
  const sides = ['top','right','bottom','left'];
  function proposals(n) {
    const added = sides.map(side=>({side}));
    return ports({...n,axes:[...n.axes,...added]}).slice(-4);
  }
  function edgeControl(target) {
    const el = target?.closest?.('[data-add-side],[data-port]');
    if (!el) return;
    return {node:el.dataset.owner,side:el.dataset.side,axis:el.dataset.port,
      x:Number(el.dataset.x),y:Number(el.dataset.y)};
  }
  function endpointSpec({node,side,axis}) {
    return {node,side,...(axis ? {axis} : {})};
  }
  function joinEdges(a,b) {
    firstPort = null;
    apply([{op:'connectEdges',from:endpointSpec(a),to:endpointSpec(b)}]);
  }
  function activateEdge(edge) {
    if (edge.axis) { connectPort(edge.axis); return; }
    const source = [...world.querySelectorAll('[data-port]')].find(el=>el.dataset.port===firstPort);
    if (source) joinEdges(edgeControl(source),edge);
    else apply([{op:'leg',id:edge.node,side:edge.side,dim:2}]);
  }
  function dropEdge(e) {
    const hit = document.elementFromPoint(e.clientX,e.clientY);
    const handle = edgeControl(hit);
    if (handle) return handle;
    const id = hit?.closest('[data-node]')?.dataset.node;
    const n = board.nodes.find(n=>n.id===id);
    if (!n?.axes) return;
    const point = cell(e);
    const distance = p=>Math.hypot(p.x-point.x*board.grid,p.y-point.y*board.grid);
    const [p] = proposals(n).sort((a,b)=>distance(a)-distance(b));
    return {node:id,side:p.a.side,x:p.x,y:p.y};
  }
  function previewEdge(e) {
    world.querySelector('.edge-preview')?.remove();
    world.querySelector('.edge-target')?.classList.remove('edge-target');
    const from = drag.edge, target = dropEdge(e), point = cell(e);
    const tip = target || {x:point.x*board.grid,y:point.y*board.grid};
    const preview = svg('g',{class:'edge-preview','pointer-events':'none'},world);
    svg('line',{x1:from.x,y1:from.y,x2:tip.x,y2:tip.y},preview);
    if (target) {
      [...world.querySelectorAll('[data-node]')].find(el=>el.dataset.node===target.node)?.classList.add('edge-target');
      svg('circle',{cx:target.x,cy:target.y,r:6},preview);
      function availableDimensions(edge) {
        const n=board.nodes.find(n=>n.id===edge.node);
        return n.axes.filter(a=>a.side===edge.side && (!edge.axis || edge.axis===a.id) && axisDetails(n,a).open)
          .map(a=>board.indices.find(i=>i.id===a.index).dim);
      }
      const a=availableDimensions(from), b=availableDimensions(target);
      if (a.length && b.length && !a.some(dim=>b.includes(dim))) {
        preview.classList.add('incompatible');
        svg('text',{x:tip.x,y:tip.y-10,'text-anchor':'middle'},preview).textContent='Dimensions differ';
      }
    }
  }
  let dimensionEdit;
  function editDimension(el, anchor) {
    const id = el.dataset.dimension, entry = board.indices.find(i=>i.id===id);
    if (!entry || dimensionEdit?.id===id) return;
    dimensionEdit?.finish(true);
    const input = html('input','dimension-input');
    input.setAttribute('aria-label','Index dimension');
    input.value = String(entry.dim);
    const bounds = anchor || el.getBoundingClientRect();
    document.body.append(input);
    input.style.left = Math.max(4,Math.min(innerWidth-input.offsetWidth-4,bounds.left))+'px';
    input.style.top = Math.max(4,Math.min(innerHeight-input.offsetHeight-4,bounds.top-5))+'px';
    let done = false;
    function finish(commit, restoreFocus=false) {
      if (done) return;
      const value = input.value.trim();
      const dim = Number.isNaN(Number(value)) ? value : Number(value);
      if (commit && (!value || (typeof dim==='number' && (!Number.isSafeInteger(dim)||dim<=0)))) {
        input.setCustomValidity('Use a positive integer or a symbolic dimension.');
        if (document.activeElement===input) {input.reportValidity(); return;}
        notice(input.validationMessage,true);
        commit = false;
      }
      done = true; dimensionEdit = undefined; input.remove();
      if (commit && dim!==entry.dim) apply([{op:'setDimension',index:id,dim,expected:entry.dim}]);
      if (restoreFocus) el.focus({preventScroll:true});
    }
    dimensionEdit = {id,initial:entry.dim,finish};
    input.addEventListener('input',()=>input.setCustomValidity(''));
    input.addEventListener('blur',()=>finish(true));
    input.addEventListener('keydown',e=>{
      if (e.isComposing) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='s') {
        e.preventDefault(); e.stopPropagation(); finish(true);
        if (done) documentAction('save');
        return;
      }
      if (e.key==='Enter' || e.key==='Escape') {
        e.preventDefault(); e.stopPropagation(); finish(e.key==='Enter',true);
      }
    });
    input.focus(); input.select();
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
  function appearance(n) {
    return notation.appearance(n, board.notations.find(t => t.id === n.kind), board.tensorShape);
  }
  function shape(n) { return appearance(n).shape; }
  function colors(element, style) {
    for (const [theme, pair] of [['light', style.light], ['dark', style.dark]]) {
      element.style.setProperty('--fill-' + theme, pair[0]);
      element.style.setProperty('--stroke-' + theme, pair[1]);
    }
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
      const t = svg('text', { x: x + w / 2, y: y + h / 2 - (shape(n) === 'wire' ? 9 : 0), class: 'node-label' }, g);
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
    if (n.kind === 'equation' || n.kind === 'note') {
      v.classList.add('note-body');
      let cached = noteCache.get(n.id);
      if (cached?.kind !== n.kind || cached.text !== n.text) {
        cached = {kind:n.kind, text:n.text, html:window.AxonquillNotes.render(n.kind, n.text)};
        noteCache.set(n.id,cached);
      }
      v.innerHTML = cached.html;
    } else if (n.kind === 'plot') {
      v.textContent = n.yLabel || 'Y';
      v.classList.add('chart-title');
      chart(content, n);
    } else v.textContent = n.kind === 'code' ? [n.path, n.symbol].filter(Boolean).join(' · ') : n.text;
  }
  function draw() {
    if (!board) return;
    const focused = document.activeElement?.closest?.('[data-node]')?.dataset.node;
    world.replaceChildren();
    const all = board.nodes.map((original) => {
      const n = previewProperties(original);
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
    const dimensions = new Map(board.indices.map(index=>[index.id,index.dim]));
    for (const n of all)
      for (const p of ports(n)) {
        if (!byIndex.has(p.a.index)) byIndex.set(p.a.index, []);
        byIndex.get(p.a.index).push(p);
      }
    for (const [id, pts] of byIndex) {
      const wire = svg('g', { 'data-index': id }, wires);
      const route = window.AxonquillGeometry.routeIndex(pts, g, board.output.includes(id));
      for (const d of route.paths) svg('path', { class: 'bond', d }, wire);
      if (route.junction) svg('circle', { cx:route.junction.x, cy:route.junction.y, r:3.5, class:'junction' }, wire);
      for (const path of wire.querySelectorAll('path'))
        svg('path', { class: 'bond-hit', d: path.getAttribute('d') }, wire);
      const dim = dimensions.get(id), pos = route.label;
      const formatted = window.AxonquillGeometry.dimensionText(id,dim,route.openEnd);
      const text = formatted.length>22 ? formatted.slice(0,20)+'…' : formatted;
      const label = svg('g',{class:'dimension-label','data-dimension':id,'data-index':id,
        role:'button',tabindex:0,'aria-label':'Edit dimension of '+id+', '+dim},pins);
      const width = Math.max(16,text.length*6.6+6);
      svg('rect',{x:pos.x-(pos.anchor==='middle'?width/2:3),y:pos.y-12,width,height:14},label);
      svg('text',{x:pos.x,y:pos.y,'text-anchor':pos.anchor},label).textContent=text;
      svg('title',{},label).textContent='Edit dimension · '+dim;
      if (route.openEnd && board.output.includes(id)) {
        const p=pts[0], {x,y}=route.openEnd;
        svg('circle',{cx:x,cy:y,r:3,class:p.a.id===firstPort?'active-pin':'pin'},pins);
        const hit=svg('circle',{cx:x,cy:y,r:7,class:'axis-hit','data-port':p.a.id,'data-owner':p.n.id,
          'data-side':p.a.side,'data-x':x,'data-y':y,'data-index':id,tabindex:0,role:'button',
          'aria-label':'Connect '+p.n.label+' '+p.a.side+' index'},pins);
        svg('title',{},hit).textContent='Drag to a tensor edge or choose two open legs';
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
          'aria-haspopup': 'menu',
          class: ['object', chosen ? 'selected' : '', n.axes ? '' : 'non-tensor'].join(' '),
        },
        objects,
      );
      if (n.axes) colors(node, appearance(n));
      svg('title', {}, node).textContent = n.axes ? n.label + ' · ' + appearance(n).label : n.label;
      svg('rect', { x: x - 4, y: y - 4, width: w + 8, height: h + 8, rx: 7, class: 'outline' }, node);
      nodeBody(n, node, x, y, w, h);
      nodeContent(n, node, x, y, w, h);
      if (n.axes) {
        const handles = svg('g',{class:'edge-handles'},node);
        for (const p of proposals(n)) {
          const side=p.a.side, x=p.x, y=p.y;
          const h=svg('g',{'data-add-side':side,'data-owner':n.id,'data-side':side,'data-x':x,'data-y':y,
            transform:'translate('+x+' '+y+')',tabindex:0,role:'button','aria-label':'Add '+side+' index to '+n.label},handles);
          svg('circle',{r:9,class:'edge-touch'},h);
          svg('circle',{r:5.5,class:'edge-dot'},h);
          const plus=icon('plus');
          for (const [key,value] of Object.entries({x:-4,y:-4,width:8,height:8,class:'edge-plus'}))
            plus.setAttribute(key,value);
          h.append(plus);
          svg('title',{},h).textContent='Add '+side+' index · drag to connect';
        }
      }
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
      const search = html('input', 'insert-search');
      search.type = 'search';
      search.placeholder = 'Find a component, template or note';
      search.setAttribute('aria-label', 'Find an item to insert');
      body.append(search);
      const groups = [];
      function choices(title, entries) {
        const heading = html('h3', 'group-title', title);
        body.append(heading);
        const list = html('div', 'insert-grid');
        groups.push({heading,list});
        body.append(list);
        for (const [id, label, ico, fn, style] of entries) {
          const b = button(label, () => {
            close();
            fn(id);
          });
          const glyph = icon(ico);
          b.dataset.search = (title + ' ' + id + ' ' + label).toLowerCase();
          if (style) {colors(glyph, style); glyph.classList.add('notation-icon');}
          b.prepend(glyph);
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
          ['mps', 'mpo'].includes(id) ? 'mps' : icons[id] ? id : 'layers',
          () => {
            const op = { op: 'template', template: id };
            if (insertAt) Object.assign(op, place());
            apply([op], { fit: true });
          },
        ]),
      );
      choices('Tensor components', Object.entries(notation.primitives).map(([id, primitive]) => {
        const style = notation.appearance({notation:primitive.role,axes:[]},undefined,board.tensorShape);
        return [id, primitive.label, style.shape, () =>
          apply([{op:'primitive', name:id, ...place()}], {selectNew:true}), style];
      }));
      const customs = (board.notations || []).map((n) => [
        n.id,
        n.label,
        'network',
        (kind) => apply([{ op: 'add', kind, label: n.label, ...place() }], { selectNew: true }),
      ]);
      choices('Notation', [...customs, ['new', 'Define notation', 'plus', defineNotation]]);
      const noMatches = html('p','panel-hint','No matching components.');
      noMatches.hidden = true;
      body.append(noMatches);
      search.addEventListener('input', () => {
        const query = search.value.trim().toLowerCase().split(/\s+/);
        let any = false;
        for (const {heading,list} of groups) {
          const items = [...list.children];
          for (const item of items) item.hidden = !query.every(word => item.dataset.search.includes(word));
          heading.hidden = list.hidden = items.every(item => item.hidden);
          if (!list.hidden) any = true;
        }
        noMatches.hidden = !any;
      });
      search.addEventListener('keydown', e => {
        const match = body.querySelector('.insert-grid button:not([hidden])');
        if (!match || !['Enter','ArrowDown'].includes(e.key)) return;
        e.preventDefault();
        if (e.key === 'Enter') match.click(); else match.focus();
      });
      requestAnimationFrame(() => search.focus());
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
  function previewProperties(node) {
    const edits = drafts.get(node.id);
    if (!edits) return node;
    const preview = { ...node };
    for (const [key, draft] of edits)
      if (draft.valid && !draft.conflict) preview[key] = draft.value;
    return preview;
  }
  function flushProperties() {
    clearTimeout(propertyTimer);
    if (!board || invalid || pending || propertyBatch) return false;
    const operations = [];
    for (const [id, edits] of drafts) {
      const changes = {};
      for (const [key, draft] of edits) {
        if (draft.valid && !draft.conflict) changes[key] = draft.value;
      }
      if (Object.keys(changes).length) operations.push({op: 'update', id, changes});
    }
    if (!operations.length) return false;
    propertyBatch = operations;
    pending = true;
    post('apply', {revision, operations});
    return true;
  }
  function reconcileProperties(newBoard) {
    let conflict;
    for (const [id, edits] of drafts) {
      const node = newBoard.nodes.find((n) => n.id === id);
      if (!node) { drafts.delete(id); continue; }
      const sent = propertyBatch?.find((op) => op.id === id)?.changes;
      for (const [key, draft] of edits) {
        if (draft.valid && Object.is(node[key], draft.value)) { edits.delete(key); continue; }
        if (sent && Object.hasOwn(sent, key) && Object.is(node[key], sent[key])) {
          draft.base = node[key];
        } else if (!Object.is(node[key], draft.base) || (sent && Object.hasOwn(sent, key))) {
          draft.conflict = true;
          conflict = draft.label + ' changed on the board. Edit your draft to replace it, or press Escape to reload.';
        }
      }
      if (!edits.size) drafts.delete(id);
    }
    propertyBatch = undefined;
    return conflict;
  }
  function documentAction(action) {
    if (pending || flushProperties()) afterProperties.push(() => documentAction(action));
    else post(action);
  }
  function details(n) {
    const f = html('form', 'fields');
    inspector.append(f);
    const fields = { label: field(f, 'Label', n.label) };
    if (n.axes) {
      const definition = board.notations.find((custom) => custom.id === n.kind);
      const options = Object.entries(notation.roles).map(([id, role]) => [id, role.label]);
      fields.notation = field(f, 'Notation', notation.appearance(n, definition).role, 'select', options);
    }
    if (n.kind === 'note' || n.kind === 'equation') {
      fields.text = field(f, n.kind === 'note' ? 'Markdown and LaTeX' : 'LaTeX', n.text, 'textarea');
      if (n.kind === 'note') {
        fields.text.placeholder = 'Use $x$ for inline math or $$x$$ for display math.';
      }
    }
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
        fields[k].min = '-1000000';
        fields[k].max = '1000000';
        fields[k].required = true;
        if (k === 'w' || k === 'h') fields[k].min = '1';
      }
    }
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      flushProperties();
    });
    for (const [key, input] of Object.entries(fields)) {
      input.dataset.key = key;
      const previous = drafts.get(n.id)?.get(key);
      if (previous) {
        input.value = previous.raw;
        input.setAttribute('aria-invalid', String(!previous.valid));
        if (previous.conflict)
          input.setAttribute('aria-description', 'Changed elsewhere. Edit to replace, or press Escape to reload.');
      }
      input.addEventListener('input', (e) => {
        const node = board.nodes.find((node) => node.id === n.id);
        if (!node) return;
        const edits = drafts.get(n.id) || new Map();
        drafts.set(n.id, edits);
        const value = input.type === 'number' ? input.valueAsNumber : input.value;
        const valid = input.validity.valid;
        const sent = propertyBatch?.some((op) => op.id === n.id && Object.hasOwn(op.changes, key));
        if (valid && Object.is(value, node[key]) && !sent) edits.delete(key);
        else edits.set(key, {value, valid, raw:input.value, base:node[key], label:input.getAttribute('aria-label')});
        if (!edits.size) drafts.delete(n.id);
        input.removeAttribute('aria-description');
        input.setAttribute('aria-invalid', String(!valid));
        draw();
        clearTimeout(propertyTimer);
        if (!e.isComposing) propertyTimer = setTimeout(flushProperties, input.tagName === 'SELECT' ? 0 : 450);
      });
      input.addEventListener('blur', () => {
        if (input.isConnected) flushProperties();
      });
      input.addEventListener('compositionend', () => {
        clearTimeout(propertyTimer);
        propertyTimer = setTimeout(flushProperties, 450);
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.isComposing && (input.tagName !== 'TEXTAREA' || e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          if (input.reportValidity()) flushProperties();
        }
        if (e.key === 'Escape' && drafts.get(n.id)?.has(key)) {
          const edits = drafts.get(n.id);
          edits.delete(key);
          if (!edits.size) drafts.delete(n.id);
          input.value = input.dataset.initial;
          input.setAttribute('aria-invalid', 'false');
          notice('');
          draw();
        }
      });
    }
  }
  function transformActions(n) {
    if (!n.axes || n.axes.length < 2) return [];
    const actions = [['Split', () => axisDialog(n, 'split')]];
    if (n.axes.filter((a) => axisDetails(n, a).open).length >= 2)
      actions.push(['Fuse', () => axisDialog(n, 'fuse')]);
    if (new Set(n.axes.map((a) => a.index)).size < n.axes.length)
      actions.push(['Trace', () => apply([{ op: 'contract', ids: [n.id] }], { selectNew: true })]);
    return actions;
  }
  function selectionActions(nodes) {
    const ids = nodes.map((n) => n.id);
    const actions = [];
    if (nodes.length > 1 && nodes.every((n) => n.axes))
      actions.push(['Contract', () => apply([{ op: 'contract', ids }], { selectNew: true })]);
    actions.push(
      ['Duplicate', () => apply([{ op: 'clone', ids }], { selectNew: true, fit: true })],
      ['Delete', () => apply([{ op: 'delete', ids }]), 'danger'],
    );
    return actions;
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
        const transforms = transformActions(n);
        if (transforms.length) {
          const s = group(inspector, 'Transform'),
            actions = html('div', 'actions');
          s.append(actions);
          actions.append(...transforms.map((action) => button(...action)));
        }
      }
    }
    const groupEl = group(inspector, 'Selection'),
      actions = html('div', 'actions');
    groupEl.append(actions);
    actions.append(...selectionActions(nodes).map((action) => button(...action)));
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
  function previewMarquee(e) {
    const end = cell(e);
    const left = Math.min(drag.start.x, end.x), right = Math.max(drag.start.x, end.x);
    const top = Math.min(drag.start.y, end.y), bottom = Math.max(drag.start.y, end.y);
    const ids = new Set(drag.base);
    for (const n of board.nodes) {
      if (n.x <= right && n.x + n.w >= left && n.y <= bottom && n.y + n.h >= top)
        ids.add(n.id);
    }
    for (const item of world.querySelectorAll('[data-node]'))
      item.classList.toggle('selected', ids.has(item.dataset.node));
    const rect = $('marquee'), bounds = canvas.getBoundingClientRect();
    rect.setAttribute('x', Math.min(drag.clientX, e.clientX) - bounds.left);
    rect.setAttribute('y', Math.min(drag.clientY, e.clientY) - bounds.top);
    rect.setAttribute('width', Math.abs(e.clientX - drag.clientX));
    rect.setAttribute('height', Math.abs(e.clientY - drag.clientY));
    rect.removeAttribute('hidden');
    canvas.classList.add('selecting');
    return ids;
  }
  function clearDragVisuals() {
    $('marquee').setAttribute('hidden', '');
    canvas.classList.remove('dragging', 'selecting');
    world.querySelector('.edge-preview')?.remove();
    world.querySelector('.edge-target')?.classList.remove('edge-target');
  }
  canvas.addEventListener('pointerdown', (e) => {
    if (!board || invalid || drag || e.button === 2) return;
    const id = e.target.closest('[data-node]')?.dataset.node,
      edge = edgeControl(e.target), dimension = e.target.closest('[data-dimension]');
    if (tool === 'hand' || space || e.button === 1) {
      drag = { mode: 'pan', camera: { ...camera } };
    } else if (edge) {
      drag = {mode:'index',edge};
    } else if (dimension) {
      e.preventDefault(); editDimension(dimension); return;
    } else if (id) {
      const resizing = !!e.target.closest('[data-resize]');
      const ids = selection.has(id) ? new Set(selection) : new Set([id]);
      drag = { mode: resizing ? 'resize' : 'move', id, ids, extend: e.shiftKey || e.ctrlKey || e.metaKey };
    } else {
      drag = {mode: 'marquee', start: cell(e), base: e.shiftKey ? new Set(selection) : new Set()};
      canvas.focus();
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
    if (drag.mode === 'index') {
      previewEdge(e);
      return;
    }
    if (drag.mode === 'marquee') {
      previewMarquee(e);
      return;
    }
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
    const targetEdge = d.mode==='index' && d.moved && !cancel ? dropEdge(e) : undefined;
    const marqueeIds = d.mode === 'marquee' && !cancel && d.moved ? previewMarquee(e) : d.base;
    drag = null;
    clearDragVisuals();
    if (d.mode === 'pan') return;
    if (cancel) {
      draw();
      return;
    }
    if (d.mode === 'index') {
      if (!d.moved) activateEdge(d.edge);
      else if (targetEdge && !(targetEdge.node===d.edge.node && targetEdge.side===d.edge.side && targetEdge.axis===d.edge.axis))
        joinEdges(d.edge,targetEdge);
      return;
    }
    if (d.mode === 'marquee') {
      selected(marqueeIds);
      canvas.focus({ preventScroll: true });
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
  canvas.addEventListener('lostpointercapture', (e) => finishDrag(e, true));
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
  const objectMenu = $('objectMenu');
  let menuOwner;
  function hideMenu(restoreFocus = false) {
    if (objectMenu.hidden) return;
    objectMenu.hidden = true;
    objectMenu.replaceChildren();
    if (restoreFocus) {
      canvas.focus({ preventScroll: true });
      if (menuOwner) focusNode(menuOwner);
    }
    menuOwner = undefined;
  }
  function showMenu(label, groups, x, y, owner) {
    hideMenu();
    menuOwner = owner;
    objectMenu.setAttribute('aria-label', label);
    for (const group of groups.filter((actions) => actions.length)) {
      if (objectMenu.childElementCount) {
        const rule = html('div');
        rule.setAttribute('role', 'separator');
        objectMenu.append(rule);
      }
      for (const [name, run, cls] of group) {
        const item = button(name, () => {
          hideMenu(true);
          run();
        }, cls);
        item.setAttribute('role', 'menuitem');
        item.tabIndex = -1;
        objectMenu.append(item);
      }
    }
    objectMenu.hidden = false;
    objectMenu.style.left = Math.max(6, Math.min(x, innerWidth - objectMenu.offsetWidth - 6)) + 'px';
    objectMenu.style.top = Math.max(6, Math.min(y, innerHeight - objectMenu.offsetHeight - 6)) + 'px';
    objectMenu.querySelector('button').focus({ preventScroll: true });
  }
  function nodeMenu(id, x, y) {
    if (!selection.has(id)) selected([id]);
    const nodes = board.nodes.filter((n) => selection.has(n.id));
    const n = nodes[0];
    const edit = [];
    const single = nodes.length === 1;
    if (single) {
      const content = n.kind === 'equation' ? 'LaTeX' : n.kind === 'note' ? 'Markdown and LaTeX' : 'Label';
      const label = n.kind === 'equation' || n.kind === 'note' ? 'Edit ' + n.kind : 'Edit properties';
      edit.push([label, () => inspector.querySelector('[aria-label="' + content + '"]').focus()]);
      if (n.kind === 'code') edit.push(['Open code', () => post('openCode', { id })]);
      if (n.axes) edit.push(['Add index', () => addLeg(n)]);
    }
    showMenu(single ? n.label + ' actions' : nodes.length + ' selected objects',
      [edit, single ? transformActions(n) : [],
        [['Copy',()=>clipboardAction('copy')],['Cut',()=>clipboardAction('cut')],['Paste',()=>clipboardAction('paste')]],
        selectionActions(nodes)], x, y, id);
  }
  function indexMenu(id, x, y) {
    const nodes = board.nodes.filter((n) => n.axes?.some((a) => a.index === id));
    const ends = nodes.flatMap((n) => n.axes.filter((a) => a.index === id).map((a) => ({ n, a })));
    const actions = [['Edit dimension',()=>{
      const label=[...world.querySelectorAll('[data-dimension]')].find(el=>el.dataset.dimension===id);
      if (label) editDimension(label,{left:x,top:y});
    }]];
    const retained = board.output.includes(id);
    if (ends.length === 1) {
      if (retained) actions.push(['Connect index', () => connectPort(ends[0].a.id)]);
    } else {
      const detachable = ends.length === 2 ? ends.slice(0, 1) : ends;
      for (const { n, a } of detachable) {
        const label = ends.length === 2 ? 'Disconnect bond' : 'Disconnect ' + n.label + ' · ' + axisDetails(n, a).label;
        actions.push([label, () => apply([{ op: 'disconnect', axis: a.id }])]);
      }
    }
    actions.push([retained ? 'Remove from outputs' : 'Keep as output', () =>
      apply([{ op: 'setOutput', indices: retained ? board.output.filter((index) => index !== id) : [...board.output, id] }])]);
    showMenu('Index actions', [actions, [[nodes.length === 1 ? 'Select tensor' : 'Select connected tensors',
      () => selected(nodes.map((n) => n.id))]]], x, y);
  }
  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!board || invalid || pending) return;
    const node = e.target.closest('[data-node]');
    if (node) return nodeMenu(node.dataset.node, e.clientX, e.clientY);
    const index = e.target.closest('[data-index]');
    if (index) return indexMenu(index.dataset.index, e.clientX, e.clientY);
    hideMenu();
    const p = cell(e);
    insertAt = { x: Math.round(p.x), y: Math.round(p.y) };
    insertMenu();
  });
  objectMenu.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape' || e.key === 'Tab') {
      hideMenu(true);
      if (e.key === 'Escape') e.preventDefault();
      return;
    }
    const items = [...objectMenu.querySelectorAll('button')];
    const index = items.indexOf(document.activeElement);
    const next = { ArrowDown: (index + 1) % items.length, ArrowUp: (index - 1 + items.length) % items.length,
      Home: 0, End: items.length - 1 }[e.key];
    if (next !== undefined) {
      e.preventDefault();
      items[next].focus();
    }
  });
  document.addEventListener('pointerdown', (e) => {
    canvas.classList.remove('keyboard-focus');
    if (!objectMenu.contains(e.target)) hideMenu();
  }, true);
  document.addEventListener('keydown', (e) => {
    if (!['Shift', 'Control', 'Meta', 'Alt'].includes(e.key)) canvas.classList.add('keyboard-focus');
  }, true);
  window.addEventListener('resize', () => hideMenu(true));
  function gridMenu() {
    modal('Canvas settings', (body) =>
      submitForm(
        body,
        'Apply settings',
        (f) => {
          const size = field(f, 'Cell size (pixels)', board.grid, 'number');
          size.min = 8;
          size.max = 128;
          size.step = 1;
          size.required = true;
          f.append(
            html('p', 'panel-hint', 'Position and size use whole cells, so all four edges stay aligned.'),
          );
          const shape = field(f, 'Ordinary tensor shape', board.tensorShape || 'square', 'select',
            [['square','Square'],['round','Round']]);
          return {size,shape};
        },
        ({ size,shape }) => {
          close();
          const operations = [];
          if (size.valueAsNumber !== board.grid) operations.push({op:'grid',size:size.valueAsNumber});
          if (shape.value !== (board.tensorShape || 'square')) operations.push({op:'tensorShape',shape:shape.value});
          if (operations.length) apply(operations,{fit:size.valueAsNumber !== board.grid});
        },
      ),
    );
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
    undo: () => documentAction('undo'),
    redo: () => documentAction('redo'),
    source: () => post('editJson'),
    sequence: sequences,
    export: () => post('exportSvg'),
    out: () => zoom(camera.z / 1.25),
    in: () => zoom(camera.z * 1.25),
    fit,
    zoom: () => zoom(1),
    grid: gridMenu,
    dimensions: () => { dimensionsVisible = !dimensionsVisible; displayDimensions(); saveView(); },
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
          ['Select an area', 'Drag on canvas'],
          ['Select all objects', 'Ctrl / ⌘ + A'],
          ['Copy / cut / paste selection', 'Ctrl / ⌘ + C / X / V'],
          ['Duplicate selection', 'Ctrl / ⌘ + D'],
          ['Add an open index', 'Click an edge +'],
          ['Connect tensors', 'Drag an edge + or open leg'],
          ['Edit index size', 'Click a dimension'],
          ['Add an area to selection', 'Shift + drag'],
          ['Object actions', 'Right-click / Shift + F10'],
          ['Extend selection', 'Shift + click / Enter'],
          ['Move selection', 'Arrow keys'],
          ['Move five cells', 'Shift + arrows'],
          ['Deselect / cancel', 'Esc'],
          ['Delete selection', 'Delete'],
          ['Undo / redo', 'Ctrl / ⌘ + Z / Shift + Z'],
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
  // The VS Code webview forwards bubbling key events to workbench keybindings.
  // Handle each document shortcut before that forwarding listener sees it.
  document.addEventListener('keydown', (e) => {
    if (!board || invalid || $('popup').open || e.isComposing || e.altKey || !(e.ctrlKey || e.metaKey)) return;
    const key = e.key.toLowerCase();
    if (key === 'a' && canvas.contains(e.target)) {
      e.preventDefault();
      e.stopPropagation();
      window.getSelection()?.removeAllRanges();
      selected(board.nodes.map((n) => n.id));
      return;
    }
    const clipboardKey = {c:'copy', x:'cut', v:'paste', d:'duplicate'}[key];
    if (clipboardKey && !e.shiftKey && canvas.contains(e.target)) {
      e.preventDefault();
      e.stopPropagation();
      clipboardAction(clipboardKey);
      return;
    }
    const action = key === 'z' ? (e.shiftKey ? 'redo' : 'undo')
      : key === 'y' && !e.shiftKey ? 'redo' : key === 's' && !e.shiftKey ? 'save' : undefined;
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    documentAction(action);
  });
  document.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || !board || invalid || $('popup').open || e.target.closest?.('input,textarea,select') || e.altKey)
      return;
    const key = e.key.toLowerCase(),
      mod = e.ctrlKey || e.metaKey;
    if ((key === 'contextmenu' || (key === 'f10' && e.shiftKey)) && canvas.contains(e.target)) {
      const index=e.target.closest('[data-index]');
      if (index && !pending) {
        e.preventDefault();e.stopPropagation();
        const box=index.getBoundingClientRect();
        indexMenu(index.dataset.index,box.left+box.width/2,box.top+box.height/2);
        return;
      }
      const node = e.target.closest('[data-node]') ||
        [...world.querySelectorAll('[data-node]')].find((item) => selection.has(item.dataset.node));
      if (node && !pending) {
        e.preventDefault();
        e.stopPropagation();
        const rect = node.getBoundingClientRect();
        nodeMenu(node.dataset.node, rect.left + rect.width / 2, rect.top + rect.height / 2);
      }
      return;
    }
    if (mod) return;
    if (key==='enter' || key===' ') {
      const edge=edgeControl(e.target), dimension=e.target.closest?.('[data-dimension]');
      if (edge || dimension) {
        e.preventDefault(); e.stopPropagation();
        if (edge) activateEdge(edge);
        else editDimension(dimension);
        return;
      }
    }
    if (key === 'escape') {
      e.preventDefault();
      e.stopPropagation();
      if (drag) {
        finishDrag({pointerId: drag.pointer}, true);
        e.preventDefault();
        return;
      }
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
      e.stopPropagation();
      space = true;
      setTool(tool);
      return;
    }
    if (key === 'i') {
      e.preventDefault();
      e.stopPropagation();
      insertAt = null;
      insertMenu();
      return;
    }
    if (key === 'v' || key === 'h') {
      e.preventDefault();
      e.stopPropagation();
      setTool(key === 'v' ? 'select' : 'hand');
      return;
    }
    if (key === 'f') {
      e.preventDefault();
      e.stopPropagation();
      fit();
      return;
    }
    if (key === 'enter') {
      const id = e.target.closest?.('[data-node]')?.dataset.node;
      if (id) {
        e.preventDefault();
        e.stopPropagation();
        const ids = e.shiftKey ? new Set(selection) : new Set();
        if (ids.has(id)) ids.delete(id);
        else ids.add(id);
        selected(ids);
        focusNode(id);
      }
      return;
    }
    if (!selection.size) return;
    if ((key === 'delete' || key === 'backspace') && canvas.contains(e.target)) {
      e.preventDefault();
      e.stopPropagation();
      apply([{ op: 'delete', ids: [...selection] }]);
      return;
    }
    const d = { arrowup: [0, -1], arrowdown: [0, 1], arrowleft: [-1, 0], arrowright: [1, 0] }[key];
    if (d && canvas.contains(e.target)) {
      e.preventDefault();
      e.stopPropagation();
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
    flushProperties();
    hideMenu();
    space = false;
    setTool(tool);
  });
  window.addEventListener('message', (e) => {
    const m = e.data;
    if ((m.type === 'state' && m.revision !== revision) || m.type === 'error') hideMenu(true);
    if (m.type === 'state') {
      noteCache.clear();
      const active = document.activeElement;
      const fieldFocus = inspector.contains(active) && active.dataset.key && {
        id: [...selection][0], key: active.dataset.key, start: active.selectionStart, end: active.selectionEnd,
      };
      const first = !board,
        changed = m.revision !== revision;
      const conflict = reconcileProperties(m.board);
      pending = false;
      invalid = false;
      drag = null;
      clearDragVisuals();
      $('invalid').hidden = true;
      board = m.board;
      const dimensionConflict=dimensionEdit && board.indices.find(i=>i.id===dimensionEdit.id)?.dim !== dimensionEdit.initial;
      if (dimensionConflict) dimensionEdit.finish(false);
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
      if (dimensionConflict) notice('The index changed. Edit its current dimension.',true);
      if (fieldFocus && selection.size === 1 && selection.has(fieldFocus.id)) {
        const input = inspector.querySelector('[data-key="' + fieldFocus.key + '"]');
        if (input) {
          input.focus({preventScroll: true});
          if (fieldFocus.start != null) input.setSelectionRange(fieldFocus.start, fieldFocus.end);
        }
      }
      if (firstPort) notice('Choose a second open index to connect.');
      if (conflict) notice(conflict, true);
      if (afterProperties.length) {
        const waiting = afterProperties;
        afterProperties = [];
        for (const action of waiting) action();
      } else if (drafts.size) {
        clearTimeout(propertyTimer);
        propertyTimer = setTimeout(flushProperties, 450);
      }
      for (const id of ['insert', 'grid', 'select', 'hand', 'sequence', 'export']) $(id).disabled = false;
    } else if (m.type === 'error') {
      pending = false;
      editSelectionAfter = undefined;
      autoFitAfter = false;
      afterProperties = [];
      propertyBatch = undefined;
      notice(m.invalid ? '' : m.message, true);
      if (m.invalid) {
        dimensionEdit?.finish(false);
        invalid = true;
        $('invalid').hidden = false;
        $('invalidReason').textContent = m.message;
        world.replaceChildren();
        inspector.hidden = true;
        $('empty').hidden = true;
        drag = null;
        clearDragVisuals();
        for (const id of ['insert', 'grid', 'select', 'hand', 'sequence', 'export']) $(id).disabled = true;
      }
    } else if (m.type === 'pasted') {
      selected(m.ids);
      canvas.focus();
      notice('Pasted '+m.ids.length+(m.ids.length===1?' object.':' objects.'));
    } else if (m.type === 'notice') notice(m.message);
  });
  setTool('select');
  post('ready');
})();
