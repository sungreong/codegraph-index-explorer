import * as path from "path";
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
  listCodegraphFiles,
  resolveResultUri,
  searchCodegraphIndex,
  CodegraphSearchMode,
} from "./codegraphCli";
import { getGraphHtml } from "./graphHtml";
import { readGraphSourcePreview } from "./graphSourcePreview";

interface GraphState {
  workspaceName?: string;
  workspacePath?: string;
  codegraphPath?: string;
  indexUpdatedAt?: number;
  initialGraph?: GraphSeed;
  currentFile?: { path: string; symbol?: string };
}

interface CachedPayload {
  value: unknown[];
  createdAt: number;
}

const GRAPH_CACHE_TTL_MS = 30_000;
const MAX_GRAPH_CACHE_ENTRIES = 12;

export interface GraphSeed {
  source?: "files" | "search";
  seedKey?: string;
  query?: string;
  pattern?: string;
  kind?: string;
  mode?: CodegraphSearchMode;
  limit?: number;
  depth?: number;
}

type GraphMessage =
  | { type: "ready" }
  | { type: "pauseExploration" }
  | { type: "previewSource"; file?: string; line?: number; nodeId?: string; requestId?: number }
  | { type: "loadFiles"; filter?: string; pattern?: string; force?: boolean }
  | { type: "search"; query?: string; kind?: string; mode?: CodegraphSearchMode; limit?: number; depth?: number; force?: boolean }
  | { type: "expandNode"; query?: string; mode?: "callers" | "callees" | "impact"; sourceId?: string; graphRequestId?: number; limit?: number; depth?: number }
  | { type: "saveGraphPng"; dataUrl?: string; fileName?: string }
  | { type: "saveGraphJson"; data?: unknown; fileName?: string }
  | { type: "openFile"; item?: CodegraphFileResult }
  | { type: "openResult"; item?: CodegraphSearchResult | CodegraphRelatedResult };

export class CodegraphGraphPanel {
  private static current: CodegraphGraphPanel | undefined;
  private state: GraphState = {};
  private readonly cache = new Map<string, CachedPayload>();
  private readonly disposables: vscode.Disposable[] = [];
  private readonly indexWatcherDisposables: vscode.Disposable[] = [];
  private indexWatcher: vscode.FileSystemWatcher | undefined;
  private indexChangeTimer: ReturnType<typeof setTimeout> | undefined;
  private watchedCodegraphPath = "";
  private graphRequestId = 0;
  private loadGeneration = 0;
  private workspace: CodegraphWorkspace | undefined;
  private suspended = false;
  private previewRequestId = 0;
  private currentFile: GraphState["currentFile"];
  private searchController: AbortController | undefined;
  private readonly expansionControllers = new Set<AbortController>();

