import * as vscode from "vscode";
import {
  CodegraphSearchResult,
  CodegraphWorkspace,
  clearCodegraphCache,
  findCodegraphWorkspace,
  getCodegraphStatus,
  searchCodegraphIndex,
  resolveResultUri,
  CodegraphSearchMode,
} from "./codegraphCli";
import { getWebviewBaseStyles } from "./webviewDesign";
import { webviewIcon } from "./webviewIcons";
import { SearchOptions } from "./searchOptions";
import { getSearchActiveFile } from "./searchContext";
import { getSidebarSetupHtml, setupCommands, type SetupCommand } from "./sidebarSetup";

interface SidebarState {
  screen: "checking" | "noFolder" | "missing" | "unavailable" | "ready";
  workspaceName?: string;
  workspacePath?: string;
  statusLabel: string;
  results: CodegraphSearchResult[];
  query: string;
  commandPreview?: string;
  error?: string;
}

type SidebarMessage =
  | { type: "ready" }
  | { type: "search"; query?: string; mode?: SearchMode; kind?: string; limit?: number; depth?: number; scope?: SearchOptions["scope"]; include?: string; exclude?: string }
  | { type: "cancelSearch" }
  | { type: "openDashboard" }
  | { type: "openGraph" }
  | { type: "syncBundledSkills" }
  | { type: "copySetupPrompt" }
  | { type: "openSetupGuide" }
  | { type: "openFolder" }
  | { type: "setupCommand"; command: SetupCommand }
  | { type: "refresh" }
  | { type: "openResult"; item?: CodegraphSearchResult }
  | { type: "copy"; text?: string; label?: string };

