'use strict';

const rectangleCornerRadius = 5;
const portSlots = 9;
const directions = {
  top:[0,-1], 'top-right':[1,-1], right:[1,0], 'bottom-right':[1,1],
  bottom:[0,1], 'bottom-left':[-1,1], left:[-1,0], 'top-left':[-1,-1],
};
const portDirections = Object.freeze(Object.keys(directions));
const triangle = [[.5,0],[1,1],[0,1]];
const diamond = [[.5,0],[1,.5],[.5,1],[0,.5]];
const radians = Math.PI / 180;
const normalizeAngle = angle => {
  const remainder = angle % 360;
  return remainder < 0 ? (remainder + 360) % 360 : remainder + 0;
};
const bearing = (dx,dy) => normalizeAngle(Math.atan2(dx,-dy) / radians);

function polygonPoints(form, shape) {
  if (form === 'triangle') return triangle;
  if (form === 'diamond') return diamond;
  if (form === 'polygon') return shape?.points;
}

function portOutline(node, shape, grid) {
  const form = typeof shape === 'string' ? shape : shape?.shape;
  const origin = center(node, grid);
  const points = polygonPoints(form,shape)?.map(([x,y]) => ({
    x:(node.x+node.w*x)*grid, y:(node.y+node.h*y)*grid,
  }));
  if (points) {
    // The mean of the vertices is interior even when the bounds center is outside.
    origin.x = points.reduce((sum,p) => sum+p.x,0) / points.length;
    origin.y = points.reduce((sum,p) => sum+p.y,0) / points.length;
  }
  return {form,origin,points};
}

function ports(node, shape, grid) {
  const axes = node.axes || [];
  if (!axes.length) return [];
  const geometry = portOutline(node,shape,grid);
  const sides = Object.fromEntries(portDirections.map(side => [side, []]));
  for (const axis of axes) sides[axis.side].push(axis);
  return axes.map(a => {
    const port = {a,n:node,...geometry};
    if (Number.isFinite(a.port?.angle)) return angularPort(port,grid,a.port.angle);
    const group = sides[a.side];
    const side = a.port?.side ?? a.side;
    const f = a.port ? a.port.slot / (portSlots+1) : (group.indexOf(a)+1)/(group.length+1);
    return {...port,...portPoint(node,shape,grid,side,f,!!a.port)};
  });
}

function angularPort(port, grid, angle) {
  const {n,form,origin,points} = port;
  // Use exact cardinal directions so box exits and horizontal labels stay aligned.
  const dx = angle % 180 === 0 ? 0 : Math.sin(angle*radians);
  const dy = angle % 180 === 90 ? 0 : -Math.cos(angle*radians);
  const side = portDirections[Math.round(angle/45)%8];
  const w = n.w*grid/2, h = n.h*grid/2;
  if (form === 'wire') return {...port,angle,side,dx,dy,x:origin.x+w*dx,y:origin.y};

  let distance, normal;
  if (points) {
    distance = Infinity;
    for (let i=0;i<points.length;i++) {
      const a = points[i], b = points[(i+1)%points.length];
      let nx = b.y-a.y, ny = a.x-b.x;
      let offset = (a.x-origin.x)*nx+(a.y-origin.y)*ny;
      if (offset < 0) { nx=-nx; ny=-ny; offset=-offset; }
      const projection = dx*nx+dy*ny;
      if (projection > 0 && offset/projection < distance) {
        distance = offset/projection;
        normal = {x:nx,y:ny};
      }
    }
  } else {
    distance = outlineFraction(port,dx,dy,grid);
    const x = dx*distance, y = dy*distance;
    normal = roundedNormal(form,w,h,x,y);
  }
  const length = Math.hypot(normal.x,normal.y);
  return {...port,angle,side,dx,dy,x:origin.x+dx*distance,y:origin.y+dy*distance,
    normal:{x:normal.x/length,y:normal.y/length}};
}

function roundedNormal(form,w,h,x,y) {
  const rx = form === 'ellipse' ? w : Math.min(w,rectangleCornerRadius);
  const ry = form === 'ellipse' ? h : Math.min(h,rectangleCornerRadius);
  return {x:Math.sign(x)*Math.max(0,Math.abs(x)-w+rx)/rx**2,
    y:Math.sign(y)*Math.max(0,Math.abs(y)-h+ry)/ry**2};
}

