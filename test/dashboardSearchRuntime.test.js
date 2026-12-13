const assert=require('node:assert/strict');
const vm=require('node:vm');
const Module=require('node:module');
const {getDashboardScript}=require('../out/dashboardScript');

function runtime(saved) {
  const elements=new Map();const messages=[];let persisted;let receiver;
  const defaults={modeFilter:'symbols',detailMode:'compact',limitInput:'20',depthInput:'2',searchScope:'workspace',resultsPageSize:'25',filesPageSize:'25'};
  function element(id){if(!elements.has(id))elements.set(id,{id,value:defaults[id]||'',checked:false,hidden:false,textContent:'',innerHTML:'',dataset:{},listeners:{},
    classList:{add(){},remove(){},toggle(){}},setAttribute(){},focus(){},querySelectorAll(){return[];},querySelector(){return null;},
    addEventListener(type,handler){this.listeners[type]=handler;}});return elements.get(id);}
  const context={console,TextEncoder,setTimeout:()=>1,clearTimeout(){},navigator:{clipboard:{writeText:async()=>{}}},
    document:{getElementById:element,querySelectorAll:()=>[],addEventListener(){}},
    window:{addEventListener(type,handler){if(type==='message')receiver=handler;}},
    acquireVsCodeApi:()=>({getState:()=>saved,setState(value){persisted=JSON.parse(JSON.stringify(value));},postMessage(message){messages.push(message);}})};
  vm.createContext(context);vm.runInContext(getDashboardScript(),context);
  return {context,elements,messages,get persisted(){return persisted;},send:data=>receiver({data})};
}
const first=runtime();
first.send({type:'state',active:true,workspacePath:'C:/workspace',files:[],status:{}});
first.elements.get('query').value='load';
first.elements.get('searchForm').listeners.submit({preventDefault(){}});
assert.equal(first.messages.at(-1).requestId,1);
first.send({type:'searchResults',requestId:1,query:'load',results:[{name:'load<script>',file:'src/a.ts',line:4}]});
assert.match(first.elements.get('results').innerHTML,/<mark>load<\/mark>&lt;script&gt;/,'highlighting must escape source names');
assert.match(first.elements.get('selectionPanel').innerHTML,/searchSourcePreview/);
const preview=first.messages.findLast(item=>item.type==='previewSource');
first.send({...preview,type:'sourcePreview',text:'> 4 function load() {}'});
assert.match(first.elements.get('searchSourcePreview').textContent,/function load/);
first.elements.get('searchScope').value='folder';first.elements.get('searchInclude').value='src/**/*.ts';
vm.runInContext('persistDashboardState()',first.context);
assert.equal(first.persisted.dashboard.results,undefined);
assert.equal(first.persisted.dashboard.related,undefined);
assert.equal(first.persisted.dashboard.relationshipSummaries,undefined);
assert.ok(Buffer.byteLength(JSON.stringify(first.persisted))<16000);
const second=runtime(first.persisted);
second.send({type:'state',active:true,workspacePath:'C:/workspace',files:[],status:{}});
const request=second.messages.findLast(item=>item.type==='search');
assert.equal(request.requestId,1,'recreated webviews start their own request sequence');
assert.equal(request.scope,'folder');assert.equal(request.include,'src/**/*.ts');
second.send({type:'searchResults',requestId:1,query:'load',results:[{name:'load',file:'src/a.ts',line:4}]});
assert.match(second.elements.get('results').innerHTML,/load/);
second.send({type:'searchResults',requestId:99,query:'old',results:[{name:'STALE',file:'b.ts'}]});
assert.doesNotMatch(second.elements.get('results').innerHTML,/STALE/);
second.elements.get('cancelSearch').listeners.click();
assert.equal(second.messages.at(-1).type,'cancelSearch');
assert.match(second.elements.get('searchNotice').textContent,/stopped/);
const other=runtime(first.persisted);
other.send({type:'state',active:true,workspacePath:'C:/another',files:[],status:{}});
assert.equal(other.messages.some(item=>item.type==='search'),false);
assert.equal(other.elements.get('query').value,'');