type SearchMode = CodegraphSearchMode;
export class CodegraphSidebarView implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | undefined;
  private readonly viewDisposables: vscode.Disposable[] = [];
  private searchRequestId = 0;
  private lifecycleGeneration = 0;
  private suspended = true;
  private searchController: AbortController | undefined;
  private activeFile: string | undefined;
  private state: SidebarState = {
    screen: "checking",
    statusLabel: "Checking Codegraph...",
    results: [],
    query: "",
  };

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly onOpenDashboard: () => void,
    private readonly onOpenGraph: () => void,
  ) {}

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.activeFile = vscode.window.activeTextEditor?.document.uri.fsPath;
    for (const disposable of this.viewDisposables.splice(0)) {
      disposable.dispose();
    }
    this.view = webviewView;
    webviewView.webview.options = { enableScripts: true };
    webviewView.webview.html = sidebarHtml(getNonce());
    webviewView.onDidDispose(() => {
      this.suspend();
      if (this.view === webviewView) {
        this.view = undefined;
      }
      for (const disposable of this.viewDisposables.splice(0)) {
        disposable.dispose();
      }
    }, null, this.viewDisposables);
    webviewView.onDidChangeVisibility(() => {
      if (webviewView.visible) {
        void this.resume();
      } else {
        this.suspend();
      }
    }, null, this.viewDisposables);
    webviewView.webview.onDidReceiveMessage((message: SidebarMessage) => {
      void this.handleMessage(message);
    }, null, this.viewDisposables);
    this.postState();
    if (webviewView.visible) {
      void this.resume();
    }
  }

  async refresh(refreshCaches = false): Promise<void> {
    if (this.suspended) { return; }
    const generation = ++this.lifecycleGeneration;
    this.searchController?.abort();
    this.searchRequestId++;
    if (refreshCaches) {
      clearCodegraphCache();
    }

    const previous = this.state;
    this.state = { screen: "checking", statusLabel: "Checking Codegraph...", results: [], query: "" };
    this.postState();

    let workspace: CodegraphWorkspace | undefined;
    try {
      workspace = await findCodegraphWorkspace();
      if (generation !== this.lifecycleGeneration) { return; }
      if (!workspace) {
        this.state.screen = vscode.workspace.workspaceFolders?.length ? "missing" : "noFolder";
      } else {
        const workspacePath = workspace.folder.uri.fsPath;
        const status = await getCodegraphStatus(workspacePath);
        if (generation !== this.lifecycleGeneration) { return; }
        this.state.workspacePath = workspacePath;
        this.state.workspaceName = workspace.folder.name;
        this.state.screen = indexScreen(status);
        if (this.state.screen === "ready") {
          this.state.statusLabel = summarizeStatus(status);
          if (previous.screen === "ready" && previous.workspacePath === workspacePath) {
            this.state.results = previous.results;
            this.state.query = previous.query;
            this.state.commandPreview = previous.commandPreview;
          }
        }
      }
    } catch (error) {
      if (generation !== this.lifecycleGeneration) { return; }
      this.state.screen = "unavailable";
      this.state.workspacePath = workspace?.folder.uri.fsPath;
      this.state.error = getErrorMessage(error);
    }
    this.postState();
  }

  setSearchResults(query: string, workspacePath: string, results: CodegraphSearchResult[], commandPreview?: string): void {
    if (this.suspended || this.state.screen !== "ready" || this.state.workspacePath !== workspacePath) {
      return;
    }
    this.state = {
      ...this.state,
      query,
      workspacePath,
      results,
      commandPreview,
      error: undefined,
    };
    this.postState();
  }

  private async prepareSetupCommand(command: SetupCommand): Promise<void> {
    if (!Object.hasOwn(setupCommands, command)) { return; }
    const folders = vscode.workspace.workspaceFolders ?? [];
    const folder = folders.find(item => item.uri.fsPath === this.state.workspacePath)
      ?? (folders.length <= 1 ? folders[0] : await vscode.window.showWorkspaceFolderPick());
    if (!folder) { return; }
    const terminal = vscode.window.createTerminal({ name: "Codegraph Setup", cwd: folder.uri });
    terminal.show();
    terminal.sendText(setupCommands[command], false);
  }

  private async handleMessage(message: SidebarMessage): Promise<void> {
    if (this.suspended) { return; }
    if (message.type === "cancelSearch") { this.searchController?.abort(); this.searchRequestId++; return; }
    if (message.type === "ready") {
      this.postState();
      return;
    }

    if (message.type === "refresh") {
      await this.refresh(true);
      return;
    }

    if (message.type === "openFolder" && this.state.screen === "noFolder") {
      await vscode.commands.executeCommand("workbench.action.files.openFolder");
      return;
    }
    if (message.type === "setupCommand" && (this.state.screen === "missing" || this.state.screen === "unavailable")) {
      await this.prepareSetupCommand(message.command);
      return;
    }
    if (message.type === "copySetupPrompt" || message.type === "openSetupGuide") {
      await vscode.commands.executeCommand(`codegraph.${message.type}`);
      return;
    }
    if (this.state.screen !== "ready") { return; }

    if (message.type === "openDashboard") {
      this.onOpenDashboard();
      return;
    }

    if (message.type === "openGraph") {
      this.onOpenGraph();
      return;
    }

    if (message.type === "syncBundledSkills") {
      await vscode.commands.executeCommand("codegraph.syncBundledSkills");
      return;
    }

    if (message.type === "search") {
      await this.search(message);
      return;
    }

    if (message.type === "openResult" && message.item?.file) {
      await this.openResult(message.item);
      return;
    }

    if (message.type === "copy" && message.text?.trim()) {
      await vscode.env.clipboard.writeText(message.text);
      vscode.window.showInformationMessage(message.label ? `Copied ${message.label}.` : "Copied Codegraph context.");
    }
  }

  private async search(message: Extract<SidebarMessage, { type: "search" }>): Promise<void> {
    const query = message.query?.trim();
    if (!query || !this.state.workspacePath) {
      return;
    }

    const requestId = ++this.searchRequestId;
    this.searchController?.abort();
    const controller = this.searchController = new AbortController();
    this.activeFile = getSearchActiveFile(this.state.workspacePath, this.activeFile);
    const previousCount = this.state.results.length;
    this.view?.webview.postMessage({ type: "loading", query, requestId, previousCount });

    try {
      const limit = normalizePositiveNumber(message.limit, vscode.workspace.getConfiguration("codegraph").get<number>("searchLimit") ?? 20);
      const depth = normalizePositiveNumber(message.depth, 2);
      const mode = message.mode ?? "symbols";
      const commandPreview = commandPreviewFor(this.state.workspacePath, query, mode, message.kind, limit, depth);
      const results = await searchCodegraphIndex(this.state.workspacePath, query, mode, Math.min(100,limit), message.kind, Math.min(5,depth), {
        signal:controller.signal, activeFile:this.activeFile, scope:message.scope, include:message.include?.slice(0,512), exclude:message.exclude?.slice(0,512),
      });

      if (requestId !== this.searchRequestId || controller.signal.aborted || this.suspended) {
        return;
      }

      this.setSearchResults(query, this.state.workspacePath, results, commandPreview);
    } catch (error) {
      if (requestId !== this.searchRequestId || controller.signal.aborted || this.suspended) {
        return;
      }

      this.state = { ...this.state, query, results: [], error: getErrorMessage(error) };
      this.postState();
    }
  }

  private async openResult(result: CodegraphSearchResult): Promise<void> {
    if (!this.state.workspacePath) {
      return;
    }

    const document = await vscode.workspace.openTextDocument(resolveResultUri(this.state.workspacePath, result.file));
    const editor = await vscode.window.showTextDocument(document, { preview: false });
    const line = Math.max((result.line ?? 1) - 1, 0);
    const column = Math.max((result.column ?? 1) - 1, 0);
    const position = new vscode.Position(line, column);
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
  }

  private postState(): void {
    this.view?.webview.postMessage({ type: "state", ...this.state });
  }

  private async resume(): Promise<void> {
    if (!this.suspended) {
      this.postState();
      return;
    }
    this.suspended = false;
    await this.refresh(false);
  }

  private suspend(): void {
    if (this.suspended) {
      return;
    }
    this.suspended = true;
    this.searchController?.abort();
    this.lifecycleGeneration += 1;
    this.searchRequestId += 1;
    clearCodegraphCache();
    this.state = {
      screen: "checking",
      workspaceName: this.state.workspaceName,
      workspacePath: this.state.workspacePath,
      statusLabel: "Codegraph paused while hidden",
      results: [],
      query: "",
    };
  }
}

