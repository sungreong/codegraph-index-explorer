const assert = require("node:assert/strict");
const vscode = require("vscode");

async function run() {
  const extension = vscode.extensions.getExtension("datanewbie-labs.codegraph-index-explorer");
  assert.ok(extension, "extension should be discoverable by publisher.name");

  await extension.activate();
  assert.equal(extension.isActive, true, "extension should activate");

  const commands = await vscode.commands.getCommands(true);
  assert.ok(commands.includes("codegraph.openDashboard"), "dashboard command should be registered");
  assert.ok(commands.includes("codegraph.openGraph"), "graph command should be registered");
  assert.ok(commands.includes("codegraph.search"), "search command should be registered");
  assert.ok(commands.includes("codegraph.showStatus"), "status command should be registered");
  assert.ok(commands.includes("codegraph.listFiles"), "files command should be registered");
  assert.ok(commands.includes("codegraph.refresh"), "refresh command should be registered");
  assert.ok(commands.includes("codegraph.copySetupPrompt"), "setup prompt command should be registered");
  assert.ok(commands.includes("codegraph.openSetupGuide"), "setup guide command should be registered");

  const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
  assert.ok(workspaceFolder, "smoke test should open a workspace folder");

  const codegraphUri = vscode.Uri.joinPath(workspaceFolder.uri, ".codegraph");
  const codegraphStat = await vscode.workspace.fs.stat(codegraphUri);
  assert.ok(codegraphStat.type & vscode.FileType.Directory, ".codegraph should exist in the test workspace");

  await vscode.commands.executeCommand("codegraph.refresh");
  await vscode.commands.executeCommand("workbench.view.extension.codegraph");
  await new Promise((resolve) => setTimeout(resolve, 500));
  await vscode.commands.executeCommand("workbench.action.closeSidebar");
  await vscode.commands.executeCommand("codegraph.openGraph");
  const { CodegraphGraphPanel } = require('../../../out/codegraphGraphPanel');
  const graph = CodegraphGraphPanel.current;
  assert.ok(graph, 'graph panel should be created');
  for (let i = 0; i < 50 && !graph.state.workspacePath; i++) {
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.ok(graph.state.workspacePath, 'graph should resolve the workspace');
  assert.equal(graph.cache.size, 0, 'opening the start screen must not load graph data');
  await graph.handleMessage({type:'loadFiles'});
  assert.ok(graph.cache.size > 0, 'explicit exploration should load indexed files using the real CLI');
  const { readGraphSourcePreview } = require('../../../out/graphSourcePreview');
  const preview = await readGraphSourcePreview(workspaceFolder.uri.fsPath, 'src/extension.ts', 1);
  assert.match(preview, /import/, 'preview should read a bounded source snippet in the extension host');
  await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  assert.equal(graph.cache.size, 0, 'closing the graph should release graph payloads');
  const quickSearch = vscode.commands.executeCommand('codegraph.search');
  await new Promise(resolve=>setTimeout(resolve,300));
  await vscode.commands.executeCommand('workbench.action.closeQuickOpen');
  await quickSearch;
  await vscode.commands.executeCommand('codegraph.openDashboard');
  const { CodegraphDashboardPanel } = require('../../../out/codegraphPanel');
  const dashboard = CodegraphDashboardPanel.current;
  for(let i=0;i<50 && !dashboard.state.workspacePath;i++)await new Promise(resolve=>setTimeout(resolve,100));
  let searchResult;
  dashboard.onSearchResults = value=>{searchResult=value;};
  await dashboard.handleMessage({type:'search',query:'activate',mode:'symbols',requestId:1});
  assert.ok(searchResult?.results.length,'dashboard search must use the real CLI');
  await dashboard.handleMessage({type:'loadFiles',page:1,pageSize:10,requestId:1});
  assert.ok(dashboard.fileList?.files.some(file => file.path.endsWith('extension.ts')), 'file browser should find the extension source in the real index');
  await dashboard.handleMessage({type:'releaseFiles'});
  assert.equal(dashboard.fileList, undefined, 'leaving Indexed Files should release the host list');
  const signal=dashboard.searchController.signal;
  await vscode.commands.executeCommand('workbench.action.closeActiveEditor');
  assert.ok(signal.aborted,'closing the search dashboard must cancel its search operation');
}

module.exports = { run };
