const assert = require("node:assert/strict");
const Module = require("node:module");

const originalLoad = Module._load;
const workspace = { workspaceFolders: [], getConfiguration: () => ({ get: (_key, fallback) => fallback }) };
const terminals = [];
const commands = [];
Module._load = function load(request, parent, isMain) {
  if (request === "vscode") {
    return {
      Uri: { file: (fsPath) => ({ fsPath }) },
      commands: { executeCommand: async name => commands.push(name) },
      window: {
        showWorkspaceFolderPick: async () => workspace.workspaceFolders.at(-1),
        createTerminal: options => {
          const terminal = { options, show() {}, sendText(text, execute) { this.input = [text, execute]; } };
          terminals.push(terminal);
          return terminal;
        },
      },
      workspace,
      env: { clipboard: { writeText: async () => undefined } },
      Position: class {},
      Selection: class {},
      Range: class {},
      TextEditorRevealType: { InCenter: 1 },
    };
  }

  return originalLoad(request, parent, isMain);
};

const { CodegraphSidebarView } = require("../out/codegraphSidebarView");

let html = "";
const view = new CodegraphSidebarView({ subscriptions: [] }, () => undefined, () => undefined);
let visible = true;
let visibilityHandler = () => undefined;
const webviewView = {
  get visible() { return visible; },
  onDidDispose: () => ({ dispose() {} }),
  onDidChangeVisibility: (handler) => {
    visibilityHandler = handler;
    return { dispose() {} };
  },
  webview: {
    set options(value) {},
    get options() { return {}; },
    set html(value) { html = value; },
    get html() { return html; },
    onDidReceiveMessage: () => ({ dispose() {} }),
    postMessage: () => true,
  },
};
view.resolveWebviewView(webviewView);

assert.match(html, /id="commandPreview"/);
assert.match(html, /id="copyCommand"/);
assert.match(html, /Copy Codegraph command/);
assert.match(html, /Copy selected locations, or all results if none are selected/);
assert.match(html, /Copy agent prompt for selected results, or all results if none are selected/);
assert.match(html, /Select all visible results/);
assert.match(html, /Open dashboard/);
assert.match(html, /Open graph explorer/);
assert.doesNotMatch(html, /Show update history/);
assert.doesNotMatch(html, /id="changelog"/);
assert.doesNotMatch(html, /type: 'openChangelog'/);
assert.match(html, /Refresh Codegraph status/);
assert.match(html, /id="syncSkills"/);
assert.match(html, /Choose destinations for bundled Codegraph skills/);
assert.match(html, /result-actions/);
assert.match(html, /workspace-actions/);
assert.match(html, /<details id="searchOptions"><summary>Search options/);
assert.match(html, /No matches for/);
assert.match(html, /<button type="button" class="open-result"/);
assert.match(html, /Copy setup prompt for an agent/);
assert.match(html, /Open official installation guide/);
assert.match(html, /<section id="explorer"[^>]* hidden>/);
assert.match(html, /<section id="setupGuide"[^>]* hidden>/);
assert.match(html, /npm install -g @colbymchenry\/codegraph/);
assert.match(html, /copySetupPrompt/);
assert.match(html, /openSetupGuide/);
assert.match(html, /\[hidden\] \{ display: none !important; \}/);
assert.match(html, /--cg-control-height/);
assert.match(html, /--cg-focus-ring/);
assert.match(html, /Any kind/);
assert.doesNotMatch(html, />All<\/button>/);
assert.doesNotMatch(html, /<div class="nav">/);
assert.match(html, /Codegraph command:/);
assert.match(html, /selectedItemsOrAll/);
assert.match(html, /function commandPreview/);
assert.match(html, /loadingQuery/);
assert.match(html, /aria-label="Select ' \+ escapeHtml\(item\.name \|\| item\.file \|\| 'result'\) \+ '"/);
assert.match(html, /window\.setTimeout\(\(\) => postSearch\(query\), 120\)/);
assert.doesNotMatch(html, /Question for agent prompt/);

