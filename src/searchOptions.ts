import * as path from "node:path";
import type { CodegraphSearchResult } from "./codegraphResults";

export interface SearchOptions {
  signal?: AbortSignal;
  scope?: "workspace" | "folder" | "file";
  activeFile?: string;
  include?: string;
  exclude?: string;
}

export function checkSearchCancelled(signal?: AbortSignal): void {
  if (signal?.aborted) { throw new Error("Search cancelled"); }
}

function normalize(value: string): string { return value.replace(/\\/g, "/").replace(/^\.\//, ""); }

export function globMatches(file: string, pattern: string): boolean {
  const glob = normalize(pattern.trim());
  let expression = "";
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i];
    if (char === "*" && glob[i + 1] === "*") {
      i++;
      if (glob[i + 1] === "/") { i++; expression += "(?:.*/)?"; }
      else { expression += ".*"; }
    } else if (char === "*") { expression += "[^/]*"; }
    else if (char === "?") { expression += "[^/]"; }
    else { expression += char.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }
  }
  const value = normalize(file);
  return new RegExp(`^(?:${expression})$`, "i").test(glob.includes("/") ? value : path.posix.basename(value));
}

export function matchesSearchScope(workspacePath: string, file: string, options: SearchOptions = {}): boolean {
  const relative = normalize(path.isAbsolute(file) ? path.relative(workspacePath, file) : file);
  if (relative === ".." || relative.startsWith("../") || path.isAbsolute(relative)) { return false; }
  if (options.scope && options.scope !== "workspace") {
    if (!options.activeFile) { return false; }
    const active = normalize(path.relative(workspacePath, options.activeFile));
    if (options.scope === "file" && relative !== active) { return false; }
    const folder = path.posix.dirname(active);
    if (options.scope === "folder" && folder !== "." && !relative.startsWith(folder + "/")) { return false; }
  }
  const patterns = (value?: string) => (value || "").split(",").map(item => item.trim()).filter(Boolean).slice(0, 20);
  const included = patterns(options.include);
  return (!included.length || included.some(pattern => globMatches(relative, pattern))) &&
    !patterns(options.exclude).some(pattern => globMatches(relative, pattern));
}

export function rankSearchResults(results: CodegraphSearchResult[], query: string, activeFile?: string, workspacePath = ""): CodegraphSearchResult[] {
  const needle = query.toLowerCase();
  const active = activeFile ? normalize(path.relative(workspacePath, activeFile)) : "";
  const score = (item: CodegraphSearchResult) => {
    const name = item.name.toLowerCase();
    const file = normalize(item.file);
    return (name === needle ? 1000 : name.startsWith(needle) ? 500 : name.includes(needle) ? 200 : 0) +
      (active && file === active ? 60 : active && path.posix.dirname(file) === path.posix.dirname(active) ? 20 : 0);
  };
  return results.map((item, index) => ({item,index,score:score(item)}))
    .sort((a,b) => b.score-a.score || a.index-b.index).map(entry=>entry.item);
}
