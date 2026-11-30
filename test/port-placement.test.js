'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {z} = require('zod');
const {apply,createBoard,validate,extractSelection} = require('../model');
const {catalogue,operation} = require('../mcp-operations');
const {ports,routeIndex,nearestPort,portDirections,portSlots} = require('../media/geometry');
const {exportSvg} = require('../export-svg');

test('setPort is discoverable, validates its slot, and resets without changing the graph', () => {
  const board = apply(createBoard(), [
    {op:'add',id:'A'},
    {op:'leg',id:'A',side:'bottom'},
    {op:'leg',id:'A',side:'bottom'},
  ]);
  const [a,b] = board.nodes[0].axes;
  const pin = {op:'setPort',axis:a.id,port:{side:'left',slot:7}};
  const help = z.toJSONSchema(catalogue.get('setPort').schema);
  assert.deepEqual(help.required,['op','axis','port']);
  const next = apply(board,[operation.parse(pin)]);
  assert.equal(next.nodes[0].axes[0].side,'bottom');
  assert.deepEqual(next.indices,board.indices);
  assert.deepEqual(next.output,board.output);
  assert.deepEqual(next.nodes[0].axes.map(axis => axis.id),[a.id,b.id]);
  assert.deepEqual(extractSelection(next,['A']).nodes[0].axes[0].port,pin.port);
  assert.deepEqual(apply(next,[operation.parse({...pin,port:null})]),board);
  const angled = apply(board,[operation.parse({...pin,port:{angle:22.5}})]);
  assert.deepEqual(angled.nodes[0].axes[0].port,{angle:22.5});
  assert.deepEqual(angled.indices,board.indices);
  for (const port of [{angle:-1},{angle:360},{angle:90,side:'top'},{angle:'90'}]) {
    assert.equal(operation.safeParse({...pin,port}).success,false);
    assert.throws(() => apply(board,[{...pin,port}]),/port angle/);
  }
  for (const port of [{side:'other',slot:3},{side:'right',slot:0},{side:'top',slot:10},
    {side:'left',slot:1.5},{side:'bottom',slot:4,extra:1},undefined]) {
    assert.equal(operation.safeParse({...pin,port}).success,false);
    assert.throws(() => apply(board,[{...pin,port}]),/whole-number slot/);
  }
  next.nodes[0].axes[0].port = null;
  assert.throws(() => validate(next),/whole-number slot/);
});

test('snapped ports follow shape and size while Auto keeps the legacy distribution', () => {
  const a = {id:'a',side:'right',port:{side:'bottom',slot:2}};
  const b = {id:'b',side:'right'};
  const node = {x:2,y:3,w:5,h:3,axes:[a,b]};
  const g = 10;
  const [p,q] = ports(node,'ellipse',g);
  assert.equal(p.x,30);
  assert.equal(p.y,57);
  assert.equal(q.y,50);
  assert.deepEqual(nearestPort(node,'ellipse',g,p.x,p.y,p.side),a.port);
  const [resized] = ports({...node,w:10},'ellipse',g);
  assert.equal(resized.x,40);
  assert.equal(resized.y,p.y);
  const diamond = {shape:'polygon',points:[[.5,0],[1,.5],[.5,1],[0,.5]]};
  const [onPolygon] = ports(node,diamond,g);
  assert.ok(Math.abs(onPolygon.y-51)<1e-9);
  assert.deepEqual(nearestPort(node,diamond,g,onPolygon.x,onPolygon.y,'bottom'),a.port);
});

test('pinning a ring endpoint switches that bond to side routing and exports its exact path', () => {
  const board = createBoard('ring');
  const {id} = board.indices.find(index => index.attachment === 'center');
  const matching = state => state.nodes.flatMap(node => ports(node,'ellipse',state.grid).filter(p => p.a.index === id));
  const automatic = matching(board);
  const base = routeIndex(automatic,board.grid,false,'center');
  const axis = automatic[0].a.id;
  const pinned = apply(board,[{op:'setPort',axis,port:{side:'top',slot:2}}]);
  const ends = matching(pinned);
  const route = routeIndex(ends,board.grid,false,'center');
  assert.notDeepEqual(route.paths,base.paths);
  assert.ok(route.paths[0].startsWith('M'+ends[0].x+' '+ends[0].y+'L'));
  assert.ok(route.paths[0].endsWith('L'+ends[1].x+' '+ends[1].y));
  assert.ok(exportSvg(pinned).includes('d="'+route.paths[0]+'"'));
  assert.equal(exportSvg(apply(pinned,[{op:'setPort',axis,port:null}])),exportSvg(board));
});