  static open(context: vscode.ExtensionContext, workspace: CodegraphWorkspace | undefined, initialGraph?: GraphSeed): CodegraphGraphPanel {
    const editor = vscode.window.activeTextEditor;
    const currentFile = editor && workspace && editor.document.uri.scheme === "file"
      ? getCurrentFileContext(editor, workspace) : undefined;
    if (CodegraphGraphPanel.current) {
      CodegraphGraphPanel.current.panel.reveal(vscode.ViewColumn.One);
      const current = CodegraphGraphPanel.current;
      current.currentFile = editor || workspace?.folder.uri.fsPath !== current.state.workspacePath ? currentFile : current.currentFile;
      void CodegraphGraphPanel.current.load(workspace, initialGraph);
      return CodegraphGraphPanel.current;
    }

    const panel = vscode.window.createWebviewPanel(
      "codegraph.graph",
      "Codegraph Graph Explorer",
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: false,
        localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, "resources")],
      },
    );
    CodegraphGraphPanel.current = new CodegraphGraphPanel(context, panel);
    CodegraphGraphPanel.current.currentFile = currentFile;
    void CodegraphGraphPanel.current.load(workspace, initialGraph);
    return CodegraphGraphPanel.current;
  }

  private constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly panel: vscode.WebviewPanel,
  ) {
    this.panel.onDidDispose(() => {
      this.cancelGraphSearch();
      this.suspended = true;
      this.loadGeneration += 1;
      this.graphRequestId += 1;
      this.previewRequestId += 1;
      this.disposeIndexWatcher();
      this.cache.clear();
      clearCodegraphCache();
      this.state = {};
      this.workspace = undefined;
      CodegraphGraphPanel.current = undefined;
      for (const disposable of this.disposables.splice(0)) {
        disposable.dispose();
      }
    }, null, this.disposables);
    this.panel.webview.onDidReceiveMessage((message: GraphMessage) => {
      void this.handleMessage(message);
    }, null, this.disposables);
    this.panel.onDidChangeViewState(({ webviewPanel }) => {
      if (webviewPanel.visible) {
        if (this.suspended) {
          this.suspended = false;
          void this.load(this.workspace, this.state.initialGraph);
        }
      } else {
        this.suspend();
      }
    }, null, this.disposables);
    vscode.window.onDidChangeActiveTextEditor((editor) => {
      if (!editor || !this.workspace || editor.document.uri.scheme !== "file") { return; }
      this.currentFile = getCurrentFileContext(editor, this.workspace);
      this.state.currentFile = this.currentFile;
      if (!this.suspended) { this.postState(); }
    }, null, this.disposables);
    const visNetworkUri = this.panel.webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, "resources", "vis-network.min.js"),
    );
    this.panel.webview.html = getGraphHtml(getNonce(), visNetworkUri.toString());
  }

  private async load(workspace: CodegraphWorkspace | undefined, initialGraph?: GraphSeed): Promise<void> {
    const generation = ++this.loadGeneration;
    if (this.state.workspacePath !== workspace?.folder.uri.fsPath) {
      this.cancelGraphSearch();
      this.graphRequestId++;
      this.previewRequestId++;
      this.disposeIndexWatcher();
      this.cache.clear();
      this.state = {};
    }
    this.workspace = workspace;
    if (!workspace) {
      this.state = {};
      this.postState();
      this.panel.webview.postMessage({ type: "error", message: "No .codegraph directory found in this workspace." });
      return;
    }

    const workspacePath = workspace.folder.uri.fsPath;
    const indexUpdatedAt = await getCodegraphIndexUpdatedAt(workspace.codegraphPath);
    if (generation !== this.loadGeneration || this.suspended) {
      return;
    }
    this.state = {
      workspaceName: workspace.folder.name,
      workspacePath,
      codegraphPath: workspace.codegraphPath.fsPath,
      indexUpdatedAt,
      initialGraph: normalizeGraphSeed(initialGraph),
      currentFile: this.currentFile,
    };
    this.watchCodegraphIndex(workspace);
    this.postState();
  }

  private async handleMessage(message: GraphMessage): Promise<void> {
    if (this.suspended || !this.panel.visible) { return; }
    if (message.type === "pauseExploration") {
      this.cancelGraphSearch();
      this.graphRequestId += 1;
      this.previewRequestId += 1;
      this.cache.clear();
      clearCodegraphCache();
      return;
    }
    if (message.type === "ready") {
      this.postState();
      return;
    }

    if (message.type === "previewSource" && message.file && this.state.workspacePath) {
      const generation = this.loadGeneration;
      const request = ++this.previewRequestId;
      let text: string;
      try { text = await readGraphSourcePreview(this.state.workspacePath, message.file, message.line); }
      catch (error) { text = getErrorMessage(error); }
      if (request === this.previewRequestId && generation === this.loadGeneration && !this.suspended) {
        void this.panel.webview.postMessage({ type: "sourcePreview", text, nodeId: message.nodeId, requestId: message.requestId });
      }
      return;
    }

    if (message.type === "loadFiles") {
      await this.loadFiles(message.filter, message.pattern, message.force);
      return;
    }

    if (message.type === "search") {
      await this.search(message);
      return;
    }

    if (message.type === "expandNode") {
      await this.expandNode(message);
      return;
    }

    if (message.type === "saveGraphPng") {
      await this.saveGraphPng(message);
      return;
    }

    if (message.type === "saveGraphJson") {
      await this.saveGraphJson(message);
      return;
    }

    if (message.type === "openFile" && message.item?.path) {
      await this.openFile(message.item.path);
      return;
    }

    if (message.type === "openResult" && message.item?.file) {
      await this.openResult(message.item);
    }
  }

  private async loadFiles(filter?: string, pattern?: string, force?: boolean): Promise<void> {
    if (!this.state.workspacePath) {
      return;
    }

    this.cancelGraphSearch();
    const controller = this.searchController = new AbortController();
    const requestId = ++this.graphRequestId;

    try {
      const cacheKey = graphCacheKey("files", this.state.workspacePath, filter?.trim() ?? "", pattern?.trim() ?? "");
      if (force) {
        clearCodegraphCache();
        this.cache.delete(cacheKey);
      }
      const cached = this.getCachedPayload(cacheKey);
      if (cached && !force) {
        this.panel.webview.postMessage({ type: "filesResults", files: cached, cached: true, requestId });
        return;
      }

      this.panel.webview.postMessage({ type: "loading", requestId, message: force ? "Refreshing indexed files..." : "Loading indexed files..." });
      const files = await listCodegraphFiles(this.state.workspacePath, filter?.trim(), pattern?.trim(), controller.signal);
      if (requestId !== this.graphRequestId) {
        return;
      }

      this.setCachedPayload(cacheKey, files);
      if (force) {
        await this.refreshIndexMetadata();
        if (requestId !== this.graphRequestId) { return; }
      }
      this.panel.webview.postMessage({ type: "filesResults", files, requestId });
    } catch (error) {
      if (requestId !== this.graphRequestId) {
        return;
      }

      this.panel.webview.postMessage({ type: "error", requestId, message: getErrorMessage(error) });
    }
  }

  private async search(message: Extract<GraphMessage, { type: "search" }>): Promise<void> {
    const query = message.query?.trim();
    if (!query || !this.state.workspacePath) {
      return;
    }

    this.cancelGraphSearch();
    const controller = this.searchController = new AbortController();
    const requestId = ++this.graphRequestId;

    try {
      const limit = Math.min(200, normalizePositiveNumber(message.limit, vscode.workspace.getConfiguration("codegraph").get<number>("searchLimit") ?? 20));
      const depth = Math.min(2, normalizePositiveNumber(message.depth, 1));
      const mode = message.mode ?? "symbols";
      const cacheKey = graphCacheKey("search", this.state.workspacePath, query, message.kind?.trim() ?? "", mode, String(limit), String(depth));
      if (message.force) {
        clearCodegraphCache();
        this.cache.delete(cacheKey);
      }
      const cached = this.getCachedPayload(cacheKey);
      if (cached && !message.force) {
        this.panel.webview.postMessage({ type: "graphResults", results: cached, cached: true, requestId });
        return;
      }

      this.panel.webview.postMessage({ type: "loading", requestId, message: `${message.force ? "Refreshing" : "Loading"} ${mode} graph for "${query}"...` });
      const results = await searchCodegraphIndex(this.state.workspacePath, query, mode, limit, message.kind, depth, {signal:controller.signal});
      if (requestId !== this.graphRequestId) {
        return;
      }

      this.setCachedPayload(cacheKey, results);
      if (message.force) {
        await this.refreshIndexMetadata();
        if (requestId !== this.graphRequestId) { return; }
      }
      this.panel.webview.postMessage({ type: "graphResults", results, requestId });
    } catch (error) {
      if (requestId !== this.graphRequestId) {
        return;
      }

      this.panel.webview.postMessage({ type: "error", requestId, message: getErrorMessage(error) });
    }
  }

  private async expandNode(message: Extract<GraphMessage, { type: "expandNode" }>): Promise<void> {
    const query = message.query?.trim();
    if (!query || !this.state.workspacePath) {
      return;
    }

    const generation = this.loadGeneration;
    const requestId = this.graphRequestId;
    const controller = new AbortController();
    this.expansionControllers.add(controller);
    try {
      const limit = Math.min(20, normalizePositiveNumber(message.limit, 12));
      const depth = Math.min(2, normalizePositiveNumber(message.depth, 1));
      const mode = message.mode ?? "callees";
      const graphRequestId = message.graphRequestId;
      const results = await searchCodegraphIndex(this.state.workspacePath, query, mode, limit, undefined, depth, {signal:controller.signal});
      if (generation !== this.loadGeneration || requestId !== this.graphRequestId || this.suspended) { return; }
      this.panel.webview.postMessage({ type: "expandedNode", query, mode, sourceId: message.sourceId, graphRequestId, results });
    } catch (error) {
      if (generation !== this.loadGeneration || requestId !== this.graphRequestId || this.suspended) { return; }
      this.panel.webview.postMessage({ type: "expandedNode", query, mode: message.mode, sourceId: message.sourceId, graphRequestId: message.graphRequestId, results: [], error: getErrorMessage(error) });
    } finally { this.expansionControllers.delete(controller); }
  }

  private async openFile(filePath: string): Promise<void> {
    if (!this.state.workspacePath) {
      return;
    }

    const document = await vscode.workspace.openTextDocument(resolveResultUri(this.state.workspacePath, filePath));
    await showCodegraphDocument(document);
  }

  private async openResult(result: CodegraphSearchResult | CodegraphRelatedResult): Promise<void> {
    if (!this.state.workspacePath) {
      return;
    }

    const document = await vscode.workspace.openTextDocument(resolveResultUri(this.state.workspacePath, result.file));
    const editor = await showCodegraphDocument(document);
    const line = Math.max((result.line ?? 1) - 1, 0);
    const column = Math.max(("column" in result ? result.column ?? 1 : 1) - 1, 0);
    const position = new vscode.Position(line, column);
    editor.selection = new vscode.Selection(position, position);
    editor.revealRange(new vscode.Range(position, position), vscode.TextEditorRevealType.InCenter);
  }

  private async saveGraphPng(message: Extract<GraphMessage, { type: "saveGraphPng" }>): Promise<void> {
    const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(message.dataUrl ?? "");
    if (!match) {
      this.panel.webview.postMessage({ type: "exportResult", error: "Graph export failed: invalid PNG data." });
      return;
    }

    const fileName = toSafePngFileName(message.fileName);
    const target = await vscode.window.showSaveDialog({
      defaultUri: this.state.workspacePath ? vscode.Uri.file(path.join(this.state.workspacePath, fileName)) : undefined,
      filters: { "PNG image": ["png"] },
      saveLabel: "Export PNG",
      title: "Export Codegraph graph as PNG",
    });
    if (!target) {
      this.panel.webview.postMessage({ type: "exportResult", canceled: true });
      return;
    }

    try {
      await vscode.workspace.fs.writeFile(target, Buffer.from(match[1], "base64"));
      this.panel.webview.postMessage({ type: "exportResult", format: "png", path: target.fsPath });
      await vscode.window.showInformationMessage(`Exported Codegraph graph to ${target.fsPath}`);
    } catch (error) {
      this.panel.webview.postMessage({ type: "exportResult", error: getErrorMessage(error) });
    }
  }

  private async saveGraphJson(message: Extract<GraphMessage, { type: "saveGraphJson" }>): Promise<void> {
    if (!message.data || typeof message.data !== "object") {
      this.panel.webview.postMessage({ type: "exportResult", error: "Graph export failed: invalid JSON data." });
      return;
    }

    const fileName = toSafeFileName(message.fileName, "codegraph-graph.json", ".json");
    const target = await vscode.window.showSaveDialog({
      defaultUri: this.state.workspacePath ? vscode.Uri.file(path.join(this.state.workspacePath, fileName)) : undefined,
      filters: { "JSON": ["json"] },
      saveLabel: "Export JSON",
      title: "Export Codegraph graph data as JSON",
    });
    if (!target) {
      this.panel.webview.postMessage({ type: "exportResult", canceled: true });
      return;
    }

    try {
      const content = JSON.stringify(message.data, null, 2);
      await vscode.workspace.fs.writeFile(target, Buffer.from(content, "utf8"));
      this.panel.webview.postMessage({ type: "exportResult", format: "json", path: target.fsPath });
      await vscode.window.showInformationMessage(`Exported Codegraph graph data to ${target.fsPath}`);
    } catch (error) {
      this.panel.webview.postMessage({ type: "exportResult", error: getErrorMessage(error) });
    }
  }

  private postState(): void {
    this.panel.webview.postMessage({ type: "state", ...this.state });
  }

  private async refreshIndexMetadata(): Promise<boolean> {
    const generation = this.loadGeneration;
    if (!this.state.codegraphPath || this.suspended) { return false; }
    const updatedAt = await getCodegraphIndexUpdatedAt(vscode.Uri.file(this.state.codegraphPath));
    if (generation !== this.loadGeneration || this.suspended) { return false; }
    this.state.indexUpdatedAt = updatedAt;
    this.postState();
    return true;
  }

  private watchCodegraphIndex(workspace: CodegraphWorkspace): void {
    if (this.watchedCodegraphPath === workspace.codegraphPath.fsPath && this.indexWatcher) {
      return;
    }

    this.disposeIndexWatcher();
    this.watchedCodegraphPath = workspace.codegraphPath.fsPath;
    const pattern = new vscode.RelativePattern(workspace.folder, ".codegraph/**");
    this.indexWatcher = vscode.workspace.createFileSystemWatcher(pattern, false, false, false);
    this.indexWatcherDisposables.push(
      this.indexWatcher.onDidChange(() => this.scheduleIndexChanged()),
      this.indexWatcher.onDidCreate(() => this.scheduleIndexChanged()),
      this.indexWatcher.onDidDelete(() => this.scheduleIndexChanged()),
    );
  }

  private scheduleIndexChanged(): void {
    if (this.indexChangeTimer) {
      clearTimeout(this.indexChangeTimer);
    }
    this.indexChangeTimer = setTimeout(() => {
      this.indexChangeTimer = undefined;
      void this.handleIndexChanged();
    }, 250);
  }

  private async handleIndexChanged(): Promise<void> {
    clearCodegraphCache();
    this.cache.clear();
    if (!await this.refreshIndexMetadata()) { return; }
    this.panel.webview.postMessage({ type: "indexChanged", indexUpdatedAt: this.state.indexUpdatedAt });
  }

  private disposeIndexWatcher(): void {
    if (this.indexChangeTimer) {
      clearTimeout(this.indexChangeTimer);
      this.indexChangeTimer = undefined;
    }
    this.indexWatcher?.dispose();
    this.indexWatcher = undefined;
    for (const disposable of this.indexWatcherDisposables.splice(0)) {
      disposable.dispose();
    }
    this.watchedCodegraphPath = "";
  }

  private getCachedPayload(key: string): unknown[] | undefined {
    this.pruneCache();
    const cached = this.cache.get(key);
    if (!cached) {
      return undefined;
    }
    this.cache.delete(key);
    this.cache.set(key, cached);
    return cached.value;
  }

  private setCachedPayload(key: string, value: unknown[]): void {
    this.pruneCache();
    this.cache.delete(key);
    this.cache.set(key, { value, createdAt: Date.now() });
    while (this.cache.size > MAX_GRAPH_CACHE_ENTRIES) {
      const oldestKey = this.cache.keys().next().value as string | undefined;
      if (!oldestKey) {
        break;
      }
      this.cache.delete(oldestKey);
    }
  }

  private pruneCache(): void {
    const cutoff = Date.now() - GRAPH_CACHE_TTL_MS;
    for (const [key, cached] of this.cache) {
      if (cached.createdAt <= cutoff) {
        this.cache.delete(key);
      }
    }
  }

  private suspend(): void {
    if (this.suspended) {
      return;
    }
    this.suspended = true;
    this.cancelGraphSearch();
    this.loadGeneration += 1;
    this.graphRequestId += 1;
    this.previewRequestId += 1;
    this.cache.clear();
    clearCodegraphCache();
    this.disposeIndexWatcher();
  }

  private cancelGraphSearch(): void {
    this.searchController?.abort();
    for (const controller of this.expansionControllers) { controller.abort(); }
    this.expansionControllers.clear();
  }

}