function openLegNormal(port,grid) {
  const {n,form,origin,points,x,y} = port;
  let nx = 0, ny = 0;
  if (points) {
    for (let i=0; i<points.length; i++) {
      const a = points[i], b = points[(i+1)%points.length];
      const length = Math.hypot(b.x-a.x,b.y-a.y);
      if (!length) continue;
      const dx = (b.y-a.y)/length, dy = (a.x-b.x)/length;
      const along = (x-a.x)*-dy + (y-a.y)*dx;
      if (along < -1e-7 || along > length+1e-7 || Math.abs((x-a.x)*dx+(y-a.y)*dy) > 1e-7) continue;
      const sign = (a.x-origin.x)*dx+(a.y-origin.y)*dy < 0 ? -1 : 1;
      nx += sign*dx;
      ny += sign*dy;
    }
    // At a vertex, the adjacent outward normals give the corner bisector.
  } else if (form !== 'wire') {
    const normal = roundedNormal(form,n.w*grid/2,n.h*grid/2,x-origin.x,y-origin.y);
    nx = normal.x;
    ny = normal.y;
  }
  if (!nx && !ny) { nx=port.normal?.x ?? port.dx; ny=port.normal?.y ?? port.dy; }
  const length = Math.hypot(nx,ny);
  return {x:nx/length,y:ny/length};
}

function portAngle(port) {
  const angle = port.angle ?? port.a?.port?.angle;
  if (Number.isFinite(angle)) return normalizeAngle(angle);
  if (port.origin) {
    const dx = port.x-port.origin.x, dy = port.y-port.origin.y;
    if (dx || dy) return bearing(dx,dy);
  }
  return bearing(port.dx,port.dy);
}

function portSnap(node, shape, grid, x, y, fine = false) {
  const geometry = portOutline(node,shape,grid);
  const dx = x-geometry.origin.x, dy = y-geometry.origin.y;
  if (!dx && !dy) return {angle:0,step:15,origin:geometry.origin};
  const angle = bearing(dx,dy);
  const edge = angularPort({n:node,...geometry},grid,angle);
  const radius = Math.hypot(edge.x-geometry.origin.x,edge.y-geometry.origin.y);
  const step = fine || Math.hypot(dx,dy) > radius+grid*.65 ? 5 : 15;
  return {angle:normalizeAngle(Math.round(angle/step)*step),step,origin:geometry.origin};
}
const snapPortAngle = (...args) => portSnap(...args).angle;

function portPoint(node, shape, grid, side, f, pinned) {
  const points=shape?.points;
  const form=typeof shape==='string'?shape:shape?.shape;
  const [dx,dy] = directions[side];
  if (dx && dy) {
    return {side,...diagonalPoint(node,form,points,grid,dx,dy,f),dx,dy,form};
  }
  const horizontal = side === 'left' || side === 'right';
  const sign = side === 'right' || side === 'bottom' ? 1 : -1;
  const cross = 2*f-1;
  const extent = form === 'ellipse' ? Math.sqrt(1-cross*cross) : form === 'diamond' ? 1-Math.abs(cross) : 1;
  let fx=f, fy=f;
  if(form==='polygon' && Array.isArray(points)) {
    // Intersect the side's scanline with the ordered convex perimeter.
    const along=horizontal?0:1, across=1-along, hits=[];
    for(let i=0;i<points.length;i++) {
      const p=points[i],q=points[(i+1)%points.length];
      if(f<Math.min(p[across],q[across]) || f>Math.max(p[across],q[across])) continue;
      if(p[across]===q[across]) hits.push(p[along],q[along]);
      else hits.push(p[along]+(q[along]-p[along])*(f-p[across])/(q[across]-p[across]));
    }
    const edge=sign>0?Math.max(...hits):Math.min(...hits);
    if(horizontal) fx=edge; else fy=edge;
  } else if (horizontal) fx = form === 'triangle' ? (1+sign*f)/2 : (1+sign*extent)/2;
  else fy = form === 'triangle' ? (side === 'top' ? Math.abs(cross) : 1) : (1+sign*extent)/2;
  if (form === 'rect' || form === undefined) {
    const along = (horizontal ? node.w : node.h)*grid;
    const across = (horizontal ? node.h : node.w)*grid;
    const rAlong = Math.min(rectangleCornerRadius,along/2);
    const rAcross = Math.min(rectangleCornerRadius,across/2);
    const corner = Math.max(0,1-Math.min(f,1-f)*across/rAcross);
    const inset = rAlong*(1-Math.sqrt(1-corner*corner))/along;
    if (horizontal) fx -= sign*inset;
    else fy -= sign*inset;
  } else if (pinned && form === 'wire') {
    fy = .5;
  }
  return {side,x:(node.x+node.w*fx)*grid,y:(node.y+node.h*fy)*grid,dx,dy,form};
}

