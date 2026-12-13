export function getGraphUxScript(): string {
  return `
    const MAX_GRAPH_NODES = 400;
    const MAX_GRAPH_ITEMS = 200;
    let graphStarted = false;
    let explorationPaused = false;
    let uxBootstrapped = false;
    let undoViews = [];
    let redoViews = [];
    let expansionSteps = [];
    let restoreTarget = null;
    let replaySteps = [];
    let replaying = false;
    let currentFileContext = null;
    let previewRequest = 0;
    let nodeListPage = 0;
    let displayedFields = null;
    const uxFields = ['source', 'mode', 'query', 'kind', 'layout', 'depthMode', 'spacingMode', 'labelMode', 'filePattern', 'limit', 'relationDepth'];

    function symbolNodeId(item, type) {
      return (type || 'symbol') + ':' + JSON.stringify([
        String(item.file || item.path || '').replace(/\\\\/g, '/'),
        item.name || '', Number(item.line) || 0, type === 'match' ? Number(item.column) || 0 : 0
      ]);
    }

    function captureView() {
      const fields = {};
      uxFields.forEach((id) => { fields[id] = String(document.getElementById(id).value).slice(0, 512); });
      const position = state.network ? state.network.getViewPosition() : { x: 0, y: 0 };
      return {
        fields, started: graphStarted, selectedId: String(state.selectedId || '').slice(0, 1024),
        cluster: String(state.activeClusterKey || '').slice(0, 512),
        focusOnly: state.focusOnly, detailsOpen: state.detailsOpen,
        controlsOpen: state.controlsOpen, listOpen: !document.getElementById('nodeList').hidden,
        listFilter: document.getElementById('nodeListFilter').value.slice(0, 512), listPage: nodeListPage,
        viewport: { x: position.x, y: position.y, scale: state.network ? state.network.getScale() : 1 },
        expansions: expansionSteps.slice(0, 12).map((step) => ({ ...step }))
      };
    }

    function persistView() {
      if (!uxBootstrapped || !state.workspacePath || restoreTarget || replaying) { return; }
      const saved = { version: 1, workspacePath: state.workspacePath, seedKey: state.initialGraphKey,
        view: captureView(), undo: undoViews.slice(-8), redo: redoViews.slice(-8) };
      const byteSize = () => new TextEncoder().encode(JSON.stringify(saved)).length;
      if (byteSize() > 32000) { saved.undo = []; saved.redo = []; }
      while (byteSize() > 32000 && saved.view.expansions.length) { saved.view.expansions.pop(); }
      if (byteSize() > 32000) {
        uxFields.forEach(id => { saved.view.fields[id] = saved.view.fields[id].slice(0, 128); });
      }
      if (byteSize() > 32000) { return; }
      vscode.setState(saved);
      updateHistoryButtons();
    }

    function checkpoint() {
      if (!uxBootstrapped || restoreTarget || replaying) { return; }
      const view = captureView();
      if (displayedFields) { view.fields = { ...displayedFields }; }
      undoViews.push(view);
      undoViews = undoViews.slice(-8);
      redoViews = [];
      updateHistoryButtons();
    }

    function updateHistoryButtons() {
      document.getElementById('graphBack').disabled = !undoViews.length || replaying;
      document.getElementById('graphForward').disabled = !redoViews.length || replaying;
      document.getElementById('collapseExpansion').disabled = !expansionSteps.length || replaying;
    }

    function restoreView(view) {
      if (!view || !view.fields) { return; }
      uxFields.forEach((id) => {
        const element = document.getElementById(id);
        const value = view.fields[id];
        if (typeof value !== 'string') { return; }
        if (id === 'limit') { ensureLimitOption(Math.min(MAX_GRAPH_ITEMS, Math.max(20, Number(value) || 80))); }
        if (element.tagName === 'SELECT') { setSelectValue(element, value); }
        else { element.value = value.slice(0, 512); }
      });
      els.limit.value = String(Math.min(MAX_GRAPH_ITEMS, Math.max(20, Number(els.limit.value) || 80)));
      expansionSteps = [];
      replaySteps = (Array.isArray(view.expansions) ? view.expansions : []).slice(0, 12).map((step) => ({ ...step }));
      restoreTarget = view;
      graphStarted = Boolean(view.started);
      state.motion = false;
      setControlsOpen(view.controlsOpen !== false);
      document.getElementById('nodeList').hidden = !view.listOpen;
      document.getElementById('toggleNodeList').setAttribute('aria-expanded', String(Boolean(view.listOpen)));
      document.getElementById('nodeListFilter').value = String(view.listFilter || '').slice(0, 512);
      nodeListPage = Math.max(0, Math.min(19, Number(view.listPage) || 0));
      syncGraphControls();
      if (!graphStarted) { restoreTarget = null; replaySteps = []; showGraphWelcome(); persistView(); return; }
      requestGraphData(false);
    }

    function navigateHistory(forward) {
      const from = forward ? redoViews : undoViews;
      const to = forward ? undoViews : redoViews;
      if (!from.length || replaying) { return; }
      to.push(captureView());
      restoreView(from.pop());
      updateHistoryButtons();
    }

    function bootstrapGraph(message) {
      if (!message.workspacePath) { return; }
      currentFileContext = message.currentFile || null;
      const button = document.getElementById('startCurrentFile');
      button.disabled = !currentFileContext;
      button.title = currentFileContext ? currentFileContext.path : 'Open a source file first';
      if (uxBootstrapped) {
        if (message.initialGraph && graphSeedKey(message.initialGraph) !== state.initialGraphKey) {
          checkpoint(); applyInitialGraph(message.initialGraph);
        }
        return;
      }
      uxBootstrapped = true;
      const saved = vscode.getState();
      const seedKey = message.initialGraph ? graphSeedKey(message.initialGraph) : '';
      if (saved && saved.version === 1 && saved.view && saved.view.fields && saved.workspacePath === state.workspacePath && saved.seedKey === seedKey) {
        state.initialGraphKey = seedKey;
        state.initialGraphApplied = Boolean(seedKey);
        undoViews = Array.isArray(saved.undo) ? saved.undo.slice(-8) : [];
        redoViews = Array.isArray(saved.redo) ? saved.redo.slice(-8) : [];
        restoreView(saved.view);
      } else if (message.initialGraph) {
        applyInitialGraph(message.initialGraph);
      } else {
        showGraphWelcome();
      }
      updateHistoryButtons();
    }

    function showGraphWelcome() {
      state.renderRevision++;
      document.body.classList.add('welcome-mode');
      document.getElementById('graphWelcome').hidden = false;
      if (state.network) { state.network.destroy(); state.network = null; }
      state.nodeData = null; state.edgeData = null;
      state.files = []; state.results = []; state.graph = { nodes: [], edges: [] };
      resetSelection(true);
      state.expandedKeys.clear();
      state.expandedCount = 0;
      expansionSteps = [];
      els.network.innerHTML = '';
      els.details.innerHTML = '';
      els.clusterOverlay.innerHTML = '';
      els.miniMap.innerHTML = '';
      els.graphModeBar.hidden = true; els.graphModeBar.innerHTML = '';
      document.getElementById('graphStatus').textContent = '';
      els.summary.textContent = 'Choose where to start';
      els.graphInsight.textContent = 'Start from your code, find a symbol, or browse folders.';
      els.graphStats.textContent = 'Graph data loads only after you choose a task.';
      setDetailsOpen(false);
      renderNodeList();
      displayedFields = captureView().fields;
    }

    function startGraphTask(task) {
      checkpoint();
      expansionSteps = []; state.selectedId = '';
      els.kind.value = ''; els.filePattern.value = '';
      if (task === 'symbol') {
        graphStarted = true;
        els.source.value = 'search'; els.mode.value = 'symbols'; els.query.value = '';
        document.getElementById('graphWelcome').hidden = true;
        document.body.classList.remove('welcome-mode');
        syncGraphControls(); showEmpty('Enter a symbol query, or switch to File structure.');
        els.query.focus(); persistView(); return;
      }
      els.source.value = 'files'; els.query.value = '';
      if (task === 'current' && currentFileContext) {
        if (currentFileContext.symbol) {
          els.source.value = 'search'; els.mode.value = 'callers'; els.query.value = currentFileContext.symbol;
        } else { els.query.value = currentFileContext.path; }
      }
      syncGraphControls(); requestGraphData();
    }

    function graphRenderComplete() {
      displayedFields = captureView().fields;
      document.getElementById('graphStatus').textContent = state.graph.nodes.length >= MAX_GRAPH_NODES - 1
        ? 'Showing up to 400 nodes. Narrow the search or explore one folder at a time.'
        : (els.source.value === 'files' || ['symbols', 'text', 'files'].includes(els.mode.value))
          ? 'Dashed lines group search results or show file membership; they are not calls.'
          : 'Arrows show calls; impact links may include indirect dependencies. Select a connection for its meaning.';
      renderNodeList();
      if (restoreTarget) {
        if (replaySteps.length) { replayNextExpansion(); return; }
        const view = restoreTarget;
        restoreTarget = null; replaying = false;
        const selected = findNode(view.selectedId);
        state.focusOnly = Boolean(view.focusOnly);
        if (selected) { selectNode(selected); state.network.selectNodes([selected.id]); }
        if (view.cluster) { selectCluster(view.cluster, clusterLabel(view.cluster)); }
        setDetailsOpen(Boolean(view.detailsOpen));
        if (view.viewport && Number.isFinite(view.viewport.x) && Number.isFinite(view.viewport.y)) {
          state.network.moveTo({ position: { x: view.viewport.x, y: view.viewport.y },
            scale: Math.max(0.05, Math.min(5, Number(view.viewport.scale) || 1)), animation: false });
        }
        updateFocusStyles();
      }
      persistView();
    }

    function replayNextExpansion() {
      const step = replaySteps.shift();
      if (!step) { replaying = false; graphRenderComplete(); return; }
      const node = findNode(step.sourceId);
      if (!node) { replayNextExpansion(); return; }
      replaying = true;
      expandFromNode(node, step.mode, true);
    }

    function collapseLastExpansion() {
      if (!expansionSteps.length || replaying) { return; }
      checkpoint();
      const view = captureView(); view.expansions.pop();
      restoreView(view);
    }

    function updateNodeListSelection() {
      if (document.getElementById('nodeList').hidden) { return; }
      document.getElementById('nodeListItems').querySelectorAll('[data-list-node]').forEach(button => {
        button.setAttribute('aria-pressed', String(button.dataset.listNode === state.selectedId));
      });
    }

    function renderNodeList() {
      if (document.getElementById('nodeList').hidden) { return; }
      const filter = document.getElementById('nodeListFilter').value.trim().toLowerCase();
      const nodes = state.graph.nodes.filter((node) => canOpenNode(node) &&
        (!filter || (node.label + ' ' + nodeLocationText(node)).toLowerCase().includes(filter)));
      const pages = Math.max(1, Math.ceil(nodes.length / 20));
      nodeListPage = Math.max(0, Math.min(nodeListPage, pages - 1));
      document.getElementById('nodeListCount').textContent = !nodes.length && filter ? 'No matches. Try a shorter name or clear the filter.' : nodes.length + ' items · page ' + (nodeListPage + 1) + '/' + pages;
      document.getElementById('nodeListPrev').disabled = nodeListPage === 0;
      document.getElementById('nodeListNext').disabled = nodeListPage >= pages - 1;
      document.getElementById('nodeListItems').innerHTML = nodes.slice(nodeListPage * 20, (nodeListPage + 1) * 20).map((node) =>
        '<button type="button" class="node-list-item" data-list-node="' + escapeHtml(node.id) + '" aria-pressed="' + (node.id === state.selectedId) + '">' +
        '<strong>' + escapeHtml(node.label) + '</strong><small>' + escapeHtml(nodeLocationText(node)) + '</small></button>').join('');
    }

    function requestNodePreview(node) {
      const requestId = ++previewRequest;
      if (!canOpenNode(node)) { return; }
      vscode.postMessage({ type: 'previewSource', file: node.raw.file || node.raw.path,
        line: Number(node.raw.line) || 1, nodeId: node.id, requestId });
    }

    function showNodePreview(message) {
      if (message.requestId !== previewRequest || message.nodeId !== state.selectedId) { return; }
      const preview = document.getElementById('sourcePreview');
      if (preview) { preview.textContent = message.text || message.error || 'No preview available'; }
    }

    function selectEdgeDetails(edgeId) {
      const edge = state.graph.edges.find((item) => item.id === edgeId);
      if (!edge) { return; }
      const from = findNode(edge.from); const to = findNode(edge.to);
      document.getElementById('graphStatus').textContent = (from ? from.label : '') + ' → ' +
        relationLabel(edge.relation) + ' → ' + (to ? to.label : '');
    }

    function relationLabel(relation) {
      return ({ callers: 'calls', callees: 'calls', impact: 'may affect (transitive)',
        'defined in': 'defined in file', contains: 'contains', 'search result': 'matches search' })[relation] || relation || 'grouped with';
    }

    function wireGraphUx() {
      document.getElementById('startCurrentFile').addEventListener('click', () => startGraphTask('current'));
      document.getElementById('startSymbol').addEventListener('click', () => startGraphTask('symbol'));
      document.getElementById('startFolders').addEventListener('click', () => startGraphTask('folders'));
      document.getElementById('graphHome').addEventListener('click', () => {
        explorationPaused = true;
        vscode.postMessage({ type: 'pauseExploration' });
        checkpoint(); graphStarted = false; showGraphWelcome(); persistView();
      });
      document.getElementById('graphBack').addEventListener('click', () => navigateHistory(false));
      document.getElementById('graphForward').addEventListener('click', () => navigateHistory(true));
      document.getElementById('collapseExpansion').addEventListener('click', collapseLastExpansion);
      document.getElementById('relationDepth').addEventListener('change', () => { checkpoint(); requestGraphData(); });
      document.getElementById('nodeListFilter').addEventListener('input', () => { nodeListPage = 0; renderNodeList(); persistView(); });
      document.getElementById('nodeListPrev').addEventListener('click', () => { nodeListPage -= 1; renderNodeList(); persistView(); });
      document.getElementById('nodeListNext').addEventListener('click', () => { nodeListPage += 1; renderNodeList(); persistView(); });
      document.getElementById('nodeListItems').addEventListener('click', (event) => {
        const button = event.target.closest('[data-list-node]');
        const node = button && findNode(button.dataset.listNode);
        if (node) { checkpoint(); selectNode(node); state.network.selectNodes([node.id]); }
      });
      document.getElementById('toggleNodeList').addEventListener('click', () => {
        const list = document.getElementById('nodeList'); list.hidden = !list.hidden;
        if (list.hidden) { document.getElementById('nodeListItems').innerHTML = ''; }
        else { renderNodeList(); document.getElementById('nodeListFilter').focus(); }
        document.getElementById('toggleNodeList').setAttribute('aria-expanded', String(!list.hidden));
        persistView();
      });
      uxFields.forEach((id) => document.getElementById(id).addEventListener('input', persistView));
      document.getElementById('nodeListItems').addEventListener('keydown', (event) => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') { return; }
        const buttons = [...document.getElementById('nodeListItems').querySelectorAll('button')];
        const index = buttons.indexOf(event.target);
        const next = buttons[index + (event.key === 'ArrowDown' ? 1 : -1)];
        if (next) { event.preventDefault(); next.focus(); }
      });
      window.addEventListener('pagehide', persistView);
    }
  `;
}
