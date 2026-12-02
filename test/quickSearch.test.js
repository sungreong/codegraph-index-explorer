const assert=require('node:assert/strict');
const Module=require('node:module');
const handlers={};const searches=[];let previewResolve;let hidden=false;
const event=name=>handler=>{handlers[name]=handler;return{dispose(){}};};
const picker={value:'',items:[],buttons:[],activeItems:[],selectedItems:[],busy:false,
  onDidChangeValue:event('value'),onDidTriggerButton:event('button'),onDidChangeActive:event('active'),onDidAccept:event('accept'),onDidHide:event('hide'),
  show(){},hide(){hidden=true;handlers.hide();},dispose(){}};
const original=Module._load;
Module._load=function(name,parent,main){
  if(name==='vscode')return {ThemeIcon:class{},window:{createQuickPick:()=>picker},workspace:{getConfiguration:()=>({get:()=>20})}};
  if(name==='./codegraphCli')return {searchCodegraphIndex:async(...args)=>{
    const signal=args[6].signal; searches.push({query:args[1],mode:args[2],signal});
    return [{name:args[1],file:'src/a.ts',line:2}];
  }};
  if(name==='./graphSourcePreview')return {readGraphSourcePreview:()=>new Promise(resolve=>{previewResolve=resolve;})};
  return original(name,parent,main);
};
const {showQuickCodeSearch}=require('../out/quickSearch');Module._load=original;
async function run(){
  const work=showQuickCodeSearch('C:/workspace');
  picker.value='load';handlers.value();
  await new Promise(resolve=>setTimeout(resolve,300));
  assert.equal(picker.items[0].result.name,'load');
  const first=searches[0];
  const preview=handlers.active([picker.items[0]]);
  picker.value='#needle';handlers.value();
  assert.equal(first.signal.aborted,true);
  previewResolve('old preview');await preview;
  await new Promise(resolve=>setTimeout(resolve,300));
  assert.equal(searches.at(-1).mode,'text');
  assert.equal(searches.at(-1).query,'needle');
  assert.equal(picker.items[0].result.name,'needle');
  assert.notEqual(picker.items[0].detail,'old preview');
  picker.hide();await work;
  assert.ok(hidden);assert.equal(searches.at(-1).signal.aborted,true);
}
run().then(()=>console.log('quickSearch tests passed')).catch(error=>{console.error(error);process.exitCode=1;});
