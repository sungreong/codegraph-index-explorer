import * as vscode from "vscode";
import {
  CodegraphFileResult,
  CodegraphRelatedResult,
  CodegraphSearchResult,
  CodegraphWorkspace,
  clearCodegraphCache,
  getCodegraphCallees,
  getCodegraphCallers,
  getCodegraphImpact,
  getCodegraphStatus,
  listCodegraphFiles,
  resolveResultUri,
  searchCodegraphIndex,
  CodegraphSearchMode,
} from "./codegraphCli";
import { getDashboardHtml } from "./dashboardHtml";
import type { GraphSeed } from "./codegraphGraphPanel";
import { SearchOptions } from "./searchOptions";
import { getSearchActiveFile } from "./searchContext";
import { readGraphSourcePreview } from "./graphSourcePreview";
import { getFilePage } from "./codegraphResults";

export interface DashboardSearchResults {
  query: string;
  workspacePath: string;
  results: CodegraphSearchResult[];
  commandPreview?: string;
}

interface DashboardState {
  active: boolean;
  workspaceName?: string;
  workspacePath?: string;
  status?: unknown;
  error?: string;
  activeFile?: string;
}

type DashboardMessage =
  | { type: "ready" }
  | { type: "search"; query?: string; kind?: string; mode?: CodegraphSearchMode; limit?: number; depth?: number; requestId?: number; scope?: SearchOptions["scope"]; include?: string; exclude?: string }
  | { type: "cancelSearch" }
  | { type: "previewSource"; file?: string; line?: number; key?: string; requestId?: number }
  | { type: "relationshipSummary"; symbol?: string; cacheKey?: string; limit?: number; depth?: number }
  | { type: "loadFiles"; filter?: string; pattern?: string; requestId?: number; page?: number; pageSize?: number }
  | { type: "releaseFiles" }
  | { type: "copyText"; text?: string; label?: string }
  | { type: "copySetupPrompt" }
  | { type: "openSetupGuide" }
  | { type: "syncBundledSkills" }
  | ({ type: "openGraph" } & GraphSeed)
  | { type: "openFile"; item?: CodegraphFileResult }
  | { type: "openRelated"; item?: CodegraphRelatedResult }
  | { type: "openResult"; item?: CodegraphSearchResult }
  | { type: "related"; mode?: "callers" | "callees" | "impact"; symbol?: string; requestId?: number };

export class CodegraphDashboardPanel {
  private static current: CodegraphDashboardPanel | undefined;
  private state: DashboardState = { active: false };
  private fileList?: { filter: string; pattern: string; files: CodegraphFileResult[] };
  private workspace: CodegraphWorkspace | undefined;
  private searchRequestId = 0;
  private filesRequestId = 0;
  private relatedRequestId = 0;
  private loadGeneration = 0;
  private suspended = false;
  private readonly disposables: vscode.Disposable[] = [];
  private searchController: AbortController | undefined;
  private filesController: AbortController | undefined;
  private relatedController: AbortController | undefined;
  private summaryController: AbortController | undefined;
  private activeFile: string | undefined;
  private previewGeneration = 0;

