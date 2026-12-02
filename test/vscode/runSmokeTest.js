const path = require("node:path");
const { runTests } = require("@vscode/test-electron");

async function main() {
  const extensionDevelopmentPath = path.resolve(__dirname, "..", "..");
  const extensionTestsPath = path.resolve(__dirname, "suite", "index.js");
  const vscodeExecutablePath = process.env.VSCODE_EXECUTABLE_PATH;

  await runTests({
    extensionDevelopmentPath,
    extensionTestsPath,
    launchArgs: [extensionDevelopmentPath, "--disable-workspace-trust"],
    ...(vscodeExecutablePath ? { vscodeExecutablePath } : {}),
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
