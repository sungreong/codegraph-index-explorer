import type { CodegraphSearchMode } from "./codegraphCli";

export function searchCommandPreview(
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
