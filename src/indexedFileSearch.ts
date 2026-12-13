import * as path from "node:path";
import { setImmediate as yieldSearch } from "node:timers/promises";
import type { CodegraphFileResult } from "./codegraphResults";
import { SearchOptions, checkSearchCancelled, createRelevanceScore, createScopeMatcher } from "./searchOptions";

interface Candidate {
  file: CodegraphFileResult;
  relevance: number;
  score: number;
}

function compareFiles(a: Candidate, b: Candidate): number {
  return b.relevance - a.relevance || b.score - a.score || a.file.path.localeCompare(b.file.path);
}

// Text searches need the full scan order. File searches need only the best matches.
export async function orderIndexedFiles(
  files: CodegraphFileResult[],
  workspacePath: string,
  query: string,
  options: SearchOptions,
  fileLimit?: number,
): Promise<CodegraphFileResult[]> {
  const matchesScope = createScopeMatcher(workspacePath, options);
  const relevance = createRelevanceScore(query, options.activeFile, workspacePath);
  const requireMatch = fileLimit !== undefined && !hasGlob(query);
  const terms = searchTerms(query);
  const candidates: Candidate[] = [];
  checkSearchCancelled(options.signal);
  for (let i = 0; i < files.length; i++) {
    if (i && i % 2048 === 0) {
      if (fileLimit !== undefined && candidates.length > fileLimit) {
        candidates.sort(compareFiles);
        candidates.length = fileLimit;
      }
      await yieldSearch();
      checkSearchCancelled(options.signal);
    }
    const file = files[i];
    if (!matchesScope(file.path)) { continue; }
    const normalized = normalizeGraphPath(file.path).toLowerCase();
    const basename = path.posix.basename(normalized);
    let score = 0;
    let matched = true;
    for (const term of terms) {
      if (basename === term) { score += 120; }
      else if (basename.startsWith(term)) { score += 80; }
      else if (basename.includes(term)) { score += 50; }
      else if (normalized.includes(term)) { score += 20; }
      else if (fuzzyIncludes(basename, term)) { score += 8; }
      else if (requireMatch) { matched = false; break; }
    }
    if (matched) {
      candidates.push({ file, score, relevance: fileLimit === undefined ? 0 : relevance(basename, file.path) });
    }
  }
  candidates.sort(compareFiles);
  if (fileLimit !== undefined && candidates.length > fileLimit) { candidates.length = fileLimit; }
  return candidates.map(candidate => candidate.file);
}

function searchTerms(value: string): string[] {
  return value
    .toLowerCase()
    .split(/[\s/\\._-]+/)
    .map((part) => part.trim())
    .filter(Boolean);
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

export function hasGlob(value: string): boolean {
  return /[*?[\]{}]/.test(value);
}

function normalizeGraphPath(value: string): string {
  return value.replace(/\\/g, "/");
}
