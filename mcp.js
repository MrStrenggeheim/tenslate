'use strict';
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = require('zod');

const server = new McpServer({name: 'axonquill', version: '0.1.0'});
function register(name, description, inputSchema) {
  server.registerTool(name, {description, inputSchema}, async args => {
    const response = await fetch('http://127.0.0.1:' + process.env.AXONQUILL_PORT, {
      method: 'POST',
      headers: {'Content-Type':'application/json', Authorization:'Bearer ' + process.env.AXONQUILL_SESSION},
      body: JSON.stringify({tool:name, args})
    });
    const data = await response.json();
    return {isError: !response.ok, content:[{type:'text', text: data.error || JSON.stringify(data.result ?? null)}]};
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
