const assert = require('node:assert/strict');
const Module = require('node:module');
const originalLoad = Module._load;
let onMessage, onVisibility, onDispose;
let watcherDisposals = 0, cliCalls = 0;
let finishPreview;
const posted = [];
const disposable = () => ({dispose() {}});
const uri = fsPath => ({fsPath, scheme:'file'});
const panel = {
  visible:true, reveal() { this.visible = true; },
  onDidDispose(callback) { onDispose = callback; return disposable(); },
  onDidChangeViewState(callback) { onVisibility = callback; return disposable(); },
  webview: {
    asWebviewUri: value => ({toString: () => value.fsPath}),
    onDidReceiveMessage(callback) { onMessage = callback; return disposable(); },
    postMessage(message) { posted.push(message); return Promise.resolve(true); },
  },
};
const vscode = {
  ViewColumn:{One:1}, Uri:{file:uri, joinPath:(base,...parts)=>uri([base.fsPath,...parts].join('/'))},
  RelativePattern:class {},
  window:{createWebviewPanel:()=>panel, onDidChangeActiveTextEditor:disposable},
  workspace:{
    fs:{stat:async()=>({mtime:123})},
    createFileSystemWatcher:()=>({dispose(){watcherDisposals++;},onDidChange:disposable,onDidCreate:disposable,onDidDelete:disposable}),
    getConfiguration:()=>({get:()=>20}),
  },
};
Module._load = function(request, parent, isMain) {
  if (request === 'vscode') return vscode;
  if (request === './graphHtml') return {getGraphHtml:()=>'<html></html>'};
  if (request === './graphSourcePreview') return {readGraphSourcePreview:()=>new Promise(resolve=>{finishPreview=resolve;})};
  if (request === './codegraphCli') return {
    clearCodegraphCache(){},
    async listCodegraphFiles(){cliCalls++;return [{path:'src/a.ts'}];},
    async searchCodegraphIndex(){cliCalls++;return [{name:'a',file:'src/a.ts'}];},
  };
  return originalLoad(request,parent,isMain);
};
const {CodegraphGraphPanel} = require('../out/codegraphGraphPanel');
Module._load = originalLoad;
const flush = () => new Promise(resolve=>setImmediate(resolve));

async function run() {
  const workspace = {folder:{name:'fixture',uri:uri('C:/workspace')},codegraphPath:uri('C:/workspace/.codegraph')};
  const instance = CodegraphGraphPanel.open({extensionUri:uri('C:/extension'),subscriptions:[]}, workspace);
  onMessage({type:'ready'});
  await flush();
  assert.equal(cliCalls,0,'opening the graph/start screen must not run the CLI');
  assert.ok(posted.some(message=>message.type==='state' && message.workspacePath==='C:/workspace'));
  onMessage({type:'loadFiles'}); await flush();
  assert.equal(cliCalls,1);
  assert.equal(instance.cache.size,1);
  onMessage({type:'previewSource',file:'src/a.ts',line:1,nodeId:'a',requestId:1});
  await flush();
  panel.visible=false; onVisibility({webviewPanel:panel});
  assert.equal(instance.cache.size,0,'hiding must clear graph payloads');
  assert.equal(watcherDisposals,1,'hiding must stop index watchers');
  finishPreview('late preview'); await flush();
  assert.equal(posted.some(message=>message.type==='sourcePreview'),false,'a late preview must not repopulate a hidden view');
  onMessage({type:'loadFiles'}); await flush();
  assert.equal(cliCalls,1,'hidden panels must reject queued data messages');
  panel.visible=true; onVisibility({webviewPanel:panel}); onMessage({type:'ready'}); await flush();
  assert.equal(cliCalls,1,'reveal must wait for the restored webview request');
  const pending=[];
  vscode.workspace.fs.stat=()=>new Promise(resolve=>pending.push(resolve));
  onMessage({type:'search',query:'old',force:true});
  await flush();
  assert.ok(pending.length>0);
  onMessage({type:'loadFiles'});
  await flush();
  pending.forEach(resolve=>resolve({mtime:456}));
  await flush();
  assert.equal(posted.some(message=>message.type==='graphResults'),false,'a superseded refresh cannot replace the current graph');
  onDispose();
  assert.equal(watcherDisposals,2);
}
run().then(()=>console.log('graphPanelLifecycle tests passed')).catch(error=>{console.error(error);process.exitCode=1;});