function getCurrentFileContext(editor: vscode.TextEditor, workspace: CodegraphWorkspace): GraphState["currentFile"] {
  const relative = path.relative(workspace.folder.uri.fsPath, editor.document.uri.fsPath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) { return undefined; }
  const range = editor.document.getWordRangeAtPosition(editor.selection.active);
  return { path: relative.replace(/\\/g, "/"), symbol: range ? editor.document.getText(range).slice(0, 200) : undefined };
}

function graphCacheKey(...parts: string[]): string {
  return parts.map((part) => part.replace(/\|/g, "%7C")).join("|");
}

function normalizePositiveNumber(value: number | undefined, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : fallback;
}

function normalizeGraphSeed(seed: GraphSeed | undefined): GraphSeed | undefined {
  if (!seed) {
    return undefined;
  }
  const query = seed.query?.trim();
  return {
    source: seed.source === "search" ? "search" : "files",
    seedKey: seed.seedKey?.trim(),
    query,
    pattern: seed.pattern?.trim(),
    kind: seed.kind?.trim(),
    mode: seed.mode,
    limit: normalizePositiveNumber(seed.limit, 20),
    depth: normalizePositiveNumber(seed.depth, 2),
  };
}

function getNonce(): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let value = "";
  for (let index = 0; index < 32; index += 1) {
    value += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return value;
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}

