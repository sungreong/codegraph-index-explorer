// Local visual test fixture: real graph renderer with deterministic Codegraph responses.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { getGraphHtml } = require('../../out/graphHtml');
const root = path.resolve(__dirname, '../..');
const files = ['src/extension.ts', 'src/codegraphCli.ts', 'src/codegraphPanel.ts', 'src/codegraphGraphPanel.ts',
  'src/graphScript.ts', 'src/graphCoreScript.ts', 'src/graphUxScript.ts', 'test/graphRuntime.test.js'];
const shim = `
window.fixtureMessages = [];
window.fixtureErrors = [];
window.addEventListener('error', e => window.fixtureErrors.push(e.message));
window.acquireVsCodeApi = () => ({
  getState: () => JSON.parse(sessionStorage.getItem('graphState') || 'null'),
  setState: value => sessionStorage.setItem('graphState', JSON.stringify(value)),
  postMessage: async message => {
    window.fixtureMessages.push(message);
    const response = await fetch('/message', {method:'POST', body:JSON.stringify(message)}).then(r=>r.json());
    if (response) window.dispatchEvent(new MessageEvent('message', {data:response}));
  }
});`;
let requestId = 0;
const server = http.createServer(async (req, res) => {
  if (req.url === '/vis-network.min.js') {
    res.setHeader('Content-Type', 'application/javascript');
    res.end(fs.readFileSync(path.join(root, 'resources/vis-network.min.js'))); return;
  }
  if (req.url === '/message') {
    let body = ''; for await (const chunk of req) { body += chunk; }
    const message = JSON.parse(body);
    let result = null;
    if (message.type === 'ready') result = {type:'state', workspacePath:root, workspaceName:'Codegraph UX preview',
      currentFile:{path:'src/extension.ts', symbol:'activate'}, indexUpdatedAt:Date.now()};
    if (message.type === 'loadFiles') result = {type:'filesResults', requestId:++requestId,
      files:files.filter(file => !message.filter || file.includes(message.filter)).map(file=>({path:file, symbols:12}))};
    if (message.type === 'search') result = {type:'graphResults', requestId:++requestId,
      results:files.slice(0, 5).map((file, i)=>({name:i ? 'loadWorkspace' : message.query, file, line:20+i*5, kind:'function'}))};
    if (message.type === 'expandNode') result = {...message, type:'expandedNode',
      results:[{name:'getCodegraphStatus', file:'src/codegraphCli.ts', line:108, kind:'function'}]};
    if (message.type === 'previewSource') {
      const { readGraphSourcePreview } = require('../../out/graphSourcePreview');
      result = {type:'sourcePreview', nodeId:message.nodeId, requestId:message.requestId,
        text:await readGraphSourcePreview(root, message.file, message.line)};
    }
    res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(result)); return;
  }
  const theme = `:root { --vscode-editor-background:#1e1e1e; --vscode-sideBar-background:#252526; --vscode-foreground:#cccccc;
    --vscode-descriptionForeground:#a7a7a7; --vscode-panel-border:#454545; --vscode-focusBorder:#007fd4;
    --vscode-button-background:#0e639c; --vscode-button-foreground:#fff; --vscode-button-hoverBackground:#1177bb;
    --vscode-button-secondaryBackground:#3a3d41; --vscode-button-secondaryForeground:#fff;
    --vscode-button-secondaryHoverBackground:#45494e; --vscode-input-background:#3c3c3c; --vscode-input-foreground:#ccc;
    --vscode-dropdown-background:#3c3c3c; --vscode-dropdown-foreground:#ccc; --vscode-textLink-foreground:#3794ff;
    --vscode-textCodeBlock-background:#161616; --vscode-list-activeSelectionBackground:#094771;
    --vscode-list-activeSelectionForeground:#fff; --vscode-font-family:Segoe UI; --vscode-font-size:13px;
    --vscode-editor-font-family:Consolas; }`;
  const html = getGraphHtml('preview', '/vis-network.min.js')
    .replace("default-src 'none';", "default-src 'none'; connect-src 'self';")
    .replace('<style>', '<style>' + theme)
    .replace('<script nonce="preview" data-renderer-uri=', '<script nonce="preview">' + shim + '</script><script nonce="preview" data-renderer-uri=');
  res.setHeader('Content-Type', 'text/html'); res.end(html);
});
server.listen(4318, '127.0.0.1', () => console.log('Graph UX fixture: http://127.0.0.1:4318'));
