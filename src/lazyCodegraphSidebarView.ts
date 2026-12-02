import * as vscode from "vscode";
import type { CodegraphSearchResult } from "./codegraphCli";
import type { CodegraphSidebarView } from "./codegraphSidebarView";

export class LazyCodegraphSidebarView implements vscode.WebviewViewProvider {
  private delegate: CodegraphSidebarView | undefined;
  private delegatePromise: Promise<CodegraphSidebarView> | undefined;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly onOpenDashboard: () => void,
    private readonly onOpenGraph: () => void,
  ) {}

  async resolveWebviewView(webviewView: vscode.WebviewView): Promise<void> {
    const delegate = await this.getDelegate();
    delegate.resolveWebviewView(webviewView);
  }

  async refresh(refreshCaches = false): Promise<void> {
    const delegate = await this.getDelegate();
    await delegate.refresh(refreshCaches);
  }

  refreshIfLoaded(refreshCaches = false): void {
    if (this.delegate) {
      void this.delegate.refresh(refreshCaches);
    }
  }

  setSearchResults(
    query: string,
    workspacePath: string,
    results: CodegraphSearchResult[],
    commandPreview?: string,
  ): void {
    this.delegate?.setSearchResults(query, workspacePath, results, commandPreview);
  }

  private getDelegate(): Promise<CodegraphSidebarView> {
    this.delegatePromise ??= import("./codegraphSidebarView").then(({ CodegraphSidebarView }) => {
      const delegate = new CodegraphSidebarView(this.context, this.onOpenDashboard, this.onOpenGraph);
      this.delegate = delegate;
      return delegate;
    });

    return this.delegatePromise;
  }
}
