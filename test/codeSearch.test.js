const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const childProcess = require('node:child_process');
const {once} = require('node:events');
const {matchesSearchScope,globMatches,rankSearchResults} = require('../out/searchOptions');
const {runCodegraphProcess} = require('../out/codegraphProcess');
const {orderIndexedFiles} = require('../out/indexedFileSearch');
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
    assert.equal(matchesSearchScope(root,'src/../../outside.ts'),false);
    assert.equal(matchesSearchScope(root,'src/alpha.ts',{activeFile:path.resolve(root,'../other.ts'),scope:'folder'}),false);
    const activeFile=path.join(root,'src/alpha.ts');
    const candidates=Array.from({length:4200},(_,i)=>({path:'src/alpha'+i+'.ts'}));
    candidates.push({path:'src/alpha.test.ts'}, {path:'other/alpha.ts'}, {path:'src/alpha.ts'});
    const top=await orderIndexedFiles(candidates,root,'alpha.ts',{activeFile,include:'src/**/*.ts,other/*.ts',exclude:'*.test.ts'},3);
    assert.deepEqual(top.map(file=>file.path),['src/alpha.ts','other/alpha.ts','src/alpha0.ts']);
    const scan=new AbortController();
    const pending=orderIndexedFiles(candidates,root,'alpha',{signal:scan.signal},10);
    scan.abort();
    await assert.rejects(pending,/cancelled/,'large rankings should yield to cancellation');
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
    const originalRealpath=fs.realpath;
    let rootChecks=0;
    fs.realpath=async (file,...args)=>{
      if(file===root) rootChecks++;
      return originalRealpath(file,...args);
    };
    try { await searchCodegraphIndex(root,'absent','text',20); }
    finally {fs.open=originalOpen;fs.realpath=originalRealpath;}
    assert.equal(rootChecks,1,'resolve the workspace once per scan');
    assert.equal(reads.some(file=>file.endsWith('large.ts')),false,'oversized files must be rejected before allocating/reading their content');
    const abort=new AbortController();abort.abort();
    await assert.rejects(searchCodegraphIndex(root,'load','symbols',20,undefined,2,{signal:abort.signal}),/cancelled/);
    await assert.rejects(searchCodegraphIndex(root,'load','symbols',20,undefined,2,{scope:'file'}),/Open a source file/);
    const running=new AbortController();
    const originalExec = childProcess.execFile;
    let closed;
    let ownedChild;
    childProcess.execFile = (...args) => {
      const child = originalExec(...args);
      ownedChild = child;
      closed = once(child, 'close');
      return child;
    };
    const started = Date.now();
    let work;
    try {
      work = runCodegraphProcess(process.execPath,['-e','setInterval(()=>{},1000)'],root,running.signal);
    } finally { childProcess.execFile = originalExec; }
    setTimeout(()=>running.abort(),150);
    await assert.rejects(work,/cancelled/);
    assert.ok(Date.now()-started<5000,'cancellation must notify the caller promptly');
    let cleanupTimer;
    try {
      const [exitCode, signal] = await Promise.race([closed, new Promise((_,reject)=>{
        cleanupTimer = setTimeout(()=>{
          ownedChild.kill();
          reject(new Error('cancelled CLI did not exit'));
        }, 40_000);
      })]);
      assert.ok(signal || exitCode !== 0,'the owned CLI process must actually terminate');
    } finally { clearTimeout(cleanupTimer); }
    if(process.platform==='win32')await assert.rejects(runCodegraphProcess('cmd.exe',['/d','/c','codegraph.cmd','query','a&echo unsafe'],root),/Text in files/);
  } finally {
    assert.ok(root.startsWith(path.join(os.tmpdir(),'codegraph-search-test-')));
    await fs.rm(root,{recursive:true,force:true});
  }
}
run().then(()=>console.log('codeSearch tests passed')).catch(error=>{console.error(error);process.exitCode=1;});