async function getCodegraphIndexUpdatedAt(codegraphPath: vscode.Uri): Promise<number | undefined> {
  const candidates = [
    codegraphPath,
    vscode.Uri.joinPath(codegraphPath, "codegraph.db"),
    vscode.Uri.joinPath(codegraphPath, "index.db"),
    vscode.Uri.joinPath(codegraphPath, "graph.db"),
  ];
  const times = await Promise.all(candidates.map(async (uri) => {
    try {
      const stat = await vscode.workspace.fs.stat(uri);
      return stat.mtime;
    } catch {
      return 0;
    }
  }));
  const latest = Math.max(...times);
  return latest > 0 ? latest : undefined;
}

async function showCodegraphDocument(document: vscode.TextDocument): Promise<vscode.TextEditor> {
  return vscode.window.showTextDocument(document, {
    preview: false,
    viewColumn: vscode.ViewColumn.Beside,
  });
}

function toSafePngFileName(value: string | undefined): string {
  return toSafeFileName(value, "codegraph-graph.png", ".png");
}

function toSafeFileName(value: string | undefined, fallback: string, extension: string): string {
  const base = (value?.trim() || fallback).replace(/[<>:"/\\|?*\x00-\x1F]/g, "-").replace(/\s+/g, "-");
  return base.toLowerCase().endsWith(extension) ? base : `${base}${extension}`;
}