  static open(
    context: vscode.ExtensionContext,
    workspace: CodegraphWorkspace | undefined,
    onSearchResults?: (search: DashboardSearchResults) => void,
  ): CodegraphDashboardPanel {
    const activeFile = workspace ? getSearchActiveFile(workspace.folder.uri.fsPath) : undefined;
    if (CodegraphDashboardPanel.current) {
      CodegraphDashboardPanel.current.panel.reveal(vscode.ViewColumn.One);
      CodegraphDashboardPanel.current.activeFile = activeFile ?? CodegraphDashboardPanel.current.activeFile;
      CodegraphDashboardPanel.current.onSearchResults = onSearchResults;
      void CodegraphDashboardPanel.current.load(workspace);
      return CodegraphDashboardPanel.current;
    }

    const panel = vscode.window.createWebviewPanel(
      "codegraph.dashboard",
      "Codegraph",
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: false,
      },
    );
    CodegraphDashboardPanel.current = new CodegraphDashboardPanel(context, panel, onSearchResults);
    CodegraphDashboardPanel.current.activeFile = activeFile;
    void CodegraphDashboardPanel.current.load(workspace);
    return CodegraphDashboardPanel.current;
  }

  private constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly panel: vscode.WebviewPanel,
    private onSearchResults: ((search: DashboardSearchResults) => void) | undefined,
  ) {
    this.panel.webview.html = getDashboardHtml(getNonce());
    this.panel.onDidDispose(() => {
      this.suspend();
      this.state = { active: false };
      this.workspace = undefined;
      this.onSearchResults = undefined;
      CodegraphDashboardPanel.current = undefined;
      for (const disposable of this.disposables.splice(0)) {
        disposable.dispose();
      }
    }, null, this.disposables);
    this.panel.webview.onDidReceiveMessage((message: DashboardMessage) => {
      void this.handleMessage(message);
    }, null, this.disposables);
    this.panel.onDidChangeViewState(({ webviewPanel }) => {
      if (webviewPanel.visible) {
        if (this.suspended) {
          this.suspended = false;
          void this.load(this.workspace);
        }
      } else {
        this.suspend();
      }
    }, null, this.disposables);
    vscode.window.onDidChangeActiveTextEditor(() => {
      if (this.state.workspacePath) {
        const activeFile = getSearchActiveFile(this.state.workspacePath, this.activeFile);
        if (activeFile === this.activeFile) { return; }
        this.activeFile = activeFile;
        this.state.activeFile = this.activeFile;
        if (!this.suspended) { this.postState(); }
      }
    }, null, this.disposables);
  }

  private async load(workspace: CodegraphWorkspace | undefined): Promise<void> {
    const generation = ++this.loadGeneration;
    this.releaseFiles();
    this.workspace = workspace;
    if (!workspace) {
      this.state = {
        active: false,
        error: "No .codegraph directory found in this workspace.",
      };
      this.postState();
      return;
    }

    this.state = {
      active: true,
      workspaceName: workspace.folder.name,
      workspacePath: workspace.folder.uri.fsPath,
      activeFile: this.activeFile,
    };
    this.postState();

    try {
      const status = await getCodegraphStatus(workspace.folder.uri.fsPath);
      if (generation !== this.loadGeneration || this.suspended) {
        return;
      }
      this.state = {
        active: true,
        workspaceName: workspace.folder.name,
        workspacePath: workspace.folder.uri.fsPath,
        activeFile: this.activeFile,
        status,
      };
    } catch (error) {
      if (generation !== this.loadGeneration || this.suspended) {
        return;
      }
      this.releaseFiles();
      this.state = {
        ...this.state,
        active: false,
        error: getErrorMessage(error),
      };
    }

    this.postState();
  }

  private async handleMessage(message: DashboardMessage): Promise<void> {
    if (this.suspended) { return; }
    if (message.type === "cancelSearch") {
      this.searchController?.abort(); this.searchRequestId += 1; return;
    }
    if (message.type === "previewSource" && message.file && this.state.workspacePath) {
      const generation = ++this.previewGeneration;
      const lifecycle = this.loadGeneration;
      let text: string;
      try { text = await readGraphSourcePreview(this.state.workspacePath, message.file, message.line); }
      catch (error) { text = getErrorMessage(error); }
      if (generation === this.previewGeneration && lifecycle === this.loadGeneration && !this.suspended) {
        void this.panel.webview.postMessage({type:"sourcePreview", text, key:message.key, requestId:message.requestId});
      }
      return;
    }
    if (message.type === "ready") {
      this.postState();
      return;
    }

    if (message.type === "search") {
      await this.search(message);
      return;
    }

    if (message.type === "loadFiles") {
      await this.loadFiles(message);
      return;
    }

    if (message.type === "releaseFiles") {
      this.releaseFiles();
      return;
    }

    if (message.type === "copyText") {
      await this.copyText(message.text, message.label);
      return;
    }

    if (message.type === "copySetupPrompt") {
      await vscode.commands.executeCommand("codegraph.copySetupPrompt");
      return;
    }

    if (message.type === "openSetupGuide") {
      await vscode.commands.executeCommand("codegraph.openSetupGuide");
      return;
    }

    if (message.type === "syncBundledSkills") {
      await vscode.commands.executeCommand("codegraph.syncBundledSkills");
      return;
    }

    if (message.type === "relationshipSummary" && message.symbol) {
      await this.relationshipSummary(message.symbol, message.cacheKey, message.limit, message.depth);
      return;
    }

    if (message.type === "openGraph") {
      const { CodegraphGraphPanel } = await import("./codegraphGraphPanel");
      CodegraphGraphPanel.open(this.context, this.workspace, message);
      return;
    }

    if (message.type === "openFile" && message.item?.path) {
      await this.openFile(message.item.path);
      return;
    }

    if (message.type === "openResult" && message.item?.file) {
      await this.openResult(message.item);
      return;
    }

    if (message.type === "openRelated" && message.item?.file) {
      await this.openRelated(message.item);
      return;
    }

    if (message.type === "related" && message.mode && message.symbol) {
      await this.related(message.mode, message.symbol, message.requestId);
    }
  }

  private async search(message: Extract<DashboardMessage, { type: "search" }>): Promise<void> {
    const query = message.query?.trim();
    if (!query || !this.state.workspacePath) {
      return;
    }

    this.searchController?.abort();
    const controller = this.searchController = new AbortController();
    const generation = ++this.searchRequestId;
    const requestId = message.requestId ?? generation;
    this.panel.webview.postMessage({ type: "loading", target: "search", requestId, message: `Searching "${query}"...` });

    try {
      const limit = Math.min(100, normalizePositiveNumber(message.limit, vscode.workspace.getConfiguration("codegraph").get<number>("searchLimit") ?? 20));
      const depth = Math.min(5, normalizePositiveNumber(message.depth, 2));
      const mode = message.mode ?? "symbols";
      const results = await searchCodegraphIndex(this.state.workspacePath, query, mode, limit, message.kind, depth, {
        signal:controller.signal, activeFile:this.activeFile, scope:message.scope,
        include:message.include?.slice(0,512), exclude:message.exclude?.slice(0,512),
      });
      if (generation !== this.searchRequestId || controller.signal.aborted || this.suspended) {
        return;
      }

      this.onSearchResults?.({
        query,
        workspacePath: this.state.workspacePath,
        results,
        commandPreview: dashboardCommandPreview(this.state.workspacePath, query, mode, message.kind, limit, depth),
      });
      this.panel.webview.postMessage({ type: "searchResults", results, requestId, query, mode,
        notice: mode === "text" ? "Indexed files only · files over 1.5 MB are skipped" : mode === "files" ? "Indexed files only" : "Ranked from up to 200 indexed candidates · narrow the name if needed" });
    } catch (error) {
      if (generation !== this.searchRequestId || controller.signal.aborted || this.suspended) {
        return;
      }

      this.panel.webview.postMessage({
        type: "searchResults",
        results: [],
        requestId,
        error: getErrorMessage(error),
      });
    }
  }

  private releaseFiles(): void {
    this.filesController?.abort();
    this.filesController = undefined;
    this.filesRequestId++;
    this.fileList = undefined;
  }

  private async loadFiles(message: Extract<DashboardMessage, { type: "loadFiles" }>): Promise<void> {
    if (!this.state.active || !this.state.workspacePath) {
      return;
    }

    const filter = message.filter?.trim() ?? "";
    const pattern = message.pattern?.trim() ?? "";
    if (filter !== this.fileList?.filter || pattern !== this.fileList?.pattern) {
      this.releaseFiles();
    }
    const generation = ++this.filesRequestId;
    const requestId = message.requestId ?? generation;
    try {
      if (!this.fileList) {
        const controller = this.filesController = new AbortController();
        const files = await listCodegraphFiles(this.state.workspacePath, filter, pattern, controller.signal);
        if (generation !== this.filesRequestId || this.suspended) { return; }
        this.fileList = { filter, pattern, files };
      }
      const page = getFilePage(this.fileList.files, message.page, message.pageSize);
      this.panel.webview.postMessage({
        type: "filesResults", ...page, requestId,
      });
    } catch (error) {
      if (generation !== this.filesRequestId || this.suspended) {
        return;
      }

      this.panel.webview.postMessage({
        type: "filesResults",
        files: [],
        requestId,
        error: getErrorMessage(error),
      });
    }
  }

  private async openFile(filePath: string): Promise<void> {
    if (!this.state.workspacePath) {
      return;
    }

    const document = await vscode.workspace.openTextDocument(resolveResultUri(this.state.workspacePath, filePath));
    await showCodegraphDocument(document);
  }

  private async copyText(text: string | undefined, label: string | undefined): Promise<void> {
    const value = text?.trim();
    if (!value) {
      return;
    }

    await vscode.env.clipboard.writeText(value);
    vscode.window.showInformationMessage(label ? `Copied ${label}.` : "Copied Codegraph context.");
  }

  private async openResult(result: CodegraphSearchResult): Promise<void> {
    if (!this.state.workspacePath) {
      return;
    }

    const document = await vscode.workspace.openTextDocument(resolveResultUri(this.state.workspacePath, result.file));
    const editor = await showCodegraphDocument(document);
    const line = Math.max((result.line ?? 1) - 1, 0);
    const column = Math.max((result.column ?? 1) - 1, 0);
    const position = new vscode.Position(line, column);
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
  }

  private async openRelated(result: CodegraphRelatedResult): Promise<void> {
    if (!this.state.workspacePath) {
      return;
    }

    const document = await vscode.workspace.openTextDocument(resolveResultUri(this.state.workspacePath, result.file));
    const editor = await showCodegraphDocument(document);
    const line = Math.max((result.line ?? 1) - 1, 0);
    const position = new vscode.Position(line, 0);
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
  }

  private async related(mode: "callers" | "callees" | "impact", symbol: string, clientRequestId?: number): Promise<void> {
    if (!this.state.workspacePath) {
      return;
    }

    this.relatedController?.abort();
    const controller = this.relatedController = new AbortController();
    const generation = ++this.relatedRequestId;
    const requestId = clientRequestId ?? generation;
    this.panel.webview.postMessage({ type: "loading", target: "related", requestId, message: `Loading ${mode} for "${symbol}"...` });

    try {
      const limit = vscode.workspace.getConfiguration("codegraph").get<number>("searchLimit") ?? 20;
      const results = await searchCodegraphIndex(this.state.workspacePath, symbol, mode, limit, undefined, 2, {signal:controller.signal});
      if (generation !== this.relatedRequestId || controller.signal.aborted || this.suspended) {
        return;
      }

      this.panel.webview.postMessage({ type: "relatedResults", mode, symbol, results, requestId });
    } catch (error) {
      if (generation !== this.relatedRequestId || controller.signal.aborted || this.suspended) {
        return;
      }

      this.panel.webview.postMessage({
        type: "relatedResults",
        mode,
        symbol,
        results: [],
        requestId,
        error: getErrorMessage(error),
      });
    }
  }

  private async relationshipSummary(
    symbol: string,
    cacheKey: string | undefined,
    limitValue: number | undefined,
    depthValue: number | undefined,
  ): Promise<void> {
    const query = symbol.trim();
    if (!query || !this.state.workspacePath) {
      return;
    }
    this.summaryController?.abort();
    const controller = this.summaryController = new AbortController();

    const limit = normalizePositiveNumber(limitValue, 5);
    const depth = normalizePositiveNumber(depthValue, 2);
    const [callers, callees, impact] = await Promise.all([
      summarizeRelated(() => searchCodegraphIndex(this.state.workspacePath ?? "", query, "callers", limit, undefined, depth, {signal:controller.signal}), limit),
      summarizeRelated(() => searchCodegraphIndex(this.state.workspacePath ?? "", query, "callees", limit, undefined, depth, {signal:controller.signal}), limit),
      summarizeRelated(() => searchCodegraphIndex(this.state.workspacePath ?? "", query, "impact", limit, undefined, depth, {signal:controller.signal}), limit),
    ]);
    if (controller.signal.aborted || this.suspended) { return; }

    this.panel.webview.postMessage({
      type: "relationshipSummary",
      symbol: query,
      cacheKey: cacheKey?.trim() || query,
      callers,
      callees,
      impact,
    });
  }

  private postState(): void {
    this.panel.webview.postMessage({ type: "state", ...this.state, workspaceGeneration: this.loadGeneration });
  }

  private suspend(): void {
    if (this.suspended) {
      return;
    }
    this.suspended = true;
    this.searchController?.abort(); this.releaseFiles(); this.relatedController?.abort(); this.summaryController?.abort();
    this.previewGeneration += 1;
    this.loadGeneration += 1;
    this.searchRequestId += 1;
    this.relatedRequestId += 1;
    clearCodegraphCache();
    this.state = {
      active: false,
      workspaceName: this.state.workspaceName,
      workspacePath: this.state.workspacePath,
    };
  }
}

