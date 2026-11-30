'use strict';
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = require('zod');
const {discover,call} = require('./bridge-discovery');
const {operation,catalogue,templates} = require('./mcp-operations');

const version = require('./package.json').version;
const server = new McpServer({name: 'axonquill', title: 'TenSlate', version});
const cli = process.argv.slice(2);
if (cli.length && (cli.length !== 2 || cli[0] !== '--workspace' || !cli[1])) {
  console.error('Usage: node mcp.cjs [--workspace <folder>]');
  process.exit(2);
}
const workspace = cli[1] || process.cwd();
const assigned = !cli.length && process.env.AXONQUILL_WINDOW && process.env.AXONQUILL_SESSION
  ? {id:process.env.AXONQUILL_WINDOW,token:process.env.AXONQUILL_SESSION} : undefined;
let observed;
function register(name, description, inputSchema, guarded=false) {
  server.registerTool(name, {description, inputSchema}, async args => {
    try {
      const record = assigned || await discover(workspace);
      if (guarded) {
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
        ? 'Could not reach the TenSlate editor. Open a board in the registered workspace and retry.' : error.message;
      return {isError:true,content:[{type:'text',text:message}]};
    }
  });
}
register('get_board', 'Read the currently open scientific board, including stable IDs and its document revision.', {});
register('get_selection', 'Read selected node IDs and objects, or the selected wire index, its dimension and axis occurrences. Includes URI and revision.', {});
const target = {uri:z.string().describe('The board URI from get_board or get_selection.'),expectedRevision:z.number().int().describe('Latest observed document revision.')};
register('apply_operations','Apply an atomic, undoable batch in array order. Inspect describe_operations for individual schemas. Geometry uses integer cells. Sequence steps are zero-based.',{...target,operations:z.array(operation).min(1)},true);
server.registerTool('describe_operations',{description:'List every supported operation and its purpose. Supply one operation name to get its exact arguments, including optional fields.',inputSchema:{name:z.enum([...catalogue.keys()]).optional()}},async ({name})=>{
  const result = name ? z.toJSONSchema(catalogue.get(name).schema) : [...catalogue].map(([op,d])=>({op,description:d.description}));
  return {content:[{type:'text',text:JSON.stringify(result)}]};
});
register('get_sequences','Read sequence IDs, titles, frame labels, indices and playhead positions without copying saved board snapshots.',{});
register('set_selection','Select board objects by IDs, one wire by index ID, or use an empty list to deselect.',{...target,ids:z.array(z.string()).optional(),index:z.string().optional()},true);
register('copy_selection','Copy the current or specified node selection as a structural fragment. Use the paste operation to reuse it; delete the originals in a separate edit to cut.',{ids:z.array(z.string()).min(1).optional()});
register('export_svg','Return standalone SVG for the current canvas as a string, including diagram shapes, bonds and plot snapshots.',{});
register('get_view','Read the canvas center in grid cells, zoom, dimensions visibility and sequence panel state.',{});
register('set_view','Change the live view. Fit the board, pan to a cell, zoom, show index dimensions, or choose a sequence sidebar. The document content is preserved.',{
  ...target,fit:z.boolean().optional(),center:z.object({x:z.number(),y:z.number()}).optional(),zoom:z.number().min(0.1).max(4).optional(),
  dimensionsVisible:z.boolean().optional(),sequenceOpen:z.boolean().optional(),sequenceId:z.string().optional()
},true);
register('undo','Undo the last workspace edit of the focused board using native VS Code history.',target,true);
register('redo','Redo the last undone edit of the focused board.',target,true);
register('save_board','Save the current document through VS Code.',target,true);
register('import_plot','Import a CSV or JSON table from the workspace or board folder. Omit columns to use the first two numeric columns.',{
  ...target,path:z.string(),pathBase:z.enum(['workspace','board']).optional().describe('Defaults to the workspace folder, or the board folder when opened standalone.'),
  xColumn:z.string().optional(),yColumn:z.string().optional(),label:z.string().optional(),x:z.number().int().optional(),y:z.number().int().optional()
},true);
register('refresh_plot','Refresh a plot snapshot from its linked source file. Supply column names if the source table changed.',{
  ...target,id:z.string(),xColumn:z.string().optional(),yColumn:z.string().optional()
},true);
register('open_code_reference','Open the linked source file and optional symbol referenced by a code object.',{...target,id:z.string()},true);
register('create_board','Create and open a new board in an existing workspace directory; existing files are protected. No active board needed.',{
  path:z.string().describe('Workspace-relative path ending in .board.json.'),template:templates.optional()
});
register('open_board','Open an existing workspace-relative .board.json file in its editor and read its state.',{path:z.string()});
server.connect(new StdioServerTransport()).catch(error => { console.error(error.message); process.exitCode = 1; });