function diagonalPoint(node, form, points, grid, dx, dy, f) {
  const origin = center(node, grid);
  const w = node.w*grid/2, h = node.h*grid/2;
  if (form === 'wire') {
    return {x:origin.x + w*(dx/2 - dy*(f-.5)),y:origin.y};
  }
  points = polygonPoints(form,{points}) ?? points;

  // Slide parallel lines across a band around the diagonal through the center.
  const span = Math.min(w,h)*Math.SQRT1_2;
  if (points) {
    const projected = points.map(([px,py]) => {
      const x = (2*px-1)*w, y = (2*py-1)*h;
      return [dx*x+dy*y, dx*y-dy*x];
    });
    const offsets = projected.map(([,v]) => v);
    const low = Math.min(...offsets), high = Math.max(...offsets);
    // Keep the band inside the projected perimeter of narrow or skewed polygons.
    const half = Math.min(span,(high-low)/4);
    const middle = Math.max(low+half, Math.min(high-half,0));
    const v = middle + (2*f-1)*half;
    let u = -Infinity;
    for (let i=0; i<projected.length; i++) {
      const [a,p] = projected[i], [b,q] = projected[(i+1)%projected.length];
      if (v < Math.min(p,q) || v > Math.max(p,q)) continue;
      u = Math.max(u, p === q ? Math.max(a,b) : a + (b-a)*(v-p)/(q-p));
    }
    return {x:origin.x + (dx*u-dy*v)/2,y:origin.y + (dy*u+dx*v)/2};
  }

  const v = (2*f-1)*span;
  const x = -dy*v/2, y = dx*v/2;
  let t;
  if (form === 'ellipse') {
    t = ellipseExit(x,y,dx,dy,w,h);
  } else {
    const rx = Math.min(w,rectangleCornerRadius), ry = Math.min(h,rectangleCornerRadius);
    t = Math.min(w-dx*x,h-dy*y);
    const edgeX = x+t*dx, edgeY = y+t*dy;
    if (Math.abs(edgeX) > w-rx && Math.abs(edgeY) > h-ry) {
      const cx = Math.sign(edgeX)*(w-rx), cy = Math.sign(edgeY)*(h-ry);
      t = ellipseExit(x-cx,y-cy,dx,dy,rx,ry);
    }
  }
  return {x:origin.x+x+t*dx,y:origin.y+y+t*dy};
}

function ellipseExit(x,y,dx,dy,rx,ry) {
  const p = x/rx, q = y/ry, u = dx/rx, v = dy/ry;
  const lengthSquared = u*u+v*v;
  const cross = u*q-v*p;
  return (Math.sqrt(Math.max(0,lengthSquared-cross*cross))-u*p-v*q)/lengthSquared;
}

function nearestPort(node, shape, grid, x, y, preferredSide = 'top') {
  let best, distance = Infinity;
  // Keep the current side on ties, including overlapping sides on thin shapes.
  const sides = portDirections.includes(preferredSide)
    ? [preferredSide,...portDirections.filter(side=>side!==preferredSide)]
    : portDirections;
  for (const side of sides) {
    for (let slot=1; slot<=portSlots; slot++) {
      const point = portPoint(node,shape,grid,side,slot/(portSlots+1),true);
      const d = Math.hypot(point.x-x,point.y-y);
      if (d < distance - 1e-9) {
        best = {side,slot};
        distance = d;
      }
    }
  }
  return best;
}

