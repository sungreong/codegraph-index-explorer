const assert = require("node:assert/strict");
const Module = require("node:module");

const loadedRequests = [];
const originalLoad = Module._load;
const disposable = () => ({ dispose() {} });

Module._load = function load(request, parent, isMain) {
  if (request === "vscode") {
    return {
      StatusBarAlignment: { Left: 1 },
      Uri: {
        file: (fsPath) => ({ fsPath }),
        joinPath: (base, ...parts) => ({ fsPath: [base.fsPath, ...parts].join("/") }),
      },
      commands: {
        executeCommand: async () => undefined,
        registerCommand: () => disposable(),
      },
      window: {
        createStatusBarItem: () => ({ show() {}, dispose() {} }),
        registerWebviewViewProvider: () => disposable(),
      },
      workspace: {
        workspaceFolders: [],
        getConfiguration: () => ({ get: (_key, fallback) => fallback }),
        onDidChangeWorkspaceFolders: () => disposable(),
        onDidChangeConfiguration: () => disposable(),
      },
    };
  }

  if (typeof request === "string" && request.startsWith("./")) {
    loadedRequests.push(request);
  }
  return originalLoad(request, parent, isMain);
};

const extension = require("../out/extension");
extension.activate({
  subscriptions: [],
  globalState: { get: () => undefined, update: async () => undefined },
});

for (const heavyModule of [
  "./codegraphPanel",
  "./codegraphGraphPanel",
  "./codegraphSidebarView",
  "./codegraphSkills",
  "./dashboardHtml",
  "./graphHtml",
]) {
  assert.ok(!loadedRequests.includes(heavyModule), `${heavyModule} should not load during activation`);
}

console.log("lazyLoading tests passed");
