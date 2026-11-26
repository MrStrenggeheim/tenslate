'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID}=require('node:crypto');
const {createBoard,extractSelection} = require('./model');
const {enclosed,workspaceFile,readPlotTable,plotSeries} = require('./host-data');
const {exportSvg} = require('./export-svg');

function agentActions(vscode, {getBoard,getSelection,sessionFor,applyOperations,requireCanvasEdit,resolveSource,reloadPlot,openCode,viewType,encode}) {
  async function boardFile(tool,args,scope) {
    const folders = (vscode.workspace.workspaceFolders || []).filter(f => ['file','vscode-remote'].includes(f.uri.scheme));
    let folder;
    if (scope) {
      for (const candidate of folders) if (await fs.realpath(candidate.uri.fsPath) === scope) folder=candidate;
    } else if (folders.length===1) folder=folders[0];
    else folder=vscode.workspace.getWorkspaceFolder(sessionFor()?.doc.uri);
    if (!folder) throw new Error('Open or select the target workspace folder first.');
    const relative=args.path;
    if (!relative.endsWith('.board.json') || /^(?:[/\\]|\w+:)/.test(relative) ||
      relative.split(/[\\/]/).some(part=>!part || part==='..' || part==='.')) throw new Error('Use a workspace-relative .board.json path.');
    const uri=vscode.Uri.joinPath(folder.uri,...relative.split(/[\\/]/));
    if (tool==='create_board') {
      const root=await fs.realpath(folder.uri.fsPath);
      const parent=await fs.realpath(path.dirname(uri.fsPath));
      if (!enclosed(root,parent)) throw new Error('Choose an existing folder inside the workspace.');
      // Exclusive creation also rejects an existing symlink at the destination.
      await fs.writeFile(path.join(parent,path.basename(uri.fsPath)), encode(createBoard(args.template)), {flag:'wx'});
    } else await workspaceFile(folder.uri.fsPath,relative);
    await vscode.commands.executeCommand('vscode.openWith',uri,viewType);
    return getBoard(uri);
  }
  return async ({tool,args,scope}) => {
    if (!vscode.workspace.isTrusted) throw new Error('Trust this workspace before connecting an agent.');
    if (tool==='open_board' || tool==='create_board') return boardFile(tool,args,scope);
    const session=sessionFor();
    if (!session) throw new Error('Open an Axonquill board first.');
    const {doc,panel}=session;
    const snapshot=await getBoard(doc.uri);
    const {board,...meta}=snapshot;
    if (args.uri && (meta.uri!==args.uri || meta.documentId!==args.expectedDocumentId || meta.revision!==args.expectedRevision)) {
      throw new Error('The active board or its revision changed. Read the board again before retrying.');
    }
    if (tool==='export_svg') return {...meta,svg:exportSvg(board,path.basename(doc.uri.path))};
    if (tool==='get_view' || tool==='set_view') {
      if (args.sequenceId && !board.sequences?.some(s=>s.id===args.sequenceId)) throw new Error('Choose an existing sequence ID.');
      const requestId=randomUUID();
      let timer;
      try {
        const response=new Promise((resolve,reject)=>{
          session.viewRequests.set(requestId,resolve);
          timer=setTimeout(()=>reject(new Error('Show the board editor in VS Code and retry.')),4000);
        });
        panel.webview.postMessage({type:'agentView',requestId,settings:tool==='set_view'?args:{}})
          .then(undefined,()=>session.viewRequests.get(requestId)?.(null));
        const view=await response;
        if (!view) throw new Error('Show the board editor before reading its view.');
        return {...meta,view};
      } finally { clearTimeout(timer); session.viewRequests.delete(requestId); }
    }
    if (tool==='get_sequences') return {...meta,sequences:(board.sequences||[]).map(({id,label,position,frames})=>({
      id,label,position,frames:frames.map((f,step)=>({step,label:f.label}))
    }))};
    if (tool==='copy_selection') return {...meta,fragment:extractSelection(board,args.ids ?? session.ids)};
    if (tool==='set_selection') {
      const ids=args.ids || [], index=args.index;
      if (ids.some(id=>!board.nodes.some(n=>n.id===id)) || (index && (!board.indices.some(i=>i.id===index)||ids.length))) {
        throw new Error('Select existing object IDs, or select one index by itself.');
      }
      if (!await panel.webview.postMessage({type:'agentSelection',ids,index})) throw new Error('Show the board editor before selecting objects.');
      session.ids=[...new Set(ids)];
      session.index=index;
      return getSelection();
    }
    if (tool==='import_plot') {
      if (args.pathBase !== undefined && !['workspace','board'].includes(args.pathBase)) {
        throw new Error('Use a workspace-relative or board-relative source path.');
      }
      const pathBase = args.pathBase ?? (vscode.workspace.getWorkspaceFolder(doc.uri) ? 'workspace' : 'board');
      const source = {path:args.path,pathBase};
      const file = await resolveSource(doc,source);
      const series = plotSeries(await readPlotTable(file),args.xColumn,args.yColumn);
      const fields={kind:'plot',...source,xLabel:series.xColumn,yLabel:series.yColumn,
        label:args.label||path.basename(file),...series,x:args.x,y:args.y};
      return applyOperations(doc,args.expectedRevision,[{op:'add',...fields}],args.expectedDocumentId);
    }
    if (tool==='refresh_plot') {
      const plot = board.nodes.find(node => node.id === args.id && node.kind === 'plot');
      if (!plot) throw new Error('Select a plot to refresh.');
      const changes = await reloadPlot(doc,plot,args.xColumn,args.yColumn);
      return applyOperations(doc,args.expectedRevision,[{op:'update',id:plot.id,changes}],args.expectedDocumentId);
    }
    if (tool==='open_code_reference') await openCode(doc,args.id);
    else if (tool==='save_board') {
      requireCanvasEdit(doc);
      if (!await doc.save()) throw new Error('VS Code could not save this board.');
    } else if (tool==='undo' || tool==='redo') {
      requireCanvasEdit(doc);
      if (!panel.active) throw new Error('Focus the board editor before changing its undo history.');
      await vscode.commands.executeCommand(tool);
    } else throw new Error('Unknown board action.');
    return getBoard(doc.uri);
  };
}
module.exports={agentActions};