function outline(shape,x,y,w,h) {
  if (shape?.shape==='polygon' && Array.isArray(shape.points)) {
    return {tag:'polygon',attrs:{points:shape.points.map(([px,py])=>(x+w*px)+','+(y+h*py)).join(' ')}};
  }
  shape=typeof shape==='string'?shape:shape?.shape;
  const cx=x+w/2, cy=y+h/2;
  if(shape==='wire') return {tag:'path',attrs:{d:`M${x} ${cy}H${x+w}`}};
  if(shape==='ellipse') return {tag:'ellipse',attrs:{cx,cy,rx:w/2,ry:h/2}};
  if(shape==='diamond') return {tag:'path',attrs:{d:`M${cx} ${y}L${x+w} ${cy}L${cx} ${y+h}L${x} ${cy}Z`}};
  if(shape==='triangle') return {tag:'path',attrs:{d:`M${cx} ${y}L${x+w} ${y+h}H${x}Z`}};
  return {tag:'rect',attrs:{x,y,width:w,height:h,rx:rectangleCornerRadius}};
}

function center(node, grid) {
  return {x:(node.x + node.w / 2) * grid, y:(node.y + node.h / 2) * grid};
}

function outlineFraction(port, dx, dy, grid) {
  const halfWidth = port.n.w * grid / 2;
  const halfHeight = port.n.h * grid / 2;
  if (port.form === 'ellipse') return 1 / Math.hypot(dx / halfWidth, dy / halfHeight);
  if (port.form !== undefined && port.form !== 'rect') return undefined;

  const x = Math.abs(dx);
  const y = Math.abs(dy);
  const edge = Math.min(halfWidth / x, halfHeight / y);
  const cornerX = halfWidth - Math.min(halfWidth, rectangleCornerRadius);
  const cornerY = halfHeight - Math.min(halfHeight, rectangleCornerRadius);
  if (edge * x <= cornerX || edge * y <= cornerY) return edge;

  const radiusX = halfWidth - cornerX;
  const radiusY = halfHeight - cornerY;
  const u = x / radiusX;
  const v = y / radiusY;
  const p = cornerX / radiusX;
  const q = cornerY / radiusY;
  // Solve the ray's intersection with the rounded corner.
  const projection = u * p + v * q;
  const lengthSquared = u * u + v * v;
  const cross = u * q - v * p;
  return (projection + Math.sqrt(Math.max(0, lengthSquared - cross * cross))) / lengthSquared;
}

function centerRoute(a, b, grid) {
  const from = center(a.n, grid);
  const to = center(b.n, grid);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (!dx && !dy) return undefined;
  const start = outlineFraction(a, dx, dy, grid);
  const end = outlineFraction(b, dx, dy, grid);
  if (start === undefined || end === undefined || start + end >= 1) return undefined;
  return [
    {...a,origin:from,x:from.x + start * dx,y:from.y + start * dy},
    {...b,origin:to,x:to.x - end * dx,y:to.y - end * dy},
  ];
}

// Only the first eligible bond between a tensor pair uses the center line.
function centerAttachments(indices, groups, outputs, grid) {
  const occupied = new Set(), centered = new Set();
  for (const {id,attachment} of indices) {
    if (attachment !== 'center' || outputs.has(id)) continue;
    const ends = groups.get(id);
    if (ends?.length !== 2) continue;
    const [a,b] = ends;
    if (a.n.id === b.n.id || a.a.port || b.a.port) continue;
    const key = JSON.stringify([a.n.id,b.n.id].sort());
    if (occupied.has(key) || !centerRoute(a,b,grid)) continue;
    occupied.add(key);
    centered.add(id);
  }
  return centered;
}

function parallelPorts(a, b) {
  // Parallel bonds need separate ports so each stays selectable.
  const targetIndices = new Set(b.n.axes.map(axis => axis.index));
  return a.n.axes.filter(axis => targetIndices.has(axis.index)).length > 1;
}

function bounds(node, grid, gap) {
  return {left:node.x*grid-gap, right:(node.x+node.w)*grid+gap,
    top:node.y*grid-gap, bottom:(node.y+node.h)*grid+gap};
}

