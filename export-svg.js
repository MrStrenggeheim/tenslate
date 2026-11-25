'use strict';

const {validate} = require('./model');
const {ports,outline} = require('./media/geometry');

const xml = value => String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/[&<>"']/g, ch =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'})[ch]);
const position = p => p.x + ' ' + p.y;
const path = d => '<path d="' + d + '"/>';
const dot = (p,r) => '<circle cx="'+p.x+'" cy="'+p.y+'" r="'+r+'" fill="#216b67"/>';

function loop(a,b,grid) {
  const n=a.n, gap=grid*.7;
  const left=n.x*grid-gap, right=(n.x+n.w)*grid+gap;
  const top=n.y*grid-gap, bottom=(n.y+n.h)*grid+gap;
  const sides=['top','right','bottom','left'];
  const corners=[{x:right,y:top},{x:right,y:bottom},{x:left,y:bottom},{x:left,y:top}];
  function outside(p) {
    return {x:p.dx<0?left:p.dx>0?right:p.x,y:p.dy<0?top:p.dy>0?bottom:p.y};
  }
  const points=[a,outside(a)];
  for(let i=sides.indexOf(a.a.side);i!==sides.indexOf(b.a.side);i=(i+1)%4) points.push(corners[i]);
  points.push(outside(b),b);
  return points;
}

function wires(board,groups) {
  const result=[];
  const outputs=new Set(board.output);
  for (const index of board.indices) {
    const ends=groups.get(index.id) || [];
    const [a,b]=ends;
    if (!a) continue;
    let d='', junction;
    const grid=board.grid;
    if (!b) {
      const end={x:a.x+a.dx*grid*.65,y:a.y+a.dy*grid*.65};
      d=path('M'+position(a)+'L'+position(end))+dot(end,2.8);
    } else if (ends.length===2 && a.n===b.n) {
      const points=loop(a,b,grid);
      d=path('M'+points.map(position).join('L'));
      if(outputs.has(index.id)) junction=points[1];
    } else if (ends.length===2) {
      const stub=grid*.65;
      const c1={x:a.x+a.dx*stub,y:a.y+a.dy*stub},c2={x:b.x+b.dx*stub,y:b.y+b.dy*stub};
      d=path('M'+position(a)+'C'+[c1,c2,b].map(position).join(' '));
      if(outputs.has(index.id)) junction={x:(a.x+3*c1.x+3*c2.x+b.x)/8,y:(a.y+3*c1.y+3*c2.y+b.y)/8};
    } else {
      junction={x:0,y:0};
      for(const end of ends){junction.x+=end.x/ends.length;junction.y+=end.y/ends.length;}
      d=ends.map(end=>path('M'+position(end)+'L'+position(junction))).join('');
    }
    if(junction) {
      d+=dot(junction,3);
      if(outputs.has(index.id)) d+=path('M'+position(junction)+'v-'+grid*.5);
    }
    result.push('<g><title>'+xml(index.id+' · dimension '+index.dim)+'</title>'+d+'</g>');
  }
  return result.join('');
}

function shapeBody(shape,x,y,w,h) {
  const {tag,attrs}=outline(shape,x,y,w,h);
  return '<'+tag+' '+Object.entries(attrs).map(([key,value])=>key+'="'+xml(value)+'"').join(' ')+'/>';
}

function printText(text,x,y,w,size,center=false) {
  const content=String(text).replace(/[\r\n]+/g,' ');
  const limit=Math.max(1,Math.floor(w/(size*.58)));
  const formatted=content.length>limit ? content.slice(0,limit-1)+'…' : content;
  return `<text x="${x}" y="${y}" font-size="${size}" text-anchor="${center?'middle':'start'}">${xml(formatted)}</text>`;
}

function chart(node,x,y,w,h) {
  if (!node.points?.length) return '';
  let xmin=Infinity,xmax=-Infinity,ymin=Infinity,ymax=-Infinity;
  for (const [px,py] of node.points) {
    xmin=Math.min(xmin,px);xmax=Math.max(xmax,px);ymin=Math.min(ymin,py);ymax=Math.max(ymax,py);
  }
  const horizontal=Math.max(1,w-2),vertical=Math.max(1,h-2);
  const locations=node.points.map(([px,py])=>({
    x:x+1+(xmin===xmax?.5:(px-xmin)/(xmax-xmin))*horizontal,
    y:y+1+(1-(ymin===ymax?.5:(py-ymin)/(ymax-ymin)))*vertical
  }));
  const marks=locations.length===1 ? dot(locations[0],2.5) : path('M'+locations.map(position).join('L'));
  return '<g fill="none" stroke="#849896">'+path('M'+x+' '+y+'v'+h+'h'+w)+'</g><g fill="none" stroke="#216b67" stroke-width="2">'+marks+'</g>';
}

function content(node,x,y,w,h) {
  if (Array.isArray(node.axes)) {
    return printText(node.label,x+w/2,y+h/2+4,w-4,Math.max(6,Math.min(16,h*.5,(w-4)/(Math.max(1,node.label.length)*.6))),true);
  }
  const pad=Math.min(9,w*.09,h*.12),size=Math.max(5,Math.min(14,h*.2)),width=w-2*pad;
  const label=printText(node.label,x+pad,y+pad+size,width,size);
  const value=node.kind==='code' ? [node.path,node.symbol].filter(Boolean).join(' · ') : node.text || '';
  if(node.kind==='plot') {
    const axisNames=[node.xLabel,node.yLabel].filter(Boolean).join(' × ');
    return label+chart(node,x+pad,y+pad+size+3,width,Math.max(1,h-pad*2-size*2-6))+
      printText(axisNames,x+pad,y+h-pad,width,size*.8);
  }
  const bodySize=Math.max(5,size*.9),lineHeight=bodySize*1.25;
  const columns=Math.max(1,Math.floor(width/(bodySize*.58)));
  let result=label, baseline=y+pad+size+lineHeight+2;
  for (const paragraph of value.split(/\r?\n/)) {
    for(let start=0;start<Math.max(1,paragraph.length);start+=columns) {
      if(baseline>y+h) return result;
      result+=printText(paragraph.slice(start,start+columns),x+pad,baseline,width,bodySize);
      baseline+=lineHeight;
    }
  }
  return result;
}

function exportSvg(board,title='Scientific board') {
  validate(board);
  const g=board.grid,shapes=new Map(board.notations.map(n=>[n.id,n]));
  const groups=new Map(), nodes=[];
  let xmin=Infinity,ymin=Infinity,xmax=-Infinity,ymax=-Infinity;
  for (const n of board.nodes) {
    const shape=shapes.get(n.kind)||n.shape||'rect',x=n.x*g,y=n.y*g,w=n.w*g,h=n.h*g;
    xmin=Math.min(xmin,x);ymin=Math.min(ymin,y);xmax=Math.max(xmax,x+w);ymax=Math.max(ymax,y+h);
    for (const p of ports(n,shape,g)) {
      if(!groups.has(p.a.index)) groups.set(p.a.index,[]);
      groups.get(p.a.index).push(p);
    }
    const title=[n.label,n.text,n.path,n.symbol].filter(Boolean).join(' · ');
    nodes.push('<g><title>'+xml(title)+'</title><g fill="'+(n.axes?'#e0efeb':'#ffffff')+'" stroke="#285755" stroke-width="1.5">'+
      shapeBody(shape,x,y,w,h)+'</g>'+content(n,x,y,w,h)+'</g>');
  }
  if (!board.nodes.length) {xmin=0;ymin=0;xmax=g*4;ymax=g*3;}
  const pad=g*1.5,width=xmax-xmin+pad*2,height=ymax-ymin+pad*2;
  return `<svg xmlns="http://www.w3.org/2000/svg" role="img" width="${width}" height="${height}" viewBox="${xmin-pad} ${ymin-pad} ${width} ${height}"><title>${xml(title)}</title><g fill="none" stroke="#285755" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">${wires(board,groups)}</g><g font-family="system-ui, sans-serif" fill="#153e3e">${nodes.join('')}</g></svg>\n`;
}

module.exports={exportSvg};
