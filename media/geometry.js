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
  if(shape==='ellipse') return {tag:'ellipse',attrs:{cx,cy,rx:w/2,ry:h/2}};
  if(shape==='diamond') return {tag:'path',attrs:{d:`M${cx} ${y}L${x+w} ${cy}L${cx} ${y+h}L${x} ${cy}Z`}};
  if(shape==='triangle') return {tag:'path',attrs:{d:`M${cx} ${y}L${x+w} ${y+h}H${x}Z`}};
  return {tag:'rect',attrs:{x,y,width:w,height:h,rx:5}};
}

if (typeof module !== 'undefined' && module.exports) module.exports = {ports,outline};
else window.AxonquillGeometry = {ports,outline};