function normalizePositiveNumber(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : fallback;
}

function dashboardCommandPreview(
  workspacePath: string,
  query: string,
  mode: CodegraphSearchMode,
  kind: string | undefined,
  limit: number,
  depth: number,
): string {
  if (mode === "symbols") {
    return ["codegraph", "query", "--json", "--path", workspacePath, "--limit", String(limit), kind ? `--kind ${kind}` : "", query].filter(Boolean).join(" ");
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

function getNonce(): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let value = "";
  for (let index = 0; index < 32; index += 1) {
    value += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return value;
}

async function showCodegraphDocument(document: vscode.TextDocument): Promise<vscode.TextEditor> {
  return vscode.window.showTextDocument(document, {
    preview: false,
    viewColumn: vscode.ViewColumn.Beside,
  });
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

async function summarizeRelated(
  load: () => Promise<CodegraphRelatedResult[]>,
  limit: number,
): Promise<{ count: number; hasMore: boolean; items: CodegraphRelatedResult[]; error?: string }> {
  try {
    const items = await load();
    const previewCount = Math.min(items.length, limit);
    return {
      count: previewCount,
      hasMore: items.length >= limit,
      items: items.slice(0, previewCount),
    };
  } catch (error) {
    return {
      count: 0,
      hasMore: false,
      items: [],
      error: getErrorMessage(error),
    };
  }
}
