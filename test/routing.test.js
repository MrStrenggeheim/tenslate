'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createBoard} = require('../model');
const {ports,routeIndex} = require('../media/geometry');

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
  for (const ends of links.values()) {
    if (ends.length!==2) continue;
    internal++;
    const [a,b]=ends;
    assert.deepEqual(routeIndex(ends,board.grid,false).paths,[`M${a.x} ${a.y}L${b.x} ${b.y}`]);
  }
  assert.equal(internal,6);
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