function sidebarHtml(nonce: string): string {
  const language = vscode.env.language ?? "en";
  return `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <style>${sidebarStyles()}</style></head><body>
  <main>
  <div lang="${language.toLowerCase().startsWith("ko") ? "ko" : "en"}">${getSidebarSetupHtml(language)}</div>
  <section id="explorer" class="sidebar" aria-label="Codegraph Explorer" hidden>
    <header class="workspace-bar">
      <div class="status"><strong id="workspaceText">Codegraph</strong><span id="statusText">Checking index…</span></div>
      <div class="actions workspace-actions" role="group" aria-label="Workspace actions">
        <button id="graph" type="button" title="Open graph explorer" aria-label="Open graph explorer">${sidebarIcon("graph")}</button>
        <button id="dashboard" type="button" title="Open dashboard" aria-label="Open dashboard">${sidebarIcon("dashboard")}</button>
        <button id="syncSkills" type="button" title="Choose destinations for bundled Codegraph skills" aria-label="Choose destinations for bundled Codegraph skills">${sidebarIcon("download")}</button>
        <button id="refresh" type="button" title="Refresh Codegraph status" aria-label="Refresh Codegraph status">${sidebarIcon("refresh")}</button>
      </div>
    </header>
    <form id="searchForm" class="search">
      <input id="query" type="search" aria-label="Code search query" placeholder="Search symbols..." autocomplete="off" maxlength="512">
      <button id="searchButton" class="primary" type="submit">Search</button>
      <button id="cancelSearch" type="button" hidden>Stop</button>
    </form>
    <details id="searchOptions"><summary>Search options <span id="filterSummary">Symbols</span></summary>
      <div class="filters">
        <label>Search in<select id="mode"><option value="symbols">Symbols</option><option value="text">Text in files</option><option value="files">File names</option><option value="callers">Callers</option><option value="callees">Callees</option><option value="impact">Impact</option></select></label>
        <label>Kind<select id="kind"><option value="">Any kind</option><option value="function">function</option><option value="method">method</option><option value="class">class</option><option value="interface">interface</option><option value="type">type</option><option value="variable">variable</option><option value="route">route</option><option value="component">component</option></select></label>
        <label>Scope<select id="searchScope"><option value="workspace">Whole index</option><option value="folder">Current folder</option><option value="file">Current file</option></select></label>
        <label>Result limit<input id="limit" type="number" min="1" max="100" value="20"></label>
        <label class="wide">Include files<input id="searchInclude" type="search" placeholder="src/**/*.ts" maxlength="512"></label>
        <label class="wide">Exclude files<input id="searchExclude" type="search" placeholder="*.test.ts" maxlength="512"></label>
      </div>
      <div id="commandRow" class="command-row" hidden>
        <div id="commandPreview" class="command-preview"></div>
        <button id="copyCommand" type="button" title="Copy Codegraph command" aria-label="Copy Codegraph command">${sidebarIcon("copy")}</button>
      </div>
    </details>
    <div id="error" class="error" hidden></div>
    <div class="results-bar">
      <div id="meta" class="meta" role="status">Results</div>
      <div id="resultActions" class="actions result-actions" role="group" aria-label="Result actions" hidden>
      <button id="selectAll" type="button" title="Select all visible results" aria-label="Select all visible results">${sidebarIcon("checkSquare")}</button>
      <button id="copyLocations" type="button" title="Copy selected locations, or all results if none are selected" aria-label="Copy selected locations, or all results if none are selected">${sidebarIcon("target")}</button>
      <button id="copyPrompt" type="button" title="Copy agent prompt for selected results, or all results if none are selected" aria-label="Copy agent prompt for selected results, or all results if none are selected">${sidebarIcon("agent")}</button>
      </div>
    </div>
    <div id="results" class="results"></div>
  </section>
  </main>
  <script nonce="${nonce}">${sidebarScript()}</script></body></html>`;
}

