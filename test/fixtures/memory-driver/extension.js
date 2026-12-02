const vscode = require("vscode");

async function activate() {
  const workspacePath = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath || "no-workspace";
  const command = process.env.CODEGRAPH_MEMORY_DRIVER_COMMAND;
  const workspacePattern = process.env.CODEGRAPH_MEMORY_DRIVER_WORKSPACE_PATTERN;
  const shouldRun = Boolean(command) && (!workspacePattern || new RegExp(workspacePattern, "i").test(workspacePath));
  if (shouldRun) {
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    await vscode.commands.executeCommand(command);

    const followupCommand = process.env.CODEGRAPH_MEMORY_DRIVER_FOLLOWUP;
    if (followupCommand) {
      await new Promise((resolve) => setTimeout(resolve, 4_000));
      await vscode.commands.executeCommand(followupCommand);
    }
  }

  await new Promise((resolve) => setTimeout(resolve, 3_000));
  const memory = process.memoryUsage();
  const toMiB = (bytes) => Math.round((bytes / 1024 / 1024) * 10) / 10;
  console.log(`[codegraph-memory] workspace=${workspacePath} active=${shouldRun} rssMiB=${toMiB(memory.rss)} heapUsedMiB=${toMiB(memory.heapUsed)} externalMiB=${toMiB(memory.external)}`);
}

module.exports = { activate };
