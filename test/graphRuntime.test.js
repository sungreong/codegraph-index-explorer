const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const vm = require("node:vm");
const { getCodegraphCommandCandidates, getCodegraphInvocation } = require("../out/codegraphCommand");
const { getGraphScript } = require("../out/graphScript");

function runCodegraph(args) {
  const candidates = getCodegraphCommandCandidates("codegraph");
  let lastError;
  for (const command of candidates) {
    try {
      const invocation = getCodegraphInvocation(command, args);
      return execFileSync(invocation.command, invocation.args, {
        encoding: "utf8",
        maxBuffer: 10 * 1024 * 1024,
      });
    } catch (error) {
      lastError = error;
      if (error && error.code !== "ENOENT") {
        throw error;
      }
    }
  }
  throw lastError;
}

function createElement(id, value = "") {
  return {
    id,
    value,
    textContent: "",
    innerHTML: "",
    hidden: false,
    disabled: false,
    open: false,
    dataset: {},
    options: [],
    listeners: {},
    clientWidth: 1600,
    clientHeight: 1000,
    focus() { this.focused = true; },
    appendChild(child) { this.options.push(child); },
    classList: {
      values: new Set(),
      add(...names) {
        names.forEach((name) => this.values.add(name));
      },
      remove(...names) {
        names.forEach((name) => this.values.delete(name));
      },
      toggle(name, enabled) {
        if (enabled) {
          this.values.add(name);
        } else {
          this.values.delete(name);
        }
      },
    },
    addEventListener(type, handler) {
      this.listeners[type] = handler;
    },
    setAttribute(name, value) {
      this[name] = value;
    },
    contains() {
      return false;
    },
    querySelector() {
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };
}

function createSelect(id, value, options) {
  const element = createElement(id, value);
  element.tagName = 'SELECT';
  element.options = options.map((item) => ({ value: String(item) }));
  return element;
}

function createRuntime(positionForNode, savedState, preloadRenderer = true) {
  let persisted = savedState;
  const posted = [];
  const networks = [];
  const messageHandlers = [];
  const elements = new Map();
  const defaults = {
    query: "",
    source: "files",
    mode: "symbols",
    kind: "",
    layout: "force",
    depthMode: "1",
    spacingMode: "1",
    labelMode: "focus",
    filePattern: "",
    limit: "80",
    relationDepth: "1",
  };
  const selectOptions = {
    source: ["files", "search"],
    mode: ["symbols", "text", "files", "callers", "callees", "impact"],
    kind: ["", "function", "method", "class", "variable", "route"],
    layout: ["radial", "flow", "layered", "bundle", "columns", "force"],
    depthMode: ["0.65", "1", "1.45"],
    spacingMode: ["0.82", "1", "1.25"],
    labelMode: ["focus", "all", "minimal"],
    limit: ["20", "40", "80", "120", "200"],
    relationDepth: ["1", "2"],
  };

  const ids = [
    "workspace",
    "summary",
    "indexFreshness",
    "graphActivity",
    "refreshGraphActivity",
    "activityPanel",
    "refreshActivityPanel",
    "activityList",
    "graphModeBar",
    "graphForm",
    "toggleControls",
    "toggleDetailsTop",
    "query",
    "source",
    "mode",
    "kind",
    "layout",
    "depthMode",
    "spacingMode",
    "labelMode",
    "filePattern",
    "limit",
    "viewActions",
    "exportActions",
    "advancedControls",
    "stepLimitDown",
    "resetView",
    "fitView",
    "toggleMotion",
    "toggleOrbit",
    "toggleFocus",
    "clearFocus",
    "toggleDetails",
    "toggleHelp",
    "closeHelp",
    "toggleLegend",
    "toggleMiniMap",
    "toggleClusters",
    "exportPng",
    "exportJson",
    "copyMarkdown",
    "hoverTip",
    "graphInsight",
    "graphStats",
    "shortcutOverlay",
    "miniMap",
    "clusterOverlay",
    "graphNetwork",
    "details",
    "showLess",
    "showMore",
    "showAll",
    "openSource",
    "copyNodeLocation",
    "showFullGraph",
    "showClusterList",
    "showOnlyGroup",
    "centerNode",
    "stabilizeNode",
    "prevNeighbors",
    "nextNeighbors",
    "prevClusterNodes",
    "nextClusterNodes",
  ];

  ids.forEach((id) => {
    elements.set(
      id,
      selectOptions[id]
        ? createSelect(id, defaults[id], selectOptions[id])
        : createElement(id, defaults[id] || ""),
    );
  });

  class FakeDataSet {
    constructor(items) {
      this.items = items;
      this.updatedIds = [];
    }

    update(items) {
      const existing = new Map(this.items.map((item) => [item.id, item]));
      this.updatedIds = items.map(item => item.id);
      for (const item of items) { existing.set(item.id, { ...existing.get(item.id), ...item }); }
      this.items = [...existing.values()];
    }
  }

  class FakeNetwork {
    constructor(container, data, options) {
      this.container = container;
      this.data = data;
      this.options = options;
      this.handlers = {};
      this.destroyed = false;
      networks.push(this);
    }

    on(type, handler) {
      this.handlers[type] = handler;
    }

    once(type, handler) {
      this.handlers[type] = handler;
      if (type === "afterDrawing") {
        handler();
      }
    }

    destroy() {
      this.destroyed = true;
    }

    setOptions(options) {
      this.options = { ...this.options, ...options };
    }

    stabilize() {}
    stopSimulation() {}
    redraw() {}
    fit() {}
    focus() {}
    moveTo() {}
    selectNodes() {}
    unselectAll() {}

    getScale() {
      return 1;
    }

    getViewPosition() {
      return { x: 0, y: 0 };
    }

    getPositions(ids) {
      return Object.fromEntries(this.data.nodes.items.map((node, index) => [
        node.id,
        positionForNode ? positionForNode(node, index) : { x: index * 10, y: index * 5 },
      ]).filter(([id]) => !ids || ids.includes(id)));
    }

    canvasToDOM(point) {
      return { x: point.x + 240, y: point.y + 180 };
    }
  }

  const context = {
    console,
    Set,
    Map,
    Date,
    Math,
    Number,
    String,
    Boolean,
    RegExp,
    JSON,
    TextEncoder,
    navigator: { clipboard: { writeText: async () => undefined } },
    acquireVsCodeApi: () => ({
      getState: () => persisted,
      setState: (value) => { persisted = JSON.parse(JSON.stringify(value)); },
      postMessage(message) {
        posted.push(message);
      },
    }),
    requestAnimationFrame(callback) {
      callback();
    },
    setTimeout(callback) {
      callback();
    },
    getComputedStyle: () => ({
      getPropertyValue: () => "",
    }),
    vis: {
      DataSet: FakeDataSet,
      Network: FakeNetwork,
    },
  };

  context.window = {
    matchMedia: () => ({ matches: true }),
    addEventListener(type, handler) {
      if (type === "message") {
        messageHandlers.push(handler);
      }
    },
  };
  const renderer = context.vis;
  const scripts = [];
  if (!preloadRenderer) { delete context.vis; }
  context.document = {
    currentScript: { nonce: 'fixture', dataset: { rendererUri: 'local-renderer.js' } },
    head: { appendChild(script) { scripts.push(script); } },
    body: createElement("body"),
    addEventListener() {},
    getElementById(id) {
      if (!elements.has(id)) { elements.set(id, createElement(id)); }
      return elements.get(id);
    },
    createElement() {
      return { ...createElement("created"), remove() {} };
    },
  };

  vm.runInNewContext(getGraphScript(), context);

  return {
    elements,
    networks,
    posted,
    context,
    scripts,
    finishRenderer(ok) {
      if (ok) { context.vis = renderer; }
      scripts.at(-1)[ok ? 'onload' : 'onerror']();
    },
    get savedState() { return persisted; },
    send(message) {
      messageHandlers.forEach((handler) => handler({ data: message }));
    },
  };
}

const runtime = createRuntime();

assert.equal(runtime.posted[0]?.type, "ready");

runtime.send({
  type: "state",
  workspaceName: "156-mkt-msg-improve-3",
  workspacePath: "C:/Users/leesu/Documents/ProjectLOCA/loca-genai/issues/156-mkt-msg-improve-3",
});

runtime.send({
  type: "filesResults",
  files: [
    { path: "src/loca_genai/workflows/nodes/mktmsg/logic/query_router_logic.py", language: "python", symbols: 18 },
    { path: "src/loca_genai/workflows/nodes/meeting_room_assistant/utils_llm/query_router.py", language: "python", symbols: 12 },
    { path: "src/loca_genai/workflows/graphs/mktmsg/mkt_msg_graph.py", language: "python", symbols: 9 },
  ],
});

assert.equal(runtime.networks.length, 1, "filesResults should create a vis.Network graph");
assert.ok(runtime.networks[0].data.nodes.items.length >= 12, "file paths should render root, directories, and files");
assert.ok(runtime.networks[0].data.edges.items.length > 0, "file graph should render edges");
assert.match(runtime.elements.get("summary").textContent, /nodes \| .*edges/);
assert.doesNotMatch(runtime.elements.get("graphNetwork").innerHTML, /Loading Graph Explorer/);

const partialRuntime = createRuntime();
partialRuntime.send({ type: "state", workspaceName: "workspace", workspacePath: "C:/workspace" });
partialRuntime.send({
  type: "filesResults",
  files: Array.from({ length: 100 }, (_, index) => ({
    path: `src/backend/api/v1/file_${String(index).padStart(3, "0")}.py`,
    language: "python",
    symbols: 1,
  })),
});
partialRuntime.networks[0].handlers.selectNode({ nodes: ["dir:src/backend/api/v1"] });
assert.match(partialRuntime.elements.get("details").innerHTML, /Connected/);
assert.match(partialRuntime.elements.get("details").innerHTML, /20 not rendered/);
assert.match(partialRuntime.elements.get("details").innerHTML, /100/);

const clusterRuntime = createRuntime((node, index) => {
  if (node.id === "file:.agents/skills/design/a.md") {
    return { x: 500, y: 500 };
  }
  if (node.id === "dir:.agents/skills/design") {
    return { x: 24, y: 18 };
  }
  return { x: index * 8, y: index * 4 };
});
clusterRuntime.send({ type: "state", workspaceName: "workspace", workspacePath: "C:/workspace" });
clusterRuntime.send({
  type: "filesResults",
  files: [
    { path: ".agents/skills/root-a.md", language: "markdown", symbols: 1 },
    { path: ".agents/skills/root-b.md", language: "markdown", symbols: 1 },
    { path: ".agents/skills/root-c.md", language: "markdown", symbols: 1 },
    { path: ".agents/skills/design/a.md", language: "markdown", symbols: 1 },
  ],
});
clusterRuntime.context.selectCluster(".agents/skills", "agents/skills");
const clusterNodesById = new Map(clusterRuntime.networks[0].data.nodes.items.map((node) => [node.id, node]));
assert.equal(clusterNodesById.get("file:.agents/skills/design/a.md").hidden, true, "cluster click should hide child path nodes outside the visual hull");
assert.equal(clusterNodesById.get("file:.agents/skills/root-a.md").hidden, false, "cluster click should keep nodes inside the visual hull");
const hiddenEdgeToOutsideNode = clusterRuntime.networks[0].data.edges.items.find((edge) => edge.to === "file:.agents/skills/design/a.md");
assert.equal(hiddenEdgeToOutsideNode.hidden, true, "cluster click should hide edges whose endpoint is outside the active hull");

const searchRuntime = createRuntime();
searchRuntime.elements.get("source").value = "search";
searchRuntime.elements.get("query").value = "query_router";
searchRuntime.send({ type: "state", workspaceName: "workspace", workspacePath: "C:/workspace", indexUpdatedAt: Date.now() });
searchRuntime.send({
  type: "graphResults",
  results: [
    { name: "query_router_node", kind: "function", file: "src/loca_genai/workflows/nodes/mktmsg/mkt_msg_nodes.py", line: 504 },
    { name: "_determine_route", kind: "function", file: "src/loca_genai/workflows/nodes/mktmsg/logic/query_router_logic.py", line: 36 },
  ],
});

assert.equal(searchRuntime.networks.length, 1, "graphResults should create a vis.Network graph");
assert.equal(searchRuntime.networks[0].data.nodes.items.length, 5, "search graph should render root, symbols, and files");
assert.ok(searchRuntime.networks[0].data.edges.items.length > 0, "search graph should render edges");
assert.match(searchRuntime.elements.get("graphInsight").innerHTML, /Search matches for query_router/);
assert.match(searchRuntime.elements.get("graphActivity").textContent, /Loaded graph results/);
assert.match(searchRuntime.elements.get("indexFreshness").textContent, /Index/);
searchRuntime.send({ type: "indexChanged", indexUpdatedAt: Date.now() });
assert.match(searchRuntime.elements.get("activityList").innerHTML, /Codegraph index changed/);
searchRuntime.elements.get("refreshGraphActivity").listeners.click();
assert.equal(searchRuntime.posted.at(-1).type, "search");
assert.equal(searchRuntime.posted.at(-1).force, true);

// The start screen must remain idle, and restoration must retain only small descriptors.
const welcome = createRuntime();
welcome.send({ type: 'state' });
welcome.send({ type: 'state', workspacePath: 'C:/workspace', currentFile: { path: 'src/a.ts', symbol: 'load' } });
assert.equal(welcome.elements.get('graphWelcome').hidden, false);
assert.equal(welcome.posted.filter((item) => ['search', 'loadFiles'].includes(item.type)).length, 0);
welcome.elements.get('startCurrentFile').listeners.click();
assert.equal(welcome.posted.at(-1).type, 'search');
assert.equal(welcome.posted.at(-1).query, 'load');
assert.equal(welcome.posted.at(-1).mode, 'callers');
assert.equal(welcome.posted.at(-1).depth, 1);

const sample = [
  { name: 'load', file: 'src/a.ts', line: 5, column: 1 },
  { name: 'load', file: 'src/b.ts', line: 5, column: 1 },
];
const identity = createRuntime();
identity.send({ type: 'state', workspacePath: 'C:/workspace' });
identity.elements.get('source').value = 'search';
identity.elements.get('query').value = 'load';
identity.send({ type: 'graphResults', requestId: 1, results: sample });
const symbols = vm.runInNewContext('state.graph.nodes.filter(n => n.type === "symbol")', identity.context);
assert.equal(symbols.length, 2, 'same-name symbols at the same line in different files must remain distinct');
const first = symbols[0];
const nodeItems = identity.elements.get('nodeListItems');
const pressed = createElement('node');
pressed.dataset.listNode = first.id;
nodeItems.querySelectorAll = () => [pressed];
let listRenders = 0;
Object.defineProperty(nodeItems, 'innerHTML', {set() { listRenders++; }});
identity.context.selectNode(first);
assert.equal(listRenders, 0, 'selection preserves the focused list button');
assert.equal(pressed['aria-pressed'], 'true');
identity.context.resetSelection();
assert.equal(pressed['aria-pressed'], 'false');
identity.context.selectNode(first);
assert.match(identity.elements.get('details').innerHTML, /sourcePreview/);
assert.match(identity.elements.get('details').innerHTML, /src\/a.ts:5/);
identity.context.expandFromNode(first, 'callees');
const stepRequest = identity.posted.at(-1);
identity.send({ ...stepRequest, results: [{ name:'load', file:'src/b.ts', line:5 }], type: 'expandedNode' });
assert.equal(vm.runInNewContext('state.graph.nodes.filter(n => n.type === "symbol").length', identity.context), 2,
  'expanding another relation must reuse an existing symbol');
assert.equal(identity.elements.get('collapseExpansion').disabled, false);
assert.ok(identity.savedState.view.expansions.length === 1);
assert.ok(JSON.stringify(identity.savedState).length < 32000);
assert.equal(identity.savedState.view.files, undefined);
assert.equal(identity.savedState.view.results, undefined);
identity.elements.get('mode').value = 'callers';
const baseMeaning = vm.runInNewContext('graphMeaningText(state.graph, nodeTypeCounts(state.graph))', identity.context);
assert.match(baseMeaning, /^2 caller symbols/, 'callee expansion must not increase the base caller count');
identity.elements.get('mode').value = 'symbols';

const saved = JSON.parse(JSON.stringify(identity.savedState));
const restored = createRuntime(undefined, saved);
restored.send({ type: 'state', workspacePath: 'C:/workspace' });
assert.equal(restored.posted.at(-1).type, 'search');
assert.equal(restored.posted.at(-1).query, 'load');
restored.send({ type: 'graphResults', requestId: 1, results: sample });
const replay = restored.posted.findLast((item) => item.type === 'expandNode');
assert.ok(replay, 'restoration should replay bounded expansion descriptors after the base graph arrives');
restored.send({ ...replay, type: 'expandedNode', results: [sample[1]] });
assert.equal(vm.runInNewContext('state.selectedId', restored.context), first.id);
assert.equal(restored.elements.get('graphBack').disabled, false);
restored.elements.get('collapseExpansion').listeners.click();
restored.send({ type: 'graphResults', requestId: 2, results: sample });
assert.equal(restored.savedState.view.expansions.length, 0, 'collapse must remove the expansion descriptor');
restored.elements.get('graphBack').listeners.click();
restored.send({ type: 'graphResults', requestId: 3, results: sample });
const undoReplay = restored.posted.findLast((item) => item.type === 'expandNode');
restored.send({ ...undoReplay, type: 'expandedNode', results: [sample[1]] });
assert.equal(restored.savedState.view.expansions.length, 1, 'Back must restore a collapsed expansion');
assert.equal(restored.elements.get('graphForward').disabled, false);
restored.elements.get('graphForward').listeners.click();
restored.send({ type: 'graphResults', requestId: 4, results: sample });
assert.equal(restored.savedState.view.expansions.length, 0, 'Forward must redo collapse');

const differentWorkspace = createRuntime(undefined, saved);
differentWorkspace.send({ type: 'state', workspacePath: 'C:/other-workspace' });
assert.equal(differentWorkspace.elements.get('graphWelcome').hidden, false, 'never restore another workspace');
assert.equal(differentWorkspace.posted.length, 1);

const switched = createRuntime();
switched.send({type:'state', workspacePath:'C:/workspace', currentFile:{path:'old.ts'}});
switched.elements.get('startFolders').listeners.click();
switched.send({type:'filesResults', files:[{path:'src/old.ts'}]});
switched.send({type:'state', workspacePath:'C:/next'});
assert.equal(switched.elements.get('graphWelcome').hidden, false);
assert.equal(switched.elements.get('startCurrentFile').disabled, true);
assert.equal(vm.runInNewContext('state.graph.nodes.length', switched.context), 0);
assert.equal(vm.runInNewContext('undoViews.length', switched.context), 0);

const paged = createRuntime();
paged.send({ type: 'state', workspacePath: 'C:/workspace' });
paged.elements.get('startFolders').listeners.click();
paged.send({ type: 'filesResults', files: Array.from({length: 500}, (_, i) => ({path: 'src/f' + i + '.ts'})) });
assert.match(paged.elements.get('nodeListCount').textContent, /page 1/);
const moreNode = vm.runInNewContext('state.graph.nodes.find(n => n.type === "more")', paged.context);
paged.context.expandGraphLimit(moreNode);
assert.equal(paged.elements.get('limit').value, '100', 'more should add 20 items');
for (let i = 0; i < 15; i++) { paged.context.expandGraphLimit(moreNode); }
assert.equal(Number(paged.elements.get('limit').value), 200, 'more must respect the 200-item budget');
assert.ok(vm.runInNewContext('state.graph.nodes.length', paged.context) <= 400);
assert.equal(paged.networks.at(-1).options.physics.enabled, false, 'physics must be paused by default');
const networksBeforeLayout = paged.networks.length;
paged.elements.get('layout').value = 'layered';
paged.elements.get('layout').listeners.change();
assert.equal(paged.networks.length, networksBeforeLayout, 'changing layout must retain the existing network');
// Intermediate 20-item limits must survive a fresh webview, not fall back to standard select options.
paged.elements.get('limit').value = '100';
paged.context.persistView();
const restoredLimit = createRuntime(undefined, paged.savedState);
restoredLimit.send({type:'state', workspacePath:'C:/workspace'});
assert.equal(restoredLimit.elements.get('limit').value, '100');
const previewRequests = identity.posted.filter(item => item.type === 'previewSource');
const latestPreview = previewRequests.at(-1);
identity.send({ ...latestPreview, type:'sourcePreview', text:'current snippet' });
assert.equal(identity.elements.get('sourcePreview').textContent, 'current snippet');
identity.send({ ...latestPreview, type:'sourcePreview', requestId:latestPreview.requestId - 1, text:'stale snippet' });
assert.equal(identity.elements.get('sourcePreview').textContent, 'current snippet');
identity.elements.get('graphHome').listeners.click();
identity.send({type:'graphResults',requestId:999,results:sample});
assert.equal(vm.runInNewContext('state.graph.nodes.length', identity.context),0, 'late results must not replace the start screen');
assert.equal(vm.runInNewContext('state.nodeData', identity.context),null, 'returning to Start must release rendered payloads');
const oversized = createRuntime();
oversized.send({type:'state',workspacePath:'C:/workspace'});
oversized.elements.get('startFolders').listeners.click();
oversized.elements.get('limit').value = '200';
oversized.send({type:'filesResults', files:Array.from({length:200},(_,i)=>({path:'dir'+i+'/nested/file.ts'}))});
assert.ok(vm.runInNewContext('state.graph.nodes.length',oversized.context)<=400);
assert.ok(vm.runInNewContext('state.graph.omitted',oversized.context)>0,'node budget must report omitted items accurately');

const navigation = createRuntime();
navigation.send({ type: 'state', workspacePath: '/workspace' });
const files = Array.from({ length: 300 }, (_, i) => ({ path: 'src/file' + i + '.ts' }));
navigation.send({ type: 'filesResults', files });
const graphNetwork = navigation.networks[0];
const clickNode = id => graphNetwork.handlers.selectNode({ nodes: [id] });
clickNode('file:src/file0.ts');
graphNetwork.handlers.deselectNode({ nodes: ['file:src/file1.ts'] });
clickNode('file:src/file1.ts');
assert.ok(graphNetwork.data.nodes.updatedIds.length <= 3, 'switching leaves should update only both neighborhoods');
assert.equal(graphNetwork.data.nodes.items.find(n => n.id === 'file:src/file0.ts').opacity, 0.48);
assert.equal(graphNetwork.data.nodes.items.find(n => n.id === 'file:src/file1.ts').opacity, 1);
const snapshot = () => JSON.stringify([graphNetwork.data.nodes.items, graphNetwork.data.edges.items]);
const incremental = snapshot();
navigation.context.updateFocusStyles();
assert.equal(snapshot(), incremental, 'incremental styling must match a complete refresh');
navigation.elements.get('labelMode').value = 'all';
navigation.elements.get('labelMode').listeners.change({type:'change'});
assert.equal(graphNetwork.data.nodes.items.find(n => n.id === 'file:src/file0.ts').label, 'file0.ts');
assert.equal(navigation.elements.get('miniMap').innerHTML, '', 'closed minimaps should allocate no SVG');
navigation.context.setMiniMapOpen(true);
assert.match(navigation.elements.get('miniMap').innerHTML, /<circle/);
navigation.context.setMiniMapOpen(false);
assert.equal(navigation.elements.get('miniMap').innerHTML, '');
graphNetwork.handlers.deselectNode({ nodes: [] });
assert.equal(graphNetwork.data.nodes.items.find(n => n.id === 'file:src/file0.ts').opacity, 1);
clickNode('file:src/file2.ts');
navigation.elements.get('toggleFocus').listeners.click();
assert.equal(graphNetwork.data.nodes.items.find(n => n.id === 'file:src/file0.ts').hidden, true);
graphNetwork.handlers.deselectNode({ nodes: [] });
assert.equal(graphNetwork.data.nodes.items.find(n => n.id === 'file:src/file0.ts').hidden, false);
clickNode('dir:src');
const listing = vm.runInNewContext('state.graph.directoryListing', navigation.context);
navigation.elements.get('nextNeighbors').listeners.click();
assert.equal(vm.runInNewContext('state.graph.directoryListing', navigation.context), listing);
assert.match(navigation.elements.get('details').innerHTML, /7-12 \/ 300/);
navigation.send({type:'filesResults',files:[{path:'src/new.ts'}]});
navigation.networks.at(-1).handlers.selectNode({ nodes: ['dir:src'] });
assert.match(navigation.elements.get('details').innerHTML, /new\.ts/);
assert.doesNotMatch(navigation.elements.get('details').innerHTML, /file0\.ts/);

const expansion = createRuntime();
expansion.send({type:'state', workspacePath:'/workspace'});
expansion.elements.get('source').value = 'search';
expansion.elements.get('query').value = 'load';
expansion.send({type:'graphResults', results:sample});
const source = vm.runInNewContext('state.graph.nodes.find(n => n.type === "symbol")', expansion.context);
const expNetwork = expansion.networks[0];
const getPositions = expNetwork.getPositions.bind(expNetwork);
const anchors = [];
expNetwork.getPositions = ids => {
  if (ids) { anchors.push(...ids); }
  return getPositions(ids);
};
const extra = Array.from({length:12}, (_, i) => ({name:'child'+i, file:'src/child'+i+'.ts', line:1}));
expansion.send({type:'expandedNode', sourceId:source.id, query:source.label, mode:'callees', results:extra});
assert.deepEqual(anchors, [source.id], 'all new nodes in one expansion share one sampled anchor');
assert.equal(expansion.context.findNode('file:src/child11.ts').label, 'child11.ts');
assert.equal(expNetwork.data.nodes.items.length, vm.runInNewContext('state.graph.nodes.length', expansion.context));
assert.match(oversized.elements.get('graphStatus').textContent,/400/);
const realWorkspace = process.env.CODEGRAPH_RUNTIME_WORKSPACE;
if (realWorkspace) {
  const files = JSON.parse(runCodegraph([
    "files",
    "--json",
    "--path",
    realWorkspace,
    "--format",
    "flat",
  ])).map((item) => ({
    path: item.path || item.file || item.filePath || item.relativePath,
    language: item.language || item.lang,
    symbols: item.symbols || item.symbolCount || item.nodeCount || item.nodes,
  })).filter((item) => item.path);

  const realFilesRuntime = createRuntime();
  realFilesRuntime.send({
    type: "state",
    workspaceName: realWorkspace.split(/[\\/]/).filter(Boolean).pop(),
    workspacePath: realWorkspace,
  });
  realFilesRuntime.send({ type: "filesResults", files });

  assert.ok(files.length > 0, "real Codegraph workspace should return indexed files");
  assert.equal(realFilesRuntime.networks.length, 1, "real indexed files should create a graph");
  assert.ok(realFilesRuntime.networks[0].data.nodes.items.length > 0, "real file graph should render nodes");
  assert.ok(realFilesRuntime.networks[0].data.edges.items.length > 0, "real file graph should render edges");

  const queryResults = JSON.parse(runCodegraph([
    "query",
    "--json",
    "--path",
    realWorkspace,
    "--limit",
    "20",
    "query_router",
  ])).map((item) => {
    const node = item.node || item;
    return {
      name: node.name || node.qualifiedName || node.label || node.filePath,
      kind: node.kind || node.type,
      file: node.file || node.path || node.filePath || node.relativePath,
      line: node.line || node.startLine || node.lineNumber,
    };
  }).filter((item) => item.name && item.file);

  const realSearchRuntime = createRuntime();
  realSearchRuntime.elements.get("source").value = "search";
  realSearchRuntime.elements.get("query").value = "query_router";
  realSearchRuntime.send({
    type: "state",
    workspaceName: realWorkspace.split(/[\\/]/).filter(Boolean).pop(),
    workspacePath: realWorkspace,
  });
  realSearchRuntime.send({ type: "graphResults", results: queryResults });

  assert.ok(queryResults.length > 0, "real Codegraph query should return query_router results");
  assert.equal(realSearchRuntime.networks.length, 1, "real query_router results should create a graph");
  assert.ok(realSearchRuntime.networks[0].data.nodes.items.length > 0, "real search graph should render nodes");
  assert.ok(realSearchRuntime.networks[0].data.edges.items.length > 0, "real search graph should render edges");
  console.log(`real Codegraph runtime graph passed: ${files.length} files, ${queryResults.length} query_router results`);
}

async function testRendererLifecycle() {
  const deferred = createRuntime(undefined, undefined, false);
  deferred.send({type:'state', workspacePath:'/repo'});
  assert.equal(deferred.scripts.length, 0);
  deferred.elements.get('startFolders').listeners.click();
  deferred.send({type:'filesResults', files:[{path:'src/a.ts'}]});
  assert.equal(deferred.scripts.length, 1, 'request and response must share the renderer load');
  assert.equal(deferred.scripts[0].nonce, 'fixture');
  assert.equal(deferred.scripts[0].src, 'local-renderer.js');
  deferred.elements.get('graphHome').listeners.click();
  deferred.finishRenderer(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(deferred.networks.length, 0, 'late renderer must not replace the start screen');

  const retry = createRuntime(undefined, undefined, false);
  retry.send({type:'state', workspacePath:'/repo'});
  retry.elements.get('startFolders').listeners.click();
  retry.send({type:'filesResults', files:[{path:'src/a.ts'}]});
  retry.finishRenderer(false);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(retry.elements.get('graphStats').textContent, /renderer failed to load/i);
  retry.context.requestGraphData();
  retry.send({type:'filesResults', files:[{path:'src/a.ts'}]});
  retry.finishRenderer(true);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(retry.networks.length, 1);
}
testRendererLifecycle().then(() => console.log("graphRuntime tests passed")).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
