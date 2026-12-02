import * as vscode from "vscode";
import { searchCodegraphIndex, resolveResultUri, CodegraphSearchMode, CodegraphSearchResult } from "./codegraphCli";
import { readGraphSourcePreview } from "./graphSourcePreview";

interface SearchPick extends vscode.QuickPickItem { result: CodegraphSearchResult }

export async function showQuickCodeSearch(workspacePath: string): Promise<void> {
  const picker = vscode.window.createQuickPick<SearchPick>();
  const activeFile = vscode.window.activeTextEditor?.document.uri.fsPath;
  let mode: CodegraphSearchMode = "symbols";
  let controller: AbortController | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let generation = 0;
  let previewGeneration = 0;
  let previewKey = "";
  let disposed = false;
  const disposables: vscode.Disposable[] = [];
  picker.title = "Codegraph · Symbols";
  picker.placeholder = "Type to search · # text in files · / file names";
  picker.matchOnDescription = false;
  picker.matchOnDetail = false;
  const modes: CodegraphSearchMode[] = ["symbols", "files", "text"];
  picker.buttons = [
    { iconPath: new vscode.ThemeIcon("symbol-method"), tooltip: "Search symbols" },
    { iconPath: new vscode.ThemeIcon("file"), tooltip: "Search file names" },
    { iconPath: new vscode.ThemeIcon("search"), tooltip: "Search text in indexed files" },
  ];
  const search = () => {
    if (timer) { clearTimeout(timer); }
    controller?.abort();
    const request = ++generation;
    previewGeneration++;
    previewKey = "";
    picker.items = [];
    const value = picker.value.trim();
    const effectiveMode = value.startsWith("#") ? "text" : value.startsWith("/") ? "files" : mode;
    const query = /^[#/]/.test(value) ? value.slice(1).trim() : value;
    picker.title = `Codegraph · ${effectiveMode === "text" ? "Text" : effectiveMode === "files" ? "Files" : "Symbols"}`;
    if (!query) { picker.busy = false; return; }
    controller = new AbortController();
    const signal = controller.signal;
    picker.busy = true;
    timer = setTimeout(async () => {
      try {
        const limit = vscode.workspace.getConfiguration("codegraph").get<number>("searchLimit") ?? 20;
        const results = await searchCodegraphIndex(workspacePath, query, effectiveMode, limit, undefined, 2, {signal, activeFile});
        if (disposed || request !== generation) { return; }
        picker.items = results.map(result => ({
          label: result.name, description: `${result.kind || effectiveMode} · ${result.file}${result.line ? ":" + result.line : ""}`,
          detail: result.signature || result.detail, result, alwaysShow: true,
        }));
        picker.title += ` · ${results.length} results${results.length >= limit ? " (limit reached)" : ""}`;
        if (!results.length) { picker.title += " · Try #text or /files, or use a shorter name"; }
      } catch (error) {
        if (!disposed && request === generation && !signal.aborted) {
          picker.title = `Codegraph · ${error instanceof Error ? error.message : "Search failed"}`;
        }
      } finally {
        if (!disposed && request === generation) { picker.busy = false; }
      }
    }, 250);
  };
  disposables.push(picker.onDidChangeValue(search));
  disposables.push(picker.onDidTriggerButton(button => {
    mode = modes[picker.buttons.indexOf(button)] || "symbols";
    if (/^[#/]/.test(picker.value)) { picker.value = picker.value.slice(1); }
    search();
  }));
  disposables.push(picker.onDidChangeActive(async items => {
    const item = items[0];
    if (!item) { return; }
    const key = `${item.result.file}:${item.result.line}`;
    if (key === previewKey) { return; }
    previewKey = key;
    const request = ++previewGeneration;
    try {
      const snippet = await readGraphSourcePreview(workspacePath, item.result.file, item.result.line);
      if (disposed || request !== previewGeneration || !picker.items.includes(item)) { return; }
      item.detail = snippet.split("\n").slice(0, 5).join("  ⏎  ").slice(0, 500);
      const list = picker.items;
      picker.items = list;
      picker.activeItems = [item];
    } catch { /* Location and Open remain available when a preview cannot be read. */ }
  }));
  disposables.push(picker.onDidAccept(async () => {
    const result = picker.selectedItems[0]?.result;
    if (!result) { return; }
    picker.hide();
    try {
      const document = await vscode.workspace.openTextDocument(resolveResultUri(workspacePath, result.file));
      const line = Math.max(0, Math.min(document.lineCount - 1, (result.line || 1) - 1));
      const position = new vscode.Position(line, Math.max(0, (result.column || 1) - 1));
      await vscode.window.showTextDocument(document, {preview:false, selection:new vscode.Range(position,position)});
    } catch (error) { void vscode.window.showErrorMessage(`Cannot open result: ${error instanceof Error ? error.message : "File unavailable"}`); }
  }));
  await new Promise<void>(resolve => {
    disposables.push(picker.onDidHide(() => {
      disposed = true; generation++; previewGeneration++; controller?.abort();
      if (timer) { clearTimeout(timer); }
      for (const disposable of disposables.splice(0)) { disposable.dispose(); }
      picker.dispose(); resolve();
    }));
    picker.show();
  });
}
