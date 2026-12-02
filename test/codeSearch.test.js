const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const {matchesSearchScope,globMatches,rankSearchResults} = require('../out/searchOptions');
const {runCodegraphProcess} = require('../out/codegraphProcess');
let root;
const index = ['src/alpha.ts','src/alpha.test.ts','other/alpha.ts','large.ts','binary.bin'];
const originalLoad = Module._load;
Module._load = function(name,parent,main) {
  if (name === 'vscode') return {Uri:{file:fsPath=>({fsPath})},workspace:{getConfiguration:()=>({get:()=> 'codegraph'})}};
  if (name === './codegraphProcess') return {runCodegraphProcess:async(command,args,cwd,signal)=>{
    if(signal?.aborted) throw new Error('Search cancelled');
    if(args.includes('files')) return JSON.stringify(index.map(file=>({path:file})));
    return JSON.stringify([
      {name:'loadMore',file:'src/alpha.ts',line:1},
      {name:'load',file:'other/alpha.ts',line:1},
      {name:'load',file:'src/alpha.ts',line:1},
    ]);
  }};
  return originalLoad(name,parent,main);
};
const {searchCodegraphIndex} = require('../out/codegraphCli');
Module._load=originalLoad;

async function run() {
  root = await fs.mkdtemp(path.join(os.tmpdir(),'codegraph-search-test-'));
  try {
    await fs.mkdir(path.join(root,'src')); await fs.mkdir(path.join(root,'other'));
    await fs.writeFile(path.join(root,'src/alpha.ts'),'export function load() {}\nneedle alpha\n');
    await fs.writeFile(path.join(root,'src/alpha.test.ts'),'needle test');
    await fs.writeFile(path.join(root,'other/alpha.ts'),'needle other');
    await fs.writeFile(path.join(root,'large.ts'),'x'.repeat(1_500_001));
    await fs.writeFile(path.join(root,'binary.bin'),Buffer.from([0,1,2]));
    assert.ok(globMatches('alpha.ts','**/*.ts'));
    assert.ok(globMatches('src/a.test.ts','*.test.ts'));
    assert.equal(globMatches('src/file.ts','src/*.js'),false);
    assert.equal(matchesSearchScope(root,'../outside.ts'),false);
    const activeFile=path.join(root,'src/alpha.ts');
    const matches=await searchCodegraphIndex(root,'alpha','files',20,undefined,2,{scope:'folder',activeFile,exclude:'*.test.ts'});
    assert.deepEqual(matches.map(item=>item.file),['src/alpha.ts']);
    const symbols=await searchCodegraphIndex(root,'load','symbols',20,undefined,2,{activeFile});
    assert.deepEqual(symbols.map(item=>item.name+':'+item.file),['load:src/alpha.ts','load:other/alpha.ts','loadMore:src/alpha.ts']);
    const exact=rankSearchResults([{name:'loading',file:'src/alpha.ts'},{name:'load',file:'other/alpha.ts'}],'load',activeFile,root);
    assert.equal(exact[0].name,'load','exact match must outrank a nearby prefix match');
    const reads=[];
    const originalOpen=fs.open;
    fs.open=async(...args)=>{
      const handle=await originalOpen(...args); const originalRead=handle.read.bind(handle);
      handle.read=async(...readArgs)=>{reads.push(args[0]);return originalRead(...readArgs);}; return handle;
    };
    let text;
    try { text=await searchCodegraphIndex(root,'needle','text',20,undefined,2,{scope:'file',activeFile}); }
    finally {fs.open=originalOpen;}
    assert.equal(text.length,1);assert.equal(text[0].line,2);assert.equal(text[0].file,'src/alpha.ts');
    assert.equal(reads.some(file=>file.endsWith('large.ts')),false);
    fs.open=async(...args)=>{
      const handle=await originalOpen(...args); const originalRead=handle.read.bind(handle);
      handle.read=async(...readArgs)=>{reads.push(args[0]);return originalRead(...readArgs);}; return handle;
    };
    try { await searchCodegraphIndex(root,'absent','text',20); } finally {fs.open=originalOpen;}
    assert.equal(reads.some(file=>file.endsWith('large.ts')),false,'oversized files must be rejected before allocating/reading their content');
    const abort=new AbortController();abort.abort();
    await assert.rejects(searchCodegraphIndex(root,'load','symbols',20,undefined,2,{signal:abort.signal}),/cancelled/);
    await assert.rejects(searchCodegraphIndex(root,'load','symbols',20,undefined,2,{scope:'file'}),/Open a source file/);
    const running=new AbortController();
    const started=Date.now();
    const work=runCodegraphProcess(process.execPath,['-e','setInterval(()=>{},1000)'],root,running.signal);
    setTimeout(()=>running.abort(),150);
    await assert.rejects(work,/cancelled/);
    assert.ok(Date.now()-started<5000,'cancellation must terminate the owned CLI process promptly');
    if(process.platform==='win32')await assert.rejects(runCodegraphProcess('cmd.exe',['/d','/c','codegraph.cmd','query','a&echo unsafe'],root),/Text in files/);
  } finally {
    assert.ok(root.startsWith(path.join(os.tmpdir(),'codegraph-search-test-')));
    await fs.rm(root,{recursive:true,force:true});
  }
}
run().then(()=>console.log('codeSearch tests passed')).catch(error=>{console.error(error);process.exitCode=1;});