function exitPoint(port, box) {
  const x = port.dx < 0 ? box.left : box.right;
  const y = port.dy < 0 ? box.top : box.bottom;
  if (!port.dx) return {x:port.x,y};
  if (!port.dy) return {x,y:port.y};
  const tx = (x-port.x)/port.dx, ty = (y-port.y)/port.dy;
  return {x:tx<=ty ? x : port.x+ty*port.dx,
    y:ty<=tx ? y : port.y+tx*port.dy};
}

function loopPoints(a, b, grid) {
  const box = bounds(a.n, grid, grid*.7);
  const corners = [{x:box.right,y:box.top},{x:box.right,y:box.bottom},
    {x:box.left,y:box.bottom},{x:box.left,y:box.top}];
  const edge = p => p.y === box.top ? 0 : p.x === box.right ? 1 : p.y === box.bottom ? 2 : 3;
  const start = exitPoint(a,box), end = exitPoint(b,box);
  let i = edge(start);
  const steps = (edge(end)-i+4)%4;
  const clockwise = steps <= 2;
  const points = [a,start];
  for (let remaining = Math.min(steps,4-steps); remaining > 0; remaining--) {
    const corner = corners[clockwise ? i : (i+3)%4];
    const previous = points.at(-1);
    if ((corner.x !== previous.x || corner.y !== previous.y) &&
        (corner.x !== end.x || corner.y !== end.y)) points.push(corner);
    i = (i+(clockwise ? 1 : 3))%4;
  }
  return [...points,end,b];
}

// Connect outward-facing stubs around both endpoint boxes. Axes on the backs
// of tensors need several bends when the tensors lie on the same row.
function detour(a, b, grid) {
  const boxes = [bounds(a.n,grid,grid*.45),bounds(b.n,grid,grid*.45)];
  const start = exitPoint(a,boxes[0]), end = exitPoint(b,boxes[1]);
  const xs = [...new Set([start.x,end.x,...boxes.flatMap(r=>[r.left,r.right])])];
  const ys = [...new Set([start.y,end.y,...boxes.flatMap(r=>[r.top,r.bottom])])];
  const vertices = xs.flatMap(x => ys.map(y => ({x,y}))).filter(p =>
    !boxes.some(r=>r.left<p.x && p.x<r.right && r.top<p.y && p.y<r.bottom));
  const seen = new Set();
  const queue = [{p:start,points:[a,start],cost:0,axis:a.dx && a.dy ? null : a.dx ? 'x' : 'y'}];
  while (queue.length) {
    queue.sort((u,v)=>v.cost-u.cost);
    const current = queue.pop(), p = current.p;
    if (p.x === end.x && p.y === end.y) return [...current.points,b];
    const key = [p.x,p.y,current.axis].join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    for (const q of vertices) {
      const dx=q.x-p.x, dy=q.y-p.y;
      if ((!dx && !dy) || (dx && dy)) continue;
      const crosses = boxes.some(r => dx ?
        p.y>r.top && p.y<r.bottom && Math.max(p.x,q.x)>r.left && Math.min(p.x,q.x)<r.right :
        p.x>r.left && p.x<r.right && Math.max(p.y,q.y)>r.top && Math.min(p.y,q.y)<r.bottom);
      if (crosses) continue;
      const axis=dx ? 'x' : 'y';
      const cost=current.cost+Math.abs(dx)+Math.abs(dy)+(current.axis===axis ? 0 : grid/4);
      queue.push({p:q,points:[...current.points,q],axis,cost});
    }
  }
  // Overlapping boxes may surround a port. Keep a route to both visible exits.
  return [a,start,end,b];
}

function halfLengthPoint(points) {
  const lengths = points.slice(1).map((p,i)=>Math.hypot(p.x-points[i].x,p.y-points[i].y));
  let toGo = lengths.reduce((s,x)=>s+x,0)/2;
  for (let i=0;i<lengths.length;i++) {
    if (toGo <= lengths[i]) {
      const f = lengths[i] ? toGo/lengths[i] : 0;
      return {x:points[i].x+(points[i+1].x-points[i].x)*f,
        y:points[i].y+(points[i+1].y-points[i].y)*f};
    }
    toGo -= lengths[i];
  }
  return points[0];
}

