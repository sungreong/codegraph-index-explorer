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

function compileGlob(pattern: string): (relative: string) => boolean {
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
  const regex = new RegExp("^(?:" + expression + ")$", "i");
  return glob.includes("/") ? value => regex.test(value) : value => regex.test(path.posix.basename(value));
}

export function globMatches(file: string, pattern: string): boolean {
  return compileGlob(pattern)(normalize(file));
}

function compilePatterns(value = "") {
  return value.split(",").map(item => item.trim()).filter(Boolean).slice(0, 20).map(compileGlob);
}

function relativePath(workspacePath: string, file: string): string {
  if (path.isAbsolute(file)) { return normalize(path.relative(workspacePath, file)); }
  const relative = normalize(file);
  return relative.includes("..") ? path.posix.normalize(relative) : relative;
}

function outsideWorkspace(relative: string): boolean {
  return relative === ".." || relative.startsWith("../") || path.isAbsolute(relative);
}

export function createScopeMatcher(workspacePath: string, options: SearchOptions = {}) {
  const included = compilePatterns(options.include);
  const excluded = compilePatterns(options.exclude);
  const active = options.activeFile ? relativePath(workspacePath, options.activeFile) : "";
  const folder = path.posix.dirname(active);
  const scoped = options.scope === "file" || options.scope === "folder";
  if (scoped && (!active || outsideWorkspace(active))) { return () => false; }

  return (file: string) => {
    const relative = relativePath(workspacePath, file);
    if (outsideWorkspace(relative)) { return false; }
    if (options.scope === "file" && relative !== active) { return false; }
    if (options.scope === "folder" && folder !== "." && !relative.startsWith(folder + "/")) { return false; }
    return (!included.length || included.some(matches => matches(relative))) &&
      !excluded.some(matches => matches(relative));
  };
}

export function matchesSearchScope(workspacePath: string, file: string, options: SearchOptions = {}): boolean {
  return createScopeMatcher(workspacePath, options)(file);
}

export function createRelevanceScore(query: string, activeFile?: string, workspacePath = "") {
  const needle = query.toLowerCase();
  const active = activeFile ? relativePath(workspacePath, activeFile) : "";
  const folder = path.posix.dirname(active);
  return (label: string, filePath: string) => {
    const name = label.toLowerCase();
    const file = active && relativePath(workspacePath, filePath);
    return (name === needle ? 1000 : name.startsWith(needle) ? 500 : name.includes(needle) ? 200 : 0) +
      (active && file === active ? 60 : active && path.posix.dirname(file) === folder ? 20 : 0);
  };
}

export function rankSearchResults(results: CodegraphSearchResult[], query: string, activeFile?: string, workspacePath = ""): CodegraphSearchResult[] {
  const score = createRelevanceScore(query, activeFile, workspacePath);
  return results.map(item => ({ item, score: score(item.name, item.file) }))
    .sort((a, b) => b.score - a.score).map(entry => entry.item);
}
