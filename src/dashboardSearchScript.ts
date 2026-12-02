export function getDashboardSearchScript(): string {
  return `
    let searchPreviewGeneration = 0;
    let searchPreviewKey = '';
    let searchPreviewText = '';
    let searchRestorePending = true;
    let deferredSearchQuery = '';
    function searchFilterPayload() {
      return { scope: document.getElementById('searchScope').value,
        include: document.getElementById('searchInclude').value.trim(),
        exclude: document.getElementById('searchExclude').value.trim() };
    }
    function updateSearchScopeSummary() {
      const scope = document.getElementById('searchScope').value;
      const label = scope === 'file' ? 'Current file' : scope === 'folder' ? 'Current folder' : 'Whole index';
      document.getElementById('searchScopeSummary').textContent = 'Search scope and file filters · ' + label +
        (document.getElementById('searchInclude').value.trim() ? ' · Includes active' : '') +
        (document.getElementById('searchExclude').value.trim() ? ' · Excludes active' : '');
    }
    function persistDashboardState() {
      updateSearchScopeSummary();
      if (!vscode.setState || !state.workspacePath) { return; }
      const selectedResultKey = state.selectedResult ? relationshipKey(state.selectedResult) : state.selectedResultKey;
      const inputs = {
        query: els.query.value, mode: els.modeFilter.value, kind: els.kindFilter.value,
        detailMode: els.detailMode.value, limit: els.limitInput.value, depth: els.depthInput.value,
        fileFilter: els.fileFilter.value, filePattern: els.filePattern.value,
        agentQuestion: els.agentQuestion.value, ...searchFilterPayload(),
        groupByFile: document.getElementById('groupByFile').checked
      };
      Object.keys(inputs).forEach(key => { if (typeof inputs[key] === 'string') { inputs[key] = inputs[key].slice(0, 512); } });
      state.inputs = inputs; state.selectedResultKey = selectedResultKey;
      const dashboard = { version: 2, workspacePath: state.workspacePath, activeTab: state.activeTab,
        inputs, selectedResultKey: String(selectedResultKey || '').slice(0, 1024),
        filePage:state.filePage, resultPage:state.resultPage,
        filePageSize:state.filePageSize, resultPageSize:state.resultPageSize };
      if (new TextEncoder().encode(JSON.stringify(dashboard)).length <= 16000) { vscode.setState({dashboard}); }
    }
    function restoreSearchUi(message) {
      if (!searchRestorePending || !message.workspacePath || !message.active) { return; }
      searchRestorePending = false;
      if (!savedState || !savedState.dashboard || savedState.dashboard.workspacePath !== message.workspacePath) {
        state.inputs = {}; state.selectedResultKey = '';
        deferredSearchQuery = '';
        state.filePage = 1;
        els.fileFilter.value = ''; els.filePattern.value = '';
        document.getElementById('searchScope').value = 'workspace';
        document.getElementById('searchInclude').value = ''; document.getElementById('searchExclude').value = '';
        els.query.value = ''; return;
      }
      const inputs = savedState.dashboard.inputs || {};
      state.inputs = inputs; restoreDashboardInputs();
      ['scope','include','exclude'].forEach(key => {
        const id = {scope:'searchScope',include:'searchInclude',exclude:'searchExclude'}[key];
        if (typeof inputs[key] === 'string') { document.getElementById(id).value = inputs[key].slice(0,512); }
      });
      document.getElementById('groupByFile').checked = Boolean(inputs.groupByFile);
      updateSearchScopeSummary();
      if (savedState.dashboard.activeTab === 'files') {
        state.activeTab = 'files';
        state.filePage = Math.max(1, Math.floor(savedState.dashboard.filePage) || 1);
        deferredSearchQuery = els.query.value.trim();
      }
      if (els.query.value.trim() && state.activeTab !== 'files') {
        const requestId = ++state.searchRequestId;
        setSearchLoading(els.query.value.trim());
        vscode.postMessage(searchPayload(els.query.value.trim(), requestId));
      }
    }
    function highlightSearch(value) {
      const text = String(value || '');
      const query = String(state.completedQuery || '').trim();
      if (!query) { return escapeHtml(text); }
      const at = text.toLowerCase().indexOf(query.toLowerCase());
      return at < 0 ? escapeHtml(text) : escapeHtml(text.slice(0,at)) + '<mark>' +
        escapeHtml(text.slice(at,at+query.length)) + '</mark>' + escapeHtml(text.slice(at+query.length));
    }
    function requestSearchPreview(item) {
      const key = relationshipKey(item);
      if (key === searchPreviewKey) {
        const element = document.getElementById('searchSourcePreview');
        if (element && searchPreviewText) { element.textContent = searchPreviewText; }
        return;
      }
      searchPreviewKey = key; searchPreviewText = '';
      vscode.postMessage({type:'previewSource',file:item.file,line:item.line,key,requestId:++searchPreviewGeneration});
    }
    function handleSearchPreview(message) {
      if (message.requestId !== searchPreviewGeneration || !state.selectedResult || message.key !== relationshipKey(state.selectedResult)) { return; }
      searchPreviewText = message.text || 'No preview available';
      const preview = document.getElementById('searchSourcePreview');
      if (preview) { preview.textContent = searchPreviewText; }
    }
    function wireSearchUx() {
      const inputs = state.inputs || {};
      ['searchScope','searchInclude','searchExclude'].forEach(id => document.getElementById(id).addEventListener('change', persistDashboardState));
      document.getElementById('groupByFile').addEventListener('change', () => { renderResults(); persistDashboardState(); });
      document.getElementById('cancelSearch').addEventListener('click', () => {
        state.searchRequestId++; state.searchLoading = false;
        vscode.postMessage({type:'cancelSearch'}); renderResults();
        document.getElementById('searchNotice').textContent = 'Search stopped. Existing results are unchanged.';
      });
      document.getElementById('searchRecovery').addEventListener('click', event => {
        const button = event.target.closest('[data-search-recovery]');
        if (!button) { return; }
        const action = button.dataset.searchRecovery;
        if (action === 'clear') {
          document.getElementById('searchScope').value = 'workspace';
          document.getElementById('searchInclude').value = ''; document.getElementById('searchExclude').value = '';
        } else { els.modeFilter.value = action; }
        syncSearchControls();
        if (!els.query.value.trim()) { els.query.focus(); return; }
        const requestId = ++state.searchRequestId;
        setSearchLoading(els.query.value.trim());
        vscode.postMessage(searchPayload(els.query.value.trim(), requestId));
      });
    }
  `;
}
