'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createBoard,apply} = require('../model');
const {ports,routeIndex,centerAttachments,portDirections,portAngle,snapPortAngle,dimensionText} = require('../media/geometry');
const {exportSvg} = require('../export-svg');

const pathPoints = path => path.slice(1).split('L').map(point => point.split(' ').map(Number));

function assertOutwardNormal(port,end,nx,ny) {
  const dx = end.x-port.x, dy = end.y-port.y;
  assert.ok(Math.abs(dx*ny-dy*nx)<1e-8);
  assert.ok(dx*nx+dy*ny>0);
}

function assertDiagonalStub([x,y],[u,v],port) {
  assert.equal(Math.sign(u-x),port.dx);
  assert.equal(Math.sign(v-y),port.dy);
  assert.ok(Math.abs(Math.abs(u-x)-Math.abs(v-y))<1e-9);
}

test('ring forms six equally spaced corners with straight bonds and outward physical indices', () => {
  const board=createBoard('ring');
  const links=new Map();
  const center = n => ({x:n.x+n.w/2,y:n.y+n.h/2});
  const centers=board.nodes.map(center);
  const middle=centers.reduce((s,p)=>({x:s.x+p.x/6,y:s.y+p.y/6}),{x:0,y:0});
  for (const [i,n] of board.nodes.entries()) {
    const p=centers[i], next=centers[(i+1)%6];
    assert.ok(Math.abs(Math.hypot(next.x-p.x,next.y-p.y)-8)<0.1);
    for (const port of ports(n,'rect',board.grid)) {
      if (!links.has(port.a.index)) links.set(port.a.index,[]);
      links.get(port.a.index).push(port);
      if (board.output.includes(port.a.index)) {
        assert.ok((p.x-middle.x)*port.dx + (p.y-middle.y)*port.dy > 0);
      }
    }
  }
  let internal=0;
  const origin = node => [(node.x + node.w / 2) * board.grid, (node.y + node.h / 2) * board.grid];
  for (const [id, ends] of links) {
    if (ends.length!==2) continue;
    internal++;
    const [a,b]=ends;
    const attachment = board.indices.find(index => index.id === id).attachment;
    assert.equal(attachment, 'center');
    const [x, y] = origin(a.n), [u, v] = origin(b.n);
    const dx = u - x, dy = v - y;
    for (const [form, distance] of [['rect', Math.max(Math.abs(dx), Math.abs(dy))], ['ellipse', Math.hypot(dx, dy)]]) {
      const pair = ends.map(port => ({...port, form}));
      const [route] = routeIndex(pair,board.grid,false,attachment).paths;
      const coordinates = route.slice(1).split(/[ L]/).map(Number);
      const fraction = board.grid / distance;
      const expected = [x + dx*fraction,y + dy*fraction,u - dx*fraction,v - dy*fraction];
      assert.equal(coordinates.length, 4);
      coordinates.forEach((coordinate, i) => assert.ok(Math.abs(coordinate - expected[i]) < 1e-8));
      const svg = exportSvg({...board,tensorShape:form === 'ellipse' ? 'round' : 'square'});
      assert.ok(svg.includes(`d="${route}"`));
    }
  }
  assert.equal(internal,6);
});

test('center attachment follows a moved tensor to the rounded corner', () => {
  const a = {id:'A',x:0,y:0,w:2,h:2,axes:[{index:'bond',side:'right'}]};
  const b = {id:'B',x:6,y:6,w:2,h:2,axes:[{index:'bond',side:'left'}]};
  const grid = 32;
  const ends = [ports(a,'rect',grid)[0],ports(b,'rect',grid)[0]];
  const [route] = routeIndex(ends,grid,false,'center').paths;
  const [x,y,u,v] = route.slice(1).split(/[ L]/).map(Number);
  const corner = 64 - 5 + 5 / Math.sqrt(2);
  assert.ok(Math.abs(x - corner) < 1e-8);
  assert.equal(x,y);
  assert.equal(u,v);
  assert.ok(Math.abs(u - (256 - corner)) < 1e-8);
});

