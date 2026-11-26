'use strict';

const {appearance} = require('./media/notation');
const {renderCircuit} = require('./media/circuit');
const {validate} = require('./model');
const {ports,outline,routeIndex,centerAttachments,dimensionText} = require('./media/geometry');

const xml = value => String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/[&<>"']/g, ch =>
  ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'})[ch]);
const position = p => p.x + ' ' + p.y;
const path = d => '<path d="' + d + '"/>';
const dot = (p,r) => '<circle cx="'+p.x+'" cy="'+p.y+'" r="'+r+'" fill="#216b67"/>';

function wires(board,groups,include) {
  const result=[];
  const outputs=new Set(board.output);
  const centered=centerAttachments(board.indices,groups,outputs,board.grid);
  for (const index of board.indices) {
    const ends=groups.get(index.id);
    if (!ends?.length) continue;
    const {paths,junction,openEnd,label,extent}=routeIndex(ends,board.grid,outputs.has(index.id),centered.has(index.id) ? 'center' : undefined);
    let d=paths.map(path).join('');
    if (junction) d+=dot(junction,3.5);
    if (openEnd) d+=dot(openEnd,2.8);
    const text = dimensionText(index.id,index.dim,openEnd,index.label);
    const fontSize = 11;
    // Allow one em per character so export does not depend on installed fonts.
    const labelWidth = Array.from(text).length * fontSize;
    const labelLeft = label.x - (label.anchor === 'middle' ? labelWidth / 2 : 0);
    include(Math.min(extent.left,labelLeft), Math.min(extent.top,label.y - fontSize),
      Math.max(extent.right,labelLeft + labelWidth), Math.max(extent.bottom,label.y + fontSize / 4));
    d+='<text x="'+label.x+'" y="'+label.y+'" text-anchor="'+label.anchor+'" font-family="system-ui,sans-serif" font-size="'+fontSize+'" fill="#285755" stroke="none">'+xml(text)+'</text>';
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
    return printText(node.label,x+w/2,y+h/2+4-(node.notation==='identity'?9:0),w-4,Math.max(6,Math.min(16,h*.5,(w-4)/(Math.max(1,node.label.length)*.6))),true);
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
  function include(left, top, right, bottom) {
    xmin=Math.min(xmin,left);ymin=Math.min(ymin,top);xmax=Math.max(xmax,right);ymax=Math.max(ymax,bottom);
  }
  for (const n of board.nodes) {
    const x=n.x*g,y=n.y*g,w=n.w*g,h=n.h*g;
    include(x,y,x+w,y+h);
    if (n.kind === 'circuit') {
      nodes.push(`<g transform="translate(${x} ${y})">${renderCircuit(n,g)}</g>`);
      continue;
    }
    const style=appearance(n,shapes.get(n.kind),board.tensorShape);
    const shape=style.shape;
    for (const p of ports(n,shape,g)) {
      if(!groups.has(p.a.index)) groups.set(p.a.index,[]);
      groups.get(p.a.index).push(p);
    }
    const title=[n.label,n.text,n.path,n.symbol].filter(Boolean).join(' · ');
    nodes.push('<g><title>'+xml(title)+'</title><g fill="'+(n.axes?style.light[0]:'#ffffff')+'" stroke="'+(n.axes?style.light[1]:'#285755')+'" stroke-width="1.5">'+
      shapeBody(shape,x,y,w,h)+'</g>'+content(n,x,y,w,h)+'</g>');
  }
  if (!board.nodes.length) {xmin=0;ymin=0;xmax=g*4;ymax=g*3;}
  const wireMarkup = wires(board,groups,include);
  const pad=g*1.5,width=xmax-xmin+pad*2,height=ymax-ymin+pad*2;
  return `<svg xmlns="http://www.w3.org/2000/svg" role="img" width="${width}" height="${height}" viewBox="${xmin-pad} ${ymin-pad} ${width} ${height}"><title>${xml(title)}</title><g fill="none" stroke="#285755" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">${wireMarkup}</g><g font-family="system-ui, sans-serif" fill="#153e3e">${nodes.join('')}</g></svg>\n`;
}

module.exports={exportSvg};