const interactions = runtime();
const activeWorkspace = {type:'state', active:true, workspacePath:'C:/workspace', workspaceGeneration:1};
interactions.send(activeWorkspace);
const execute = code => vm.runInContext(code, interactions.context);
const results = Array.from({length:32}, (_,i)=>({name:'item'+i,file:'src/'+i+'.ts',line:1}));
interactions.elements.get('query').value = 'item';
interactions.elements.get('searchForm').listeners.submit({preventDefault(){}});
execute("activateTab('files')");
interactions.send({type:'searchResults',requestId:1,query:'item',results});
assert.equal(execute('state.activeTab'),'files','background results must not change tabs');
assert.equal(interactions.elements.get('selectionCount').textContent,'0 selected');
assert.equal(interactions.elements.get('copySelectedLocations').disabled,false,'the inspected item is the fallback');
execute("activateTab('search')");
execute('postRelationshipSummaryRequest(state.results[0])');
execute('postRelationshipSummaryRequest(state.results[1])');
execute('postRelationshipSummaryRequest(state.results[0])');
assert.equal(interactions.messages.filter(m=>m.type==='relationshipSummary').length,3,'an interrupted lookup can be retried');
interactions.elements.get('resultsNext').listeners.click();
const resumed = runtime(interactions.persisted);
resumed.send(activeWorkspace);
resumed.send({type:'searchResults',requestId:1,query:'item',results});
assert.equal(resumed.elements.get('resultsPage').textContent,'2 / 2');
assert.equal(vm.runInContext('state.selectedResult.name',resumed.context),'item25');
execute("loadRelatedFromInspector('callers',state.selectedResult); activateTab('search')");
interactions.send({type:'relatedResults',requestId:1,symbol:'item25',mode:'callers',results:[]});
assert.equal(execute('state.activeTab'),'search');
interactions.send({...activeWorkspace,workspacePath:'C:/another',workspaceGeneration:2});
interactions.send({type:'searchResults',requestId:1,query:'old',results});
assert.equal(execute('state.results.length'),0);
assert.equal(execute('state.relatedSymbol'),'');
assert.equal(interactions.elements.get('query').value,'');

const browser = runtime();
const workspaceState = {type:'state', active:true, workspacePath:'C:/workspace', workspaceGeneration:1};
browser.send(workspaceState);
assert.equal(browser.messages.some(item => item.type === 'loadFiles'), false);
vm.runInContext("activateTab('files')", browser.context);
const firstPage = browser.messages.at(-1);
assert.equal(firstPage.page, 1);
assert.equal(firstPage.pageSize, 25);
browser.send({...workspaceState, activeFile:'src/a.ts'});
assert.equal(browser.messages.filter(item => item.type === 'loadFiles').length, 1);
browser.send({type:'filesResults', requestId:firstPage.requestId, page:1, total:10003, files:[{path:'a.ts'}]});
browser.elements.get('filesNext').listeners.click();
assert.equal(browser.messages.at(-1).page, 2);
const secondPage = browser.messages.at(-1);
browser.send({type:'filesResults', requestId:secondPage.requestId, page:2, total:10003, files:[{path:'b.ts'}]});
assert.equal(browser.elements.get('filesPage').textContent, '2 / 401');
const restored = runtime(browser.persisted);
restored.send(workspaceState);
assert.equal(restored.messages.at(-1).page, 2, 'restore the visible files page on reveal');
const savedFilesWithSearch = structuredClone(browser.persisted);
savedFilesWithSearch.dashboard.inputs.query = 'load';
const restoreBoth = runtime(savedFilesWithSearch);
restoreBoth.send(workspaceState);
assert.equal(restoreBoth.messages.some(item => item.type === 'search'), false);
vm.runInContext("activateTab('search')", restoreBoth.context);
assert.equal(restoreBoth.messages.at(-1).type, 'search');
assert.equal(restoreBoth.messages.at(-1).query, 'load');
vm.runInContext("activateTab('search')", browser.context);
assert.equal(browser.messages.at(-1).type, 'releaseFiles');
browser.send({type:'filesResults', requestId:secondPage.requestId, page:2, total:10003, files:[{path:'stale.ts'}]});
assert.equal(vm.runInContext('state.files.length', browser.context), 0);
assert.equal(browser.elements.get('files').innerHTML, '');

