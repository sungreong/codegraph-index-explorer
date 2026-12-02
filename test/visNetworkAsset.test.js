const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");

const script = readFileSync("resources/vis-network.min.js", "utf8");
const manifest = readFileSync("package.json", "utf8");
const graphHtmlSource = readFileSync("out/graphHtml.js", "utf8");
const graphPanelSource = readFileSync("out/codegraphGraphPanel.js", "utf8");

assert.ok(script.length > 100000);
assert.match(script, /vis-network/);
assert.match(script, /Network/);
assert.match(script, /DataSet/);
assert.match(script, /globalThis/);
assert.doesNotMatch(graphHtmlSource, /readFileSync|getVisNetworkScript/);
assert.match(graphPanelSource, /asWebviewUri/);
assert.match(graphPanelSource, /vis-network\.min\.js/);
assert.match(manifest, /sync:vis-network/);
assert.match(manifest, /vscode:prepublish.*sync:vis-network/);

console.log("visNetworkAsset tests passed");
