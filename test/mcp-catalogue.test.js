'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {catalogue,operation}=require('../mcp-operations');
const {apply,createBoard,extractSelection,validate}=require('../model');

test('each board command is discoverable with a typed MCP schema',()=>{
  const source=fs.readFileSync(require.resolve('../model'),'utf8');
  const operations=[...source.matchAll(/case '([^']+)':/g)].map(m=>m[1]);
  assert.deepEqual([...new Set(operations)].sort(),[...catalogue.keys()].sort());
  assert.equal(operation.safeParse({op:'moveStep',id:'steps',from:1,to:0}).success,true);
  assert.equal(operation.safeParse({op:'moveStep',id:'steps',from:'1',to:0}).success,false);
  assert.equal(operation.safeParse({op:'recordStep',id:'s',operations:[{op:'primitive',name:'isometry'}]}).success,true);
});

test('custom block CRUD uses the same typed operations in batches and recorded steps',()=>{
  const id = 'projector';
  const operations = [
    {op:'defineNotation',notation:{id,label:'Projector',shape:'rect'}},
    {op:'updateNotation',id,changes:{label:'Filter',shape:'diamond',role:'operator'}},
    {op:'deleteNotation',id},
  ];
  assert.deepEqual(operations.map(item=>operation.parse(item)),operations);
  assert.deepEqual(operation.parse({op:'recordStep',id:'seq',operations}).operations,operations);
  assert.deepEqual(apply(createBoard(),operations),createBoard());
  for (const changes of [{id:'other'},{role:'invalid'},{shape:'wire'}]) {
    const update = {op:'updateNotation',id,changes};
    assert.equal(operation.safeParse(update).success,false);
    assert.throws(()=>apply(createBoard(),[operations[0],update]));
  }
});

test('source path bases survive typed updates, board serialization and copying',()=>{
  const add = operation.parse({op:'add',kind:'plot',id:'plot',path:'result.csv',pathBase:'board',points:[[1,2]]});
  const update = operation.parse({op:'update',id:'plot',changes:{path:'/data/result.csv',pathBase:'absolute'}});
  const board = apply(createBoard(),[add,update]);
  const loaded = validate(JSON.parse(JSON.stringify(board)));
  assert.equal(loaded.nodes[0].pathBase,'absolute');
  assert.equal(extractSelection(loaded,['plot']).nodes[0].pathBase,'absolute');
  assert.equal(operation.safeParse({...add,pathBase:'url'}).success,false);
  assert.throws(()=>apply(createBoard(),[{...add,kind:'note'}]),/Only code and plot/);
});
