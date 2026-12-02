import * as path from "node:path";
import { open, realpath } from "node:fs/promises";
import { setImmediate as yieldSearch } from "node:timers/promises";
import * as vscode from "vscode";
import { BoundedTtlCache } from "./boundedCache";
import { getCodegraphCommandCandidates, getCodegraphInvocation } from "./codegraphCommand";
import { parseCodegraphJsonOutput } from "./codegraphJson";
import { resolveCodegraphPath } from "./codegraphPath";
import {
  CodegraphFileResult,
  CodegraphRelatedResult,
  CodegraphSearchResult,
  normalizeFileResults,
  normalizeRelatedResults,
  normalizeSearchResults,
} from "./codegraphResults";
import { findCodegraphWorkspaceInfo } from "./codegraphWorkspace";
import { SearchOptions, checkSearchCancelled, matchesSearchScope, rankSearchResults } from "./searchOptions";
import { runCodegraphProcess } from "./codegraphProcess";

const STATUS_CACHE_TTL_MS = 5_000;
const FILES_CACHE_TTL_MS = 5_000;
const SEARCH_CACHE_TTL_MS = 2_000;
const RELATED_CACHE_TTL_MS = 2_000;

const statusCache = new BoundedTtlCache<unknown>(4);
const filesCache = new BoundedTtlCache<CodegraphFileResult[]>(8);
const searchCache = new BoundedTtlCache<CodegraphSearchResult[]>(20);
const fileSearchCache = new BoundedTtlCache<CodegraphSearchResult[]>(20);
const textSearchCache = new BoundedTtlCache<CodegraphSearchResult[]>(12);
const relatedCache = new BoundedTtlCache<CodegraphRelatedResult[]>(20);
const successfulCommandByConfigured = new Map<string, string>();

export type { CodegraphFileResult, CodegraphRelatedResult, CodegraphSearchResult };
export type CodegraphSearchMode = "symbols" | "callers" | "callees" | "impact" | "text" | "files";

export interface CodegraphWorkspace {
  folder: vscode.WorkspaceFolder;
  codegraphPath: vscode.Uri;
}

export async function findCodegraphWorkspace(): Promise<CodegraphWorkspace | undefined> {
  const folders = (vscode.workspace.workspaceFolders ?? []).map((folder) => ({
    name: folder.name,
    fsPath: folder.uri.fsPath,
    original: folder,
  }));
  const match = findCodegraphWorkspaceInfo(folders);

  if (!match) {
    return undefined;
  }

  const original = folders.find((folder) => folder.fsPath === match.folder.fsPath)?.original;
  return original
    ? { folder: original, codegraphPath: vscode.Uri.file(match.codegraphPath) }
    : undefined;
}

export async function queryCodegraph(
  workspacePath: string,
  search: string,
  limit: number,
  kind?: string,
  signal?: AbortSignal,
): Promise<CodegraphSearchResult[]> {
  const key = cacheKey(workspacePath, "query", search, limit, kind ?? "");
  const load = async () => {
    const args = ["query", "--json", "--path", workspacePath, "--limit", String(limit)];
    if (kind) {
      args.push("--kind", kind);
    }
    args.push(search);
    const output = await runCodegraph(args, workspacePath, signal);
    return normalizeSearchResults(parseCodegraphJsonOutput(output));
  };
  return signal ? load() : searchCache.getOrCreate(key, SEARCH_CACHE_TTL_MS, load);
}