test('adding a right-edge bond preserves the existing center route, including when reusing older open legs', () => {
  const connect = (sideA,sideB,extra) => ({op:'connectEdges',attachment:'center',
    from:{node:'A',side:sideA},to:{node:'B',side:sideB},...extra});
  const board = apply(createBoard(),[
    {op:'add',id:'A',x:0,y:0},{op:'add',id:'B',x:3,y:7},
    {op:'leg',id:'A',side:'right'},{op:'leg',id:'B',side:'right'},
    connect('bottom','top',{reuseOpen:false}),
  ]);
  const [extra,,original] = board.indices;
  function routes(state,shape) {
    const groups = new Map();
    for (const node of state.nodes) for (const port of ports(node,shape,state.grid)) {
      if (!groups.has(port.a.index)) groups.set(port.a.index,[]);
      groups.get(port.a.index).push(port);
    }
    const outputs = new Set(state.output);
    const centered = centerAttachments(state.indices,groups,outputs,state.grid);
    return [original,extra].map(({id}) => routeIndex(groups.get(id),state.grid,outputs.has(id),
      centered.has(id) ? 'center' : undefined));
  }
  const after = apply(board,[connect('right','right')]);
  for (const [form,tensorShape] of [['rect','square'],['ellipse','round']]) {
    const [initial] = routes(board,form);
    const [main,added] = routes(after,form);
    assert.deepEqual(main.paths,initial.paths);
    assert.notDeepEqual(added.paths,main.paths);
    assert.deepEqual(added.anchors.map(portAngle),[90,90]);
    const exported = exportSvg({...after,tensorShape});
    for (const path of [...main.paths,...added.paths]) assert.ok(exported.includes(`d="${path}"`));
    const moved = apply(after,[{op:'move',id:'B',x:5,y:7}]);
    assert.notDeepEqual(routes(moved,form)[0].anchors.map(portAngle),main.anchors.map(portAngle));
  }
});

test('back-facing ports detour outside each tensor, and the retained junction lies on the wire', () => {
  function tensor(id,x,side) {
    return ports({id,x,y:2,w:3,h:4,axes:[{id:id+'-axis',side}]},'rect',10)[0];
  }
  const a=tensor('A',0,'left'), b=tensor('B',10,'right');
  const route=routeIndex([a,b],10,true);
  const points=route.paths[0].slice(1).split('L').map(p=>p.split(' ').map(Number));
  assert.ok(points[1][0]<a.x && points.at(-2)[0]>b.x);
  let touchesJunction=false;
  for (let i=1;i<points.length;i++) {
    const [x,y]=points[i-1],[u,v]=points[i];
    assert.ok(x===u||y===v);
    for (const left of [0,100]) {
      const crosses = y===v ? y>20 && y<60 && Math.min(x,u)<left+30 && Math.max(x,u)>left :
        x>left && x<left+30 && Math.min(y,v)<60 && Math.max(y,v)>20;
      assert.equal(crosses,false);
    }
    const p=route.junction;
    if (p.x>=Math.min(x,u) && p.x<=Math.max(x,u) && p.y>=Math.min(y,v) && p.y<=Math.max(y,v)) touchesJunction=true;
  }
  assert.ok(touchesJunction);
});

test('open indices on each side of an ellipse have aligned ends and varied lengths', () => {
  const sides = ['top', 'right', 'bottom', 'left'];
  const node = {
    id:'tensor', kind:'tensor', label:'A', x:2, y:3, w:6, h:4,
    axes:sides.flatMap(side => Array.from({length:3}, (_, i) => ({
      id:side + '-axis-' + i, index:side + '-index-' + i, side,
    }))),
  };
  const grid = 20;
  const output = node.axes.map(axis => axis.index);
  const svg = exportSvg({schemaVersion:1, grid, tensorShape:'round', nodes:[node],
    indices:output.map(id => ({id,dim:2})), output, notations:[]});
  const locations = ports(node, 'ellipse', grid);
  for (const side of sides) {
    const legs = locations.filter(port => port.a.side === side);
    const ends = legs.map(port => routeIndex([port], grid, true).openEnd);
    const fixed = legs[0].dx ? 'x' : 'y';
    assert.equal(new Set(ends.map(end => end[fixed])).size, 1);
    const lengths = ends.map((end, i) => Math.abs(end[fixed] - legs[i][fixed]));
    assert.ok(lengths[0] > lengths[1]);
    for (const [i, end] of ends.entries()) {
      const port = legs[i];
      assertOutwardNormal(port,end,(port.x-port.origin.x)/(node.w*grid/2)**2,
        (port.y-port.origin.y)/(node.h*grid/2)**2);
      assert.ok(svg.includes(`d="M${legs[i].x} ${legs[i].y}L${end.x} ${end.y}"`));
    }
  }
});