// Selection must update the count without replacing the focused checkbox.
const vm = require("node:vm");
const dom = new Map();
const messages = [];
const listeners = {};
let resultRenders = 0;
function element(id) {
  if (!dom.has(id)) {
    dom.set(id, {
      value: "", selectedOptions: [{ text: "Symbols" }], listeners: {},
      addEventListener(type, callback) { this.listeners[type] = callback; },
      setAttribute() {}, focus() {}, querySelectorAll() { return []; },
      set innerHTML(value) { if (id === "results") { this.rendered = value; resultRenders++; } },
    });
  }
  return dom.get(id);
}
element("mode").value = "symbols";
element("searchScope").value = "workspace";
vm.runInNewContext(html.match(/<script nonce="[^"]+">([\s\S]+?)<\/script>/)[1], {
  document: { getElementById: element },
  window: { clearTimeout() {}, addEventListener(type, callback) { listeners[type] = callback; } },
  acquireVsCodeApi: () => ({ postMessage(message) { messages.push(message); } }),
});
const item = { name: "find", file: "src/find.ts", line: 3 };
function show(screen, extra) {
  listeners.message({ data: { type: "state", screen, results: [], query: "", ...extra } });
}
show("checking");
assert.equal(element("checkingIndex").hidden, false);
assert.equal(element("setupGuide").hidden, true);
assert.equal(element("explorer").hidden, true);
for (const screen of ["missing", "unavailable", "noFolder"]) {
  show(screen, { error: "status failed" });
  assert.equal(element("explorer").hidden, true);
  assert.equal(element("setupGuide").hidden, false);
  assert.equal(element("checkingIndex").hidden, true);
  assert.equal(element("setupWorkspace").hidden, screen === "noFolder");
  assert.equal(element("setupInit").hidden, screen !== "missing");
  assert.equal(element("setupStatus").hidden, screen !== "unavailable");
}
element("setupGuide").listeners.click({ target: { closest: () => ({ dataset: { setupCommand: "install" } }) } });
assert.equal(messages.at(-1).command, "install");
show("ready", { workspacePath: "/repo", query: "find", results: [item] });
assert.equal(element("explorer").hidden, false);
assert.equal(element("setupGuide").hidden, true);
const rendersBeforeSelection = resultRenders;
element("results").listeners.change({ target: { closest: () => ({ dataset: { check: "0" }, checked: true }) } });
assert.equal(resultRenders, rendersBeforeSelection);
assert.equal(element("meta").textContent, "1 result · 1 selected");
element("results").listeners.click({ target: { closest: () => ({ dataset: { index: "0" } }) } });
assert.equal(messages.at(-1).item, item);
element("selectAll").listeners.click();
assert.equal(element("meta").textContent, "1 result");
assert.equal(resultRenders, rendersBeforeSelection);

assert.match(element('results').rendered, /<mark>find<\/mark>/);
listeners.message({data:{type:'loading', query:'find'}});
element('query').value = 'new draft';
element('query').listeners.input();
show('ready', {workspacePath:'/repo', query:'find', results:[{...item,name:'find<script>'}]});
assert.equal(element('query').value,'new draft');
assert.match(element('results').rendered, /<mark>find<\/mark>&lt;script&gt;/);
element('cancelSearch').listeners.click();
assert.equal(element('query').value,'new draft');

async function testWorkspaceTransitions() {
  const cli = require("../out/codegraphCli");
  let found;
  cli.findCodegraphWorkspace = async () => found;
  await view.refresh();
  assert.equal(view.state.screen, "noFolder");
  await view.handleMessage({ type: "openFolder" });
  assert.equal(commands.at(-1), "workbench.action.files.openFolder");
  const folder = { name: "project", uri: { fsPath: "/repo" } };
  workspace.workspaceFolders = [{ name: "other", uri: { fsPath: "/other" } }, folder];
  await view.refresh();
  assert.equal(view.state.screen, "missing");
  await view.handleMessage({ type: "setupCommand", command: "initialize" });
  assert.equal(terminals.at(-1).options.cwd, folder.uri);
  assert.deepEqual(terminals.at(-1).input, ["codegraph init", false]);

  found = { folder };
  for (const [status, expected] of [[{ initialized: false, fileCount: 0 }, "missing"], [[], "unavailable"], [{}, "unavailable"], [{ fileCount: 0 }, "ready"]]) {
    cli.getCodegraphStatus = async () => status;
    await view.refresh();
    assert.equal(view.state.screen, expected);
  }
  view.setSearchResults("find", "/repo", [item]);
  assert.equal(view.state.results.length, 1);
  cli.getCodegraphStatus = async () => { throw new Error("CLI unavailable"); };
  await view.refresh();
  assert.equal(view.state.screen, "unavailable");
  assert.equal(view.state.error, "CLI unavailable");
  view.setSearchResults("late search", "/repo", [item]);
  assert.equal(view.state.results.length, 0);

  let finishSlowStatus;
  cli.getCodegraphStatus = () => new Promise(resolve => { finishSlowStatus = resolve; });
  const obsolete = view.refresh();
  await Promise.resolve();
  cli.getCodegraphStatus = async () => ({ initialized: true, fileCount: 0 });
  await view.handleMessage({ type: "refresh" });
  finishSlowStatus({ initialized: false });
  await obsolete;
  assert.equal(view.state.screen, "ready", "an older check must not displace a recovered index");
  view.setSearchResults("find", "/repo", [item]);
  visible = false;
  visibilityHandler();
  assert.equal(view.state.results.length, 0);
  assert.equal(view.state.statusLabel, "Codegraph paused while hidden");
  view.setSearchResults("hidden query", "/repo", [item]);
  assert.equal(view.state.results.length, 0);
}

testWorkspaceTransitions().then(() => console.log("sidebarView tests passed")).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