function interpolate(a,b,t) {
  return {x:a.x+(b.x-a.x)*t,y:a.y+(b.y-a.y)*t};
}

function splitCubic([a,b,c,d],t) {
  const p = interpolate(a,b,t), q = interpolate(b,c,t), r = interpolate(c,d,t);
  const u = interpolate(p,q,t), v = interpolate(q,r,t);
  const mid = interpolate(u,v,t);
  return [[a,p,u,mid],[mid,v,r,d]];
}

function clearsTensor(points, port, box, depth = 0) {
  // The control hull can be separated by a box edge or the outline's tangent
  // at the port. Subdivide where the whole hull is too large to certify.
  const normal = port.normal;
  if (points.every(p=>p.x<=box.left) || points.every(p=>p.x>=box.right) ||
      points.every(p=>p.y<=box.top) || points.every(p=>p.y>=box.bottom) ||
      (normal && points.every(p=>(p.x-port.x)*normal.x+(p.y-port.y)*normal.y>=-1e-9))) return true;
  return points.length === 4 && depth < 7 &&
    splitCubic(points,.5).every(half=>clearsTensor(half,port,box,depth+1));
}

function angularPair(a,b,grid) {
  if (a.form === 'wire' || b.form === 'wire' || parallelPorts(a,b)) return undefined;
  const first = bounds(a.n,grid,0), second = bounds(b.n,grid,0);
  if (first.left <= second.right && second.left <= first.right &&
      first.top <= second.bottom && second.top <= first.bottom) return undefined;
  const dx = b.origin.x-a.origin.x, dy = b.origin.y-a.origin.y;
  const from = a.a.port ? a : angularPort(a,grid,bearing(dx,dy));
  const to = b.a.port ? b : angularPort(b,grid,bearing(-dx,-dy));
  const x = to.x-from.x, y = to.y-from.y;
  const handle = Math.min(grid*2,Math.hypot(x,y)*.45);
  const clears = points => clearsTensor(points,from,first) && clearsTensor(points,to,second);
  const tangent = (p,sign) => Math.abs(x*p.dy-y*p.dx)<1e-9 && sign*(x*p.dx+y*p.dy)>0;
  if (tangent(from,1) && tangent(to,-1) && clears([from,to])) return {anchors:[from,to],points:[from,to]};
  const control = p => ({x:p.x+p.dx*handle,y:p.y+p.dy*handle});
  const curve = [from,control(from),control(to),to];
  if (!clears(curve)) return {anchors:[from,to]};
  const points = [from,...Array.from({length:23},(_,i)=>splitCubic(curve,(i+1)/24)[0][3]),to];
  return {anchors:[from,to],points,curve};
}

