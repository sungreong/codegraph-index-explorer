import * as path from "node:path";
import * as vscode from "vscode";

export function getSearchActiveFile(workspacePath: string, previous?: string): string | undefined {
  const document = vscode.window.activeTextEditor?.document;
  if (!document) { return previous; }
  if (document.uri.scheme !== "file") { return undefined; }
  const relative = path.relative(workspacePath, document.uri.fsPath);
  return relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) ? undefined : document.uri.fsPath;
}