test('diagonal placements on nonsquare shapes export normal stubs with a fixed length', () => {
  const grid = 20;
  const diagonal = portDirections.filter(side => side.includes('-'));
  const axes = diagonal.map((side,i) => ({
    id:'axis-'+i, index:'index-'+i,
    ...(i%2 ? {side:'top',port:{side,slot:3}} : {side}),
  }));
  const node = {id:'tensor',kind:'tensor',label:'A',x:2,y:3,w:6,h:4,axes};
  const output = axes.map(axis => axis.index);
  for (const [tensorShape,form] of [['round','ellipse'],['square','rect']]) {
    const svg = exportSvg({schemaVersion:1,grid,tensorShape,nodes:[node],
      indices:output.map(id => ({id,dim:2})),output,notations:[]});
    for (const port of ports(node,form,grid)) {
      const route = routeIndex([port],grid,true);
      const [path] = route.paths;
      if (form === 'ellipse') {
        assertOutwardNormal(port,route.openEnd,(port.x-port.origin.x)/(node.w*grid/2)**2,
          (port.y-port.origin.y)/(node.h*grid/2)**2);
      }
      assert.ok(Math.abs(Math.hypot(route.openEnd.x-port.x,route.openEnd.y-port.y)-grid*.65)<1e-9);
      assert.ok(svg.includes(`d="${path}"`));
    }
  }
});

test('back-facing diagonal ports detour with diagonal outward stubs', () => {
  const node = {id:'A',x:0,y:2,w:6,h:3,axes:[{side:'top-left'}]};
  const other = {...node,id:'B',x:12,axes:[{side:'bottom-right'}]};
  const [a,b] = [node,other].flatMap(n => ports(n,'ellipse',10));
  const [path] = routeIndex([a,b],10,true).paths;
  const points = pathPoints(path);
  assertDiagonalStub(points[0],points[1],a);
  assertDiagonalStub(points.at(-1),points.at(-2),b);
  assert.ok(points.length > 4);
  for (let i=2; i<points.length-1; i++) {
    const [x,y] = points[i-1], [u,v] = points[i];
    assert.ok(x===u || y===v);
    for (const left of [0,120]) {
      const crosses = y===v ? y>20 && y<50 && Math.min(x,u)<left+60 && Math.max(x,u)>left :
        x>left && x<left+60 && Math.min(y,v)<50 && Math.max(y,v)>20;
      assert.equal(crosses,false);
    }
  }
});

test('self-loops between all side pairs follow the padded perimeter', () => {
  const grid = 10;
  for (const [w,h] of [[4,4],[8,3],[3,8]]) {
    for (const first of portDirections) {
      for (const second of portDirections) {
        const node = {id:'A',x:0,y:0,w,h,axes:[
          {side:'right',port:{side:first,slot:5}}, {side:second},
        ]};
        const [a,b] = ports(node,'rect',grid);
        const [path] = routeIndex([a,b],grid,false).paths;
        const points = pathPoints(path);
        assert.ok(points.length >= 4 && points.length <= 6);
        assert.ok(points.every(point => point.every(Number.isFinite)));
        if (a.dx && a.dy) assertDiagonalStub(points[0],points[1],a);
        if (b.dx && b.dy) assertDiagonalStub(points.at(-1),points.at(-2),b);
        for (let i=2; i<points.length-1; i++) {
          const [x,y] = points[i-1], [u,v] = points[i];
          assert.ok((x===u && (x===-7 || x===w*grid+7)) ||
            (y===v && (y===-7 || y===h*grid+7)));
        }
      }
    }
  }
});