function sidebarStyles(): string {
  return `
    ${getWebviewBaseStyles()}
    body {
      margin: 0;
      color: var(--vscode-sideBar-foreground);
      background: var(--vscode-sideBar-background);
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      line-height: 1.35;
      font-kerning: normal;
      text-rendering: optimizeLegibility;
    }
    .sidebar { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; padding: 8px 10px; }
    .setup-guide { gap: 10px; overflow-wrap: anywhere; }
    .setup-guide h2 { margin: 4px 0 0; font-size: 15px; }
    .setup-guide p { margin: 0 0 8px; }
    .setup-guide details { margin-bottom: 8px; }
    .setup-guide pre { margin: 4px 0; white-space: pre-wrap; color: var(--cg-muted-fg); }
    .setup-commands { display: grid; gap: 6px; margin: 10px 0; }
    .setup-commands button { width: 100%; text-align: start; }
    .setup-commands code { display: block; font-family: var(--vscode-editor-font-family); font-weight: normal; margin-top: 2px; overflow-wrap: anywhere; }
    .setup-guide .empty-link { margin-top: 0; }
    .workspace-bar, .results-bar { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
    .status { display: grid; flex: 1 1 80px; min-width: 0; color: var(--vscode-descriptionForeground); }
    .status strong { color: var(--vscode-foreground); font-size: 12px; letter-spacing: .01em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .status span { font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .search { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 6px; }
    summary { cursor: pointer; padding-block: 4px; }
    #filterSummary { color: var(--cg-muted-fg); margin-inline-start: 4px; font-size: 11px; }
    .filters { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 6px; padding-block: 4px; }
    .filters label { display: grid; gap: 2px; min-width: 0; font-size: 11px; color: var(--cg-muted-fg); }
    .filters label.wide { grid-column: 1 / -1; }
    .results-bar { border-top: 1px solid var(--cg-border); padding-top: 5px; min-height: 25px; }
    input, select { min-height: 28px; padding: 5px 7px; }
    button { min-height: 28px; padding: 4px 7px; color: var(--cg-button-secondary-fg); background: var(--cg-button-secondary-bg); font-weight: 600; }
    button:hover { background: var(--cg-button-secondary-bg-hover); }
    .actions { display: flex; flex-wrap: wrap; gap: 2px; min-width: 0; }
    .actions button,
    #copyCommand {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-height: 24px;
      width: 24px;
      padding: 0;
      border-color: var(--vscode-contrastBorder, transparent);
      color: var(--vscode-icon-foreground, var(--vscode-foreground));
      background: transparent;
      border-radius: 5px;
      overflow: hidden;
    }
    .actions button:hover,
    #copyCommand:hover {
      background: var(--vscode-toolbar-hoverBackground);
    }
    .actions button:disabled {
      opacity: 0.45;
      cursor: default;
    }
    .sidebar-icon {
      width: 15px;
      height: 15px;
      display: block;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.85;
      stroke-linecap: round;
      stroke-linejoin: round;
      vector-effect: non-scaling-stroke;
    }
    .command-row {
      display: grid;
      grid-template-columns: minmax(0, 1fr) 34px;
      gap: 6px;
      align-items: center;
    }
    .command-preview {
      border: 1px solid var(--vscode-panel-border);
      border-radius: 4px;
      padding: 4px 7px;
      color: var(--vscode-descriptionForeground);
      background: color-mix(in srgb, var(--vscode-editorWidget-background) 70%, transparent);
      font-family: var(--vscode-editor-font-family);
      font-size: 11px;
      line-height: 1.2;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .meta { color: var(--vscode-descriptionForeground); font-size: 11px; }
    .error { font-size: 12px; line-height: 1.35; }
    .results { display: grid; gap: 1px; }
    .empty { padding: 14px 2px 6px; }
    .empty strong { margin-bottom: 5px; font-size: 13px; }
    .empty span { display: block; }
    .empty-actions { display: grid; grid-template-columns: 1fr; gap: 6px; margin-top: 10px; }
    .empty-actions button { width: 100%; text-align: left; min-height: 30px; }
    .empty-actions button.primary-action { color: var(--vscode-button-foreground); background: var(--vscode-button-background); }
    .empty-link { display: inline-flex; align-items: center; gap: 5px; width: fit-content; margin-top: 10px; padding: 0; color: var(--vscode-textLink-foreground); background: transparent; border: 0; font-weight: 600; }
    .empty-link:hover { color: var(--vscode-textLink-activeForeground); background: transparent; text-decoration: underline; }
    .row { display: grid; grid-template-columns: max-content minmax(0, 1fr); align-items: start; gap: 5px; padding: 2px 3px; border-radius: 3px; }
    .row:hover, .row:focus-within { background: var(--vscode-list-hoverBackground); }
    .row:has(input:checked) { background: var(--vscode-list-inactiveSelectionBackground); color: var(--vscode-list-inactiveSelectionForeground); }
    .row input { width: 14px; height: 14px; min-height: 0; margin: 5px 0; padding: 0; }
    .open-result, .open-result:hover { display: grid; min-width: 0; padding: 2px; text-align: start; color: inherit; background: transparent; font-weight: inherit; }
    .title { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; font-weight: 600; }
    .detail, .sig { margin-top: 2px; color: var(--vscode-descriptionForeground); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; }
    .kind { color: var(--vscode-badge-foreground); background: var(--vscode-badge-background); border-radius: 999px; padding: 1px 6px; font-size: 10px; margin-right: 4px; }
    @media (max-width: 220px) {
      .filters { grid-template-columns: 1fr; }
    }
  `;
}

