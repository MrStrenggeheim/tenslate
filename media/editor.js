(() => {
  'use strict';
  const api = acquireVsCodeApi();
  const $ = (id) => document.getElementById(id);
  const ns = 'http://www.w3.org/2000/svg';
  const world = $('world'),
    canvas = $('canvas'),
    inspector = $('inspector');
  const canvasLabel = canvas.getAttribute('aria-label');
  const cutBond = $('cutBond');
  let cutAnchor;
  const prior = api.getState() || {};
  let sidebarOpen = prior.sidebarOpen ?? prior.sequenceOpen;
  let sidebarTab = prior.sidebarTab ?? (prior.sequenceOpen ? 'sequences' : undefined);
  const sidebarScroll = prior.sidebarScroll || {};
  const sectionOpen = {geometry:true, indices:true, ...prior.sectionOpen};
  let sequenceId = prior.sequenceId, requestedSequence, sequencePreview;
  let dimensionsVisible = prior.dimensionsVisible !== false;
  function displayDimensions() {
    canvas.classList.toggle('hide-dimensions', !dimensionsVisible);
    const checkbox = $('dimensions');
    if (checkbox) checkbox.checked = dimensionsVisible;
    positionCutBond();
  }
  displayDimensions();
  const noteCache = new Map();
  const drafts = new Map();
  let propertyTimer, propertyBatch, afterProperties = [];
  let board,
    revision,
    selection = new Set(prior.ids || []),
    selectedIndex,
    drag,
    pending = false;
  let tool = 'select',
    space = false,
    camera = prior.camera || { x: 50, y: 60, z: 1 };
  let invalid = false,
    editSelectionAfter,
    insertedNoteId,
    axisSubmission,
    catalogSubmission,
    lastNotice = '',
    autoFitAfter = false;
  const icons = {
    ...window.AxonquillIcons,
    align: [['path', {d:'M3 3v18M7 6h13v4H7zM7 14h8v4H7z'}]],
    // Miniature network diagrams use the same 24-unit grid as the toolbar icons.
    mpsChain: [['path', {d:'M6 11h4m4 0h4M4 13v5m8-5v5m8-5v5'}],
      ...[4,12,20].map(cx => ['circle',{cx,cy:11,r:2}])],
    mpoChain: [['path', {d:'M6 12h4m4 0h4M4 4v5m8-5v5m8-5v5M4 15v5m8-5v5m8-5v5'}],
      ...[4,12,20].map(cx => ['path',{d:'M'+cx+' 9l3 3-3 3-3-3z'}])],
    tuckerCore: [['path',{d:'M8 8h8v8H8zM12 8V3m0 13v5M8 12H3m13 0h5'}]],
    copyCore: [['path',{d:'M5 5l14 14M5 19L19 5'}],
      ['circle',{cx:12,cy:12,r:3,fill:'currentColor'}]],
    meraLayer: [['path',{d:'M2 4h7L5.5 10zM15 4h7l-3.5 6zM5.5 10l4 4m9-4-4 4M12 12l4 4-4 4-4-4zM10 18l-2 4m6-4 2 4'}]],
  };
  const notation = window.AxonquillNotation;
  const templates = {
    mps: ['Matrix product state','mpsChain'],
    mpo: ['Matrix product operator','mpoChain'],
    peps: ['PEPS lattice','peps'],
    ttn: ['Tree tensor network','ttn'],
    ring: ['Tensor ring','ring'],
    tucker: ['Tucker','tuckerCore'],
    cp: ['CP decomposition','copyCore'],
    mera: ['MERA','meraLayer'],
    circuit: ['Quantum teleportation','layers'],
  };
  const recentInsertLimit = 5;
  let recentInserts = Array.isArray(prior.recentInserts)
    ? [...new Set(prior.recentInserts.filter(key => typeof key === 'string'))].slice(0, recentInsertLimit)
    : [];
  let pendingInsert;
  const pendingFileInserts = new Map();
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
  const fitDot = svg('circle', {cx:12, cy:12, r:3, fill:'currentColor', stroke:'none'}, $('fit').querySelector('svg'));
  fitDot.style.display = 'none';
  function post(type, extra = {}) {
    api.postMessage({ type, ...extra });
  }
  function saveView() {
    api.setState({ camera, ids: [...selection], dimensionsVisible, sidebarOpen, sidebarTab, sidebarScroll, sectionOpen, sequenceId, recentInserts });
  }
  function notice(msg, error = false) {
    lastNotice = msg;
    $('notice').textContent = msg;
    $('notice').classList.toggle('error', error);
    $('notice').title = msg;
  }
  function apply(operations, opts = {}) {
    if (!board || invalid || (sequencePreview && !opts.restoreStep)) return;
    if (flushProperties() || propertyBatch) {
      afterProperties.push(() => apply(operations, opts));
      return;
    }
    if (pending) return;
    pending = true;
    requestedSequence = opts.sequenceId;
    editSelectionAfter = opts.selectNew ? new Set(board.nodes.map((n) => n.id)) : undefined;
    autoFitAfter = !!opts.fit;
    if (opts.insertKey) {
      const [op] = operations;
      pendingInsert = op.id ? {key:opts.insertKey, id:op.id}
        : {key:opts.insertKey, type:'template', template:op.template, x:op.x ?? 2,
          y:op.y ?? (board.nodes.length ? Math.max(...board.nodes.map(n => n.y + n.h)) + 3 : 2)};
    }
    post('apply', { revision, operations });
  }
  function selected(ids) {
    flushProperties();
    const next = new Set(ids);
    selectedIndex = undefined;
    indexInspectorNode = undefined;
    indexInspectorAxis = undefined;
    hoveredIndex = undefined;
    selection = next;
    if (selection.size !== 1 || !selection.has(activeCircuitPart?.node)) activeCircuitPart = undefined;
    post('selection', { ids: [...selection] });
    saveView();
    draw();
    properties();
  }
  let indexInspectorNode, indexInspectorAxis, hoveredIndex;
  let indexAngles = new Map();
  function selectIndex(id, nodeId, axisId) {
    if (!board.indices.some(index => index.id === id)) return;
    flushProperties();
    const owners = board.nodes.filter(node => node.axes?.some(axis => axis.index === id));
    const prior = selection.size === 1 ? [...selection][0] : indexInspectorNode;
    const owner = owners.find(node => node.id === (nodeId ?? prior)) ?? owners[0];
    indexInspectorNode = owner?.id;
    indexInspectorAxis = axisId ?? owner?.axes.find(axis => axis.index === id)?.id;
    selection = new Set();
    selectedIndex = id;
    hoveredIndex = undefined;
    saveView();
    post('selection',{ids:[],index:id});
    draw();
    properties();
    revealIndexRow();
    focusWire(id);
  }
  function revealIndexRow() {
    const row = inspector.querySelector('.index-row[aria-current="true"]');
    if (row && !inspector.hidden) {
      const bounds = row.getBoundingClientRect();
      const pane = inspector.getBoundingClientRect();
      if (bounds.bottom > pane.bottom) inspector.scrollTop += bounds.bottom - pane.bottom;
      if (bounds.top < pane.top) inspector.scrollTop -= pane.top - bounds.top;
    }
  }
  function focusWire(id) {
    [...world.querySelectorAll('[data-wire]')].find(wire => wire.dataset.wire === id)
      ?.focus({preventScroll:true});
  }
  function cutIndex(id) {
    const occurrences = board.nodes.flatMap(node => node.axes || []).filter(axis => axis.index === id);
    if (occurrences.length > 1) {
      apply(occurrences.slice(1).map(axis => ({op:'disconnect',axis:axis.id})));
    }
  }
  function clipboardAction(action) {
    if (sequencePreview) return;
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
  function cell(e) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left - camera.x) / (camera.z * board.grid),
      y: (e.clientY - rect.top - camera.y) / (camera.z * board.grid),
    };
  }
  let viewportSize, editFraming;
  function syncViewport(recenter = true) {
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (!width || !height) return;
    if (viewportSize && recenter) {
      camera.x += (width - viewportSize.width) / 2;
      camera.y += (height - viewportSize.height) / 2;
    }
    viewportSize = {width,height};
  }
  function cameraView(recenter = true) {
    if (!board) return;
    syncViewport(recenter);
    if (editFraming && ['x','y','z'].some(key => camera[key] !== editFraming.fitted[key])) editFraming = undefined;
    const gridStep = (sequencePreview?.frame.state ?? board).grid * camera.z;
    const step = gridStep * 2 ** Math.max(0, Math.ceil(Math.log2(16 / gridStep)));
    const dots = $('dots');
    dots.setAttribute('width', step);
    dots.setAttribute('height', step);
    dots.setAttribute('x', (camera.x % step) - 1.5);
    dots.setAttribute('y', (camera.y % step) - 1.5);
    dots.firstElementChild.setAttribute('cx', 1.5);
    dots.firstElementChild.setAttribute('cy', 1.5);
    world.setAttribute('transform', 'translate(' + camera.x + ' ' + camera.y + ') scale(' + camera.z + ')');
    positionCutBond();
    const percent = Number((camera.z * 100).toFixed(2)) + '%';
    $('zoom').textContent = percent;
    $('zoom').setAttribute('aria-label', 'Zoom, ' + percent);
    syncZoomSlider(percent);
    saveView();
  }
  new ResizeObserver(() => cameraView()).observe($('stage'));
  function zoom(z, x = canvas.clientWidth / 2, y = canvas.clientHeight / 2) {
    editFraming = undefined;
    z = Math.max(0.1, Math.min(4, z));
    const ratio = z / camera.z;
    camera = { x: x - (x - camera.x) * ratio, y: y - (y - camera.y) * ratio, z };
    cameraView();
  }
  function fit(nodes = (sequencePreview?.frame.state ?? board)?.nodes) {
    editFraming = undefined;
    if (!nodes?.length) {
      camera = { x: 50, y: 60, z: 1 };
      cameraView(false);
      return;
    }
    const g = (sequencePreview?.frame.state ?? board).grid,
      pad = 1.2;
    const x = Math.min(...nodes.map((n) => n.x)) - pad,
      y = Math.min(...nodes.map((n) => n.y)) - pad;
    const w = Math.max(...nodes.map((n) => n.x + n.w)) - x + pad,
      h = Math.max(...nodes.map((n) => n.y + n.h)) - y + pad;
    let width = canvas.clientWidth, height = canvas.clientHeight;
    if (!sidebar.hidden) {
      const bounds = canvas.getBoundingClientRect(), drawer = sidebar.getBoundingClientRect();
      if (drawer.top > bounds.top) height = drawer.top - bounds.top;
      else width = drawer.left - bounds.left;
    }
    const z = Math.max(
      0.1,
      Math.min(1.15, (width - 24) / (w * g), (height - 56) / (h * g)),
    );
    camera = {
      z,
      x: width / 2 - (x + w / 2) * g * z,
      y: (height - 24) / 2 - (y + h / 2) * g * z,
    };
    cameraView(false);
  }
  function ports(n, view = board) {
    return window.AxonquillGeometry.ports(n, appearance(n,view).shape, view.grid);
  }
  const handleSides = ['top','right','bottom','left'];
  const adjacentDiagonals = {
    top:['top-right','top-left'],
    right:['bottom-right','top-right'],
    bottom:['bottom-right','bottom-left'],
    left:['bottom-left','top-left'],
  };
  function directionOptions() {
    return window.AxonquillGeometry.portDirections.map(direction =>
      [direction,direction[0].toUpperCase() + direction.slice(1).replace('-',' ')]);
  }
  function newLegDirection(node, side) {
    const alternatives = adjacentDiagonals[side];
    if (!alternatives) return side;
    const occupied = direction => node.axes.filter(axis => (axis.port?.side ?? axis.side) === direction).length;
    if (!occupied(side)) return side;
    const [first,second] = alternatives;
    return occupied(first) <= occupied(second) ? first : second;
  }
  function proposals(n) {
    return ports({...n,axes:handleSides.map(side=>({side}))});
  }
  function portLabel(node, axis) {
    return node.label + ' · axis ' + (node.axes.indexOf(axis)+1);
  }
  function activateEndpoint(axisId, edit = false) {
    const node = board.nodes.find(node => node.axes?.some(axis => axis.id === axisId));
    const axis = node?.axes.find(axis => axis.id === axisId);
    if (!axis) return;
    selectIndex(axis.index, node.id, axis.id);
    if (edit) {
      editSelectedIndex(axis.index);
      inspector.querySelector('.index-fields[open] .index-row[aria-current="true"] [data-index-control="angle"]')?.focus();
    }
  }
  function previewPort(e) {
    const n = previewProperties(board.nodes.find(n => n.id === drag.node));
    const point = cell(e), g = board.grid;
    const snap = window.AxonquillGeometry.portSnap(n,shape(n),g,point.x*g,point.y*g,e.shiftKey);
    if (Math.hypot(point.x*g-snap.origin.x,point.y*g-snap.origin.y) < .05*g) return;
    if (drag.port?.angle === snap.angle && drag.angleStep === snap.step) return;
    drag.angleStep = snap.step;
    drag.angleOrigin = snap.origin;
    drag.port = {angle:snap.angle};
    draw();
  }
  function drawPortGuide(node,parent,grid) {
    const cx = drag.angleOrigin?.x ?? (node.x + node.w / 2) * grid;
    const cy = drag.angleOrigin?.y ?? (node.y + node.h / 2) * grid;
    const radius = Math.hypot(node.w,node.h) * grid / 2 + 9;
    for (let angle=0; angle<360; angle+=drag.angleStep ?? 15) {
      const rad = angle*Math.PI/180, major = angle % 15 === 0;
      const inside = radius - (major ? 6 : 3);
      const dx = Math.sin(rad), dy = -Math.cos(rad);
      svg('line',{x1:cx+dx*inside,y1:cy+dy*inside,x2:cx+dx*radius,y2:cy+dy*radius,
        class:major?'port-angle-tick major':'port-angle-tick'},parent);
    }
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
    apply([{op:'connectEdges',from:endpointSpec(a),to:endpointSpec(b),reuseOpen:false,attachment:'center'}]);
  }
  function activateEdge(edge, edit = false) {
    if (edge.axis) return activateEndpoint(edge.axis, edit);
    const node = board.nodes.find(item => item.id === edge.node);
    apply([{op:'leg',id:edge.node,side:newLegDirection(node,edge.side),dim:2}]);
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
      function selectedDimension(edge) {
        const n=board.nodes.find(n=>n.id===edge.node);
        const axis = n.axes.find(a=>a.id === edge.axis);
        return axis && board.indices.find(i=>i.id===axis.index).dim;
      }
      const a=selectedDimension(from), b=selectedDimension(target);
      if (a !== undefined && b !== undefined && a !== b) {
        preview.classList.add('incompatible');
        svg('text',{x:tip.x,y:tip.y-10,'text-anchor':'middle'},preview).textContent='Dimensions differ';
      }
    }
  }
  const indexPartSelector = '[data-index-label],[data-dimension]';
  function canvasIndexPart(id, field) {
    const attribute = field === 'label' ? 'data-index-label' : 'data-dimension';
    return world.querySelector('[' + attribute + '="' + CSS.escape(id) + '"]');
  }
  function parseDimension(value) {
    const number = Number(value);
    if (!value || (!Number.isNaN(number) && (!Number.isSafeInteger(number) || number <= 0))) {
      throw new Error('Use a positive integer or a symbolic dimension.');
    }
    return Number.isNaN(number) ? value : number;
  }
  let indexEdit;
  function editIndexPart(el, anchor) {
    const id = el.dataset.index;
    const field = el.hasAttribute('data-index-label') ? 'label' : 'dim';
    const entry = board.indices.find(index => index.id === id);
    if (!entry || (indexEdit?.id === id && indexEdit.field === field)) return;
    indexEdit?.finish(true);
    if (indexEdit) return;
    const initial = entry[field] ?? '';
    const input = html('input','dimension-input');
    input.setAttribute('aria-label',field === 'label' ? 'Index label' : 'Index dimension');
    const displayed = el.dataset.fallbackLabel ?? String(initial);
    input.value = displayed;
    if (field === 'label') input.placeholder = 'Index label';
    const bounds = anchor || el.getBoundingClientRect();
    document.body.append(input);
    input.style.left = Math.max(4,Math.min(innerWidth-input.offsetWidth-4,bounds.left))+'px';
    input.style.top = Math.max(4,Math.min(innerHeight-input.offsetHeight-4,bounds.top-5))+'px';
    let done = false;
    function finish(commit, restoreFocus=false) {
      if (done) return;
      const value = input.value.trim();
      let next = value;
      if (commit && field === 'dim') {
        try { next = parseDimension(value); }
        catch (error) {
          input.setCustomValidity(error.message);
          if (document.activeElement === input) {input.reportValidity(); return;}
          notice(error.message,true);
          commit = false;
        }
      }
      done = true;
      indexEdit = undefined;
      input.remove();
      if (commit && next !== initial && !(field === 'label' && next === displayed)) {
        submitIndexEdit(field === 'label' ? {op:'setIndexLabel',index:id,label:next,expected:initial}
          : {op:'setDimension',index:id,dim:next,expected:initial});
      }
      if (restoreFocus) (canvasIndexPart(id,field) || canvas).focus({preventScroll:true});
    }
    indexEdit = {id,field,initial,finish};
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
  function appearance(n, view = board) {
    return notation.appearance(n, view.notations.find(t => t.id === n.kind), view.tensorShape);
  }
  function shape(n) { return appearance(n).shape; }
  function colors(element, style) {
    for (const [theme, pair] of [['light', style.light], ['dark', style.dark]]) {
      element.style.setProperty('--fill-' + theme, pair[0]);
      element.style.setProperty('--stroke-' + theme, pair[1]);
    }
  }
  function nodeBody(outline, g, x, y, w, h) {
    const { tag, attrs } = window.AxonquillGeometry.outline(outline, x, y, w, h);
    return svg(tag, { ...attrs, class: 'body' }, g);
  }
  function chart(container, n, grid) {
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
    const width = Math.max(96, n.w * grid - 20),
      height = Math.max(70, n.h * grid - 58);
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
  function nodeContent(n, g, x, y, w, h, grid) {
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
      chart(content, n, grid);
    } else v.textContent = n.kind === 'code' ? [n.path, n.symbol].filter(Boolean).join(' · ') : n.text;
  }
  let activeCircuitPart, circuitSubmission, circuitControls, circuitLabelEdit;
  function circuitEditor() {
    circuitControls ??= window.createAxonquillCircuitEditor({
      html, button, field, modal, close, getBoard:() => board,
      transact(id, changes, reject) {
        if (pending || invalid || sequencePreview) {
          reject?.('Another edit is in progress. Try again.');
          return false;
        }
        if (reject) circuitSubmission = {id,changes,reject};
        apply([{op:'update',id,changes}]);
        return true;
      },
    });
    return circuitControls;
  }
  const circuitNode = id => board?.nodes.find(node => node.id === id && node.kind === 'circuit');
  function circuitTarget(target) {
    return target?.closest?.('[data-circuit-part]');
  }
  function circuitPart(node, target) {
    const data = target.dataset;
    return {node, type:data.circuitPart, gate:data.circuitGate, wire:data.circuitWire,
      field:data.circuitField ?? (data.circuitGateLabel ? 'caption' : undefined),
      column:Number(data.circuitStage ?? data.circuitColumn ?? -1),
      row:data.circuitRow, endpoint:data.circuitEndpoint, index:Number(data.circuitEndpointIndex ?? 0)};
  }
  function sameCircuitPart(a, b) {
    return !!a && !!b && a.node === b.node && a.type === b.type &&
      a.gate === b.gate && a.wire === b.wire && a.column === b.column &&
      a.row === b.row && a.field === b.field && a.endpoint === b.endpoint && a.index === b.index;
  }
  function circuitTargetFor(part) {
    const node = [...world.querySelectorAll('[data-node]')].find(item => item.dataset.node === part.node);
    return [...(node?.querySelectorAll('[data-circuit-part]') || [])]
      .find(item => sameCircuitPart(circuitPart(part.node, item), part));
  }
  function focusCircuitPart(part) {
    const target = circuitTargetFor(part);
    if (target?.hasAttribute('tabindex')) target.focus({preventScroll:true});
    else if (part.gate) {
      const gate = circuitTargetFor({...part,type:'gate',endpoint:undefined,index:0});
      if (gate?.hasAttribute('tabindex')) gate.focus({preventScroll:true});
      else focusNode(part.node);
    } else focusNode(part.node);
  }
  function syncCircuitParts(diagram, id) {
    for (const item of diagram.querySelectorAll('[data-circuit-part]')) {
      const part = circuitPart(id,item);
      const exact = sameCircuitPart(part,activeCircuitPart);
      const active = exact || (activeCircuitPart?.node === id && (
        part.type === 'wire' && part.wire === activeCircuitPart.wire ||
        part.type === 'gate' && part.gate === activeCircuitPart.gate
      ));
      item.classList.toggle('circuit-active',active);
      if (['wire','stage','gate','endpoint','title'].includes(part.type) && item.getAttribute('role') === 'button')
        item.setAttribute('aria-pressed',String(active));
    }
  }
  function drawCircuit(node, parent, x, y, grid, chosen) {
    const diagram = svg('g', {class:'circuit-diagram',transform:'translate(' + x + ' ' + y + ')'}, parent);
    const interactive = chosen && !sequencePreview && selection.size === 1;
    diagram.innerHTML = window.AxonquillCircuit.renderCircuit(node,grid,{interactive});
    if (interactive) syncCircuitParts(diagram,node.id);
  }
  function selectCircuitPart(part, focus = true) {
    if (!circuitNode(part.node)) return;
    activeCircuitPart = part;
    if (selection.size !== 1 || !selection.has(part.node) || selectedIndex) selected([part.node]);
    else {
      const target = circuitTargetFor(part);
      if (target) syncCircuitParts(target.closest('.circuit-diagram'),part.node);
      renderSelectionTools(currentSelectionActions());
    }
    if (focus) focusCircuitPart(part);
  }
  function clearCircuitPart() {
    if (!activeCircuitPart) return;
    const prior = activeCircuitPart;
    activeCircuitPart = undefined;
    const target = circuitTargetFor(prior);
    if (target) syncCircuitParts(target.closest('.circuit-diagram'),prior.node);
    renderSelectionTools(currentSelectionActions());
  }
  function circuitLabelBinding(node, part) {
    if (part.type === 'title') return {name:'Circuit label',value:node.label,required:true,limit:80,
      change:label => ({label})};
    if (part.type === 'stage') {
      const stages = node.stages || [];
      const active = stages.findLastIndex(stage => stage.col === part.column);
      return {name:'Column ' + (part.column + 1) + ' title',value:stages[active]?.label ?? '',limit:48,
        change:label => {
          const next = stages.slice();
          if (active === -1) next.push({col:part.column,label});
          else if (label) next[active] = {...next[active],label};
          else next.splice(active,1);
          return {stages:next};
        }};
    }
    if (part.type === 'wire') {
      const wire = node.wires.find(item => item.id === part.wire);
      if (!wire) return;
      const field = part.field || 'label';
      return {name:{label:'Wire name',input:'Wire input label',output:'Wire output label'}[field],
        value:wire[field] ?? '',required:field === 'label',limit:field === 'label' ? 48 : 32,
        change:value => ({wires:node.wires.map(item => {
          if (item.id !== wire.id) return item;
          const next = {...item};
          if (value) next[field] = value;
          else delete next[field];
          return next;
        })})};
    }
    const gate = node.gates.find(item => item.id === part.gate);
    if (!gate) return;
    return {name:'Gate label',value:gate.label ?? '',limit:40,
      change:label => ({gates:node.gates.map(item => {
        if (item.id !== gate.id) return item;
        const next = {...item};
        if (label) next.label = label;
        else delete next.label;
        return next;
      })})};
  }
  function editCircuitLabel(part) {
    const node = circuitNode(part.node);
    if (!node || pending || invalid || sequencePreview) return;
    const binding = circuitLabelBinding(node,part);
    const target = circuitTargetFor(part);
    if (!binding || !target) return;
    circuitLabelEdit?.finish(false);
    const input = html('input','dimension-input circuit-label-input');
    input.setAttribute('aria-label',binding.name);
    input.value = binding.value;
    input.placeholder = binding.name;
    input.maxLength = binding.limit;
    const bounds = (target.querySelector(':scope > .circuit-hit') || target).getBoundingClientRect();
    document.body.append(input);
    input.style.width = Math.min(innerWidth - 8,Math.max(132,bounds.width)) + 'px';
    input.style.left = Math.max(4,Math.min(innerWidth-input.offsetWidth-4,bounds.left)) + 'px';
    input.style.top = Math.max(4,Math.min(innerHeight-input.offsetHeight-4,bounds.top + (bounds.height-input.offsetHeight)/2)) + 'px';
    let done = false;
    function finish(save, restoreFocus = false) {
      if (done) return;
      const value = input.value.trim();
      if (save && !value && binding.required) {
        if (document.activeElement === input) {
          input.setCustomValidity('Enter a label.');
          input.reportValidity();
          return;
        }
        save = false;
        notice('Enter a label to rename this circuit part.',true);
      }
      const current = circuitNode(part.node);
      const latest = current && circuitLabelBinding(current,part);
      done = true;
      circuitLabelEdit = undefined;
      input.remove();
      if (save && value !== binding.value) {
        if (latest?.value === binding.value) apply([{op:'update',id:node.id,changes:latest.change(value)}]);
        else notice('This label changed on the board. Reopen it to edit the latest value.',true);
      }
      if (restoreFocus) focusCircuitPart(part);
    }
    circuitLabelEdit = {finish};
    input.addEventListener('input',() => input.setCustomValidity(''));
    input.addEventListener('blur',() => finish(true));
    input.addEventListener('keydown',event => {
      if (event.isComposing) return;
      if (event.ctrlKey || event.metaKey) event.stopPropagation();
      if (event.key !== 'Enter' && event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      finish(event.key === 'Enter', true);
    });
    input.focus();
    input.select();
  }
  function circuitAction(part, op, fields = {}) {
    apply([{op,id:part.node,...fields}]);
  }
  function deleteCircuitPart(part) {
    const node = circuitNode(part.node);
    if (!node) return;
    if (part.gate) circuitAction(part,'deleteCircuitGate',{gateId:part.gate});
    else if (part.type === 'wire') circuitAction(part,'deleteCircuitWire',{wireId:part.wire});
    else if (part.type === 'stage') circuitAction(part,'deleteCircuitColumn',{col:part.column});
  }
  function addCircuitWire(node, kind, before) {
    let n = 0;
    const prefix = kind === 'quantum' ? 'q' : 'b';
    const names = new Set(node.wires.map(wire => wire.label));
    while (names.has(prefix+n)) n++;
    const index = before ? node.wires.findIndex(wire => wire.id === before) : node.wires.length;
    circuitAction({node:node.id},'insertCircuitWire',{index,wire:{id:newCircuitId(),kind,label:prefix+n}});
  }
  function newCircuitId() {
    return crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4)), value => value.toString(16)).join('-');
  }
  function circuitPartActions(part) {
    const node = circuitNode(part.node);
    if (!node) return [];
    const rename = (label = 'Edit label') => [label,() => editCircuitLabel(part),'','edit'];
    const remove = (label) => [label,() => deleteCircuitPart(part),'danger','deleteIndex'];
    if (part.type === 'title') return [[rename('Edit circuit label')]];
    if (part.gate) {
      const gate = node.gates.find(item => item.id === part.gate);
      if (!gate) return [];
      const update = changes => circuitAction(part,'updateCircuitGate',{gateId:gate.id,changes});
      const control = part.endpoint === 'control' && gate.controls?.[part.index];
      const condition = part.endpoint === 'condition' && gate.condition;
      const extra = [];
      if (control) {
        extra.push(['Set control to ' + (1-control.value),() => update({controls:gate.controls.map((item,i) =>
          i === part.index ? {...item,value:1-item.value} : item)})]);
      }
      if (condition) {
        extra.push(['Set condition to ' + (1-condition.value),() => update({condition:{...condition,value:1-condition.value}})]);
        extra.push(['Remove classical condition',() => update({condition:null})]);
      }
      return [[['Gate settings',() => circuitEditor().editGate(node,gate),'','sliders'],rename('Edit gate label')],
        extra,[remove('Delete gate')]];
    }
    if (part.type === 'wire') {
      if (!node.wires.some(wire => wire.id === part.wire)) return [];
      const fields = [['label','Rename wire'],['input','Edit input label'],['output','Edit output label']];
      const edits = fields.map(([field,label]) => [label,() => editCircuitLabel({...part,field}),'',
        (part.field ?? 'label') === field ? 'edit' : undefined]);
      return [
        edits,
        node.wires.length < 32 ? [['Insert qubit above',() => addCircuitWire(node,'quantum',part.wire)],
          ['Insert classical wire above',() => addCircuitWire(node,'classical',part.wire)]] : [],
        [remove('Delete wire')]
      ];
    }
    if (part.type === 'stage') {
      return [[rename('Edit column title')],
        window.AxonquillCircuit.layoutCircuit(node,board.grid).columnCount < 64 ?
          [['Insert column before',() => circuitAction(part,'insertCircuitColumn',{col:part.column}),'','plus']] : [],
        [remove('Delete column')]];
    }
    return [];
  }
  function currentSelectionActions() {
    if (invalid) return [];
    if (selectedIndex) return indexActionGroups(selectedIndex);
    const nodes = selectedNodes();
    return activeCircuitPart && nodes.length === 1 && nodes[0].id === activeCircuitPart.node
      ? circuitPartActions(activeCircuitPart) : selectionActionGroups(nodes);
  }
  function circuitMenuAt(part, target, x, y, title, groups) {
    if (!target) return;
    const bounds = target.getBoundingClientRect();
    showMenu(title,groups,x ?? bounds.left,y ?? bounds.bottom,() => focusCircuitPart(part));
  }
  function activateCircuitTarget(id, target, edit = false) {
    if (pending) return;
    const node = circuitNode(id);
    if (!node) return;
    const part = circuitPart(id,target);
    if (part.type === 'slot') {
      const placement = {wire:part.row,column:part.column};
      const basic = [['h','Hadamard'],['x','Pauli X'],['y','Pauli Y'],['z','Pauli Z'],
        ['s','Phase (S)'],['t','π/8 phase (T)'],['reset','Reset']];
      const options = basic.map(([kind,label]) => [label,() => circuitAction(part,'placeCircuitGate',{
        gate:{id:newCircuitId(),kind,col:part.column,targets:[part.row]}
      })]);
      circuitMenuAt(part,target,undefined,undefined,'Add gate',[options,[
        ['Controlled X…',() => circuitEditor().editGate(node,undefined,{...placement,kind:'cx'})],
        ['Measure…',() => circuitEditor().editGate(node,undefined,{...placement,kind:'measure'})],
        ['More gates…',() => circuitEditor().editGate(node,undefined,placement)],
      ]]);
    } else if (part.type === 'add-wire') {
      circuitMenuAt(part,target,undefined,undefined,'Add wire',[[['Qubit',() => addCircuitWire(node,'quantum')],
        ['Classical bit',() => addCircuitWire(node,'classical')]]]);
    } else if (part.type === 'add-column') {
      circuitAction(part,'insertCircuitColumn',{col:window.AxonquillCircuit.layoutCircuit(node,board.grid).columnCount});
    } else {
      selectCircuitPart(part);
      if (edit) editCircuitLabel(part);
    }
  }
  function circuitTargetMenu(id, target, x, y) {
    const part = circuitPart(id,target);
    if (['slot','add-wire','add-column'].includes(part.type)) return nodeMenu(id,x,y);
    selectCircuitPart(part,false);
    circuitMenuAt(part,circuitTargetFor(part),x,y,
      part.gate ? 'Gate actions' : {wire:'Wire actions',stage:'Column actions',title:'Circuit label actions'}[part.type],
      circuitPartActions(part));
  }
  function draw() {
    if (!board) return;
    const view = sequencePreview?.frame.state ?? board;
    const focused = document.activeElement?.closest?.('[data-node]')?.dataset.node;
    const circuitFocus = circuitTarget(document.activeElement);
    const focusedPart = focused && circuitFocus && circuitPart(focused,circuitFocus);
    const focusedIndexPart = document.activeElement?.closest?.(indexPartSelector);
    const focusedWire = document.activeElement?.dataset.wire;
    const focusedPort = document.activeElement?.dataset.portPlacement;
    world.replaceChildren();
    cutAnchor = undefined;
    indexAngles = new Map();
    const all = sequencePreview ? view.nodes : view.nodes.map((original) => {
      const n = previewProperties(original);
      if (drag?.mode === 'port' && drag.node === n.id && drag.port)
        return {...n,axes:n.axes.map(a => a.id === drag.axis ? {...a,port:drag.port} : a)};
      if (!drag || !drag.ids?.has(n.id) || !drag.moved) return n;
      return drag.mode === 'resize'
        ? { ...n, w: Math.max(1, n.w + drag.dx), h: Math.max(1, n.h + drag.dy) }
        : { ...n, x: n.x + drag.dx, y: n.y + drag.dy };
    });
    const wires = svg('g', {}, world),
      objects = svg('g', {}, world),
      pins = svg('g', {}, world),
      g = view.grid;
    const byIndex = new Map();
    const indices = new Map(view.indices.map(index => [index.id,index]));
    for (const n of all)
      for (const p of ports(n,view)) {
        if (!byIndex.has(p.a.index)) byIndex.set(p.a.index, []);
        byIndex.get(p.a.index).push(p);
      }
    const outputs = new Set(view.output);
    const centered = window.AxonquillGeometry.centerAttachments(view.indices,byIndex,outputs,g);
    for (const [id, pts] of byIndex) {
      const {dim,label:indexLabel} = indices.get(id);
      const kind = pts.length > 1 ? 'Bond' : 'Open index';
      const wire = svg('g', {'data-index':id,'data-wire':id,role:'button',tabindex:0,
        'aria-label':kind + ' · ' + pts.map(p=>p.n.label).join(', ') + ' · dimension ' + dim,
        'aria-pressed':id === selectedIndex, class:'index-wire'}, wires);
      const route = window.AxonquillGeometry.routeIndex(pts,g,outputs.has(id),centered.has(id) ? 'center' : undefined);
      for (const [position,port] of pts.entries()) {
        indexAngles.set(port.a.id,window.AxonquillGeometry.portAngle(route.anchors[position]));
      }
      for (const d of route.paths) svg('path', { class: 'bond', d }, wire);
      if (route.junction) svg('circle', { cx:route.junction.x, cy:route.junction.y, r:3.5, class:'junction' }, wire);
      for (const path of wire.querySelectorAll('path'))
        svg('path', { class: 'bond-hit', d: path.getAttribute('d') }, wire);
      svg('title',{},wire).textContent = kind + ' · click to select';
      const pos = route.label;
      const name = window.AxonquillGeometry.displayIndexLabel(id,route.openEnd,indexLabel);
      const selected = !sequencePreview && id === selectedIndex;
      const shortText = value => value.length > 22 ? value.slice(0,20) + '…' : value;
      const textWidth = value => Math.max(16,shortText(value).length*6.6+6);
      const size = String(dim);
      const nameWidth = name ? textWidth(name)+9 : 0;
      const width = nameWidth + textWidth(size);
      const left = pos.x - (pos.anchor === 'middle' ? width/2 : 3);
      function drawPart(field, value, x, y) {
        const isLabel = field === 'label';
        const title = 'Edit ' + (isLabel ? 'label' : 'dimension') + ' of ' + id;
        const target = svg('g',{class:'dimension-label', 'data-index':id,
          [isLabel ? 'data-index-label' : 'data-dimension']:id, role:'button',tabindex:0,
          'aria-label':title + ', ' + value},pins);
        if (isLabel && name && !indexLabel) target.dataset.fallbackLabel = name;
        target.classList.toggle('selected-index',selected);
        const width = textWidth(value);
        svg('rect',{x,y:y-12,width,height:15},target);
        svg('text',{x:x+width/2,y,'text-anchor':'middle'},target).textContent = shortText(value);
        svg('title',{},target).textContent = title + ' · double-click or press Enter';
      }
      if (name) {
        drawPart('label',name,left,pos.y);
        const dot = svg('g',{class:'dimension-label index-separator','aria-hidden':true},pins);
        svg('text',{x:left+nameWidth-4.5,y:pos.y,'text-anchor':'middle'},dot).textContent = '·';
      } else if (selected) {
        // Keep the dimension under the pointer when selection reveals the label target.
        const x = pos.anchor === 'middle' ? pos.x-textWidth('Add label')/2 : left;
        // Leave room for the selected bond’s Cut button beside the dimension.
        drawPart('label','Add label',pts.length > 1 ? Math.min(x,left+width-textWidth('Add label')) : x,pos.y-16);
      }
      drawPart('dim',size,left+nameWidth,pos.y);
      const right = left + width;
      if (route.openEnd && view.output.includes(id)) {
        const p=pts[0], {x,y}=route.openEnd;
        svg('circle',{cx:x,cy:y,r:3,class:'pin'},pins);
        const hit=svg('circle',{cx:x,cy:y,r:7,class:'axis-hit','data-port':p.a.id,'data-owner':p.n.id,
          'data-side':p.a.side,'data-x':x,'data-y':y,'data-index':id,tabindex:0,role:'button',
          'aria-label':'Select '+p.n.label+' '+p.a.side+' index'},pins);
        svg('title',{},hit).textContent='Select index · drag to connect · press Enter to edit angle';
      }
      if (!sequencePreview && id === selectedIndex) {
        if (pts.length > 1) cutAnchor = { x: pos.x, right, y: pos.y - 5 };
        for (const [i,p] of pts.entries()) {
          const {x,y} = route.anchors[i];
          const handle = svg('g',{transform:'translate('+x+' '+y+')',role:'button',tabindex:0,
            'data-port-placement':p.a.id,'data-owner':p.n.id,'data-side':p.side,
            'aria-label':'Port placement for '+portLabel(p.n,p.a)+', '+(p.a.port ? 'pinned' : 'Auto'),
            cursor:'grab'},pins);
          svg('circle',{r:12,fill:'transparent'},handle);
          svg('rect',{x:-4.5,y:-4.5,width:9,height:9,rx:1,stroke:'var(--accent)',
            fill:p.a.port?'var(--accent)':'var(--panel)','stroke-width':1.5},handle);
          svg('title',{},handle).textContent='Drag to pin · press Enter to edit angle';
        }
      }
    }
    for (const n of all) {
      const x = n.x * g,
        y = n.y * g,
        w = n.w * g,
        h = n.h * g,
        chosen = !sequencePreview && selection.has(n.id);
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
      const style = appearance(n,view);
      if (n.axes) colors(node, style);
      svg('title', {}, node).textContent = n.axes ? n.label + ' · ' + style.label : n.label;
      svg('rect', { x: x - 4, y: y - 4, width: w + 8, height: h + 8, rx: 7, class: 'outline' }, node);
      nodeBody(style.shape, node, x, y, w, h);
      if (n.kind === 'circuit') drawCircuit(n, node, x, y, g, chosen);
      else nodeContent(n, node, x, y, w, h, g);
      if (n.axes && !sequencePreview) {
        const handles = svg('g',{class:'edge-handles'},node);
        for (const p of proposals(n)) {
          const side=p.a.side, x=p.x, y=p.y;
          const direction = newLegDirection(n,side);
          const h=svg('g',{'data-add-side':side,'data-owner':n.id,'data-side':side,'data-x':x,'data-y':y,
            transform:'translate('+x+' '+y+')',tabindex:0,role:'button','aria-label':'Add '+direction+' index to '+n.label},handles);
          svg('circle',{r:9,class:'edge-touch'},h);
          svg('circle',{r:5.5,class:'edge-dot'},h);
          const plus=icon('plus');
          for (const [key,value] of Object.entries({x:-4,y:-4,width:8,height:8,class:'edge-plus'}))
            plus.setAttribute(key,value);
          h.append(plus);
          svg('title',{},h).textContent='Add '+direction+' index · drag to connect';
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
    if (drag?.mode === 'port' && drag.moved) {
      const guided = all.find(node => node.id === drag.node);
      if (guided) drawPortGuide(guided,pins,g);
    }
    if (sequencePreview) {
      for (const control of world.querySelectorAll('[tabindex]')) {
        control.removeAttribute('tabindex');
        control.removeAttribute('role');
        control.removeAttribute('aria-pressed');
        control.removeAttribute('aria-haspopup');
      }
    }
    if (focused && !sequencePreview)
      [...world.querySelectorAll('[data-node]')]
        .find((e) => e.dataset.node === focused)
        ?.focus({ preventScroll: true });
    if (!sequencePreview && focusedPart) focusCircuitPart(focusedPart);
    if (focusedWire) focusWire(focusedWire);
    if (focusedIndexPart && !sequencePreview) canvasIndexPart(focusedIndexPart.dataset.index,
      focusedIndexPart.hasAttribute('data-index-label') ? 'label' : 'dim')?.focus({preventScroll:true});
    if (focusedPort)
      [...world.querySelectorAll('[data-port-placement]')].find(el => el.dataset.portPlacement === focusedPort)
        ?.focus({preventScroll:true});
    $('empty').hidden = !!view.nodes.length || invalid || !!sequencePreview;
    syncCanvasSettings ??= createCanvasSettings($('zoomOptions'));
    syncCanvasSettings();
    syncFitControl();
    for (const row of inspector.querySelectorAll('.index-row')) {
      const angle = indexAngles.get(row.dataset.axis);
      const field = row.querySelector('[data-index-control="angle"]');
      if (angle === undefined || document.activeElement === field) continue;
      field.value = Number(angle.toFixed(1)) % 360;
      row.querySelector('.index-direction').style.transform = 'rotate(' + angle + 'deg)';
    }
    highlightHoveredIndex();
    cameraView();
  }
  function positionCutBond() {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    const x = cutAnchor && camera.x + cutAnchor.x * camera.z;
    const y = cutAnchor && camera.y + cutAnchor.y * camera.z;
    const restoreFocus = document.activeElement === cutBond;
    cutBond.hidden = !cutAnchor || x < 0 || x > width || y < 0 || y > height;
    if (cutBond.hidden) {
      if (restoreFocus) {
        canvas.focus({preventScroll:true});
        if (selectedIndex) focusWire(selectedIndex);
      }
      return;
    }
    const right = dimensionsVisible ? camera.x + cutAnchor.right * camera.z : x;
    cutBond.style.left = Math.max(4, Math.min(width - 30, right + 4)) + 'px';
    cutBond.style.top = Math.max(15, Math.min(height - 15, y)) + 'px';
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
    let x = Math.round((canvas.clientWidth * 0.38 - camera.x) / (camera.z * board.grid)),
      y = Math.round((canvas.clientHeight * 0.38 - camera.y) / (camera.z * board.grid));
    while (board.nodes.some((n) => x < n.x + n.w + 1 && x + 4 > n.x && y < n.y + n.h + 1 && y + 2 > n.y))
      y += 3;
    return { x, y };
  }
  function insertId() {
    return 'n-' + Array.from(crypto.getRandomValues(new Uint32Array(4)),
      n => n.toString(16).padStart(8, '0')).join('');
  }
  function insertTemplate(id,anchor) {
    const op = {op:'template', template:id};
    if (anchor) Object.assign(op,anchor);
    apply([op], {fit:true, insertKey:'template:' + id});
  }
  function insertFile(kind,anchor) {
    const point = anchor || place();
    pendingFileInserts.set(kind, {key:'object:' + kind, ...point});
    post(kind === 'plot' ? 'importPlot' : 'addCode', {revision, ...point});
  }
  function confirmInserts(nextBoard, nextRevision) {
    const remember = key => {
      recentInserts = [key, ...recentInserts.filter(item => item !== key)].slice(0, recentInsertLimit);
    };
    if (pendingInsert?.id && nextBoard.nodes.some(node => node.id === pendingInsert.id)) {
      remember(pendingInsert.key);
      pendingInsert = undefined;
    }
    if (!board || nextRevision === revision || (!pendingFileInserts.size && pendingInsert?.type !== 'template')) return;

    // Host-generated IDs are only observable in the next board state.
    const oldIds = new Set(board.nodes.map(node => node.id));
    const added = nextBoard.nodes.filter(node => !oldIds.has(node.id));
    const appendOnly = nextBoard.nodes.length === oldIds.size + added.length;
    if (pendingInsert?.type === 'template') {
      const {key, template, x, y} = pendingInsert;
      const expected = template === 'circuit' ? added.length === 1 && added[0].kind === 'circuit'
        : added.length > 1 && added.every(node => node.kind === 'tensor');
      // MERA's leftmost isometry starts two grid cells inside the template.
      const left = template === 'mera' ? x + 2 : x;
      if (appendOnly && expected &&
          Math.min(...added.map(node => node.x)) === left && Math.min(...added.map(node => node.y)) === y)
        remember(key);
      pendingInsert = undefined;
    }
    if (appendOnly && added.length === 1) {
      const [node] = added;
      const request = pendingFileInserts.get(node.kind);
      if (request && node.x === request.x && node.y === request.y) remember(request.key);
    }
    pendingFileInserts.clear();
  }
  function sizeInsertCatalog() {
    const popup = $('popup');
    if (!popup.querySelector('.insert-catalog')) return;
    const bounds = canvas.getBoundingClientRect();
    let {width,height} = bounds;
    if (!sidebar.hidden) {
      const drawer = sidebar.getBoundingClientRect();
      if (drawer.top > bounds.top) height = drawer.top - bounds.top;
      else width = drawer.left - bounds.left;
    }
    popup.style.setProperty('--insert-width', width + 'px');
    popup.style.setProperty('--insert-height', height + 'px');
    popup.style.setProperty('--insert-x', bounds.left + width / 2 + 'px');
    popup.style.setProperty('--insert-y', bounds.top + height / 2 + 'px');
  }
  const insertLayout = new ResizeObserver(sizeInsertCatalog);
  insertLayout.observe(canvas);
  insertLayout.observe($('sidebar'));

  function insertMenu(anchor, initialTab = 'components', restoreFocus) {
    if (invalid || !board) return;
    modal('Insert', container => {
      const body = html('div','insert-catalog');
      container.append(body);
      sizeInsertCatalog();
      const search = html('input', 'insert-search');
      search.type = 'search';
      search.placeholder = 'Search all collections';
      search.setAttribute('aria-label', 'Find an item to insert');
      body.append(search);
      const tabs = html('div','catalog-tabs');
      tabs.setAttribute('role','tablist');
      tabs.setAttribute('aria-label','Component catalog');
      const panels = new Map();
      const tabButtons = new Map();
      const searchHeadings = new Map();
      let activeTab = initialTab;
      for (const [id,label] of [['components','Components'],['examples','Examples'],['custom','Custom blocks']]) {
        const tab = button(label,() => { activeTab = id; updateResults(); },'catalog-tab');
        tab.setAttribute('role','tab');
        tab.setAttribute('aria-controls','catalog-' + id);
        tab.id = 'catalog-tab-' + id;
        tabButtons.set(id,tab);
        tabs.append(tab);
        const panel = html('section','catalog-panel');
        panel.id = 'catalog-' + id;
        panel.setAttribute('role','tabpanel');
        panel.setAttribute('aria-labelledby',tab.id);
        const heading = html('h3','group-title',label);
        panel.append(heading);
        searchHeadings.set(id,heading);
        panels.set(id,panel);
      }
      const results = html('div','catalog-results');
      results.append(...panels.values());
      body.append(tabs,results);
      tabs.addEventListener('keydown', event => {
        const keys = [...tabButtons.keys()];
        const index = keys.indexOf(activeTab);
        const next = {ArrowRight:(index+1)%keys.length, ArrowLeft:(index+keys.length-1)%keys.length,
          Home:0, End:keys.length-1}[event.key];
        if (next === undefined) return;
        event.preventDefault();
        activeTab = keys[next];
        updateResults();
        tabButtons.get(keys[next]).focus();
      });
      const groups = [];
      const entriesByKey = new Map();
      const words = (text) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
      function choices(panelId, entries, searchTerms = '') {
        const panel = panels.get(panelId);
        const list = html('div', 'insert-grid');
        const items = [];
        panel.append(list);
        for (const entry of entries) {
          const [key, label, ico, fn, style, aliases = ''] = entry;
          const id = key.slice(key.indexOf(':') + 1);
          entriesByKey.set(key, entry);
          const b = button(label, () => {
            close();
            fn(id);
          });
          const glyph = icon(ico);
          items.push({button:b, terms:words([searchHeadings.get(panelId).textContent, searchTerms, id, label, aliases].join(' '))});
          if (style) {colors(glyph, style); glyph.classList.add('notation-icon');}
          b.prepend(glyph);
          list.append(b);
        }
        return {panelId,list,items};
      }
      const tensors = choices('components', [
        ['object:tensor', 'General tensor', 'network',
          kind => apply([{op:'add', kind, id:insertId(), ...(anchor || place())}],
            {selectNew:true, insertKey:'object:' + kind})],
        ...Object.entries(notation.primitives).map(([id, primitive]) => {
          const style = notation.appearance({notation:primitive.role,axes:[]},undefined,board.tensorShape);
          return ['primitive:' + id, primitive.label, style.shape, () =>
            apply([{op:'primitive', name:id, id:insertId(), ...(anchor || place())}],
              {selectNew:true, insertKey:'primitive:' + id}), style, primitive.symbol + ' ' + primitive.role];
        }),
      ], 'Tensor');
      const objects = choices('components', [
        [
          'object:note',
          'Note',
          'note',
          (kind) => {
            const id = insertId();
            const operation = { op: 'add', kind, id, text: '', ...(anchor || place()) };
            const insert = () => {
              if (invalid) return;
              if (pending) afterProperties.push(insert);
              else {
                insertedNoteId = id;
                apply([operation], {insertKey:'object:' + kind});
              }
            };
            insert();
          },
          undefined,
          'markdown text math equation latex',
        ],
        ['object:plot', 'Plot from data', 'plot', kind => insertFile(kind,anchor)],
        ['object:code', 'Code reference', 'code', kind => insertFile(kind,anchor)],
        ['object:circuit', 'Quantum circuit', 'layers',
          kind => apply([{op:'add',kind,id:insertId(), ...(anchor || place())}], {selectNew:true,fit:true,insertKey:'object:' + kind}),
          undefined, 'qubit gate wire'],
      ], 'Objects');
      const examples = choices(
        'examples',
        Object.entries(templates).map(([id, [name, glyph]]) => [
          'template:' + id,
          name,
          glyph,
          id => insertTemplate(id,anchor),
          undefined,
          id === 'circuit' ? 'template quantum circuit bell pair qubit measurement' : 'network template',
        ]),
        'Worked example',
      );
      const customs = (board.notations || []).map((n) => [
        'notation:' + n.id,
        n.label,
        n.shape === 'polygon' ? 'network' : n.shape,
        kind => apply([{op:'add', kind, id:insertId(), label:n.label, ...(anchor || place())}],
          {selectNew:true, insertKey:'notation:' + kind}),
        undefined, [n.shape,n.role].filter(Boolean).join(' '),
      ]);
      const customList = customs.length && choices('custom', customs, 'Tensor');
      groups.push(tensors,objects,examples);
      if (customList) groups.push(customList);
      const recents = recentInserts.map(key => entriesByKey.get(key)).filter(Boolean);
      const componentPanel = panels.get('components');
      const history = html('details', 'catalog-history');
      if (recents.length) {
        const recent = choices('components',recents);
        history.append(html('summary','','Recent inserts'), recent.list);
        componentPanel.append(history);
      }
      objects.list.classList.add('catalog-families');
      let browsingTensors = false;
      const family = button('Tensor', () => {
        browsingTensors = true;
        updateResults();
        tensors.items[0].button.focus();
      }, 'tensor-family');
      family.prepend(icon('network'));
      family.append(icon('next'));
      family.setAttribute('aria-controls','catalog-tensors');
      tensors.list.id = 'catalog-tensors';
      objects.list.prepend(family);
      const back = button('Back to components', leaveTensors, 'catalog-back');
      back.prepend(icon('back'));
      componentPanel.prepend(back);
      function leaveTensors() {
        browsingTensors = false;
        updateResults();
        family.focus();
      }
      const noMatches = html('p','panel-hint','No matching items. Try another name.');
      noMatches.setAttribute('role','status');
      noMatches.hidden = true;
      const footer = html('footer', 'catalog-footer');
      const returnToCustom = focus => insertMenu(anchor,'custom',focus);
      const manage = button('New custom block', () =>
        notationForm(undefined,returnToCustom), 'field-apply');
      footer.append(manage);
      const customPanel = panels.get('custom');
      const empty = html('p','panel-hint','No custom blocks yet.');
      customPanel.append(empty,footer);
      for (const [i, definition] of (board.notations || []).entries()) {
        const insert = customList.items[i].button;
        insert.dataset.notationId = definition.id;
        const row = html('div','catalog-manage-row');
        insert.replaceWith(row);
        const editLabel = 'Edit ' + definition.label;
        const deleteLabel = 'Delete ' + definition.label;
        const edit = inspectorIcon('edit',editLabel,() =>
          notationForm(definition,returnToCustom));
        const remove = inspectorIcon('deleteIndex',deleteLabel,() =>
          confirmDeleteNotation(definition,returnToCustom));
        const {liveInstances,savedInstances} = notation.notationUsage(board,definition.id);
        remove.disabled = Boolean(liveInstances || savedInstances);
        row.append(insert,edit,remove);
        if (remove.disabled) remove.title = 'This block is in use on the canvas or in a saved step.';
      }
      results.append(noMatches);
      function showTab(id) {
        activeTab = id;
        for (const [key,panel] of panels) {
          const selected = key === id;
          panel.hidden = !selected;
          tabButtons.get(key).setAttribute('aria-selected',String(selected));
          tabButtons.get(key).tabIndex = selected ? 0 : -1;
        }
      }
      function updateResults() {
        results.scrollTop = 0;
        const query = words(search.value);
        const searching = Boolean(query.length);
        const matchedPanels = new Set();
        history.hidden = searching || browsingTensors;
        for (const {panelId,list,items} of groups) {
          for (const {button,terms} of items)
            button.hidden = !query.every(word => terms.some(term => term.startsWith(word)));
          list.hidden = items.every(item => item.button.hidden);
          if (!list.hidden) matchedPanels.add(panelId);
        }
        for (const [id,heading] of searchHeadings) {
          heading.hidden = !searching;
          if (searching) panels.get(id).hidden = !matchedPanels.has(id);
        }
        if (!searching) {
          showTab(activeTab);
          tensors.list.hidden = !browsingTensors;
          objects.list.hidden = browsingTensors;
        }
        family.hidden = searching || browsingTensors;
        back.hidden = !browsingTensors || searching;
        family.setAttribute('aria-expanded',String(browsingTensors));
        empty.hidden = searching || Boolean(customs.length);
        tabs.hidden = searching || browsingTensors;
        customPanel.querySelectorAll('.catalog-manage-row .square,.catalog-footer').forEach(item => item.hidden = searching);
        noMatches.hidden = !searching || Boolean(matchedPanels.size);
      }
      updateResults();
      search.addEventListener('input', updateResults);
      for (const element of [results,search]) element.addEventListener('keydown', event => {
        if (event.key !== 'Escape' || !browsingTensors || search.value) return;
        event.preventDefault();
        event.stopPropagation();
        leaveTensors();
      });
      search.addEventListener('keydown', e => {
        const match = [...results.querySelectorAll('.insert-grid button')].find(item => !item.disabled && item.checkVisibility());
        if (!match || !['Enter','ArrowDown'].includes(e.key)) return;
        e.preventDefault();
        if (e.key === 'Enter') match.click(); else match.focus();
      });
      requestAnimationFrame(() => {
        const target = restoreFocus && [...body.querySelectorAll('button')].find(item => typeof restoreFocus === 'string' ? item.title === restoreFocus : item.dataset.notationId === restoreFocus.id);
        (target || search).focus();
      });
    });
  }
  function submitCatalogChange(container, submit, operation, matches, onSuccess) {
    const error = container.querySelector('[role="alert"]');
    const fields = [...container.querySelectorAll('input:enabled, select:enabled')];
    let sent = false;
    error.textContent = '';
    for (const field of fields) field.disabled = true;
    submit.disabled = true;
    const send = () => {
      if (!container.isConnected || !$('popup').open) return;
      if (pending || flushProperties()) {
        afterProperties.push(send);
        return;
      }
      sent = true;
      apply([operation]);
    };
    catalogSubmission = {
      confirm() {
        if (!sent || !matches(board)) return;
        catalogSubmission = undefined;
        if (container.isConnected && $('popup').open) onSuccess();
      },
      reject(message) {
        catalogSubmission = undefined;
        if (!container.isConnected || !$('popup').open) return;
        for (const field of fields) field.disabled = false;
        submit.disabled = false;
        error.textContent = message;
        submit.focus();
      },
    };
    send();
  }
  function catalogCancel(container,returnToCatalog) {
    container.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      returnToCatalog();
    });
    return button('Cancel',returnToCatalog);
  }
  function notationForm(existing,returnToCatalog) {
    modal(existing ? 'Edit custom block' : 'New custom block', body => {
      const form = submitForm(body,existing ? 'Save changes' : 'Create custom block', form => {
        const label = field(form,'Display name',existing?.label || '');
        const id = field(form,'Kind identifier',existing?.id || '');
        id.disabled = Boolean(existing);
        label.required = id.required = true;
        label.addEventListener('input', () => {
          label.setCustomValidity('');
          if (!existing && !id.dataset.edited) {
            id.setCustomValidity('');
            id.value = label.value.toLowerCase().trim().replace(/[^a-z0-9]+/g,'-');
          }
        });
        id.addEventListener('input', () => { id.dataset.edited = 'true'; id.setCustomValidity(''); });
        const shapes = [['rect','Rectangle'],['ellipse','Ellipse'],['triangle','Triangle'],['diamond','Diamond']];
        if (existing?.shape === 'polygon') shapes.push(['polygon','Polygon']);
        return {label,id,shape:field(form,'Shape',existing?.shape || 'rect','select',shapes)};
      }, ({label,id,shape}) => {
        const name = label.value.trim(), kind = id.value.trim();
        if (!name || !kind) {
          const missing = name ? id : label;
          missing.setCustomValidity(name ? 'Enter an identifier.' : 'Enter a display name.');
          missing.reportValidity();
          return;
        }
        let operation;
        if (existing) {
          const current = board.notations.find(item => item.id === kind);
          if (current?.label === name && current.shape === shape.value)
            return returnToCatalog({id:kind});
          if (!current || current.label !== existing.label || current.shape !== existing.shape) {
            error.textContent = 'This definition changed. Return to Custom blocks to review it.';
            return;
          }
          const changes = {label:name};
          if (shape.value !== 'polygon') changes.shape = shape.value;
          operation = {op:'updateNotation',id:existing.id,changes};
        } else {
          if (['tensor','note','equation','plot','code','circuit'].includes(kind) ||
              board.notations.some(n => n.id === kind)) {
            id.setCustomValidity('Choose an unused identifier.');
            id.reportValidity();
            return;
          }
          operation = {op:'defineNotation',notation:{id:kind,label:name,shape:shape.value}};
        }
        const matches = board => board.notations.some(item =>
          item.id === kind && item.label === name && item.shape === shape.value);
        submitCatalogChange(form,form.querySelector('[type=submit]'),operation,matches,
          () => returnToCatalog({id:kind}));
      });
      const error = html('p','catalog-error');
      error.setAttribute('role','alert');
      form.append(error,catalogCancel(form,() => returnToCatalog(existing ? 'Edit ' + existing.label : 'New custom block')));
      form.querySelector('input').focus();
    });
  }
  function confirmDeleteNotation(definition,returnToCatalog) {
    modal('Delete custom block', body => {
      body.append(html('p','','Delete “' + definition.label + '” from this board?'));
      const actions = html('div','catalog-actions');
      const cancel = catalogCancel(actions,() => returnToCatalog('Delete ' + definition.label));
      const error = html('p','catalog-error');
      error.setAttribute('role','alert');
      const remove = button('Delete block',() => {
        const current = board.notations.find(item => item.id === definition.id);
        if (!current || current.label !== definition.label || current.shape !== definition.shape) {
          error.textContent = 'This definition changed. Return to Custom blocks to review it.';
          return;
        }
        const usage = notation.notationUsage(board,definition.id);
        if (usage.liveInstances || usage.savedInstances) {
          error.textContent = 'This block is in use on the canvas or in a saved step.';
          return;
        }
        submitCatalogChange(actions,remove,{op:'deleteNotation',id:definition.id},
          board => !board.notations.some(n => n.id === definition.id),() => returnToCatalog('New custom block'));
      },'danger');
      actions.append(error,cancel,remove);
      body.append(actions);
      cancel.focus();
    });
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
    const split = mode === 'split';
    modal(split ? 'Split tensor' : 'Fuse open axes', (body) => {
      const form = submitForm(
        body,
        split ? 'Split tensor' : 'Fuse axes',
        (form) => {
          const method =
            split
              ? field(form, 'Factorization', 'svd', 'select', [
                  ['svd', 'SVD'],
                  ['qr', 'QR'],
                ])
              : null;
          form.append(
            html(
              'p',
              'panel-hint',
              split
                ? 'Choose the left factor’s axes. The rest go to the right.'
                : 'Select at least two open axes.',
            ),
          );
          const inputs = [];
          for (const a of n.axes) {
            const v = axisDetails(n, a);
            if (!split && !v.open) continue;
            const label = html('label', 'check-row'),
              cb = html('input');
            cb.type = 'checkbox';
            cb.value = a.id;
            cb.setAttribute('aria-describedby', 'axisDialogMessage');
            inputs.push(cb);
            label.append(cb, document.createTextNode(v.label + ' · ' + v.info));
            form.append(label);
          }
          const message = html('p', 'panel-hint error');
          message.id = 'axisDialogMessage';
          message.setAttribute('role', 'alert');
          message.hidden = true;
          form.append(message);
          const showMessage = (text) => {
            message.hidden = !text;
            message.textContent = text;
          };
          form.addEventListener('change', () => showMessage(''));
          return { method, inputs, showMessage };
        },
        ({ method, inputs, showMessage }) => {
          const submit = form.querySelector('[type="submit"]');
          if (submit.disabled) return;
          const ids = inputs.filter((i) => i.checked).map((i) => i.value);
          const operation = split
            ? { op: 'split', id: n.id, left: ids, method: method.value }
            : { op: 'fuse', id: n.id, axes: ids };
          let matchesResult;
          let before;
          const isOpen = () => form.closest('dialog')?.open;
          const reject = (message) => {
            axisSubmission = undefined;
            submit.disabled = false;
            if (!isOpen()) return;
            showMessage(message);
            if (!form.contains(document.activeElement)) submit.focus();
          };
          axisSubmission = {
            reject,
            confirm: (nextBoard) => {
              // A rejection also sends a board snapshot. Wait for the actual transform.
              if (!matchesResult?.(nextBoard)) return;
              axisSubmission = undefined;
              if (split) {
                editSelectionAfter = before;
                autoFitAfter = true;
              }
              if (isOpen()) close();
            },
          };
          const send = () => {
            if (!isOpen()) {
              axisSubmission = undefined;
              return;
            }
            if (invalid) {
              reject('Fix the board JSON before retrying.');
              return;
            }
            const current = board.nodes.find((node) => node.id === n.id);
            if (!current?.axes) {
              reject('This tensor is no longer available. Close this dialog and select a tensor.');
              return;
            }
            if (ids.some(id => !current.axes.some(axis =>
              axis.id === id && (split || axisDetails(current, axis).open)))) {
              reject('A selected axis is unavailable. Change your selection or reopen this dialog for the current axes.');
              return;
            }
            if (split ? (!ids.length || ids.length === current.axes.length) : ids.length < 2) {
              reject(split ? 'Choose some, but not all, axes.' : 'Choose at least two axes.');
              return;
            }
            if (pending || flushProperties()) {
              afterProperties.push(send);
              return;
            }
            before = new Set(board.nodes.map(node => node.id));
            const right = current.axes.map(axis => axis.id).filter(id => !ids.includes(id));
            matchesResult = ({ nodes }) => {
              const original = nodes.find(node => node.id === n.id);
              if (!split) return original?.axes?.some(axis =>
                axis.factors?.length === ids.length && axis.factors.every((factor, i) => factor.axis.id === ids[i]));
              if (original) return false;
              const factors = nodes.filter(node => !before.has(node.id) && node.axes);
              const factorFor = (partition) => factors.find(node =>
                partition.every(id => node.axes.some(axis => axis.id === id)));
              const left = factorFor(ids);
              const last = factorFor(right);
              if (!left || !last || left === last) return false;
              const directBond = left.axes.some(axis => !ids.includes(axis.id) &&
                last.axes.some(other => other.index === axis.index));
              return directBond === (operation.method === 'qr');
            };
            apply([operation]);
          };
          showMessage('');
          submit.disabled = true;
          send();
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
            'Direction',
            newLegDirection(n,'bottom'),
            'select',
            directionOptions(),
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
  function documentAction(action, details) {
    if (sequencePreview) return;
    if (pending || flushProperties()) afterProperties.push(() => documentAction(action, details));
    else post(action, action === 'pickSource' ? {...details,revision} : details);
  }
  function inspectorDisclosure(key, classes) {
    const section = html('details', classes);
    section.open = sectionOpen[key];
    section.addEventListener('toggle', () => {
      if (section.isConnected && sectionOpen[key] !== section.open) {
        sectionOpen[key] = section.open;
        saveView();
      }
    });
    return section;
  }
  function details(n) {
    const f = html('form', 'fields');
    inspector.append(f);
    const fields = n.kind === 'circuit' ? {} : {label:field(f,'Label',n.label)};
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
      fields.path = field(f, n.pathBase === 'absolute' ? 'File path' :
        n.pathBase === 'board' ? 'Path from board folder' : 'Workspace path', n.path);
      fields.symbol = field(f, 'Symbol', n.symbol || '');
      f.append(button('Choose source file…',() => documentAction('pickSource',{id:n.id})));
    }
    if (n.kind === 'plot') {
      fields.xLabel = field(f, 'Horizontal axis', n.xLabel || '');
      fields.yLabel = field(f, 'Vertical axis', n.yLabel || '');
    }
    const geometry = inspectorDisclosure('geometry', 'geometry-fields');
    geometry.append(html('summary', '', 'Geometry'));
    f.append(geometry);
    for (const [a, b] of [
      ['w', 'h'],
      ['x', 'y'],
    ]) {
      const row = html('div', 'row');
      geometry.append(row);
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
      const hint = input.type === 'number' ? html('small','field-error') : null;
      if (hint) {
        hint.id = 'property-error-' + key;
        hint.hidden = true;
        input.parentElement.append(hint);
        input.setAttribute('aria-describedby',hint.id);
      }
      function showValidity(valid) {
        input.setAttribute('aria-invalid',String(!valid));
        if (hint) {
          hint.hidden = valid;
          if (!valid) {
            hint.textContent = (key === 'w' || key === 'h' ? 'Enter a positive whole number.' : 'Enter a whole number.')
              + ' The board still uses ' + input.dataset.initial + '.';
          }
        }
      }
      if (previous) {
        input.value = previous.raw;
        showValidity(previous.valid);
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
        showValidity(valid);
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
          e.stopPropagation();
          const edits = drafts.get(n.id);
          edits.delete(key);
          if (!edits.size) drafts.delete(n.id);
          input.value = input.dataset.initial;
          showValidity(true);
          notice('');
          draw();
        }
      });
    }
  }
  function transformActions(n) {
    if (!n.axes || n.axes.length < 2) return [];
    const actions = [['Split', () => axisDialog(n, 'split'), '', 'split']];
    if (n.axes.filter((a) => axisDetails(n, a).open).length >= 2)
      actions.push(['Fuse', () => axisDialog(n, 'fuse'), '', 'fuse']);
    if (new Set(n.axes.map((a) => a.index)).size < n.axes.length)
      actions.push(['Trace', () => apply([{ op: 'contract', ids: [n.id] }], { selectNew: true }), '', 'trace']);
    return actions;
  }
  function selectedNodes() {
    return board?.nodes.filter((n) => selection.has(n.id)) || [];
  }
  function selectionActionGroups(nodes) {
    if (!nodes.length) return [];
    const ids = nodes.map((n) => n.id);
    const edit = [], transform = [];
    if (nodes.length === 1) {
      const [n] = nodes;
      const label = n.kind === 'equation' || n.kind === 'note' ? 'Edit ' + n.kind : 'Edit properties';
      edit.push([label, () => editObject(n), '', 'edit']);
      if (n.kind === 'code' && n.path.trim()) edit.push(['Open code', () => documentAction('openCode', { id:n.id }), '', 'code']);
      if (n.kind === 'plot' && n.path.trim()) edit.push(['Refresh from file', () => refreshPlotAction(n.id), '', 'refresh']);
      if (n.axes) edit.push(['Add index', () => addLeg(n), '', 'plus']);
      transform.push(...transformActions(n));
    } else {
      if (nodes.every((n) => n.axes))
        transform.push(['Contract', () => apply([{ op: 'contract', ids }], { selectNew: true }), '', 'contract']);
      transform.push(['Align & Distribute', () => alignMenu(ids), '', 'align']);
    }
    return [edit, transform,
      [['Copy', () => clipboardAction('copy')], ['Cut', () => clipboardAction('cut')], ['Paste', () => clipboardAction('paste')]],
      [['Deselect', () => { selected([]); canvas.focus(); }],
        ['Duplicate', () => apply([{ op: 'clone', ids }], { selectNew: true, fit: true })],
        ['Delete', () => apply([{ op: 'delete', ids }]), 'danger']]];
  }
  const selectionMenu = $('selectionMenu');
  const selectionTools = $('selectionTools');
  let toolbarActions = [];
  let overflowGroups = [];
  let selectionGroups = [];
  function fitSelectionTools() {
    const buttons = [...selectionTools.querySelectorAll('[data-selection-action]')];
    const focused = document.activeElement;
    const direct = new Set(buttons.map(b => b.getAttribute('aria-label')));
    const hasSecondary = selectionGroups.some(group => group.some(([name]) => !direct.has(name)));
    selectionMenu.hidden = !hasSecondary;
    for (const button of buttons) button.hidden = false;
    // Keep the first contextual action available even at the narrowest width.
    for (let i = buttons.length - 1; i > 0 && selectionTools.scrollWidth > selectionTools.clientWidth; i--) {
      buttons[i].hidden = true;
      direct.delete(buttons[i].getAttribute('aria-label'));
      selectionMenu.hidden = false;
    }
    overflowGroups = selectionGroups.map(group => group.filter(([name]) => !direct.has(name)));
    if (buttons.includes(focused) && focused.hidden) selectionMenu.focus({preventScroll:true});
    if (focused === selectionMenu && selectionMenu.hidden) (buttons[0] || canvas).focus({preventScroll:true});
  }
  new ResizeObserver(fitSelectionTools).observe(selectionTools);
  function renderSelectionTools(groups) {
    selectionGroups = groups;
    const direct = groups.flat().filter(([, , , glyph]) => glyph);
    const existing = [...selectionTools.querySelectorAll('[data-selection-action]')];
    const focused = document.activeElement;
    if (direct.length !== existing.length || direct.some(([label], i) => label !== existing[i].getAttribute('aria-label'))) {
      for (const b of existing) b.remove();
      for (const [label, , variant, glyph] of direct) {
        const b = button('', () => toolbarActions.find(([name]) => name === label)?.[1](),
          ('square ' + (variant || '')).trim(), label);
        b.dataset.selectionAction = glyph;
        b.setAttribute('aria-label', label);
        if (glyph === 'contract') b.id = 'contractSelection';
        b.append(icon(glyph));
        selectionMenu.before(b);
      }
      fitSelectionTools();
      if (existing.includes(focused)) {
        const replacement = [...$('selectionTools').querySelectorAll('[data-selection-action]')]
          .find(b => b.dataset.selectionAction === focused.dataset.selectionAction);
        (replacement && !replacement.hidden ? replacement : selectionMenu.hidden ? canvas : selectionMenu).focus({preventScroll:true});
      }
    } else fitSelectionTools();
    toolbarActions = direct;
  }
  function alignMenu(ids) {
    const owner = document.activeElement;
    const align = (label, axis, anchor) => [label, () => arrangeSelection({op:'align', ids, axis, anchor})];
    const distribute = (label, axis) => [label, () => arrangeSelection({op:'distribute', ids, axis})];
    const {left, bottom} = owner.getBoundingClientRect();
    showMenu('Align & Distribute', [
      [align('Align left', 'x', 'start'), align('Align horizontal centers', 'x', 'center'), align('Align right', 'x', 'end')],
      [align('Align top', 'y', 'start'), align('Align vertical centers', 'y', 'center'), align('Align bottom', 'y', 'end')],
      ids.length >= 3 ? [distribute('Distribute horizontally', 'x'), distribute('Distribute vertically', 'y')] : [],
    ], left, bottom, owner);
  }
  function arrangeSelection(op) {
    if (flushProperties() || propertyBatch) {
      afterProperties.push(() => arrangeSelection(op));
      return;
    }
    const ids = new Set(op.ids);
    const nodes = board.nodes.filter(node => ids.has(node.id));
    if (nodes.length !== op.ids.length) return;
    const changes = window.AxonquillGeometry.arrangement(nodes, op);
    if (!changes) {
      notice('There is not enough space between the outer objects to distribute without overlap.', true);
      return;
    }
    if (changes.length) apply([op]);
    else notice(op.op === 'align' ? 'Objects are already aligned.' : 'Objects are already evenly spaced.');
  }
  function refreshPlotAction(id) {
    if (flushProperties() || propertyBatch) {
      afterProperties.push(() => refreshPlotAction(id));
      return;
    }
    if (pending) return;
    pending = true;
    post('refreshPlot',{id,revision});
  }
  function properties() {
    const scroll = inspector.hidden || $('sidebar').hidden ? sidebarScroll.inspector : inspector.scrollTop;
    const active = document.activeElement;
    const activeRow = active?.closest('.index-row');
    if (editOrigin && !selection.size && !selectedIndex) {
      if (sidebar.contains(active)) canvas.focus({preventScroll:true});
      editOrigin = undefined;
    }
    renderProperties();
    updateSidebar();
    if (!inspector.hidden) {
      inspector.scrollTop = scroll || 0;
      if (activeRow && !inspector.contains(activeRow)) {
        const row = [...inspector.querySelectorAll('.index-row')].find(item => item.dataset.axis === activeRow.dataset.axis);
        const control = active.dataset.indexControl && row?.querySelector('[data-index-control="' + active.dataset.indexControl + '"]');
        (control && !control.disabled ? control : row || inspector.querySelector('.index-fields summary'))?.focus({preventScroll:true});
      }
    }
  }
  function indexOccurrences(id) {
    return board.nodes.flatMap(node => (node.axes || []).filter(axis => axis.index === id).map(axis => ({node,axis})));
  }
  function syncIndexRows() {
    const rows = [...inspector.querySelectorAll('.index-row')];
    const active = rows.find(row => row.dataset.axis === indexInspectorAxis && row.dataset.index === selectedIndex)
      ?? rows.find(row => row.dataset.index === selectedIndex);
    rows.forEach((row, i) => {
      const current = row === active;
      if (current) row.setAttribute('aria-current','true');
      else row.removeAttribute('aria-current');
      row.tabIndex = row === active || (!active && i === 0) ? 0 : -1;
    });
  }
  function focusIndexRow(node, axis) {
    if (selectedIndex === axis.index && indexInspectorAxis === axis.id) return;
    selectedIndex = axis.index;
    indexInspectorNode = node.id;
    indexInspectorAxis = axis.id;
    post('selection',{ids:[],index:axis.index});
    renderSelectionTools(indexActionGroups(axis.index));
    syncIndexRows();
    draw();
  }
  function indexIcon(key, label, run, variant = '') {
    const control = button('',run,'index-icon ' + variant,label);
    control.setAttribute('aria-label',label);
    control.append(icon(key));
    return control;
  }
  function submitIndexEdit(operation) {
    if (pending || flushProperties()) {
      afterProperties.push(() => submitIndexEdit(operation));
      return;
    }
    apply([operation]);
  }
  function connectIndexMenu(axis, dim, trigger) {
    const occurrences = new Map();
    for (const node of board.nodes) for (const candidate of node.axes || []) {
      occurrences.set(candidate.index,(occurrences.get(candidate.index) || 0) + 1);
    }
    const dimensions = new Map(board.indices.map(index => [index.id,index.dim]));
    const outputs = new Set(board.output);
    const compatible = board.nodes.flatMap(node => (node.axes || [])
      .filter(candidate => candidate.id !== axis.id && outputs.has(candidate.index) &&
        dimensions.get(candidate.index) === dim && occurrences.get(candidate.index) === 1)
      .map(candidate => [portLabel(node,candidate), () => {
        submitIndexEdit({op:'connect',a:axis.id,b:candidate.id,attachment:'center'});
      }]));
    const {left,bottom} = trigger.getBoundingClientRect();
    if (compatible.length) showMenu('Connect index',[compatible],left,bottom,trigger);
    else notice('No matching open index.');
  }
  function renderIndices(node) {
    const section = inspectorDisclosure('indices', 'geometry-fields index-fields');
    const title = html('summary','','Indices');
    title.append(html('span','index-count',String(node.axes.length)));
    section.append(title);
    const list = html('div','index-list');
    section.append(list);
    inspector.append(section);
    for (const [position,axis] of node.axes.entries()) {
      const index = board.indices.find(item => item.id === axis.index);
      const peers = indexOccurrences(index.id).filter(item => item.axis.id !== axis.id);
      const name = 'Index ' + (position+1);
      const row = html('div','index-row');
      row.dataset.axis = axis.id;
      row.dataset.index = index.id;
      row.setAttribute('role','group');
      row.setAttribute('aria-label',name);
      const angle = axis.port?.angle ?? indexAngles.get(axis.id) ?? 0;
      const arrow = icon('indexDirection');
      arrow.classList.add('index-direction');
      arrow.style.transform = 'rotate(' + angle + 'deg)';
      const angleBox = html('div','index-angle');
      function input(key,label,value,commit) {
        const field = html('input');
        field.dataset.indexControl = key;
        field.setAttribute('aria-label',label);
        field.title = label;
        field.value = value;
        field.addEventListener('input', () => field.setCustomValidity(''));
        field.addEventListener('change', () => {
          const next = field.value.trim();
          try { commit(next); }
          catch (error) {
            field.setCustomValidity(error.message);
            field.reportValidity();
          }
        });
        field.addEventListener('keydown', event => {
          if (event.key === 'Enter') {
            event.preventDefault();
            event.stopPropagation();
            field.blur();
            field.focus();
          } else if (event.key === 'Escape' && (field.value !== String(value) || !field.validity.valid)) {
            event.stopPropagation();
            field.value = value;
            field.setCustomValidity('');
          }
        });
        return field;
      }
      const angleInput = input('angle',name + ' angle, degrees clockwise from top',Number(angle.toFixed(1)) % 360, value => {
        const degrees = Number(value);
        if (!value || !Number.isFinite(degrees) || degrees < 0 || degrees >= 360) {
          throw new Error('Enter an angle from 0 up to 360 degrees.');
        }
        if (degrees !== angle) submitIndexEdit({op:'setPort',axis:axis.id,port:{angle:degrees}});
      });
      angleInput.inputMode = 'decimal';
      const unit = html('span','','°');
      unit.setAttribute('aria-hidden','true');
      const reset = indexIcon('resetPort',axis.port ? 'Restore automatic angle' : 'Auto is active',
        () => submitIndexEdit({op:'setPort',axis:axis.id,port:null}));
      reset.dataset.indexControl = 'auto';
      reset.disabled = !axis.port;
      angleBox.append(angleInput,unit,reset);
      const label = input('label',name + ' label',index.label ?? '', value => {
        if (value !== (index.label ?? '')) submitIndexEdit({op:'setIndexLabel',index:index.id,label:value,expected:index.label ?? ''});
      });
      label.placeholder = window.AxonquillGeometry.displayIndexLabel(index.id,!peers.length) || 'Add label';
      const dim = input('dimension',name + ' dimension',String(index.dim), value => {
        const dimension = parseDimension(value);
        if (dimension !== index.dim) submitIndexEdit({op:'setDimension',index:index.id,dim:dimension,expected:index.dim});
      });
      let connection;
      if (peers.length) {
        const names = peers.map(item => item.node.label).join(', ');
        connection = indexIcon('disconnectIndex','Disconnect ' + name + ' from ' + names,
          () => submitIndexEdit({op:'disconnect',axis:axis.id}), 'index-peer');
        const peerLabel = html('span','index-peer-label',peers.length === 1 ? names : peers.length + ' links');
        peerLabel.setAttribute('aria-hidden','true');
        connection.append(peerLabel);
      } else {
        connection = indexIcon('connectIndex','Connect ' + name,() => connectIndexMenu(axis,index.dim,connection));
        connection.disabled = !board.output.includes(index.id);
        connection.setAttribute('aria-haspopup','menu');
      }
      connection.dataset.indexControl = 'connection';
      const remove = indexIcon('deleteIndex','Delete ' + name + (peers.length ? ' and its connected axes' : ''),
        () => submitIndexEdit({op:'deleteIndex',index:index.id}),'danger');
      remove.dataset.indexControl = 'delete';
      function caption(text, control) {
        const wrap = html('label','index-value');
        wrap.append(html('span','',text),control);
        return wrap;
      }
      row.append(arrow,angleBox,caption('Label',label),caption('Dim.',dim),connection,remove);
      if (axis.factors) {
        const unfuse = button('Unfuse',() => submitIndexEdit({op:'unfuse',id:node.id,axis:axis.id}),'index-unfuse');
        unfuse.dataset.indexControl = 'unfuse';
        row.append(unfuse);
      }
      row.addEventListener('focusin',() => focusIndexRow(node,axis));
      row.addEventListener('click',event => {
        if (!event.target.closest('input,button')) row.focus({preventScroll:true});
      });
      row.addEventListener('pointerenter',() => {
        hoveredIndex = index.id;
        highlightHoveredIndex();
      });
      row.addEventListener('pointerleave',() => {
        hoveredIndex = undefined;
        highlightHoveredIndex();
      });
      row.addEventListener('keydown',event => {
        if (event.target !== row || !['ArrowUp','ArrowDown','Home','End'].includes(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        const target = {ArrowUp:row.previousElementSibling,ArrowDown:row.nextElementSibling,
          Home:list.firstElementChild,End:list.lastElementChild}[event.key];
        target?.focus();
      });
      list.append(row);
    }
    syncIndexRows();
  }
  function highlightHoveredIndex() {
    for (const wire of world.querySelectorAll('[data-wire]')) {
      wire.classList.toggle('wire-hovered',wire.dataset.wire === hoveredIndex);
    }
  }
  function renderProperties() {
    inspector.replaceChildren();
    const nodes = selectedNodes();
    const index = board?.indices.find(index => index.id === selectedIndex);
    renderSelectionTools(currentSelectionActions());
    if (index && !invalid && !nodes.length) {
      const occurrences = board.nodes.flatMap(node => (node.axes || [])
        .filter(axis => axis.index === index.id).map(axis => ({node,axis})));
      const heading = html('div','sectionhead');
      const dismiss = button('Deselect', () => { selected([]); canvas.focus(); });
      dismiss.setAttribute('aria-label','Deselect index');
      heading.append(html('h2','',occurrences.length > 1 ? 'Bond' : 'Open index'),dismiss);
      inspector.append(heading);
      const settings = group(inspector, 'Index properties');
      const output = button('Keep as output', () => toggleIndexOutput(index.id));
      output.setAttribute('aria-pressed',String(board.output.includes(index.id)));
      settings.append(output);
      const owner = occurrences.find(item => item.node.id === indexInspectorNode)?.node ?? occurrences[0]?.node;
      if (owner) renderIndices(owner);
      return;
    }
    if (nodes.length !== 1 || invalid) {
      inspector.append(html('p','panel-hint','Select one canvas object or index.'));
      return;
    }
    const [n] = nodes;
    const head = html('div', 'sectionhead');
    head.append(
      html(
        'h2',
        '',
        board.notations.find((t) => t.id === n.kind)?.label || n.kind[0].toUpperCase() + n.kind.slice(1),
      ),
    );
    const actions = html('div', 'inspector-actions');
    actions.append(inspectorIcon('fit', 'Fit selection', fitSelected));
    head.append(actions);
    inspector.append(head);
    details(n);
    if (n.kind === 'plot') {
      const source = group(inspector, 'Data source');
      source.append(html('p','panel-hint', n.path || 'Snapshot has no linked file.'));
      if (n.xColumn && n.yColumn) {
        source.append(html('p','panel-hint','Columns: ' + n.xColumn + ' → ' + n.yColumn));
      }
      source.append(button('Choose data file…',() => documentAction('pickSource',{id:n.id})));
    }
    if (!n.axes) return;
    renderIndices(n);
  }
  function inspectorIcon(glyph, label, run) {
    const control = button('', run, 'square', label);
    control.setAttribute('aria-label', label);
    control.append(icon(glyph));
    return control;
  }
  function setTool(value) {
    tool = value;
    canvas.classList.toggle('hand', !!sequencePreview || tool === 'hand' || space);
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
    world.querySelector('.circuit-drop')?.remove();
  }
  function circuitDrop(d, event) {
    const node = circuitNode(d.part.node);
    const gate = node?.gates.find(item => item.id === d.part.gate);
    if (!gate) return;
    const grid = board.grid;
    const layout = window.AxonquillCircuit.layoutCircuit(node,grid);
    const pointer = cell(event);
    const column = layout.columnAt((pointer.x-node.x)*grid);
    const row = layout.wireAt((pointer.y-node.y)*grid);
    const wire = node.wires[row];
    if (column === null || !wire) return;
    const {endpoint,index} = d.part;
    const from = endpoint === 'control' ? gate.controls[index].wire : endpoint === 'condition' ? gate.condition.wire
      : endpoint === 'bit' ? gate.bit : gate.targets[endpoint === 'target' ? index : 0];
    const oldRow = node.wires.findIndex(item => item.id === from);
    if (column === gate.col && row === oldRow) return;
    const endpointWires = [...gate.targets,...(gate.controls ?? []).map(control => control.wire)];
    if (wire.kind !== node.wires[oldRow].kind || (wire.id !== from && endpointWires.includes(wire.id) && endpoint)) return;
    return {column,wire:wire.id,row,offset:row-oldRow};
  }
  function previewCircuitDrop(d, event) {
    world.querySelector('.circuit-drop')?.remove();
    const drop = circuitDrop(d,event);
    if (!drop) return;
    const node = circuitNode(d.part.node);
    const grid = board.grid;
    const layout = window.AxonquillCircuit.layoutCircuit(node,grid);
    const cx = node.x*grid + layout.xForColumn(drop.column);
    const cy = node.y*grid + layout.yForWire(drop.row);
    svg('circle',{class:'circuit-drop',cx,cy,r:grid/3},world);
  }
  function moveCircuitPart(part, drop) {
    const node = circuitNode(part.node);
    const gate = node?.gates.find(item => item.id === part.gate);
    if (!gate || !drop) return;
    const {endpoint,index} = part;
    const changes = {col:drop.column};
    if (endpoint === 'target') changes.targets = gate.targets.map((wire,i) => i === index ? drop.wire : wire);
    else if (endpoint === 'control') changes.controls = gate.controls.map((control,i) =>
      i === index ? {...control,wire:drop.wire} : control);
    else if (endpoint === 'condition') changes.condition = {...gate.condition,wire:drop.wire};
    else if (endpoint === 'bit') changes.bit = drop.wire;
    else if (drop.offset) {
      function shift(id) {
        const i = node.wires.findIndex(item => item.id === id);
        const wire = node.wires[i + drop.offset];
        if (wire?.kind !== node.wires[i].kind) throw new Error('Move the gate to matching wire types or drag its endpoints separately.');
        return wire.id;
      }
      try {
        changes.targets = gate.targets.map(shift);
        if (gate.controls) changes.controls = gate.controls.map(control => ({...control,wire:shift(control.wire)}));
        if (gate.condition) changes.condition = {...gate.condition,wire:shift(gate.condition.wire)};
        if (gate.bit) changes.bit = shift(gate.bit);
      } catch (error) {
        notice(error.message,true);
        return;
      }
    }
    circuitAction(part,'updateCircuitGate',{gateId:gate.id,changes});
  }
  function nudgeCircuitPart(part, dx, dy) {
    const node = circuitNode(part.node);
    if (node && part.type === 'slot') {
      const layout = window.AxonquillCircuit.layoutCircuit(node,board.grid);
      const first = node.wires.findIndex(wire => wire.id === part.row);
      for (let row = first + dy, col = part.column + dx;
        node.wires[row] && col >= 0 && col < layout.columnCount; row += dy, col += dx) {
        const next = circuitTargetFor({...part,row:node.wires[row].id,column:col});
        if (!next) continue;
        for (const slot of next.closest('.circuit-diagram').querySelectorAll('[data-circuit-part="slot"]'))
          slot.setAttribute('tabindex',slot === next ? '0' : '-1');
        next.focus({preventScroll:true});
        break;
      }
      return;
    }
    const gate = node?.gates.find(item => item.id === part.gate);
    if (!gate) return;
    const {endpoint,index} = part;
    const wire = endpoint === 'control' ? gate.controls[index].wire : endpoint === 'condition' ? gate.condition.wire
      : endpoint === 'bit' ? gate.bit : gate.targets[endpoint === 'target' ? index : 0];
    const row = node.wires.findIndex(item => item.id === wire);
    const dest = node.wires[row + dy];
    const column = gate.col + dx;
    if (dest && dest.kind === node.wires[row].kind && column >= 0 &&
        column < window.AxonquillCircuit.layoutCircuit(node,board.grid).columnCount) {
      selectCircuitPart(part);
      moveCircuitPart(part,{column,wire:dest.id,offset:dy});
    }
  }
  let lastIndexClick;
  let lastNodeClick;
  let lastCircuitClick;
  canvas.addEventListener('pointerdown', (e) => {
    if (!board || invalid || drag || e.button === 2) return;
    const id = e.target.closest('[data-node]')?.dataset.node,
      port = e.target.closest('[data-port-placement]'),
      edge = edgeControl(e.target), indexPart = e.target.closest(indexPartSelector);
    if (!id || port || edge || tool === 'hand' || space || e.button !== 0 ||
        e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) lastNodeClick = undefined;
    if (sequencePreview || tool === 'hand' || space || e.button === 1) {
      drag = { mode: 'pan', camera: { ...camera } };
    } else if (e.button === 0 && !e.shiftKey && !e.ctrlKey && !e.metaKey && circuitTarget(e.target)) {
      if (pending) return;
      drag = {mode:'circuit',part:circuitPart(id,circuitTarget(e.target))};
    } else if (port) {
      if (pending) return;
      port.focus({preventScroll:true});
      drag = {mode:'port',axis:port.dataset.portPlacement,node:port.dataset.owner,side:port.dataset.side};
    } else if (edge) {
      drag = {mode:'index',edge};
    } else if (indexPart) {
      // Selection redraws the SVG between clicks, so match the stable field and index.
      const id = indexPart.dataset.index;
      const field = indexPart.hasAttribute('data-index-label') ? 'label' : 'dim';
      const edit = lastIndexClick?.id === id && lastIndexClick.field === field &&
        lastIndexClick.pointerType === e.pointerType && e.timeStamp - lastIndexClick.time <= 500 &&
        Math.hypot(e.clientX-lastIndexClick.x,e.clientY-lastIndexClick.y) <= 5;
      lastIndexClick = edit ? undefined : {id,field,time:e.timeStamp,pointerType:e.pointerType,x:e.clientX,y:e.clientY};
      e.preventDefault();
      if (selectedIndex !== id || selection.size) selectIndex(id);
      const target = canvasIndexPart(id,field);
      target.focus({preventScroll:true});
      if (edit) editIndexPart(target);
      return;
    } else if (e.target.closest('[data-wire]')) {
      e.preventDefault();
      selectIndex(e.target.closest('[data-wire]').dataset.wire);
      return;
    } else if (id) {
      if (activeCircuitPart?.node === id) clearCircuitPart();
      const resizing = !!e.target.closest('[data-resize]');
      const ids = selection.has(id) ? new Set(selection) : new Set([id]);
      drag = { mode: resizing ? 'resize' : 'move', id, ids, extend: e.shiftKey || e.ctrlKey || e.metaKey,
        editClick: !resizing && !e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && e.button === 0 };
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
    if (drag.mode === 'port') {
      previewPort(e);
      return;
    }
    if (drag.mode === 'circuit') {
      if (drag.part.gate) previewCircuitDrop(drag,e);
      return;
    }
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
    // Selecting an object redraws its SVG, so the browser may see two different click targets.
    const click = d.editClick && !d.moved && !cancel;
    const doubleClick = click && lastNodeClick?.id === d.id && lastNodeClick.pointerType === e.pointerType &&
      e.timeStamp - lastNodeClick.time <= 500 &&
      Math.hypot(d.clientX - lastNodeClick.x, d.clientY - lastNodeClick.y) <= 5;
    lastNodeClick = click && !doubleClick
      ? {id:d.id,x:d.clientX,y:d.clientY,time:e.timeStamp,pointerType:e.pointerType}
      : undefined;
    if (d.mode === 'port' && d.moved && !cancel) previewPort(e);
    const targetEdge = d.mode==='index' && d.moved && !cancel ? dropEdge(e) : undefined;
    const marqueeIds = d.mode === 'marquee' && !cancel && d.moved ? previewMarquee(e) : d.base;
    drag = null;
    clearDragVisuals();
    if (d.mode === 'pan') return;
    if (cancel) {
      draw();
      return;
    }
    if (d.mode === 'circuit') {
      const previous = lastCircuitClick;
      lastCircuitClick = d.moved ? undefined : {part:d.part,time:e.timeStamp};
      if (d.moved) {
        selectCircuitPart(d.part);
        moveCircuitPart(d.part,circuitDrop(d,e));
      } else {
        const edit = sameCircuitPart(previous?.part,d.part) && e.timeStamp - previous.time <= 500;
        if (edit) lastCircuitClick = undefined;
        const target = circuitTargetFor(d.part);
        if (target) activateCircuitTarget(d.part.node,target,edit);
      }
      return;
    }
    if (d.mode === 'port') {
      if (d.port) {
        draw();
        apply([{op:'setPort',axis:d.axis,port:d.port}]);
      } else if (!d.moved) activateEndpoint(d.axis);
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
    if (doubleClick) {
      const node = board.nodes.find(n => n.id === d.id);
      if (node) editObject(node);
    }
  }
  canvas.addEventListener('pointerup', (e) => finishDrag(e));
  canvas.addEventListener('pointercancel', (e) => finishDrag(e, true));
  canvas.addEventListener('lostpointercapture', (e) => finishDrag(e, true));
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (!board) return;
      lastNodeClick = undefined;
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
    if (menuOwner instanceof Element) menuOwner.setAttribute('aria-expanded','false');
    if (restoreFocus) {
      canvas.focus({ preventScroll: true });
      if (menuOwner instanceof Element) menuOwner.focus({preventScroll:true});
      else if (typeof menuOwner === 'function') menuOwner();
      else if (menuOwner) focusNode(menuOwner);
    }
    menuOwner = undefined;
  }
  function showMenu(label, groups, x, y, owner) {
    hideMenu();
    if (!groups.some(group => group.length)) return;
    menuOwner = owner;
    if (owner instanceof Element) owner.setAttribute('aria-expanded','true');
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
    clearCircuitPart();
    const nodes = selectedNodes();
    showMenu(selectionMenuLabel(nodes), selectionActionGroups(nodes), x, y, id);
  }
  function selectionMenuLabel(nodes) {
    return nodes.length === 1 ? nodes[0].label + ' actions' : nodes.length + ' selected objects';
  }
  function editObject(node) {
    if (selection.size !== 1 || !selection.has(node.id)) selected([node.id]);
    if (node.kind === 'circuit') {
      const part = {node:node.id,type:'title',column:-1,index:0};
      selectCircuitPart(part);
      editCircuitLabel(part);
      return;
    }
    sidebarView('properties', {node:node.id});
    const key = node.kind === 'equation' || node.kind === 'note' ? 'text' : 'label';
    const field = inspector.querySelector('[data-key="' + key + '"]');
    field?.focus();
    if (key === 'label') field?.select();
  }
  function editIndexDimension(id, anchor) {
    const label = [...world.querySelectorAll('[data-dimension]')].find(el => el.dataset.dimension === id);
    if (label) editIndexPart(label, anchor || (dimensionsVisible ? undefined : focusAnchor(id)));
  }
  function editSelectedIndex(id) {
    if (selectedIndex !== id) selectIndex(id);
    sidebarView('properties', {index:id});
    const section = inspector.querySelector('.index-fields');
    if (section?.open) section.querySelector('[aria-current="true"]')?.focus();
    else section?.querySelector('summary')?.focus();
  }
  function focusAnchor(id) {
    const wire = [...world.querySelectorAll('[data-wire]')].find(el => el.dataset.wire === id);
    const rect = wire?.getBoundingClientRect();
    return rect && {left:rect.left + rect.width/2, top:rect.top + rect.height/2};
  }
  function indexActions(id, count) {
    const actions = [['Delete index', () => apply([{op:'deleteIndex',index:id}]), 'danger']];
    if (count > 1) actions.unshift(['Cut bond', () => cutIndex(id)]);
    return actions;
  }
  function toggleIndexOutput(id) {
    const retained = board.output.includes(id);
    apply([{op:'setOutput',indices:retained ? board.output.filter(index => index !== id) : [...board.output,id]}]);
  }
  function indexActionGroups(id, anchor) {
    const nodes = board.nodes.filter((n) => n.axes?.some((a) => a.index === id));
    const ends = nodes.flatMap((n) => n.axes.filter((a) => a.index === id).map((a) => ({ n, a })));
    const actions = [['Edit index', () => editSelectedIndex(id), '', 'edit'],
      ['Edit dimension', () => editIndexDimension(id, anchor)]];
    const retained = board.output.includes(id);
    if (ends.length === 1 && retained) {
      actions.push(['Connect index', () => {
        const wire = world.querySelector('[data-wire="'+CSS.escape(id)+'"]');
        connectIndexMenu(ends[0].a, board.indices.find(index => index.id === id).dim, wire);
      }]);
    } else if (ends.length > 2) {
      for (const { n, a } of ends) {
        actions.push(['Disconnect ' + n.label + ' · ' + axisDetails(n, a).label,
          () => apply([{op:'disconnect',axis:a.id}])]);
      }
    }
    actions.push([retained ? 'Remove from outputs' : 'Keep as output', () => toggleIndexOutput(id)]);
    return [actions, indexActions(id,ends.length), [[nodes.length === 1 ? 'Select tensor' : 'Select connected tensors',
      () => selected(nodes.map((n) => n.id))]]];
  }
  function indexMenu(id, x, y) {
    selectIndex(id);
    showMenu('Index actions', indexActionGroups(id, {left:x,top:y}), x, y, () => focusWire(id));
  }
  canvas.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (!board || invalid || pending || sequencePreview) return;
    const node = e.target.closest('[data-node]');
    const target = circuitTarget(e.target);
    if (node && target) return circuitTargetMenu(node.dataset.node, target, e.clientX, e.clientY);
    if (node) return nodeMenu(node.dataset.node, e.clientX, e.clientY);
    const index = e.target.closest('[data-index]');
    if (index) return indexMenu(index.dataset.index, e.clientX, e.clientY);
    hideMenu();
    const p = cell(e);
    insertMenu({x:Math.round(p.x),y:Math.round(p.y)});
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
    document.body.classList.remove('tab-focus');
    if (!e.target.closest(indexPartSelector) || e.button !== 0) lastIndexClick = undefined;
    if (!canvas.contains(e.target) || e.button !== 0) lastNodeClick = undefined;
    if (!circuitTarget(e.target) || e.button !== 0) lastCircuitClick = undefined;
    if (!objectMenu.contains(e.target) && !selectionMenu.contains(e.target)) hideMenu();
  }, true);
  selectionMenu.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    e.stopPropagation();
    if (menuOwner !== selectionMenu) selectionMenu.click();
    if (e.key === 'ArrowUp') objectMenu.querySelector('button:last-child')?.focus();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    canvas.classList.add('keyboard-focus');
    document.body.classList.add('tab-focus');
  }, true);
  window.addEventListener('resize', () => hideMenu(true));
  function bindViewPopover(trigger, popup, prepare, toolbar) {
    const isOpen = () => popup.matches(':popover-open');
    function position() {
      const anchor = (toolbar ?? trigger).getBoundingClientRect();

      if (toolbar) {
        popup.style.width = anchor.width + 'px';
        popup.style.maxHeight = Math.max(0, anchor.top - 12) + 'px';
      }
      const width = popup.offsetWidth, height = popup.offsetHeight;
      const x = toolbar ? anchor.right - width : anchor.left;
      const y = toolbar ? anchor.top - height - 6 : anchor.bottom + 6;
      popup.style.left = Math.max(6, Math.min(x, innerWidth - width - 6)) + 'px';
      popup.style.top = Math.max(6, Math.min(y, innerHeight - height - 6)) + 'px';
    }
    function dismiss() {
      popup.hidePopover();
      trigger.focus({preventScroll:true});
    }
    trigger.addEventListener('click', e => {
      e.preventDefault();
      if (isOpen()) return dismiss();
      popup.showPopover({source:trigger});
      const focus = prepare(dismiss);
      position();
      focus.focus({preventScroll:true});
    });
    popup.addEventListener('toggle', () => trigger.setAttribute('aria-expanded', String(isOpen())));
    popup.addEventListener('keydown', e => {
      e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        dismiss();
      }
    });
    trigger.addEventListener('keydown', e => {
      if (e.key === 'Escape' && isOpen()) {
        e.preventDefault();
        dismiss();
      }
    });
    document.addEventListener('focusin', e => {
      if (isOpen() && e.target !== trigger && !popup.contains(e.target)) popup.hidePopover();
    });
    window.addEventListener('resize', () => { if (isOpen()) position(); });
    if (toolbar) new ResizeObserver(() => { if (isOpen()) position(); }).observe(toolbar);
  }
  function createCanvasSettings(popup) {
    const fields = html('div', 'fields');
    const size = field(fields, 'Cell size (pixels)', board.grid, 'number');
    size.min = 8;
    size.max = 128;
    size.step = 1;
    size.required = true;
    const sizeHint = html('small', '', '8–128 whole pixels.');
    sizeHint.id = 'canvasSizeHint';
    sizeHint.setAttribute('role', 'status');
    size.setAttribute('aria-describedby', sizeHint.id);
    size.parentElement.append(sizeHint);
    const boardShape = () => board.tensorShape || 'square';
    const shape = field(fields, 'Ordinary tensor shape', boardShape(), 'select',
      [['square','Square'],['round','Round']]);
    const row = html('label', 'check-row');
    const dimensions = html('input');
    dimensions.id = 'dimensions';
    dimensions.type = 'checkbox';
    dimensions.addEventListener('change', () => {
      dimensionsVisible = dimensions.checked;
      displayDimensions();
      saveView();
    });
    row.append(dimensions, 'Show index dimensions');
    fields.append(row);
    $('canvasSettings').append(fields);

    let sizeTimer, sizeEdited = false;
    let queued = {}, sent = {};
    function showSizeError(error) {
      if (error) size.setAttribute('aria-invalid', 'true');
      else size.removeAttribute('aria-invalid');
      sizeHint.classList.toggle('field-error', error);
      const message = error ? 'Enter 8–128 whole pixels.' : '8–128 whole pixels.';
      if (sizeHint.textContent !== message) sizeHint.textContent = message;
    }
    function syncFields() {
      if (!sizeEdited) size.value = sequencePreview?.frame.state.grid ?? queued.size ?? sent.size ?? board.grid;
      shape.value = sequencePreview ? sequencePreview.frame.state.tensorShape ?? 'square' : queued.shape ?? sent.shape ?? boardShape();
      dimensions.checked = dimensionsVisible;
    }
    function sendChanges() {
      if (invalid || sequencePreview || pending || sent.size !== undefined || sent.shape !== undefined) return;
      if ((queued.size !== undefined || queued.shape !== undefined) && flushProperties()) return;
      const operations = [];
      const resize = queued.size !== undefined && queued.size !== board.grid;
      if (resize) {
        sent.size = queued.size;
        operations.push({op:'grid', size:sent.size});
      }
      if (queued.shape !== undefined && queued.shape !== boardShape()) {
        sent.shape = queued.shape;
        operations.push({op:'tensorShape', shape:sent.shape});
      }
      queued = {};
      if (operations.length) apply(operations, {fit:resize});
    }
    function commitSize(showError = false) {
      clearTimeout(sizeTimer);
      if (!sizeEdited || invalid) return;
      if (!size.validity.valid) {
        if (showError) showSizeError(true);
        return;
      }
      sizeEdited = false;
      queued.size = size.valueAsNumber;
      syncFields();
      sendChanges();
    }
    size.addEventListener('input', () => {
      clearTimeout(sizeTimer);
      sizeEdited = true;
      delete queued.size;
      if (!size.validity.valid) return;
      showSizeError(false);
      sizeTimer = setTimeout(commitSize, 350);
    });
    size.addEventListener('keydown', e => {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      commitSize(true);
    });
    size.addEventListener('blur', () => commitSize(true));
    shape.addEventListener('change', () => {
      queued.shape = shape.value;
      sendChanges();
    });
    popup.addEventListener('toggle', e => {
      if (e.newState !== 'closed') return;
      commitSize();
      sizeEdited = false;
      showSizeError(false);
      syncFields();
    });
    // The controls are created on first draw, after the main host message handler is registered.
    window.addEventListener('message', ({data}) => {
      if (data.type === 'state') {
        if ((sent.size === undefined || sent.size === board.grid) &&
            (sent.shape === undefined || sent.shape === boardShape())) sent = {};
      } else if (data.type === 'error') {
        sent = {};
        if (invalid) {
          clearTimeout(sizeTimer);
          sizeEdited = false;
          queued = {};
        }
      } else return;
      syncFields();
      sendChanges();
    });
    return syncFields;
  }
  const commandPanel = $('commandPanel');
  bindViewPopover($('boardCommands'), commandPanel, () =>
    [...commandPanel.querySelectorAll('button:not(:disabled):not([inert])')].find(b => b.getClientRects().length) || commandPanel);
  commandPanel.addEventListener('click', event => {
    if (!event.target.closest('button')) return;
    commandPanel.hidePopover();
    if ($('popup').open) {
      $('popup').addEventListener('close', () => $('boardCommands').focus(), {once:true});
    } else $('boardCommands').focus();
  });
  let syncCanvasSettings;
  const zoomPercent = $('zoomPercent');
  // Equal steps on either side keep 100% at the midpoint of the track.
  const zoomLevels = [
    ...Array.from({length:19},(_,i) => 10 + i*5),
    ...Array.from({length:10},(_,i) => 110 + i*10),
    ...Array.from({length:8},(_,i) => 225 + i*25),
  ];
  zoomPercent.max = zoomLevels.length - 1;
  function syncZoomSlider(percent) {
    const current = camera.z * 100;
    const nearest = zoomLevels.reduce((best,value,i) =>
      Math.abs(value-current) < Math.abs(zoomLevels[best]-current) ? i : best, 0);
    zoomPercent.value = nearest;
    zoomPercent.setAttribute('aria-valuetext',percent);
  }
  zoomPercent.addEventListener('input', () => zoom(zoomLevels[zoomPercent.valueAsNumber] / 100));
  zoomPercent.addEventListener('click', event => {
    const {left,width} = zoomPercent.getBoundingClientRect();
    if (event.detail && Math.abs(event.clientX - left - width / 2) <= 2 && camera.z !== 1) zoom(1);
  });
  bindViewPopover($('zoom'), $('zoomOptions'), () => zoomPercent, $('zoomtools'));
  function hasFitSelection() {
    return !sequencePreview && (selection.size > 0 || !!selectedIndex);
  }
  function syncFitControl() {
    const selected = hasFitSelection();
    const label = selected ? 'Fit selection' : 'Fit board';
    fitDot.style.display = selected ? '' : 'none';
    $('fit').setAttribute('aria-label',label);
    $('fit').title = label + ' (F)';
  }
  function fitCurrentView() {
    if (!hasFitSelection()) return fit();
    if (selectedIndex) return fit(board.nodes.filter(node => node.axes?.some(axis => axis.index === selectedIndex)));
    fitSelected();
  }
  function fitSelected() {
    fit(board.nodes.filter(node => selection.has(node.id)));
  }
  function currentSequence() {
    return board?.sequences?.find(seq => seq.id === sequenceId) || board?.sequences?.[0];
  }
  let sequenceFormOwner;
  let closeSequenceCreation;
  let focusSequenceStep;
  const sequencePopup = $('sequencePopup');
  let sequencePopupOwner;
  let sequenceRename;
  function closeSequencePopup(restoreFocus = false) {
    if (!sequencePopupOwner) return;
    const owner = sequencePopupOwner;
    sequencePopupOwner = undefined;
    sequencePopup.hidden = true;
    sequencePopup.replaceChildren();
    owner.setAttribute('aria-expanded','false');
    owner.setAttribute('aria-haspopup','menu');
    if (restoreFocus) owner.focus({preventScroll:true});
  }
  function placeSequencePopup() {
    if (!sequencePopupOwner) return;
    const anchor = sequencePopupOwner.getBoundingClientRect();
    const bounds = (sequencePopupOwner.hasAttribute('data-step-menu') ? $('sequenceBody') : $('sequencePanel'))
      .getBoundingClientRect();
    const footer = $('sequencePlayback').getBoundingClientRect();
    if (!anchor.height || anchor.bottom <= bounds.top || anchor.top >= Math.min(bounds.bottom,footer.top)) {
      closeSequencePopup(sequencePopup.contains(document.activeElement));
      return;
    }
    const gap = 4, edge = 6;
    const width = sequencePopup.offsetWidth, height = sequencePopup.offsetHeight;
    const below = anchor.bottom + gap;
    const y = below + height <= innerHeight - edge ? below : anchor.top - gap - height;
    sequencePopup.style.left = Math.max(edge,Math.min(anchor.right - width,innerWidth - width - edge)) + 'px';
    sequencePopup.style.top = Math.max(edge,Math.min(y,innerHeight - height - edge)) + 'px';
  }
  function openSequencePopup(owner, role, label, items, descriptionId) {
    closeSequencePopup();
    closeSequenceForm(false);
    sequencePopupOwner = owner;
    owner.setAttribute('aria-expanded','true');
    owner.setAttribute('aria-haspopup',role);
    sequencePopup.setAttribute('role',role);
    sequencePopup.setAttribute('aria-label',label);
    if (descriptionId) sequencePopup.setAttribute('aria-describedby',descriptionId);
    else sequencePopup.removeAttribute('aria-describedby');
    sequencePopup.replaceChildren(...items);
    sequencePopup.hidden = false;
    placeSequencePopup();
    if (!sequencePopup.hidden) sequencePopup.querySelector('button').focus({preventScroll:true});
  }
  function sequenceMenuItem(label, action, cls = '', disabledReason) {
    const item = button(label, () => {
      if (disabledReason || pending) return;
      closeSequencePopup(true);
      action();
    },cls);
    item.setAttribute('role','menuitem');
    item.tabIndex = -1;
    if (disabledReason) {
      item.setAttribute('aria-disabled','true');
      item.setAttribute('aria-description',disabledReason);
      item.title = disabledReason;
    }
    return item;
  }
  function confirmSequenceDelete(owner, kind, name, remove) {
    const title = 'Delete ' + kind + '?';
    const description = html('p');
    const itemName = html('strong','sequence-delete-name',name);
    itemName.title = name;
    description.append(itemName);
    if (kind === 'sequence') description.append('Includes all saved steps.');
    description.id = 'sequenceDeleteDescription';
    const actions = html('div','sequence-confirm-actions');
    actions.append(button('Cancel', () => closeSequencePopup(true)),button('Delete ' + kind, () => {
      if (pending) return;
      closeSequencePopup(true);
      remove();
    },'danger'));
    openSequencePopup(owner,'dialog',title,[html('h3','',title),description,actions],description.id);
  }
  function renameSequenceLabel(owner, nameControl, fieldName, label, operation) {
    const input = html('input','sequence-name-input');
    input.setAttribute('aria-label',fieldName);
    input.required = true;
    input.defaultValue = label;
    sequenceRename = {input,finish};
    nameControl.after(input);
    nameControl.hidden = true;
    input.focus({preventScroll:true});
    input.select();
    function finish(commit, restoreFocus) {
      if (sequenceRename?.input !== input) return;
      const value = input.value.trim();
      sequenceRename = undefined;
      nameControl.hidden = false;
      input.remove();
      if (restoreFocus) owner.focus({preventScroll:true});
      if (commit && value && value !== label) apply([{...operation,label:value}]);
    }
    input.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        finish(false,true);
      } else if (event.key === 'Enter') {
        event.preventDefault();
        if (!input.value.trim()) {
          input.setAttribute('aria-invalid','true');
          input.setCustomValidity('Enter a name.');
          input.reportValidity();
        } else if (!pending) finish(true,true);
      }
    });
    input.addEventListener('input', () => {
      input.removeAttribute('aria-invalid');
      input.setCustomValidity('');
    });
    input.addEventListener('blur', () => finish(!pending,false));
  }
  function toggleSequenceActions(owner) {
    if (sequencePopupOwner === owner) return closeSequencePopup(true);
    const seq = currentSequence();
    if (!seq || pending) return;
    openSequencePopup(owner,'menu','Sequence actions',[
      sequenceMenuItem('Rename sequence', () => renameSequenceLabel(owner,$('sequenceChoice'),
        'Sequence name',seq.label,{op:'renameSequence',id:seq.id})),
      sequenceMenuItem('Duplicate sequence', () => {
        const newId = newSequenceId();
        apply([{op:'duplicateSequence',id:seq.id,newId}], {sequenceId:newId});
      }),
      sequenceMenuItem('Delete sequence', () => confirmSequenceDelete(owner,'sequence',seq.label,
        () => {
          if (sidebarOpen === undefined) {
            sidebarOpen = true;
            saveView();
          }
          apply([{op:'deleteSequence',id:seq.id}]);
        }), 'danger'),
    ]);
  }
  function toggleStepActions(owner, target, seq, index) {
    if (sequencePopupOwner === owner) return closeSequencePopup(true);
    if (pending) return;
    const frame = seq.frames[index];
    const items = [sequenceMenuItem('Rename', () => renameSequenceLabel(owner,target,'Step name',
      frame.label,{op:'renameStep',id:seq.id,step:index}))];
    for (const [label,delta] of [['Move up',-1],['Move down',1]]) {
      const to = index + delta;
      items.push(sequenceMenuItem(label, () => {
        focusSequenceStep = to;
        apply([{op:'moveStep',id:seq.id,from:index,to}]);
      },'',to < 0 || to >= seq.frames.length ? 'Already at the ' + (delta < 0 ? 'first' : 'last') + ' step' : ''));
    }
    const disabledReason = seq.frames.length === 1 ? 'A sequence needs at least one step'
      : index === seq.position && !matchesStep(frame) ? 'Capture canvas changes before deleting this step' : '';
    items.push(sequenceMenuItem('Delete', () => confirmSequenceDelete(owner,'step',frame.label, () => {
      focusSequenceStep = Math.min(index,seq.frames.length - 2);
      apply([{op:'deleteStep',id:seq.id,step:index}]);
    }),'danger',disabledReason));
    openSequencePopup(owner,'menu',owner.getAttribute('aria-label'),items);
  }
  sequencePopup.addEventListener('keydown', event => {
    event.stopPropagation();
    const items = [...sequencePopup.querySelectorAll('button')];
    const index = items.indexOf(document.activeElement);
    const menu = sequencePopup.getAttribute('role') === 'menu';
    if (event.key === 'Escape') {
      event.preventDefault();
      closeSequencePopup(true);
    } else if (event.key === 'Tab') {
      if (menu || (event.shiftKey ? index === 0 : index === items.length - 1)) closeSequencePopup(true);
    } else if (menu) {
      const next = {ArrowDown:(index + 1) % items.length,ArrowUp:(index - 1 + items.length) % items.length,
        Home:0,End:items.length - 1}[event.key];
      if (next !== undefined) {
        event.preventDefault();
        items[next].focus();
      }
    }
  });
  $('sequencePanel').addEventListener('keydown', event => {
    const owner = event.target.closest('[aria-controls="sequencePopup"]');
    if (!owner || !['ArrowDown','ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!sequencePopupOwner) owner.click();
    if (sequencePopup.getAttribute('role') === 'menu')
      sequencePopup.querySelector(event.key === 'ArrowDown' ? 'button:first-child' : 'button:last-child')?.focus();
  });
  document.addEventListener('pointerdown', event => {
    if (sequencePopupOwner && !sequencePopup.contains(event.target) && !sequencePopupOwner.contains(event.target))
      closeSequencePopup(sequencePopup.contains(document.activeElement));
  },true);
  window.addEventListener('scroll',placeSequencePopup,true);
  window.addEventListener('resize',placeSequencePopup);
  function sameSequenceValue(left, right) {
    if (Object.is(left,right)) return true;
    if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false;
    if (Array.isArray(left) !== Array.isArray(right)) return false;
    const keys = Object.keys(left);
    return keys.length === Object.keys(right).length &&
      keys.every(key => Object.hasOwn(right,key) && sameSequenceValue(left[key],right[key]));
  }
  function matchesStep(frame) {
    return !!frame && (board.tensorShape || 'square') === (frame.state.tensorShape || 'square') &&
      ['grid','nodes','indices','output','notations'].every(key => sameSequenceValue(board[key],frame.state[key]));
  }
  function unsavedSequenceCanvas() {
    return !board.sequences?.some(seq => matchesStep(seq.frames[seq.position]));
  }
  function closeSequenceForm(restoreFocus = true) {
    closeSequenceCreation?.();
    const form = $('sequenceForm');
    form.hidden = true;
    form.replaceChildren();
    if (restoreFocus) sequenceFormOwner?.focus();
    sequenceFormOwner = undefined;
  }
  function showSequenceForm(trigger, title, action, build, commit) {
    closeSequenceForm(false);
    const region = $('sequenceForm');
    const openedAt = revision;
    sequenceFormOwner = trigger;
    region.replaceChildren(html('h3','',title));
    region.hidden = false;
    const form = submitForm(region, action, build, fields => {
      if (revision !== openedAt) {
        showSequenceStatus('Board changed. Cancel and try again.');
        return;
      }
      if (pending) return;
      if (commit(fields) !== false) closeSequenceForm();
    });
    form.append(button('Cancel', () => closeSequenceForm()));
    region.scrollIntoView({block:'nearest'});
    (form.querySelector('input,select') || form.lastElementChild).focus();
  }
  function showSequenceStatus(message) {
    $('sequenceStatus').textContent = message;
    $('sequenceStatus').hidden = !message;
  }
  function keepSequenceStepVisible(row) {
    const body = $('sequenceBody');
    if (!row || !body.clientHeight || sequenceRename || sequencePopupOwner || !$('sequenceForm').hidden) return;
    const wholePanelScrolls = getComputedStyle(body).overflowY === 'visible';
    const scrollArea = wholePanelScrolls ? $('sequencePanel') : body;
    const viewport = scrollArea.getBoundingClientRect();
    const bottom = viewport.bottom - (wholePanelScrolls ? $('sequencePlayback').offsetHeight : 0);
    const item = row.firstElementChild.getBoundingClientRect();
    if (item.top < viewport.top) scrollArea.scrollTop -= viewport.top - item.top;
    else if (item.bottom > bottom) scrollArea.scrollTop += item.bottom - bottom;
  }
  function renderSequences(reveal = false) {
    closeSequencePopup(sequencePopup.contains(document.activeElement));
    sequenceRename?.finish(false,true);
    const seq = currentSequence();
    const choice = $('sequenceChoice');
    choice.replaceChildren();
    for (const item of board.sequences || []) choice.add(new Option(item.label, item.id));
    if (seq) choice.value = seq.id;
    else choice.add(new Option('No sequences',''));
    choice.disabled = !seq;
    $('noSequence').hidden = !!seq;
    const sequenceActions = $('sequenceActions');
    if (!seq && document.activeElement === sequenceActions) $('newSequence').focus();
    sequenceActions.hidden = !seq || !!closeSequenceCreation;
    $('stepHeader').hidden = !seq;
    $('sequencePlayback').hidden = !seq;
    const step = sequencePreview?.step ?? seq?.position;
    const atStep = !!seq && (!!sequencePreview || matchesStep(seq.frames[step]));
    const unsaved = !!seq && unsavedSequenceCanvas();
    const blocked = unsaved || !!drafts.size;
    const list = $('stepList');
    const focused = document.activeElement;
    const capture = $('captureStep');
    const prev = $('prevStep'), next = $('nextStep');
    capture.hidden = !unsaved;
    $('sequenceNavigation').hidden = unsaved;
    $('sequencePreviewActions').hidden = !sequencePreview;
    $('stepPosition').textContent = atStep ? (sequencePreview ? 'Preview · ' : '') + (step + 1) + ' of ' + seq.frames.length
      : seq && !unsaved ? 'Choose a step' : '';
    showSequenceStatus(sequencePreview ? 'Previewing a saved step. Restore to replace the current canvas.'
      : unsaved ? 'Capture or undo canvas edits to resume playback.'
      : seq && drafts.size ? 'Finish or discard the property edit to preview steps.' : '');
    prev.disabled = blocked || !atStep || step === 0;
    next.disabled = blocked || !atStep || step === seq.frames.length - 1;
    $('newSequence').disabled = !!sequencePreview;
    $('insertStep').disabled = !seq || !!sequencePreview;
    sequenceActions.disabled = !!sequencePreview;
    const focusedStep = focused.dataset.stepMenu;
    const hadFocus = list.contains(focused);
    const body = $('sequenceBody');
    const scroll = body.scrollTop;
    list.replaceChildren();
    for (const [index,frame] of (seq?.frames || []).entries()) {
      const row = html('li');
      const target = button((index + 1) + '. ' + frame.label, () => seekStep(seq, index),'step-name');
      target.disabled = blocked;
      if (atStep && index === step) target.setAttribute('aria-current','step');
      const more = button('⋯', () => toggleStepActions(more,target,seq,index),
        'square','Actions for step ' + (index+1) + ', ' + frame.label);
      more.setAttribute('aria-label',more.title);
      more.setAttribute('aria-expanded','false');
      more.setAttribute('aria-haspopup','menu');
      more.setAttribute('aria-controls','sequencePopup');
      more.dataset.stepMenu = index;
      more.disabled = !!sequencePreview;
      row.append(target,more);
      list.append(row);
    }
    body.scrollTop = scroll;
    const row = list.children[focusSequenceStep ?? focusedStep ?? step];
    if (focusSequenceStep !== undefined || focusedStep !== undefined) {
      (row?.querySelector('[data-step-menu]') || $('newSequence')).focus({preventScroll:true});
    } else if (unsaved && (hadFocus || focused === prev || focused === next)) {
      capture.focus({preventScroll:true});
    } else if (hadFocus || (focused === capture && !unsaved) ||
        (focused === prev && prev.disabled) || (focused === next && next.disabled) ||
        ((focused === $('restoreStep') || focused === $('exitPreview')) && !sequencePreview)) {
      (list.querySelector('[aria-current]') || row?.querySelector('.step-name') || $('newSequence'))
        .focus({preventScroll:true});
    }
    if (reveal || focusSequenceStep !== undefined || hadFocus) keepSequenceStepVisible(row);
    focusSequenceStep = undefined;
  }
  function seekStep(seq, step) {
    const frame = seq?.frames[step];
    if (!frame || pending || drag || indexEdit || drafts.size || unsavedSequenceCanvas()) return;
    if (sequencePreview?.frame === frame && sequencePreview.step === step) return;
    closeSequenceForm(false);
    hideMenu();
    sequenceId = seq.id;
    setSequencePreview(step === seq.position && matchesStep(frame) ? undefined : {step, frame});
    renderSequences(true);
    draw();
  }
  function setSequencePreview(preview) {
    sequencePreview = preview;
    $('app').classList.toggle('sequence-preview', !!preview);
    for (const id of ['insert','select','hand','undo','redo','undoToolbar','redoToolbar','canvasSettings','source','export']) {
      $(id).inert = !!preview;
    }
    canvas.setAttribute('aria-label', preview ? 'Step preview canvas. Drag to pan.' : canvasLabel);
    if (preview) canvas.setAttribute('aria-describedby','sequenceStatus');
    else canvas.removeAttribute('aria-describedby');
    setTool(tool);
  }
  function exitSequencePreview() {
    if (!sequencePreview) return;
    setSequencePreview(undefined);
    renderSequences();
    draw();
  }
  function restoreSequenceStep() {
    if (!sequencePreview || pending || drafts.size || unsavedSequenceCanvas()) return;
    const {step} = sequencePreview;
    apply([{op:'seekSequence',id:sequenceId,step}], {sequenceId,restoreStep:true});
  }
  const sidebar = $('sidebar');
  const sidebarPanes = ['sequencePanel','sequenceBody','inspector'].map($);
  function rememberSidebarScroll() {
    for (const pane of sidebarPanes)
      if (pane.clientHeight) sidebarScroll[pane.id] = pane.scrollTop;
  }
  for (const pane of sidebarPanes) pane.addEventListener('scroll', () => {
    rememberSidebarScroll();
    saveView();
  });
  let editOrigin;
  function frameEditor(opening) {
    if (!opening) {
      if (!editFraming) return;
      camera = editFraming.original;
      editFraming = undefined;
      cameraView(false);
      return;
    }
    const stage = canvas.getBoundingClientRect(), drawer = sidebar.getBoundingClientRect();
    const boxes = [...world.querySelectorAll('.object')].map(node => node.getBoundingClientRect());
    // Reframe a previously visible whole board only when editing would cover it.
    if (!boxes.every(r => r.left >= stage.left && r.right <= stage.right && r.top >= stage.top && r.bottom <= stage.bottom)) return;
    if (!boxes.some(r => r.right > drawer.left && r.left < drawer.right && r.bottom > drawer.top && r.top < drawer.bottom)) return;
    const original = {...camera};
    fit();
    editFraming = {original,fitted:{...camera}};
  }
  function updateSidebar(explicitEdit = false) {
    const wasEditing = !inspector.hidden;
    const hasProperties = selection.size === 1 || !!selectedIndex;
    const view = editOrigin ? 'properties' : sidebarTab ?? (currentSequence() || !hasProperties ? 'sequences' : 'properties');
    const open = !!board && !invalid && !!(sidebarOpen || editOrigin);
    const panel = $('sequencePanel');
    const switched = sidebar.hidden || panel.hidden !== (view !== 'sequences');
    sidebar.hidden = !open;
    panel.hidden = !open || view !== 'sequences';
    inspector.hidden = !open || view !== 'properties';
    if (wasEditing && inspector.hidden) frameEditor(false);
    if (!wasEditing && !inspector.hidden && explicitEdit && hasProperties) frameEditor(true);
    $('sequence').setAttribute('aria-expanded', String(open));
    $('showSequences').setAttribute('aria-pressed', String(view === 'sequences'));
    $('showProperties').setAttribute('aria-pressed', String(view === 'properties'));
    if (open && switched) {
      for (const pane of sidebarPanes) pane.scrollTop = sidebarScroll[pane.id] || 0;
      if (selectedIndex && !selection.size && !inspector.hidden) revealIndexRow();
    }
  }
  function toggleSidebar() {
    rememberSidebarScroll();
    const origin = !inspector.hidden && editOrigin;
    editOrigin = undefined;
    sidebarOpen = sidebar.hidden;
    if (sidebarOpen && selectedIndex && !selection.size) {
      sidebarTab = 'properties';
    }
    if (!sidebarOpen) {
      if (!origin) sidebarTab = inspector.hidden ? 'sequences' : 'properties';
      closeSequencePopup();
      sequenceRename?.finish(false,false);
      exitSequencePreview();
    }
    updateSidebar(sidebarOpen);
    if (sidebarOpen) sidebarTab = inspector.hidden ? 'sequences' : 'properties';
    saveView();
    if (!sidebarOpen && origin) {
      canvas.focus({preventScroll:true});
      if (origin.node) focusNode(origin.node);
      else focusWire(origin.index);
    } else {
      (sidebarOpen ? (inspector.hidden ? $('showSequences') : $('showProperties')) : $('sequence'))
        .focus({preventScroll:true});
    }
  }
  function sidebarView(view, origin) {
    rememberSidebarScroll();
    if (view === 'properties') {
      closeSequencePopup();
      sequenceRename?.finish(false,false);
      exitSequencePreview();
    }
    editOrigin = origin;
    if (!origin) {
      sidebarTab = view;
      sidebarOpen = true;
    }
    renderSequences();
    updateSidebar(view === 'properties');
    saveView();
  }
  function newSequenceId() {
    return 's-' + Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8,'0')).join('');
  }
  function newSequence() {
    if (pending || sequencePreview || closeSequenceCreation) return;
    closeSequenceForm(false);
    const openedAt = revision;
    const trigger = $('newSequence'), choice = $('sequenceChoice'), actions = $('sequenceActions');
    const input = html('input','sequence-name-input');
    input.required = true;
    input.placeholder = 'Sequence name';
    input.setAttribute('aria-label','Sequence name');
    const create = button('Create',submit,'','Create sequence');
    create.setAttribute('aria-label','Create sequence');
    const cancel = button('Cancel',() => closeSequenceForm());
    trigger.after(input,create,cancel);
    trigger.hidden = choice.hidden = actions.hidden = true;
    sequenceFormOwner = trigger;
    closeSequenceCreation = () => {
      input.remove();
      create.remove();
      cancel.remove();
      trigger.hidden = choice.hidden = false;
      actions.hidden = !currentSequence();
      closeSequenceCreation = undefined;
    };
    input.focus({preventScroll:true});
    function submit() {
      if (pending) return;
      const label = input.value.trim();
      if (revision !== openedAt || !label) {
        input.setCustomValidity(revision !== openedAt ? 'Board changed. Cancel and try again.' : 'Enter a name.');
        input.setAttribute('aria-invalid','true');
        input.reportValidity();
        return;
      }
      const id = newSequenceId();
      closeSequenceForm();
      apply([{op:'createSequence',id,label}], {sequenceId:id});
    }
    input.addEventListener('input', () => {
      input.setCustomValidity('');
      input.removeAttribute('aria-invalid');
    });
    for (const control of [input,create,cancel]) control.addEventListener('keydown', event => {
      if (event.isComposing) return;
      if (event.key !== 'Escape' && !(control === input && event.key === 'Enter')) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') closeSequenceForm();
      else submit();
    });
  }
  function captureSequenceStep() {
    const seq = currentSequence();
    if (!seq || pending || !unsavedSequenceCanvas()) return;
    closeSequenceForm(false);
    apply([{op:'insertStep',id:seq.id,step:seq.position + 1}]);
  }
  function insertSequenceStep() {
    const seq = currentSequence();
    if (!seq || pending) return;
    showSequenceForm($('insertStep'),'Capture current canvas','Insert snapshot', form => {
      const label = field(form,'Step name','Step ' + (seq.frames.length + 1));
      label.required = true;
      const positions = [['0','At the beginning'], ...seq.frames.map((frame,i) =>
        [String(i+1),'After ' + (i+1) + '. ' + frame.label])];
      const position = field(form,'Position',seq.position+1,'select',positions);
      return {label,position};
    }, ({label,position}) => {
      if (!label.value.trim()) return false;
      apply([{op:'insertStep',id:seq.id,label:label.value.trim(),step:Number(position.value)}]);
    });
  }
  $('sequenceForm').addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    closeSequenceForm();
  });
  $('sequenceChoice').addEventListener('change', () => {
    const seq = board.sequences?.find(item => item.id === $('sequenceChoice').value);
    if (!seq || pending || drag || indexEdit) {
      $('sequenceChoice').value = currentSequence()?.id || '';
      return;
    }
    if (drafts.size || unsavedSequenceCanvas()) {
      closeSequenceForm(false);
      sequenceId = seq.id;
      renderSequences();
      saveView();
    } else seekStep(seq, seq.position);
  });
  const bindings = {
    repair: () => post('editJson'),
    insert: () => {
      insertMenu();
    },
    first: () => insertMenu(),
    firstNetwork: () => {
      insertTemplate('mps');
    },
    cutBond: () => { if (selectedIndex) cutIndex(selectedIndex); },
    selectionMenu: () => {
      if (!board || invalid) return;
      if (menuOwner === selectionMenu) return hideMenu(true);
      const {left,bottom} = selectionMenu.getBoundingClientRect();
      const nodes = selectedNodes();
      const label = selectedIndex ? 'Index actions' : activeCircuitPart ? 'Circuit part actions' : selectionMenuLabel(nodes);
      showMenu(label,overflowGroups,left,bottom,selectionMenu);
    },
    select: () => setTool('select'),
    hand: () => setTool('hand'),
    undo: () => documentAction('undo'),
    redo: () => documentAction('redo'),
    source: () => {
      indexEdit?.finish(true);
      if (!indexEdit) documentAction('editJson');
    },
    sequence: toggleSidebar,
    closeSidebar: toggleSidebar,
    showSequences: () => sidebarView('sequences'),
    showProperties: () => sidebarView('properties'),
    newSequence,
    sequenceActions: () => toggleSequenceActions($('sequenceActions')),
    insertStep: insertSequenceStep,
    captureStep: captureSequenceStep,
    prevStep: () => { const seq=currentSequence(); seekStep(seq,(sequencePreview?.step ?? seq.position)-1); },
    nextStep: () => { const seq=currentSequence(); seekStep(seq,(sequencePreview?.step ?? seq.position)+1); },
    exitPreview: exitSequencePreview,
    restoreStep: restoreSequenceStep,
    export: () => post('exportSvg'),
    out: () => zoom(camera.z / 1.25),
    in: () => zoom(camera.z * 1.25),
    fit: fitCurrentView,
    close,
    help: () =>
      modal('Canvas controls', (body) => {
        const mod = /Mac/.test(navigator.platform) ? '⌘' : 'Ctrl';
        const groups = {
          'Navigate': [
            ['Select or pan tool','V or H'], ['Pan temporarily','Space + drag'],
            ['Zoom',mod + ' + scroll'], ['Fit board or selection','F'],
          ],
          'Draw and edit': [
            ['Insert an object','I'], ['Edit selected object','Double-click or F2'],
            ['Add an open index','Click an edge +'], ['Connect tensors','Drag an edge + or open leg'],
            ['Pin an attachment','Select wire, then drag its handle'], ['Edit index label or dimension','Double-click its text or focus it and press Enter'],
            ['Object actions','Right-click or Shift + F10'],
          ],
          'Select and move': [
            ['Select a focused object','Enter'], ['Select an area','Drag on canvas'],
            ['Extend selection','Shift + click or drag'], ['Select all objects',mod + ' + A'],
            ['Move selection','Arrow keys'], ['Move five cells','Shift + arrows'], ['Deselect or cancel','Esc'],
          ],
          'Edit history and clipboard': [
            ['Copy, cut, or paste',mod + ' + C, X, or V'], ['Duplicate selection',mod + ' + D'],
            ['Delete selection','Delete'], ['Undo',mod + ' + Z'], ['Redo',mod + ' + Shift + Z'],
          ],
        };
        for (const [title, entries] of Object.entries(groups)) {
          const section = group(body,title);
          const list = html('dl','shortcuts');
          for (const [label,key] of entries) {
            const entry = html('div','shortcut');
            const value = html('dd');
            value.append(html('kbd','',key));
            entry.append(html('dt','',label),value);
            list.append(entry);
          }
          section.append(list);
        }
      }),
  };
  bindings.undoToolbar = bindings.undo;
  bindings.redoToolbar = bindings.redo;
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
    if (sequencePreview) {
      if (['a','c','d','s','v','x','y','z'].includes(key)) {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }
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
      if (clipboardKey === 'cut' && selectedIndex) cutIndex(selectedIndex);
      else clipboardAction(clipboardKey);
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
    const sidebarEscape = e.key === 'Escape' && sidebar.contains(e.target);
    if (e.defaultPrevented || e.isComposing || !board || invalid || $('popup').open ||
        (!sidebarEscape && e.target.closest?.('input,textarea,select')) || e.altKey)
      return;
    const key = e.key.toLowerCase(),
      mod = e.ctrlKey || e.metaKey;
    if (sequencePreview) {
      if (key === 'escape' || key === 'f') {
        e.preventDefault();
        e.stopPropagation();
        if (key === 'escape') exitSequencePreview();
        else fit();
      }
      return;
    }
    if ((key === 'contextmenu' || (key === 'f10' && e.shiftKey)) && canvas.contains(e.target)) {
      const circuitControl = circuitTarget(e.target);
      if (circuitControl && !pending) {
        e.preventDefault();
        e.stopPropagation();
        const box = circuitControl.getBoundingClientRect();
        circuitTargetMenu(circuitControl.closest('[data-node]').dataset.node,circuitControl,
          box.left + box.width / 2,box.top + box.height / 2);
        return;
      }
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
    const circuitControl = circuitTarget(e.target);
    const focusedPart = circuitControl && circuitPart(circuitControl.closest('[data-node]').dataset.node,circuitControl);
    const part = focusedPart?.type === 'gate' && focusedPart.gate === activeCircuitPart?.gate &&
      activeCircuitPart.endpoint ? activeCircuitPart : focusedPart || activeCircuitPart;
    if (part && canvas.contains(e.target) && ['delete','backspace'].includes(key)) {
      e.preventDefault();
      e.stopPropagation();
      deleteCircuitPart(part);
      return;
    }
    const direction = {arrowup:[0,-1],arrowdown:[0,1],arrowleft:[-1,0],arrowright:[1,0]}[key];
    if (part && direction && canvas.contains(e.target)) {
      e.preventDefault();
      e.stopPropagation();
      if (part.gate || part.type === 'slot') nudgeCircuitPart(part,...direction);
      return;
    }
    if (circuitControl && (key === 'enter' || key === ' ' || key === 'f2')) {
      e.preventDefault();
      e.stopPropagation();
      activateCircuitTarget(circuitControl.closest('[data-node]').dataset.node,circuitControl,key === 'f2');
      return;
    }
    if (key === 'f2' && (canvas.contains(e.target) || $('selectionTools').contains(e.target))) {
      const index = e.target.closest('[data-wire]')?.dataset.wire ?? selectedIndex;
      if (index) {
        e.preventDefault();
        e.stopPropagation();
        editSelectedIndex(index);
        return;
      }
      const id = e.target.closest('[data-node]')?.dataset.node ?? (selection.size === 1 ? [...selection][0] : undefined);
      const node = board.nodes.find(item => item.id === id);
      if (node) {
        e.preventDefault();
        e.stopPropagation();
        editObject(node);
      }
      return;
    }
    const port = e.target.closest?.('[data-port-placement]');
    if (port && (key === 'enter' || key === ' ')) {
      e.preventDefault();
      e.stopPropagation();
      activateEndpoint(port.dataset.portPlacement, true);
      return;
    }
    const wireId = e.target.closest?.('[data-wire]')?.dataset.wire;
    if (canvas.contains(e.target) && (
      (wireId && (key === 'enter' || key === ' ')) ||
      ((wireId || selectedIndex) && (key === 'delete' || key === 'backspace'))
    )) {
      e.preventDefault();
      e.stopPropagation();
      if (key === 'enter' || key === ' ') selectIndex(wireId);
      else apply([{op:'deleteIndex',index:wireId || selectedIndex}]);
      return;
    }
    if (key==='enter' || key===' ') {
      const edge=edgeControl(e.target), indexPart=e.target.closest?.(indexPartSelector);
      if (edge || indexPart) {
        e.preventDefault(); e.stopPropagation();
        if (edge) activateEdge(edge, true);
        else editIndexPart(indexPart);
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
      if (activeCircuitPart) {
        const {node} = activeCircuitPart;
        clearCircuitPart();
        focusNode(node);
        return;
      }
      if (!sidebar.hidden) {
        toggleSidebar();
        return;
      } else selected([]);
      canvas.focus();
      return;
    }
    if (e.target.closest?.('button,summary') && (key === 'enter' || key === ' ')) return;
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
      fitCurrentView();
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
      if (typeof m.filename === 'string') {
        const title = m.filename.replace(/\.board\.json$/i, '') || 'Untitled';
        $('boardTitle').textContent = title;
        $('boardCommands').title = title + ' — Board commands';
      }
      noteCache.clear();
      const active = document.activeElement;
      const fieldFocus = inspector.contains(active) && active.dataset.key && {
        id: [...selection][0], key: active.dataset.key, start: active.selectionStart, end: active.selectionEnd,
      };
      const first = !board,
        changed = m.revision !== revision;
      if (changed && sequencePreview) setSequencePreview(undefined);
      const renameInput = sequenceRename?.input;
      const sequenceRenameConflict = renameInput && renameInput.value !== renameInput.defaultValue;
      const conflict = reconcileProperties(m.board);
      pending = false;
      invalid = false;
      drag = null;
      clearDragVisuals();
      $('invalid').hidden = true;
      confirmInserts(m.board, m.revision);
      board = m.board;
      if (changed) catalogSubmission?.confirm();
      if (circuitSubmission) {
        const {id,changes} = circuitSubmission;
        const node = board.nodes.find(item => item.id === id);
        if (node && Object.entries(changes).every(([key,value]) => JSON.stringify(node[key]) === JSON.stringify(value))) {
          circuitSubmission = undefined;
          close();
        }
      }
      const insertedNote = insertedNoteId && board.nodes.find((n) => n.id === insertedNoteId && n.kind === 'note');
      if (insertedNote) insertedNoteId = undefined;
      axisSubmission?.confirm(board);
      if (requestedSequence && board.sequences?.some(seq => seq.id === requestedSequence))
        sequenceId = requestedSequence;
      requestedSequence = undefined;
      const selectedAxis = board.nodes.find(node => node.id === indexInspectorNode)?.axes?.find(axis => axis.id === indexInspectorAxis);
      if (selectedIndex && selectedAxis && selectedAxis.index !== selectedIndex) {
        selectedIndex = selectedAxis.index;
        post('selection',{ids:[],index:selectedIndex});
      }
      if (!board.indices.some(index => index.id === selectedIndex)) {
        if (selectedIndex && active.dataset.wire === selectedIndex) canvas.focus({preventScroll:true});
        selectedIndex = undefined;
      }
      const editedIndex = indexEdit && board.indices.find(i => i.id === indexEdit.id);
      const indexConflict = indexEdit && (!editedIndex || (editedIndex[indexEdit.field] ?? '') !== indexEdit.initial);
      if (indexConflict) indexEdit.finish(false,true);
      revision = m.revision;
      selection = new Set(
        board.nodes
          .filter((n) => (editSelectionAfter ? !editSelectionAfter.has(n.id) : selection.has(n.id)))
          .map((n) => n.id),
      );
      if (activeCircuitPart) {
        const part = activeCircuitPart;
        const node = circuitNode(part.node);
        const missing = !node || selection.size !== 1 || !selection.has(part.node) ||
          (part.gate && !node.gates.some(item => item.id === part.gate)) ||
          (part.wire && !node.wires.some(item => item.id === part.wire)) ||
          (part.type === 'stage' && part.column >= window.AxonquillCircuit.layoutCircuit(node,board.grid).columnCount);
        if (missing) activeCircuitPart = undefined;
      }
      if (editSelectionAfter) {
        editSelectionAfter = undefined;
        post('selection', { ids: [...selection] });
      }
      properties();
      renderSequences();
      draw();
      if (autoFitAfter || (first && !prior.camera)) fit();
      autoFitAfter = false;
      if (changed && lastNotice) notice('');
      if (indexConflict) notice('The index changed. Reopen the field to edit its current value.',true);
      if (fieldFocus && selection.size === 1 && selection.has(fieldFocus.id)) {
        const input = inspector.querySelector('[data-key="' + fieldFocus.key + '"]');
        if (input) {
          input.focus({preventScroll: true});
          if (fieldFocus.start != null) input.setSelectionRange(fieldFocus.start, fieldFocus.end);
        }
      }
      if (insertedNote) editObject(insertedNote);
      if (conflict) notice(conflict, true);
      if (sequenceRenameConflict) notice('The board changed while renaming. Reopen Rename to edit the latest version.',true);
      if (afterProperties.length) {
        const waiting = afterProperties;
        afterProperties = [];
        for (const action of waiting) action();
      } else if (drafts.size) {
        clearTimeout(propertyTimer);
        propertyTimer = setTimeout(flushProperties, 450);
      }
      for (const id of ['insert', 'zoom', 'select', 'hand', 'sequence', 'export']) $(id).disabled = false;
    } else if (m.type === 'error') {
      focusSequenceStep = undefined;
      closeSequencePopup(sequencePopup.contains(document.activeElement));
      requestedSequence = undefined;
      pending = false;
      editSelectionAfter = undefined;
      insertedNoteId = undefined;
      pendingInsert = undefined;
      pendingFileInserts.clear();
      catalogSubmission?.reject(m.message);
      axisSubmission?.reject(m.message);
      circuitSubmission?.reject(m.message);
      circuitSubmission = undefined;
      autoFitAfter = false;
      afterProperties = [];
      propertyBatch = undefined;
      notice(m.invalid ? '' : m.message, true);
      if (m.invalid) {
        $('zoomOptions').hidePopover();
        sequenceRename?.finish(false,false);
        indexEdit?.finish(false);
        invalid = true;
        setSequencePreview(undefined);
        renderSelectionTools([]);
        cutAnchor = undefined;
        positionCutBond();
        $('invalid').hidden = false;
        $('invalidReason').textContent = m.message;
        world.replaceChildren();
        updateSidebar();
        $('empty').hidden = true;
        drag = null;
        clearDragVisuals();
        for (const id of ['insert', 'zoom', 'select', 'hand', 'sequence', 'export']) $(id).disabled = true;
      }
    } else if (m.type === 'agentView' && board) {
      const v=m.settings;
      if (v.dimensionsVisible !== undefined) {dimensionsVisible=v.dimensionsVisible; displayDimensions();}
      if (v.sequenceOpen !== undefined || v.sequenceId !== undefined) {
        rememberSidebarScroll();
        exitSequencePreview();
        if (v.sequenceId !== undefined) sequenceId=v.sequenceId;
        editOrigin = undefined;
        sidebarOpen=v.sequenceOpen ?? true;
        if (sidebarOpen) sidebarTab = 'sequences';
        renderSequences();
        updateSidebar();
      }
      if (v.fit) fit();
      if (v.zoom !== undefined) zoom(v.zoom);
      const scale=camera.z*board.grid;
      if (v.center) {
        camera.x=canvas.clientWidth/2-v.center.x*scale;
        camera.y=canvas.clientHeight/2-v.center.y*scale;
        cameraView();
      }
      saveView();
      post('agentViewResult',{requestId:m.requestId,view:{zoom:camera.z,center:{
        x:(canvas.clientWidth/2-camera.x)/scale,y:(canvas.clientHeight/2-camera.y)/scale
      },dimensionsVisible,sequenceOpen:!$('sequencePanel').hidden,sequenceId:sequenceId??null}});
    } else if (m.type === 'agentSelection') {
      if (m.index) selectIndex(m.index);
      else selected(m.ids);
    } else if (m.type === 'pasted') {
      selected(m.ids);
      canvas.focus();
      notice('Pasted '+m.ids.length+(m.ids.length===1?' object.':' objects.'));
    } else if (m.type === 'notice') notice(m.message);
  });
  setTool('select');
  post('ready');
})();
