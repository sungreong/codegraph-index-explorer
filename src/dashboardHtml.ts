import { getDashboardScript } from "./dashboardScript";
import { getDashboardStyles } from "./dashboardStyles";
import { webviewIcon } from "./webviewIcons";

export function getDashboardHtml(nonce: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${escapeAttribute(nonce)}';">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Codegraph</title>
  <style>${getDashboardStyles()}</style>
</head>
<body>
  <div class="shell">
    <header>
      <h1>Codegraph</h1>
      <div class="subtitle" id="workspace">Loading workspace...</div>
    </header>
    <div class="status-row">
      <div class="metric"><div class="metric-label">Status</div><div class="metric-value" id="status">Loading</div></div>
      <div class="metric"><div class="metric-label">Files</div><div class="metric-value" id="filesMetric">-</div></div>
      <div class="metric"><div class="metric-label">Nodes</div><div class="metric-value" id="nodesMetric">-</div></div>
      <div class="metric"><div class="metric-label">Edges</div><div class="metric-value" id="edgesMetric">-</div></div>
    </div>
    <main>
      <div class="tabs">
        <div class="tab-list" role="tablist" aria-label="Codegraph views">
          <button class="tab active" id="tabButton-search" role="tab" aria-selected="true" aria-controls="tab-search" type="button" data-tab="search">Search</button>
          <button class="tab" id="tabButton-files" role="tab" aria-selected="false" tabindex="-1" aria-controls="tab-files" type="button" data-tab="files">Indexed Files</button>
          <button class="tab" id="tabButton-context" role="tab" aria-selected="false" tabindex="-1" aria-controls="tab-context" type="button" data-tab="context">Context</button>
        </div>
        <button class="tab action-tab with-icon" id="openGraph" type="button">${dashboardIcon("graph")}<span>Graph Explorer</span></button>
      </div>
      <div class="tab-panels">
        <section class="tab-panel active" id="tab-search" role="tabpanel" aria-labelledby="tabButton-search">
          <div class="section-head">
            <h2 class="section-title">Search Workbench</h2>
            <form class="search-box" id="searchForm">
              <input id="query" type="search" aria-label="Code search query" placeholder="Search symbols..." autocomplete="off" maxlength="512">
              <select id="modeFilter" title="Search mode">
                <option value="symbols">Symbols</option>
                <option value="text">Text in files</option>
                <option value="files">File names</option>
                <option value="callers">Callers</option>
                <option value="callees">Callees</option>
                <option value="impact">Impact</option>
              </select>
              <button class="with-icon primary-action" type="submit">${dashboardIcon("target")}<span>Search</span></button>
              <button id="cancelSearch" class="ghost" type="button" disabled>Stop</button>
            </form>
            <details class="search-filter-options">
              <summary id="searchScopeSummary">Search options · Whole index · Limit 20</summary>
              <div class="search-filter-grid">
                <select id="searchScope" aria-label="Search scope"><option value="workspace">Whole index</option><option value="folder">Current folder</option><option value="file">Current file</option></select>
                <input id="searchInclude" type="search" aria-label="Include file patterns" placeholder="Include: src/**/*.ts" maxlength="512">
                <input id="searchExclude" type="search" aria-label="Exclude file patterns" placeholder="Exclude: **/test/**, *.spec.ts" maxlength="512">
                <label class="group-by-file"><input id="groupByFile" type="checkbox"> Group by file</label>
              </div>
              <div class="option-grid">
                <select id="kindFilter" title="Codegraph kind filter">
                  <option value="">All kinds</option>
                  <option value="function">function</option>
                  <option value="method">method</option>
                  <option value="class">class</option>
                  <option value="interface">interface</option>
                  <option value="type">type</option>
                  <option value="variable">variable</option>
                  <option value="route">route</option>
                  <option value="component">component</option>
                </select>
                <select id="detailMode" title="Details display mode">
                  <option value="compact">Compact details</option>
                  <option value="detail">Detailed JSON</option>
                </select>
                <label>Limit<input id="limitInput" type="number" min="1" max="100" value="20" title="Limit"></label>
                <label>Impact depth<input id="depthInput" type="number" min="1" max="5" value="2" title="Impact depth"></label>
              </div>
              <details class="command-details">
                <summary>CLI</summary>
                <div class="preview-box" id="commandPreview">codegraph query --json ...</div>
              </details>
            </details>
            <div class="agent-copy-panel" aria-label="Agent handoff">
              <input id="agentQuestion" aria-label="Question for the copied prompt" type="search" placeholder="Question to include when copying an agent prompt" autocomplete="off">
              <div class="agent-copy-actions">
                <button class="ghost with-icon" id="selectVisibleResults" type="button">${dashboardIcon("checkSquare")}<span>Select Page</span></button>
                <button class="ghost with-icon" id="copySelectedLocations" type="button">${dashboardIcon("copy")}<span>Copy Locations</span></button>
                <button class="ghost with-icon" id="copyAgentPrompt" type="button">${dashboardIcon("agent")}<span>Copy Prompt</span></button>
              </div>
            </div>
          </div>
          <div class="search-workbench">
            <div class="results-pane">
              <div id="searchError" role="alert" class="error" hidden></div>
              <div id="searchNotice" class="search-notice" role="status" aria-live="polite"></div>
              <div id="searchRecovery" class="empty-actions" hidden>
                <button type="button" class="ghost" data-search-recovery="symbols">Search symbols</button>
                <button type="button" class="ghost" data-search-recovery="files">Search file names</button>
                <button type="button" class="ghost" data-search-recovery="text">Search text in files</button>
                <button type="button" class="ghost" data-search-recovery="clear">Clear scope and file filters</button>
              </div>
              <div class="list" id="results" role="listbox" aria-label="Search results"><div class="empty">Search Codegraph symbols, inspect matches, and open exact locations.</div></div>
              <div class="toolbar">
                <span id="resultsCount" role="status">0 results</span>
                <span id="selectionCount">0 selected</span>
                <div class="pager">
                  <button class="ghost" id="resultsPrev" type="button">Prev</button>
                  <span id="resultsPage">1 / 1</span>
                  <span class="page-numbers" id="resultsNumbers"></span>
                  <select id="resultsPageSize" title="Results per page">
                    <option value="10">10</option>
                    <option value="25" selected>25</option>
                    <option value="50">50</option>
                  </select>
                  <button class="ghost" id="resultsNext" type="button">Next</button>
                </div>
              </div>
            </div>
            <aside class="search-inspector" id="selectionPanel" aria-label="Selected result">
              <div class="empty">Run a search, then hover a result to inspect it without leaving the dashboard.</div>
            </aside>
          </div>
        </section>
        <section class="tab-panel" id="tab-files" role="tabpanel" aria-labelledby="tabButton-files">
          <div class="section-head">
            <h2 class="section-title">Indexed Files</h2>
            <div class="head-tools">
              <input id="fileFilter" type="search" placeholder="Codegraph --filter directory, e.g. src/components" autocomplete="off">
              <input id="filePattern" type="search" placeholder="--pattern, e.g. **/*.py" autocomplete="off">
              <select id="filesPageSize" title="Files per page">
                <option value="10">10</option>
                <option value="25" selected>25</option>
                <option value="50">50</option>
              </select>
            </div>
          </div>
          <div id="fileError" role="alert" class="error" hidden></div>
          <div class="list" id="files"><div class="empty">Loading indexed files...</div></div>
          <div class="toolbar">
            <span id="filesCount">0 files</span>
            <div class="pager">
              <button class="ghost" id="filesPrev" type="button">Prev</button>
              <span id="filesPage">1 / 1</span>
              <span class="page-numbers" id="filesNumbers"></span>
              <input class="jump" id="filesJump" type="number" min="1" title="Jump to page">
              <button class="ghost" id="filesNext" type="button">Next</button>
            </div>
          </div>
        </section>
        <section class="tab-panel" id="tab-context" role="tabpanel" aria-labelledby="tabButton-context">
          <div class="section-head">
            <h2 class="section-title">Codegraph Context</h2>
          </div>
          <div class="context" id="context"><div class="empty">Use Callers, Callees, or Impact on a result to inspect Codegraph context.</div></div>
        </section>
      </div>
    </main>
  </div>
  <script nonce="${escapeAttribute(nonce)}">${getDashboardScript()}</script>
</body>
</html>`;
}

function dashboardIcon(name: Parameters<typeof webviewIcon>[0]): string {
  return webviewIcon(name, "dashboard-icon");
}

function escapeAttribute(value: string): string {
  return value.replace(/["&<>]/g, (char) => ({
    "\"": "&quot;",
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
  }[char] ?? char));
}
