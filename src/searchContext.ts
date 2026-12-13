import * as path from "node:path";
import * as vscode from "vscode";

export function getSearchActiveFile(workspacePath: string, previous?: string): string | undefined {
  const document = vscode.window.activeTextEditor?.document;
  if (document && document.uri.scheme !== "file") { return undefined; }
  const file = document?.uri.fsPath ?? previous;
  if (!file) { return undefined; }
  const relative = path.relative(workspacePath, file);
  return relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative) ? undefined : file;
}