function routeIndex(ends, grid, retained, attachment) {
  const paths = [];
  const extent = {left:Infinity,top:Infinity,right:-Infinity,bottom:-Infinity};
  function draw(points, cubic = false) {
    const [start,...rest] = points.map(p=>p.x+' '+p.y);
    paths.push('M'+start+(cubic ? 'C'+rest.join(' ') : 'L'+rest.join('L')));
    for (const {x,y} of points) {
      extent.left = Math.min(extent.left,x);
      extent.right = Math.max(extent.right,x);
      extent.top = Math.min(extent.top,y);
      extent.bottom = Math.max(extent.bottom,y);
    }
  }
  let [a,b] = ends;
  let anchors = ends;
  let openEnd, junction, label;
  if (!b) {
    const angular = Number.isFinite(a.angle);
    const gap = grid * .65;
    const normal = openLegNormal(a,grid);
    const aligned = !angular && !a.a.port && a.form === 'ellipse' && !(a.dx && a.dy);
    if (aligned) {
      const box = bounds(a.n,grid,gap);
      const axis = a.dx ? 'x' : 'y';
      const edge = {left:box.left,right:box.right,top:box.top,bottom:box.bottom}[a.side];
      const length = (edge-a[axis])/normal[axis];
      openEnd = {x:a.x+normal.x*length,y:a.y+normal.y*length,[axis]:edge};
    } else {
      openEnd = {x:a.x+normal.x*gap,y:a.y+normal.y*gap};
    }
    label = a.dy ? {x:openEnd.x+6,y:openEnd.y+3,anchor:'start'}
      : {x:openEnd.x,y:openEnd.y-8,anchor:'middle'};
    draw([a,openEnd]);
  } else if (ends.length === 2) {
    const angular = Number.isFinite(a.angle) || Number.isFinite(b.angle);
    let points, curve;
    if (a.n.id === b.n.id) points=loopPoints(a,b,grid);
    else {
      if (attachment === 'center' && !retained && !a.a.port && !b.a.port) {
        points = centerRoute(a,b,grid);
        if (points) anchors = points;
      }
      if (angular && !retained) {
        const pair = angularPair(a,b,grid);
        if (pair) {
          ({anchors,points,curve} = pair);
          [a,b] = anchors;
        }
      }
      const dx=b.x-a.x, dy=b.y-a.y;
      if (!points) points = !angular && dx*a.dx+dy*a.dy > 0 && dx*b.dx+dy*b.dy < 0 ? [a,b] : detour(a,b,grid);
    }
    draw(curve ?? points,!!curve);
    const mid = halfLengthPoint(points);
    const first = points[0], last = points.at(-1);
    label = Math.abs(last.x-first.x) < Math.abs(last.y-first.y) ? {x:mid.x+6,y:mid.y+3,anchor:'start'}
      : {x:mid.x,y:mid.y-6,anchor:'middle'};
    if (retained) junction=mid;
  } else {
    junction={x:0,y:0};
    for(const p of ends) {junction.x+=p.x/ends.length; junction.y+=p.y/ends.length;}
    for(const p of ends) draw([p,junction]);
    label = {x:junction.x+6,y:junction.y-6,anchor:'start'};
  }
  if (junction && retained) draw([junction,{x:junction.x,y:junction.y-grid*.5}]);
  return {paths,junction,openEnd,label,anchors,extent};
}

function displayIndexLabel(id, open, label) {
  return label || (open && !/^i-[0-9a-f]{8}-/i.test(id) ? id : '');
}

function dimensionText(id, dim, open, label) {
  const name = displayIndexLabel(id,open,label);
  return name ? name + ' · ' + dim : String(dim);
}

// Return changed cell positions, or null if the objects cannot fit with nonnegative gaps.
function arrangement(nodes, {op, axis, anchor}) {
  const size = axis === 'x' ? 'w' : 'h';
  if (op === 'align') {
    let start = Infinity, end = -Infinity;
    let firstMidpoint = Infinity, lastMidpoint = -Infinity;
    for (const node of nodes) {
      start = Math.min(start, node[axis]);
      end = Math.max(end, node[axis] + node[size]);
      const midpoint = 2 * node[axis] + node[size];
      firstMidpoint = Math.min(firstMidpoint, midpoint);
      lastMidpoint = Math.max(lastMidpoint, midpoint);
    }
    // Odd and even sizes cannot share an exact center on a whole-cell grid.
    if (anchor === 'center' && lastMidpoint - firstMidpoint <= 1) return [];
    return nodes.flatMap(node => {
      let position = start;
      if (anchor === 'end') position = end - node[size];
      if (anchor === 'center') position = Math.floor((start + end - node[size] + 1) / 2);
      return position === node[axis] ? [] : [{id:node.id, position}];
    });
  }
  const ordered = [...nodes].sort((a, b) => a[axis] - b[axis] || (a.id < b.id ? -1 : 1));
  const first = ordered[0], last = ordered.at(-1);
  const occupied = ordered.reduce((total, node) => total + node[size], 0);
  const space = last[axis] + last[size] - first[axis] - occupied;
  if (space < 0) return null;
  const intervals = ordered.length - 1;
  let offset = first[axis] + first[size];
  return ordered.slice(1, -1).flatMap((node, index) => {
    const position = offset + Math.round(space * (index + 1) / intervals);
    offset += node[size];
    return position === node[axis] ? [] : [{id:node.id, position}];
  });
}

const geometry = {ports,outline,routeIndex,centerAttachments,displayIndexLabel,dimensionText,nearestPort,portDirections,portSlots,arrangement,portAngle,snapPortAngle,portSnap};
if (typeof module !== 'undefined' && module.exports) module.exports = geometry;
else window.AxonquillGeometry = geometry;
