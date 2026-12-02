// Local browser fixture using the real installed Codegraph CLI and bounded preview reader.
const http=require('node:http');const path=require('node:path');const Module=require('node:module');
const root=path.resolve(__dirname,'../..');const original=Module._load;
Module._load=function(name,parent,main){
  if(name==='vscode')return {Uri:{file:fsPath=>({fsPath})},workspace:{getConfiguration:()=>({get:()=> 'codegraph'})}};
  return original(name,parent,main);
};
const {searchCodegraphIndex,listCodegraphFiles}=require('../../out/codegraphCli');Module._load=original;
const {getFilePage}=require('../../out/codegraphResults');
const {getDashboardHtml}=require('../../out/dashboardHtml');const {readGraphSourcePreview}=require('../../out/graphSourcePreview');
let controller;
const shim=`window.acquireVsCodeApi=()=>({getState:()=>JSON.parse(sessionStorage.getItem('searchState')||'null'),setState:value=>sessionStorage.setItem('searchState',JSON.stringify(value)),postMessage:async message=>{try{const data=await fetch('/message',{method:'POST',body:JSON.stringify(message)}).then(r=>r.json());if(data)window.dispatchEvent(new MessageEvent('message',{data}));}catch(error){console.error(error);}}});`;
const server=http.createServer(async(req,res)=>{
  if(req.url==='/message'){
    let body='';for await(const chunk of req)body+=chunk;
    const message=JSON.parse(body);let result=null;
    try{
      if(message.type==='ready')result={type:'state',active:true,workspacePath:root,workspaceName:'Search UX · real CLI',status:{}};
      if(message.type==='cancelSearch')controller?.abort();
      if(message.type==='search'){
        controller?.abort();controller=new AbortController();const signal=controller.signal;
        const results=await searchCodegraphIndex(root,message.query,message.mode,message.limit,message.kind,message.depth,{...message,activeFile:path.join(root,'src/extension.ts'),signal});
        result={type:'searchResults',query:message.query,results,requestId:message.requestId,notice:'Real Codegraph CLI · bounded candidates'};
      }
      if(message.type==='loadFiles'){
        const files=await listCodegraphFiles(root,message.filter,message.pattern);
        result={type:'filesResults',...getFilePage(files,message.page,message.pageSize),requestId:message.requestId};
      }
      if(message.type==='previewSource')result={...message,type:'sourcePreview',text:await readGraphSourcePreview(root,message.file,message.line)};
      if(message.type==='relationshipSummary')result={...message,callers:{count:0,items:[]},callees:{count:0,items:[]},impact:{count:0,items:[]}};
    }catch(error){result={type:'searchResults',results:[],error:error.message,requestId:message.requestId};}
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify(result));return;
  }
  const theme=`:root{--vscode-editor-background:#1e1e1e;--vscode-sideBar-background:#252526;--vscode-foreground:#ccc;--vscode-descriptionForeground:#aaa;--vscode-panel-border:#454545;--vscode-focusBorder:#007fd4;--vscode-button-background:#0e639c;--vscode-button-foreground:white;--vscode-button-secondaryBackground:#3a3d41;--vscode-button-secondaryForeground:white;--vscode-input-background:#3c3c3c;--vscode-input-foreground:#ccc;--vscode-dropdown-background:#3c3c3c;--vscode-dropdown-foreground:#ccc;--vscode-font-family:Segoe UI;--vscode-font-size:13px;--vscode-editor-font-family:Consolas;--vscode-textCodeBlock-background:#161616;}`;
  res.setHeader('Content-Type','text/html');res.end(getDashboardHtml('searchtest').replace("default-src 'none';","default-src 'none'; connect-src 'self';").replace('<style>','<style>'+theme).replace('<script nonce="searchtest">','<script nonce="searchtest">'+shim+'</script><script nonce="searchtest">'));
});
server.listen(4319,'127.0.0.1',()=>console.log('Search UX fixture: http://127.0.0.1:4319'));