export async function searchCodegraphIndex(
  workspacePath: string,
  search: string,
  mode: CodegraphSearchMode,
  limit: number,
  kind?: string,
  depth = 2,
  options: SearchOptions = {},
): Promise<CodegraphSearchResult[]> {
  checkSearchCancelled(options.signal);
  if (search.length > 512) { throw new Error("Keep the search query under 512 characters."); }
  if (options.scope && options.scope !== "workspace" && !options.activeFile) {
    throw new Error("Open a source file inside this workspace to search the current file or folder.");
  }
  const requestedLimit = Math.max(1, Math.min(200, Math.floor(limit) || 20));
  const candidateLimit = 200;
  let results: CodegraphSearchResult[];
  if (mode === "symbols") {
    results = await queryCodegraph(workspacePath, search, candidateLimit, kind, options.signal);
  } else if (mode === "callers") {
    results = await getRelated(workspacePath, "callers", search, candidateLimit, ["callers", "items", "results"], options.signal);
  } else if (mode === "callees") {
    results = await getRelated(workspacePath, "callees", search, candidateLimit, ["callees", "items", "results"], options.signal);
  } else if (mode === "impact") {
    results = (await getCodegraphImpact(workspacePath, search, Math.min(5, depth), options.signal)).slice(0, candidateLimit);
  } else if (mode === "files") {
    return searchCodegraphFiles(workspacePath, search, requestedLimit, options);
  } else {
    return searchIndexedText(workspacePath, search, requestedLimit, options);
  }
  checkSearchCancelled(options.signal);
  return rankSearchResults(results.filter(item => matchesSearchScope(workspacePath, item.file, options)), search, options.activeFile, workspacePath).slice(0, requestedLimit);
}

export async function getCodegraphStatus(workspacePath: string): Promise<unknown> {
  return statusCache.getOrCreate(workspacePath, STATUS_CACHE_TTL_MS, async () => {
    const output = await runCodegraph(["status", "--json", workspacePath], workspacePath);
    return parseCodegraphJsonOutput(output);
  });
}

export async function listCodegraphFiles(workspacePath: string, filter?: string, pattern?: string, signal?: AbortSignal): Promise<CodegraphFileResult[]> {
  const key = cacheKey(workspacePath, "files", filter ?? "", pattern ?? "");
  const load = async () => {
    const args = ["files", "--json", "--path", workspacePath, "--format", "flat"];
    if (filter) {
      args.push("--filter", filter);
    }
    if (pattern) {
      args.push("--pattern", pattern);
    }
    const output = await runCodegraph(args, workspacePath, signal);
    return normalizeFileResults(parseCodegraphJsonOutput(output));
  };
  return signal ? load() : filesCache.getOrCreate(key, FILES_CACHE_TTL_MS, load);
}

export async function searchCodegraphFiles(workspacePath: string, search: string, limit: number, options: SearchOptions = {}): Promise<CodegraphSearchResult[]> {
  const key = cacheKey(workspacePath, "file-search", search, limit, options.scope ?? "", options.activeFile ?? "", options.include ?? "", options.exclude ?? "");
  const load = async () => {
    const query = search.trim();
    const files = hasGlob(query)
      ? await listCodegraphFiles(workspacePath, undefined, query, options.signal)
      : await listCodegraphFiles(workspacePath, undefined, undefined, options.signal);
    checkSearchCancelled(options.signal);
    const terms = searchTerms(query);
    const matches = files
      .filter((file) => matchesSearchScope(workspacePath, file.path, options) && (hasGlob(query) || matchesFileQuery(file.path, terms)))
      .map((file) => ({ file, score: scoreFileMatch(file.path, terms) }))
      .sort((left, right) => right.score - left.score || left.file.path.localeCompare(right.file.path))
      .map(({ file }) => fileResultToSearchResult(file));
    return rankSearchResults(matches, query, options.activeFile, workspacePath).slice(0, limit);
  };
  return options.signal ? load() : fileSearchCache.getOrCreate(key, SEARCH_CACHE_TTL_MS, load);
}

