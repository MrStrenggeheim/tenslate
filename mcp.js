'use strict';
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = require('zod');
const {discover,call} = require('./bridge-discovery');

const version = require('./package.json').version;
const server = new McpServer({name: 'axonquill', version});
const cli = process.argv.slice(2);
if (cli.length && (cli.length !== 2 || cli[0] !== '--workspace' || !cli[1])) {
  console.error('Usage: node mcp.cjs [--workspace <folder>]');
  process.exit(2);
}
const workspace = cli[1] || process.cwd();
const assigned = !cli.length && process.env.AXONQUILL_WINDOW && process.env.AXONQUILL_SESSION
  ? {id:process.env.AXONQUILL_WINDOW,token:process.env.AXONQUILL_SESSION} : undefined;
let observed;
function register(name, description, inputSchema) {
  server.registerTool(name, {description, inputSchema}, async args => {
    try {
      const record = assigned || await discover(workspace);
      if (name === 'apply_operations') {
        if (observed?.id !== record.id || observed.uri !== args.uri) {
          throw new Error('Read the current board or selection before applying edits.');
        }
        args = {...args, expectedDocumentId:observed.documentId};
      }
      const {result,error} = await call(record,{tool:name,args,scope:record.scope});
      if (error) throw new Error(error);
      observed = {id:record.id,uri:result.uri,documentId:result.documentId};
      return {content:[{type:'text',text:JSON.stringify(result)}]};
    } catch (error) {
      const message = ['ENOENT','ECONNREFUSED','ECONNRESET'].includes(error.code)
        ? 'Could not reach the Axonquill editor. Open a board in the registered workspace and retry.' : error.message;
      return {isError:true,content:[{type:'text',text:message}]};
    }
  });
}
register('get_board', 'Read the currently open scientific board, including stable IDs and its document revision.', {});
register('get_selection', 'Read the selected objects and revision in the current Axonquill editor.', {});
register('apply_operations', 'Atomically edit the open board at the revision returned by get_board. Use grid cells for geometry. Operations include add, move, update, grid, template, leg, connect, delete, clone, contract, split, fuse and defineNotation. Example: {"op":"template","template":"mps","x":2,"y":3}.', {
  uri:z.string().describe('The exact board URI returned by get_board.'),
  expectedRevision:z.number().int(),
  operations:z.array(z.object({op:z.string()}).passthrough()).min(1)
});
server.connect(new StdioServerTransport()).catch(error => { console.error(error.message); process.exitCode = 1; });