function sidebarIcon(name: Parameters<typeof webviewIcon>[0]): string {
  return webviewIcon(name, "sidebar-icon");
}

function sidebarScript(): string {
  return `
    const vscode = acquireVsCodeApi();
    let state = { screen: 'checking', results: [], selected: {}, workspacePath: '', query: '', loading: false, loadingQuery: '' };
    let searchTimer = 0;
    const els = {
      statusText: document.getElementById('statusText'), workspaceText: document.getElementById('workspaceText'), query: document.getElementById('query'), searchButton: document.getElementById('searchButton'),
      searchForm: document.getElementById('searchForm'), mode: document.getElementById('mode'), kind: document.getElementById('kind'), limit: document.getElementById('limit'),
      selectAll: document.getElementById('selectAll'), copyLocations: document.getElementById('copyLocations'),
      copyPrompt: document.getElementById('copyPrompt'), syncSkills: document.getElementById('syncSkills'), dashboard: document.getElementById('dashboard'), graph: document.getElementById('graph'), refresh: document.getElementById('refresh'),
      error: document.getElementById('error'), commandRow: document.getElementById('commandRow'), commandPreview: document.getElementById('commandPreview'), copyCommand: document.getElementById('copyCommand'), meta: document.getElementById('meta'), results: document.getElementById('results')
    };
    els.searchForm.addEventListener('submit', (event) => { event.preventDefault(); search(); });
    document.getElementById('cancelSearch').addEventListener('click', () => {
      window.clearTimeout(searchTimer); state.loading = false; state.loadingQuery = '';
      vscode.postMessage({type:'cancelSearch'}); render();
    });
    document.getElementById('searchOptions').addEventListener('input', updateSearchControls);
    els.selectAll.addEventListener('click', toggleAll);
    els.copyLocations.addEventListener('click', () => copy('locations'));
    els.copyPrompt.addEventListener('click', () => copy('prompt'));
    els.copyCommand.addEventListener('click', () => {
      const text = state.commandPreview || commandPreview();
      vscode.postMessage({ type: 'copy', text, label: 'Codegraph command' });
    });
    els.syncSkills.addEventListener('click', () => vscode.postMessage({ type: 'syncBundledSkills' }));
    els.dashboard.addEventListener('click', () => vscode.postMessage({ type: 'openDashboard' }));
    els.graph.addEventListener('click', () => vscode.postMessage({ type: 'openGraph' }));
    els.refresh.addEventListener('click', () => vscode.postMessage({ type: 'refresh' }));
    document.getElementById('setupGuide').addEventListener('click', event => {
      const button = event.target.closest('button');
      if (button?.dataset.setupCommand) {
        vscode.postMessage({ type: 'setupCommand', command: button.dataset.setupCommand });
      } else if (button?.dataset.setupAction) {
        vscode.postMessage({ type: button.dataset.setupAction });
      }
    });
    els.results.addEventListener('click', (event) => {
      const openButton = event.target.closest('[data-index]');
      if (openButton) {
        const item = state.results[Number(openButton.dataset.index)];
        if (item) { vscode.postMessage({ type: 'openResult', item }); }
        return;
      }
      const actionButton = event.target && event.target.closest ? event.target.closest('[data-empty-action]') : null;
      if (!actionButton) { return; }
      const action = actionButton.dataset.emptyAction || '';
      if (action === 'dashboard') { vscode.postMessage({ type: 'openDashboard' }); }
      if (action === 'refresh') { vscode.postMessage({ type: 'refresh' }); }
    });
    els.results.addEventListener('change', (event) => {
      const check = event.target.closest('[data-check]');
      if (!check) { return; }
      const key = resultKey(state.results[Number(check.dataset.check)]);
      if (check.checked) { state.selected[key] = true; } else { delete state.selected[key]; }
      updateSelection();
    });
    window.addEventListener('message', (event) => {
      const message = event.data;
      if (message.type === 'loading') {
        state.loading = true;
        state.loadingQuery = message.query || '';
        render();
      }
      if (message.type === 'state') {
        const selected = {};
        if (state.workspacePath === message.workspacePath && state.query === message.query) {
          for (const item of message.results || []) {
            const key = resultKey(item);
            if (state.selected[key]) { selected[key] = true; }
          }
        }
        state = { ...message, selected, loading: false, loadingQuery: '' };
        render();
      }
    });
    function search() {
      const query = els.query.value.trim();
      if (!query) { return; }
      window.clearTimeout(searchTimer);
      searchTimer = window.setTimeout(() => postSearch(query), 120);
    }
    function postSearch(query) {
      if (state.screen !== 'ready') { return; }
      state.selected = {};
      state.loading = true;
      state.loadingQuery = query;
      render();
      vscode.postMessage({ type: 'search', query, mode: els.mode.value, kind: els.mode.value === 'symbols' ? els.kind.value : '', limit: Number(els.limit.value) || 20, depth: 2,
        scope:document.getElementById('searchScope').value, include:document.getElementById('searchInclude').value, exclude:document.getElementById('searchExclude').value });
    }
    function render() {
      const checking = state.screen === 'checking';
      const ready = state.screen === 'ready';
      document.getElementById('checkingIndex').hidden = !checking;
      document.getElementById('explorer').hidden = !ready;
      document.getElementById('setupGuide').hidden = checking || ready;
      if (!ready) {
        window.clearTimeout(searchTimer);
        els.results.innerHTML = '';
        if (!checking) { els.query.value = ''; }
        const noFolder = state.screen === 'noFolder';
        const missing = state.screen === 'missing';
        document.getElementById('setupNoFolder').hidden = !noFolder;
        document.getElementById('setupWorkspace').hidden = noFolder;
        document.getElementById('setupMissing').hidden = !missing;
        document.getElementById('setupUnavailable').hidden = state.screen !== 'unavailable';
        document.getElementById('setupError').textContent = state.error || '';
        document.getElementById('setupInit').hidden = !missing;
        document.getElementById('setupStatus').hidden = state.screen !== 'unavailable';
        return;
      }
      updateSearchControls();
      document.getElementById('cancelSearch').hidden = !state.loading;
      els.searchButton.hidden = state.loading;
      els.statusText.textContent = state.statusLabel || 'Codegraph';
      els.statusText.title = els.statusText.textContent;
      els.workspaceText.textContent = state.workspaceName || 'Codegraph';
      els.workspaceText.title = state.workspacePath || '';
      if (!state.loading && state.query && els.query.value !== state.query) { els.query.value = state.query; }
      els.error.hidden = !state.error;
      els.error.textContent = state.error || '';
      els.commandRow.hidden = !state.commandPreview;
      els.commandPreview.textContent = state.commandPreview || '';
      els.commandPreview.title = state.commandPreview || '';
      updateSelection();
      document.getElementById('resultActions').hidden = !state.results.length;
      if (!state.results || state.results.length === 0) {
        els.results.innerHTML = state.loading
          ? '<div class="empty"><strong>Searching "' + escapeHtml(state.loadingQuery) + '"...</strong><span>Results will appear here with exact file locations.</span></div>'
          : emptyStateHtml();
        return;
      }
      els.results.innerHTML = state.results.map((item, index) => rowHtml(item, index)).join('');
    }
    function updateSelection() {
      const count = state.results.length;
      const selected = selectedItems().length;
      const label = count === 1 ? '1 result' : count.toLocaleString() + ' results';
      els.meta.textContent = state.loading ? 'Searching…' : (state.query ? label : 'Results') +
        (selected ? ' · ' + selected + ' selected' : '');
      els.selectAll.setAttribute('aria-pressed', String(count > 0 && selected === count));
      els.selectAll.title = count && selected === count ? 'Clear selection' : 'Select all visible results';
    }
    function updateSearchControls() {
      const mode = els.mode.value;
      const placeholders = {
        symbols: 'Search symbols...',
        text: 'Search text in indexed files...',
        files: 'Search file names or paths...',
        callers: 'Find callers for symbol...',
        callees: 'Find callees for symbol...',
        impact: 'Find impact for symbol...'
      };
      els.query.placeholder = placeholders[mode] || 'Search Codegraph...';
      els.kind.disabled = mode !== 'symbols';
      els.kind.title = mode === 'symbols' ? 'Filter symbol kind' : 'Kind filter only applies to Symbols';
      const scope = document.getElementById('searchScope');
      const summary = [els.mode.selectedOptions[0].text];
      if (mode === 'symbols' && els.kind.value) { summary.push(els.kind.value); }
      if (scope.value !== 'workspace') { summary.push(scope.selectedOptions[0].text); }
      if (document.getElementById('searchInclude').value || document.getElementById('searchExclude').value) { summary.push('File filters'); }
      document.getElementById('filterSummary').textContent = summary.join(' · ');
    }
    function rowHtml(item, index) {
      const key = resultKey(item);
      const location = item.file + (item.line ? ':' + item.line : '') + (item.column ? ':' + item.column : '');
      const sig = item.signature || item.detail || '';
      return '<div class="row"><input type="checkbox" data-check="' + index + '" aria-label="Select ' + escapeHtml(item.name || item.file || 'result') + '"' + (state.selected[key] ? ' checked' : '') + '><button type="button" class="open-result" data-index="' + index + '" title="' + escapeHtml(location) + '"><span class="title"><span class="kind">' + escapeHtml(item.kind || 'symbol') + '</span>' + escapeHtml(item.name || item.file) + '</span><span class="detail">' + escapeHtml(location) + '</span>' + (sig ? '<span class="sig">' + escapeHtml(sig) + '</span>' : '') + '</button></div>';
    }
    function emptyStateHtml() {
      if (state.error) {
        return '<div class="empty"><strong>Codegraph needs attention</strong><span>Refresh the index status or open the dashboard for the full workspace view.</span><div class="empty-actions"><button type="button" data-empty-action="refresh">Refresh status</button><button type="button" data-empty-action="dashboard">Open dashboard</button></div></div>';
      }
      if (state.query) { return '<div class="empty"><strong>No matches for “' + escapeHtml(state.query) + '”</strong><span>Try a shorter query or widen the scope in Search options.</span></div>'; }
      return '<div class="empty">Enter a symbol name to find its source location.</div>';
    }
    function toggleAll() {
      const results = state.results || [];
      const all = results.length > 0 && results.every((item) => state.selected[resultKey(item)]);
      state.selected = {};
      if (!all) { results.forEach((item) => { state.selected[resultKey(item)] = true; }); }
      els.results.querySelectorAll('[data-check]').forEach(check => { check.checked = !all; });
      updateSelection();
    }
    function selectedItems() {
      return (state.results || []).filter((item) => state.selected[resultKey(item)]);
    }
    function copy(kind) {
      const items = selectedItemsOrAll();
      if (!items.length) { return; }
      const text = kind === 'prompt' ? promptText(items) : items.map(locationLine).join('\\n');
      vscode.postMessage({ type: 'copy', text, label: kind === 'prompt' ? 'agent prompt' : items.length + ' Codegraph location' + (items.length === 1 ? '' : 's') });
    }
    function selectedItemsOrAll() {
      const selected = selectedItems();
      return selected.length ? selected : (state.results || []);
    }
    function promptText(items) {
      const question = els.query.value.trim() || '<write your question here>';
      return ['You are helping navigate a Codegraph-indexed codebase.', '', 'Question:', question, '', 'Codegraph command:', state.commandPreview || commandPreview(), '', 'Before answering, judge whether this question is structurally appropriate for the codebase context below. If it is too broad, ambiguous, or points at the wrong part of the structure, explain that briefly and rewrite it into a better Codegraph-oriented question. Then use the locations below as the first places to inspect.', '', 'Codegraph search context:', ...items.map((item, index) => String(index + 1) + '. ' + locationLine(item))].join('\\n');
    }
    function commandPreview() {
      const query = els.query.value.trim() || '<query>';
      const limit = Number(els.limit.value) || 20;
      const mode = els.mode.value;
      if (mode === 'symbols') {
        return ['codegraph', 'query', '--json', '--path', '<workspace>', '--limit', limit, els.kind.value ? '--kind ' + els.kind.value : '', query].filter(Boolean).join(' ');
      }
      if (mode === 'text') {
        return ['Codegraph indexed text search', '--workspace', '<workspace>', '--limit', limit, query].join(' ');
      }
      if (mode === 'files') {
        return ['codegraph', 'files', '--json', '--path', '<workspace>', '--format', 'flat', '--filter', query, '--limit', limit].join(' ');
      }
      if (mode === 'impact') {
        return ['codegraph', 'impact', '--json', '--path', '<workspace>', '--depth', 2, query].join(' ');
      }
      return ['codegraph', mode, '--json', '--path', '<workspace>', '--limit', limit, query].join(' ');
    }
    function locationLine(item) {
      return [absoluteLocation(item), [item.kind, item.name].filter(Boolean).join(' ')].filter(Boolean).join(' | ');
    }
    function absoluteLocation(item) {
      const file = String(item.file || '');
      const suffix = (item.line ? ':' + item.line : '') + (item.column ? ':' + item.column : '');
      if (!state.workspacePath || /^[a-zA-Z]:[\\\\/]/.test(file) || file.startsWith('/')) { return file + suffix; }
      const sep = state.workspacePath.includes('\\\\') ? '\\\\' : '/';
      return state.workspacePath.replace(/[\\\\/]+$/, '') + sep + file.replace(/^[\\\\/]+/, '') + suffix;
    }
    function resultKey(item) { return [item.file || '', item.line || '', item.column || '', item.kind || '', item.name || ''].join('|'); }
    function escapeHtml(value) { return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])); }
    vscode.postMessage({ type: 'ready' });
  `;
}