export async function searchIndexedText(workspacePath: string, search: string, limit: number, options: SearchOptions = {}): Promise<CodegraphSearchResult[]> {
  const key = cacheKey(workspacePath, "text-search", search, limit, options.scope ?? "", options.activeFile ?? "", options.include ?? "", options.exclude ?? "");
  const load = async () => {
    const query = search.trim();
    const queryLower = query.toLowerCase();
    if (!queryLower) {
      return [];
    }

    const files = await listCodegraphFiles(workspacePath, undefined, undefined, options.signal);
    const terms = searchTerms(query);
    const orderedFiles = files.filter(file => matchesSearchScope(workspacePath, file.path, options)).sort((left, right) => {
      const leftScore = scoreFileMatch(left.path, terms);
      const rightScore = scoreFileMatch(right.path, terms);
      return rightScore - leftScore || left.path.localeCompare(right.path);
    });
    const results: CodegraphSearchResult[] = [];

    for (const file of orderedFiles) {
      checkSearchCancelled(options.signal);
      if (results.length >= limit) {
        break;
      }

      const text = await readIndexedTextFile(workspacePath, file.path, options.signal);
      if (!text) {
        continue;
      }

      let index = 0;
      for (const line of indexedTextLines(text)) {
        if (results.length >= limit) { break; }
        if (index % 256 === 0) { await yieldSearch(); checkSearchCancelled(options.signal); }
        index++;
        const column = line.toLowerCase().indexOf(queryLower);
        if (column < 0) {
          continue;
        }

        const preview = line.trim();
        results.push({
          name: preview ? trimLabel(preview, 80) : `${path.basename(file.path)}:${index}`,
          kind: "text",
          file: file.path,
          line: index,
          column: column + 1,
          detail: preview.slice(0, 400),
        });
      }
    }

    return results;
  };
  return options.signal ? load() : textSearchCache.getOrCreate(key, SEARCH_CACHE_TTL_MS, load);
}

function* indexedTextLines(text: string): Generator<string> {
  let start = 0;
  while (start <= text.length) {
    const end = text.indexOf("\n", start);
    const line = text.slice(start, end < 0 ? text.length : end);
    yield line.endsWith("\r") ? line.slice(0, -1) : line;
    if (end < 0) { break; }
    start = end + 1;
  }
}

export async function getCodegraphCallers(workspacePath: string, symbol: string, limit: number): Promise<CodegraphRelatedResult[]> {
  return getRelated(workspacePath, "callers", symbol, limit, ["callers", "items", "results"]);
}

export async function getCodegraphCallees(workspacePath: string, symbol: string, limit: number): Promise<CodegraphRelatedResult[]> {
  return getRelated(workspacePath, "callees", symbol, limit, ["callees", "items", "results"]);
}

export async function getCodegraphImpact(workspacePath: string, symbol: string, depth: number, signal?: AbortSignal): Promise<CodegraphRelatedResult[]> {
  const key = cacheKey(workspacePath, "impact", symbol, depth);
  const load = async () => {
    const output = await runCodegraph(["impact", "--json", "--path", workspacePath, "--depth", String(depth), symbol], workspacePath, signal);
    return normalizeRelatedResults(parseCodegraphJsonOutput(output), ["affected", "items", "results"]);
  };
  return signal ? load() : relatedCache.getOrCreate(key, RELATED_CACHE_TTL_MS, load);
}

export function resolveResultUri(workspacePath: string, resultPath: string): vscode.Uri {
  return vscode.Uri.file(resolveCodegraphPath(workspacePath, resultPath));
}

export function clearCodegraphCache(): void {
  statusCache.clear();
  filesCache.clear();
  searchCache.clear();
  fileSearchCache.clear();
  textSearchCache.clear();
  relatedCache.clear();
}

async function runCodegraph(args: string[], cwd: string, signal?: AbortSignal): Promise<string> {
  const configured = vscode.workspace.getConfiguration("codegraph").get<string>("cliPath") || "codegraph";
  const cachedCommand = successfulCommandByConfigured.get(configured);
  const candidates = [
    ...(cachedCommand ? [cachedCommand] : []),
    ...getCodegraphCommandCandidates(configured).filter((command) => command !== cachedCommand),
  ];

  let lastError: unknown;
  for (const command of candidates) {
    checkSearchCancelled(signal);
    try {
      const invocation = getCodegraphInvocation(command, args);
      const stdout = await runCodegraphProcess(invocation.command, invocation.args, cwd, signal);
      successfulCommandByConfigured.set(configured, command);
      return stdout;
    } catch (error) {
      lastError = error;
      if (!isMissingExecutable(error)) {
        throw enrichCodegraphError(error);
      }
    }
  }

  throw enrichCodegraphError(lastError);
}