// Correlation uses the client ID, while host generations cancel obsolete work after hide/reveal.
const originalLoad=Module._load;const hostMessages=[];const signals=[];
let fileReads = 0;
let finishSlowRead;
let slowSignal;
Module._load=function(name,parent,main){
  if(name==='vscode')return {workspace:{getConfiguration:()=>({get:()=>20})}};
  if(name==='./codegraphCli')return {clearCodegraphCache(){},getCodegraphStatus:async()=>({fileCount:10003}),
    listCodegraphFiles:async(root,filter,pattern,signal)=>{
      fileReads++;
      if(filter === 'slow') {
        slowSignal = signal;
        return new Promise(resolve => { finishSlowRead = resolve; });
      }
      return Array.from({length:filter ? 0 : 10003}, (_, i) => ({path:'src/file-' + i + '.ts'}));
    },
    searchCodegraphIndex:async(...args)=>{signals.push(args[6].signal);return[{name:'load',file:'a.ts'}];}};
  if(name==='./dashboardHtml')return {getDashboardHtml:()=>''};
  return originalLoad(name,parent,main);
};
const {CodegraphDashboardPanel}=require('../out/codegraphPanel');Module._load=originalLoad;
async function hostTest(){
  const host=Object.create(CodegraphDashboardPanel.prototype);
  Object.assign(host,{searchRequestId:5,filesRequestId:7,relatedRequestId:8,loadGeneration:0,previewGeneration:0,suspended:false,
    state:{active:true,workspacePath:'C:/workspace',files:[]},panel:{webview:{postMessage:message=>hostMessages.push(message)}}});
  host.suspend();host.suspended=false;
  await host.load({folder:{name:'workspace',uri:{fsPath:'C:/workspace'}}});
  assert.equal(fileReads, 0, 'opening Search must not enumerate the index');
  await host.search({type:'search',query:'load',requestId:1});
  assert.equal(hostMessages.findLast(item=>item.type==='searchResults').requestId,1,'host must echo the recreated webview ID');
  const previous=signals.at(-1);
  await host.search({type:'search',query:'load',requestId:2});
  assert.equal(previous.aborted,true,'new searches must abort the prior operation');
  await host.handleMessage({type:'loadFiles',requestId:1});
  const page = hostMessages.at(-1);
  assert.equal(page.requestId, 1);
  assert.equal(page.files.length, 25);
  assert.equal(page.total, 10003);
  await host.handleMessage({type:'loadFiles',page:9999,pageSize:50,requestId:2});
  assert.equal(hostMessages.at(-1).files[0].path, 'src/file-10000.ts');
  assert.equal(hostMessages.at(-1).files.length, 3);
  assert.equal(fileReads, 1, 'changing pages must reuse the visible tab’s file list');
  host.postState();
  assert.equal('files' in hostMessages.at(-1), false, 'status messages never contain file records');
  await host.handleMessage({type:'loadFiles',filter:'empty',page:3,requestId:3});
  assert.equal(hostMessages.at(-1).page, 1);
  assert.equal(hostMessages.at(-1).total, 0);
  const slow = host.handleMessage({type:'loadFiles',filter:'slow',requestId:4});
  await host.handleMessage({type:'releaseFiles'});
  assert.equal(slowSignal.aborted, true);
  finishSlowRead([{path:'stale.ts'}]);
  await slow;
  assert.equal(host.fileList, undefined);
  assert.equal(hostMessages.some(item => item.type === 'filesResults' && item.requestId === 4), false);
  await host.related('callers','load',1);
  assert.equal(hostMessages.findLast(item=>item.type==='relatedResults').requestId,1);
  host.suspend();assert.equal(signals.at(-1).aborted,true,'hiding must abort the active search');
}
hostTest().then(()=>console.log('dashboardSearchRuntime tests passed')).catch(error=>{console.error(error);process.exitCode=1;});