function normalizePositiveNumber(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback;
}

function commandPreviewFor(
  workspacePath: string,
  query: string,
  mode: SearchMode,
  kind: string | undefined,
  limit: number,
  depth: number,
): string {
  if (mode === "symbols") {
    return [
      "codegraph",
      "query",
      "--json",
      "--path",
      workspacePath,
      "--limit",
      String(limit),
      kind ? `--kind ${kind}` : "",
      query,
    ].filter(Boolean).join(" ");
  }

  if (mode === "text") {
    return ["Codegraph indexed text search", "--workspace", workspacePath, "--limit", String(limit), query].join(" ");
  }

  if (mode === "files") {
    return ["codegraph", "files", "--json", "--path", workspacePath, "--format", "flat", "--filter", query, "--limit", String(limit)].join(" ");
  }

  if (mode === "impact") {
    return ["codegraph", "impact", "--json", "--path", workspacePath, "--depth", String(depth), query].join(" ");
  }

  return ["codegraph", mode, "--json", "--path", workspacePath, "--limit", String(limit), query].join(" ");
}

function indexScreen(status: unknown): "ready" | "missing" {
  if (typeof status === "object" && status !== null && !Array.isArray(status)) {
    const info = status as Record<string, unknown>;
    if (info.initialized === false) { return "missing"; }
    if (typeof info.error === "string" && info.error) { throw new Error(info.error); }
    const hasCounts = [info.fileCount, info.nodeCount, info.edgeCount].some(Number.isFinite);
    if (info.initialized === true || (info.initialized === undefined && hasCounts)) { return "ready"; }
  }
  throw new Error("Codegraph status returned no recognizable index information.");
}

function summarizeStatus(status: unknown): string {
  if (typeof status !== "object" || status === null) {
    return "Codegraph active";
  }

  const record = status as Record<string, unknown>;
  return [
    typeof record.fileCount === "number" ? `${record.fileCount.toLocaleString()} files` : undefined,
    typeof record.nodeCount === "number" ? `${record.nodeCount.toLocaleString()} nodes` : undefined,
    typeof record.edgeCount === "number" ? `${record.edgeCount.toLocaleString()} edges` : undefined,
  ].filter(Boolean).join(" | ") || "Codegraph active";
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function escapeAttribute(value: string): string {
  return value.replace(/[&"]/g, (character) => character === "&" ? "&amp;" : "&quot;");
}

function getNonce(): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let value = "";
  for (let index = 0; index < 32; index += 1) {
    value += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return value;
}