test('angular pins intersect the rendered outline and open legs keep a fixed exposed length', () => {
  const grid = 20;
  const node = {id:'A',x:2,y:3,w:6,h:4,axes:[{side:'left',port:{angle:45}}]};
  const [ellipse] = ports(node,'ellipse',grid);
  const [rect] = ports(node,'rect',grid);
  assert.ok(Math.abs(((ellipse.x-100)/60)**2+((ellipse.y-100)/40)**2-1)<1e-9);
  assert.equal(rect.y,60);
  assert.equal(rect.x,140);
  const corner = Math.SQRT1_2*5;
  const [square] = ports({...node,w:4},'rect',grid);
  assert.ok(Math.abs(square.x-(115+corner))<1e-9);
  assert.ok(Math.abs(square.y-(65-corner))<1e-9);
  const [poly] = ports(node,{shape:'polygon',points:[[0,0],[1,0],[0,1]]},grid);
  assert.deepEqual(poly.origin,{x:80,y:260/3});
  assert.ok(Math.abs(poly.y-60)<1e-9);
  const [triangle] = ports({...node,axes:[{side:'left',port:{angle:0}}]},'triangle',grid);
  assert.equal(triangle.y,60);
  assert.equal(triangle.x,100);

  const expected = [[(ellipse.x-100)/60**2,(ellipse.y-100)/40**2],[0,-1],[1,-1],[0,-1]];
  for (const [i,port] of [ellipse,rect,square,poly].entries()) {
    const route = routeIndex([port],grid,true);
    assert.equal(portAngle(route.anchors[0]),45);
    assertOutwardNormal(port,route.openEnd,...expected[i]);
    assert.ok(Math.abs(Math.hypot(route.openEnd.x-port.x,route.openEnd.y-port.y)-grid*.65)<1e-9);
  }
});

test('triangle stubs leave the slope perpendicularly in Auto and at manual clock angles', () => {
  const grid = 24;
  const board = apply(createBoard(),[
    {op:'primitive',name:'isometry',id:'iso',x:0,y:0},
  ]);
  const [node] = board.nodes;
  Object.assign(node,{w:4,h:4});
  const [left,right] = node.axes;
  left.side = 'left';
  right.port = {angle:30};
  const outline = ports(node,'triangle',grid);
  const svg = exportSvg(board);
  for (const [i,port] of outline.slice(0,2).entries()) {
    const route = routeIndex([port],grid,true);
    assertOutwardNormal(port,route.openEnd,i === 0 ? -1 : 1,-.5);
    assert.ok(Math.abs(Math.hypot(route.openEnd.x-port.x,route.openEnd.y-port.y)-grid*.65)<1e-9);
    assert.ok(svg.includes(`d="${route.paths[0]}"`));
  }
});

test('angle snapping uses the same outline origin and wraps the coarse and fine grids', () => {
  const grid = 20;
  const node = {x:1,y:2,w:4,h:4};
  const pointer = (angle,distance) => [60+distance*Math.sin(angle*Math.PI/180),80-distance*Math.cos(angle*Math.PI/180)];
  assert.equal(snapPortAngle(node,'ellipse',grid,...pointer(37,40)),30);
  assert.equal(snapPortAngle(node,'ellipse',grid,...pointer(37,40),true),35);
  assert.equal(snapPortAngle(node,'ellipse',grid,...pointer(37,60)),35);
  assert.equal(snapPortAngle(node,'ellipse',grid,...pointer(358,40)),0);
  assert.equal(snapPortAngle(node,'triangle',grid,60,65),0);

  const [legacy] = ports({...node,axes:[{side:'top',port:{side:'top',slot:8}}]},'rect',grid);
  assert.ok(Math.abs(portAngle(legacy)-Math.atan2(24,40)*180/Math.PI)<1e-9);
});

function angularBoard(angle, tensorShape = 'round') {
  const grid = 20;
  const nodes = [
    {id:'A',kind:'tensor',label:'A',x:0,y:0,w:2,h:2,axes:[{id:'a',index:'bond',side:'right',port:{angle}}]},
    {id:'B',kind:'tensor',label:'B',x:7,y:0,w:2,h:2,axes:[{id:'b',index:'bond',side:'bottom'}]},
  ];
  return {schemaVersion:1,grid,tensorShape,nodes,indices:[{id:'bond',dim:3,label:'Peer & link'}],output:[],notations:[]};
}

