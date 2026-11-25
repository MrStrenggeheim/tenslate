'use strict';

function ports(node, shape, grid) {
  const points=shape?.points;
  const form=typeof shape==='string'?shape:shape?.shape;
  const axes = node.axes || [];
  const sides = {top:[], right:[], bottom:[], left:[]};
  for (const axis of axes) sides[axis.side].push(axis);
  const directions = {top:[0,-1],right:[1,0],bottom:[0,1],left:[-1,0]};
  return axes.map(a => {
    const side = a.side;
    const f = (sides[side].indexOf(a)+1)/(sides[side].length+1);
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
    const [dx,dy] = directions[side];
    return {a,n:node,x:(node.x+node.w*fx)*grid,y:(node.y+node.h*fy)*grid,dx,dy};
  });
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
  return {tag:'rect',attrs:{x,y,width:w,height:h,rx:5}};
}

function bounds(node, grid, gap) {
  return {left:node.x*grid-gap, right:(node.x+node.w)*grid+gap,
    top:node.y*grid-gap, bottom:(node.y+node.h)*grid+gap};
}

function exitPoint(port, box) {
  return {x:port.dx < 0 ? box.left : port.dx > 0 ? box.right : port.x,
    y:port.dy < 0 ? box.top : port.dy > 0 ? box.bottom : port.y};
}

function loopPoints(a, b, grid) {
  const box = bounds(a.n, grid, grid*.7);
  const corners = [{x:box.right,y:box.top},{x:box.right,y:box.bottom},
    {x:box.left,y:box.bottom},{x:box.left,y:box.top}];
  const sides = ['top','right','bottom','left'];
  const end = sides.indexOf(b.a.side);
  let i = sides.indexOf(a.a.side);
  const clockwise = (end-i+4)%4 <= 2;
  const points = [a,exitPoint(a,box)];
  while (i !== end) {
    points.push(corners[clockwise ? i : (i+3)%4]);
    i = (i+(clockwise ? 1 : 3))%4;
  }
  return [...points,exitPoint(b,box),b];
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
  const queue = [{p:start,points:[a,start],cost:0,axis:a.dx ? 'x' : 'y'}];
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

function routeIndex(ends, grid, retained) {
  const paths = [];
  const draw = points => paths.push('M'+points.map(p=>p.x+' '+p.y).join('L'));
  const [a,b] = ends;
  let openEnd, junction, label;
  if (!b) {
    openEnd = {x:a.x+a.dx*grid*.65,y:a.y+a.dy*grid*.65};
    label = a.dy ? {x:openEnd.x+6,y:openEnd.y+3,anchor:'start'}
      : {x:openEnd.x,y:openEnd.y-8,anchor:'middle'};
    draw([a,openEnd]);
  } else if (ends.length === 2) {
    const dx=b.x-a.x, dy=b.y-a.y;
    let points;
    if (a.n.id === b.n.id) points=loopPoints(a,b,grid);
    else if (dx*a.dx+dy*a.dy > 0 && dx*b.dx+dy*b.dy < 0) points=[a,b];
    else points=detour(a,b,grid);
    draw(points);
    const mid = halfLengthPoint(points);
    label = Math.abs(dx) < Math.abs(dy) ? {x:mid.x+6,y:mid.y+3,anchor:'start'}
      : {x:mid.x,y:mid.y-6,anchor:'middle'};
    if (retained) junction=mid;
  } else {
    junction={x:0,y:0};
    for(const p of ends) {junction.x+=p.x/ends.length; junction.y+=p.y/ends.length;}
    for(const p of ends) draw([p,junction]);
    label = {x:junction.x+6,y:junction.y-6,anchor:'start'};
  }
  if (junction && retained) draw([junction,{x:junction.x,y:junction.y-grid*.5}]);
  return {paths,junction,openEnd,label};
}

function dimensionText(id, dim, open) {
  const named = open && !/^i-[0-9a-f]{8}-/i.test(id);
  return named ? id + ' · ' + dim : String(dim);
}

if (typeof module !== 'undefined' && module.exports) module.exports = {ports,outline,routeIndex,dimensionText};
else window.AxonquillGeometry = {ports,outline,routeIndex,dimensionText};