async function getRelated(
  workspacePath: string,
  mode: "callers" | "callees",
  symbol: string,
  limit: number,
  resultKeys: string[],
  signal?: AbortSignal,
): Promise<CodegraphRelatedResult[]> {
  const key = cacheKey(workspacePath, mode, symbol, limit);
  const load = async () => {
    const output = await runCodegraph([mode, "--json", "--path", workspacePath, "--limit", String(limit), symbol], workspacePath, signal);
    return normalizeRelatedResults(parseCodegraphJsonOutput(output), resultKeys);
  };
  return signal ? load() : relatedCache.getOrCreate(key, RELATED_CACHE_TTL_MS, load);
}

function cacheKey(...parts: Array<string | number>): string {
  return parts.map((part) => String(part).replaceAll("\u001f", "")).join("\u001f");
}

function fileResultToSearchResult(file: CodegraphFileResult): CodegraphSearchResult {
  return {
    name: path.basename(file.path) || file.path,
    kind: "file",
    file: file.path,
    detail: [
      file.language,
      typeof file.symbols === "number" ? `${file.symbols.toLocaleString()} symbols` : undefined,
    ].filter(Boolean).join(" | "),
  };
}

async function readIndexedTextFile(workspacePath: string, filePath: string, signal?: AbortSignal): Promise<string | undefined> {
  let handle;
  try {
    checkSearchCancelled(signal);
    const root = await realpath(workspacePath);
    const target = await realpath(resolveResultUri(workspacePath, filePath).fsPath);
    if (!matchesSearchScope(root, path.relative(root, target))) { return undefined; }
    handle = await open(target, "r");
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 1_500_000) { return undefined; }
    checkSearchCancelled(signal);
    const bytes = Buffer.alloc(Math.min(stat.size, 1_500_000));
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    checkSearchCancelled(signal);
    const text = bytes.toString("utf8", 0, bytesRead);
    return text.includes("\u0000") ? undefined : text;
  } catch {
    checkSearchCancelled(signal);
    return undefined;
  } finally { await handle?.close(); }
}

function searchTerms(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[\s/\\._-]+/)
    .map((part) => part.trim())
    .filter(Boolean);
}

function matchesFileQuery(filePath: string, terms: string[]): boolean {
  if (!terms.length) {
    return true;
  }

  const normalized = normalizeGraphPath(filePath).toLowerCase();
  const basename = path.basename(normalized);
  return terms.every((term) => normalized.includes(term) || fuzzyIncludes(basename, term));
}

function scoreFileMatch(filePath: string, terms: string[]): number {
  const normalized = normalizeGraphPath(filePath).toLowerCase();
  const basename = path.basename(normalized);
  return terms.reduce((score, term) => {
    if (basename === term) {
      return score + 120;
    }
    if (basename.startsWith(term)) {
      return score + 80;
    }
    if (basename.includes(term)) {
      return score + 50;
    }
    if (normalized.includes(term)) {
      return score + 20;
    }
    if (fuzzyIncludes(basename, term)) {
      return score + 8;
    }
    return score;
  }, 0);
}

function fuzzyIncludes(value: string, query: string): boolean {
  let index = 0;
  for (const char of value) {
    if (char === query[index]) {
      index += 1;
      if (index === query.length) {
        return true;
      }
    }
  }
  return query.length === 0;
}

function hasGlob(value: string): boolean {
  return /[*?[\]{}]/.test(value);
}

function normalizeGraphPath(value: string): string {
  return value.replace(/\\/g, "/");
}

function trimLabel(value: string, maxLength: number): string {
  return value.length > maxLength ? `${value.slice(0, maxLength - 1)}...` : value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isMissingExecutable(error: unknown): boolean {
  return isRecord(error) && error.code === "ENOENT";
}

function enrichCodegraphError(error: unknown): Error {
  if (error instanceof Error) {
    return error;
  }

  return new Error("Codegraph CLI failed. Make sure the codegraph command is installed and available on PATH.");
}