test('angular bond is a tangent cubic shared by the editor geometry and SVG export', () => {
  for (const [tensorShape,form] of [['round','ellipse'],['square','rect']]) {
    const board = angularBoard(45,tensorShape);
    const route = () => routeIndex(board.nodes.flatMap(node=>ports(node,form,board.grid)),board.grid,false);
    const {anchors,paths,extent} = route();
    const [d] = paths;
    assert.match(d,/^M[^C]+C[^C]+$/);
    const [x,y,cx,cy,dx,dy,u,v] = d.slice(1).split(/[C ]/).map(Number);
    assert.deepEqual(anchors.map(port=>[port.x,port.y]),[[x,y],[u,v]]);
    assert.deepEqual(anchors.map(portAngle),[45,270]);
    assert.ok(cx>x && Math.abs((cx-x)+(cy-y))<1e-9);
    assert.ok(dx<u && dy===v);
    for (const [px,py] of [[x,y],[cx,cy],[dx,dy],[u,v]]) {
      assert.ok(px>=extent.left && px<=extent.right && py>=extent.top && py<=extent.bottom);
    }
    const svg = exportSvg(board);
    assert.ok(svg.includes(`d="${d}"`));
    assert.match(svg,/>Peer &amp; link · 3<\/text>/);

    board.nodes[1].y = 7;
    const moved = route();
    assert.deepEqual(moved.anchors.map(portAngle),[45,315]);
    assert.deepEqual([moved.anchors[0].x,moved.anchors[0].y],[x,y]);
  }
  assert.equal(dimensionText('named',3,true,'new label'),'new label · 3');
  assert.equal(dimensionText('named',3,true),'named · 3');
  assert.equal(dimensionText('named',3,false),'3');
});

test('angular fallbacks preserve outward stubs, separate parallel ports, traces and hyperedges', () => {
  const {nodes:[a,b],grid} = angularBoard(240);
  const pair = () => [ports(a,'ellipse',grid)[0],ports(b,'ellipse',grid)[0]];
  const detour = routeIndex(pair(),grid,false);
  const points = pathPoints(detour.paths[0]);
  assert.ok(points.length>3 && points.flat().every(Number.isFinite));
  const [x,y] = points[0], [u,v] = points[1];
  const pin = detour.anchors[0];
  assert.ok(u<x && Math.abs((u-x)*pin.dy-(v-y)*pin.dx)<1e-9);
  assert.deepEqual(detour.anchors.map(portAngle),[240,270]);

  const retained = routeIndex(pair(),grid,true);
  assert.equal(retained.paths.length,2);
  assert.ok(retained.junction);
  a.axes.push({index:'parallel',side:'right'});
  b.axes.push({index:'parallel',side:'bottom'});
  const parallel = routeIndex(pair(),grid,false);
  assert.equal(parallel.anchors[1].side,'bottom');
  assert.notEqual(parallel.paths[0],routeIndex([ports(a,'ellipse',grid)[1],ports(b,'ellipse',grid)[1]],grid,false).paths[0]);

  const loop = routeIndex(ports(a,'ellipse',grid),grid,false);
  assert.ok(pathPoints(loop.paths[0]).flat().every(Number.isFinite));
  assert.equal(portAngle(loop.anchors[0]),240);
  const branch = {...b,id:'C',y:6};
  const hyperedge = routeIndex([...pair(),ports(branch,'rect',grid)[0]],grid,true);
  assert.equal(hyperedge.paths.length,4);
  assert.equal(portAngle(hyperedge.anchors[0]),240);
  for (const d of hyperedge.paths.slice(0,3)) {
    assert.deepEqual(pathPoints(d).at(-1),[hyperedge.junction.x,hyperedge.junction.y]);
  }
});

test('PEPS preserves straight grid bonds and diagonal open tips', () => {
  const board = createBoard('peps');
  const all = board.nodes.flatMap(node => ports(node,'rect',board.grid));
  for (const {id,attachment} of board.indices) {
    const ends = all.filter(port=>port.a.index===id);
    const [d] = routeIndex(ends,board.grid,board.output.includes(id),attachment).paths;
    const points = pathPoints(d);
    assert.equal(points.length,2);
    if (ends.length===1) assertDiagonalStub(...points,ends[0]);
    else assert.ok(points[0][0]===points[1][0] || points[0][1]===points[1][1]);
  }
});