test('a self-loop routes around the effective sides', () => {
  const node = {id:'T',x:0,y:0,w:4,h:4,axes:[
    {id:'a',side:'right',port:{side:'top',slot:3}},
    {id:'b',side:'right',port:{side:'left',slot:5}},
  ]};
  const [a,b] = ports(node,'rect',10);
  const [path] = routeIndex([a,b],10,false).paths;
  assert.equal(path,'M12 0L12 -7L-7 -7L-7 20L0 20');
});

test('eight port directions are ordered clockwise from the top', () => {
  assert.deepEqual(portDirections, [
    'top','top-right','right','bottom-right','bottom','bottom-left','left','top-left',
  ]);
  assert.equal(portSlots,9);
});

test('diagonal slots sit on the ellipse and rounded rectangle, and snap from a cardinal side', () => {
  const grid = 10;
  for (const [w,h] of [[4,4],[8,3],[1,5]]) {
    const W = w*grid/2, H = h*grid/2;
    const rx = Math.min(W,5), ry = Math.min(H,5);
    for (const form of ['ellipse','rect']) {
      for (const side of portDirections.filter(side => side.includes('-'))) {
        const placement = {side,slot:5};
        const slots = Array.from({length:9}, (_, i) => ({
          side:'top',port:{side,slot:i+1},
        }));
        const node = {x:0,y:0,w,h,axes:[...slots,{side}]};
        const points = ports(node,form,grid);
        assert.equal(new Set(points.slice(0,9).map(({x,y}) => `${x},${y}`)).size,9);
        assert.deepEqual([points[4].x,points[4].y],[points[9].x,points[9].y]);
        assert.equal(Math.sign(points[4].x-W),side.endsWith('right') ? 1 : -1);
        assert.equal(Math.sign(points[4].y-H),side.startsWith('bottom') ? 1 : -1);
        for (const [i,p] of points.slice(0,9).entries()) {
          const x = Math.abs(p.x-W), y = Math.abs(p.y-H);
          if (form === 'ellipse') {
            assert.ok(Math.abs((x/W)**2+(y/H)**2-1)<1e-9);
          } else if (x > W-rx && y > H-ry) {
            assert.ok(Math.abs(((x-W+rx)/rx)**2+((y-H+ry)/ry)**2-1)<1e-9);
          } else {
            assert.ok(Math.abs(Math.max(x-W,y-H))<1e-9);
          }
          assert.deepEqual(nearestPort(node,form,grid,p.x,p.y,side),{side,slot:i+1});
        }
        if (w === h) {
          const p = points[4];
          assert.deepEqual(nearestPort(node,form,grid,p.x+p.dx,p.y+p.dy,'top'),placement);
        }
      }
    }
  }
});

test('diagonal axes are spread along real convex edges, including a narrow polygon', () => {
  const shapes = [
    ['diamond',[[.5,0],[1,.5],[.5,1],[0,.5]]],
    ['triangle',[[.5,0],[1,1],[0,1]]],
  ];
  const points = [[0,0],[.08,.12],[1,1]];
  shapes.push([{shape:'polygon',points},points]);
  const side = 'top-right', w = 40, h = 40;
  const node = {x:0,y:0,w:4,h:4,axes:[{side},{side},{side}]};
  const onEdge = ([x,y],[u,v],p) => {
    const dx = u-x, dy = v-y, px = p.x/w, py = p.y/h;
    return Math.abs(dx*(py-y)-dy*(px-x)) < 1e-9 &&
      px >= Math.min(x,u)-1e-9 && px <= Math.max(x,u)+1e-9 &&
      py >= Math.min(y,v)-1e-9 && py <= Math.max(y,v)+1e-9;
  };
  for (const [shape,vertices] of shapes) {
    for (const axes of [node.axes, Array.from({length:9}, (_,i) => ({
      side:'right',port:{side,slot:i+1},
    }))]) {
      const placed = ports({...node,axes},shape,10);
      assert.equal(new Set(placed.map(({x,y}) => `${x},${y}`)).size,axes.length);
      for (const p of placed) {
        assert.ok(vertices.some((start,i) => onEdge(start,vertices[(i+1)%vertices.length],p)));
      }
    }
  }
});
