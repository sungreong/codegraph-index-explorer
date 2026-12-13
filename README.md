# Codegraph Explorer

Lightweight VS Code navigation for projects that already use Codegraph. Search
symbols, indexed file text, file paths, callers, callees, and impact from the
dashboard, side bar, or graph view without leaving VS Code.

[Install from the Visual Studio Marketplace](https://marketplace.visualstudio.com/items?itemName=datanewbie-labs.codegraph-index-explorer) or open VS Code Extensions and search for **Codegraph Explorer**.

[Korean README](README.ko.md)

![Codegraph Explorer overview](assets/codegraph-explorer-overview.png)

## Why Install It

Codegraph Explorer is for developers who already have a `.codegraph` index and
want to use that context without leaving VS Code.

- Search indexed symbols, file names, and text matches from the Activity Bar,
  dashboard, or graph view.
- Open results at exact file, line, and column positions.
- Inspect callers, callees, impact, files, and graph relationships.
- Use Graph Explorer to pan, zoom, focus, and inspect Codegraph relationships.
- Copy exact locations or agent-ready prompts when handing context to coding
  agents.
- Stay lightweight: this extension reads your existing Codegraph index instead
  of replacing your parser, indexer, MCP server, or agent workflow.

## What's New in 0.0.71

- Graph Explorer loads its renderer when you start exploring. Switching nodes, paging through a folder’s contents, and expanding relationships reuse the current graph. [Performance measurements](docs/memory-optimization.md#graph-explorer-in-0071)

## Workspace setup

- Open **Codegraph** in the Activity Bar to check the workspace index. If setup is needed, the sidebar offers the relevant steps. Choose a command, press Enter in the project terminal, then select **Check index again** to start searching.

## Sidebar and file browsing

- The sidebar keeps search and results together. Expand **Search options** to change the mode, scope, filters or result limit, or copy the last CLI command.
- In the dashboard, expand **Search options** for the search scope, filters, result limit, impact depth, grouping and CLI preview. Use Left/Right or Home/End on the tabs. Searches finish in the background if you switch tabs. Returning to a saved search restores its page and inspected result when available. The selection count tracks checked rows. With none checked, Copy uses the inspected result.
- Check a result to include it in a copy, or activate its name to open the source. Selection and copy actions appear beside the result count.
- The dashboard reads the file list when you open **Indexed Files**. It sends one page at a time and releases the list when you leave the tab.

## Install

Marketplace:

[datanewbie-labs.codegraph-index-explorer](https://marketplace.visualstudio.com/items?itemName=datanewbie-labs.codegraph-index-explorer)

VS Code:

1. Open Extensions.
2. Search **Codegraph Explorer**.
3. Choose the extension by **DataNewbie Labs**.
4. Click **Install**.

Quick Open:

```text
ext install datanewbie-labs.codegraph-index-explorer
```

If this extension helps you move around Codegraph projects faster, please
install it from the Marketplace and share **Codegraph Explorer** with other
developers who use Codegraph.

## Initial Setup

Codegraph Explorer activates when you use a Codegraph command or open its view,
then checks the workspace for a `.codegraph` directory.

Requirements:

- VS Code `1.92.0` or newer.
- A trusted VS Code workspace.
- Node.js with `npm`, if the Codegraph CLI is not installed yet.
- The `codegraph` CLI available on `PATH`, or configured with
  `codegraph.cliPath`.
- A workspace initialized with Codegraph.

Install the Codegraph CLI first if `codegraph --version` is not found.

If `npm` is not found, install Node.js and npm first. Minimal Linux containers
often do not include them.

Debian/Ubuntu:

```sh
apt-get update
apt-get install -y nodejs npm
```

Alpine:

```sh
apk add --no-cache nodejs npm
```

Fedora/RHEL:

```sh
dnf install -y nodejs npm
```

Windows PowerShell:

```powershell
node --version
npm --version
npm install -g @colbymchenry/codegraph
codegraph --version
```

If PowerShell blocks the npm script shim, verify with `codegraph.cmd --version`
and set `codegraph.cliPath` to the full `codegraph.cmd` path shown by
`where.exe codegraph`.

macOS/Linux:

```sh
node --version
npm --version
npm install -g @colbymchenry/codegraph
codegraph --version
```

For a Debian/Ubuntu-based Dockerfile:

```dockerfile
RUN apt-get update \
  && apt-get install -y --no-install-recommends nodejs npm \
  && npm install -g @colbymchenry/codegraph \
  && rm -rf /var/lib/apt/lists/*
```

If global npm installs need elevated permissions, prefer a user npm prefix over
`sudo`:

```sh
mkdir -p ~/.npm-global
npm config set prefix ~/.npm-global
export PATH="$HOME/.npm-global/bin:$PATH"
npm install -g @colbymchenry/codegraph
codegraph --version
```

Basic setup:

```sh
codegraph --version
codegraph init
```

Then reopen the workspace in VS Code, or run `Codegraph: Refresh` from the
Command Palette after the `.codegraph` directory exists.

If your CLI is not available as `codegraph`, set the path in VS Code settings:

```json
{
  "codegraph.cliPath": "/absolute/path/to/codegraph"
}
```

Optional agent MCP setup:

```sh
codegraph install
```

For non-interactive agent setup, use:

```sh
codegraph install --target auto --location global --yes
```

The VS Code extension can read a local `.codegraph` index without MCP, but MCP
setup lets supported coding agents call Codegraph tools directly.

### MCP PATH Troubleshooting

If MCP logs say:

```text
Connection failed: Executable not found in $PATH: "codegraph"
```

then Codegraph may be installed, but the MCP process cannot find it. For example,
the binary may be at `/root/.local/bin/codegraph` while MCP is configured as
`"command": "codegraph"` and the active `PATH` does not include
`/root/.local/bin`.

Confirm:

```sh
printf '%s\n' "$PATH"
ls -l /root/.local/bin/codegraph 2>/dev/null || true
command -v codegraph || true
```

Ask before changing the environment. Then choose one fix:

```sh
# Option 1: symlink into a directory already on PATH
ln -s /root/.local/bin/codegraph /usr/local/bin/codegraph

# Option 2: add ~/.local/bin to future shells
echo 'export PATH="$HOME/.local/bin:$PATH"' >> ~/.bashrc
export PATH="$HOME/.local/bin:$PATH"
```

Alternatively, edit the MCP config to use the absolute binary path, such as
`/root/.local/bin/codegraph`. Restart or refresh the agent after changing PATH
or MCP config.

## Screenshots

![Search and graph details](assets/codegraph-search-graph-details.png)

![Focused node handoff](assets/codegraph-focused-node-handoff.png)

## Usage

Open a workspace that contains `.codegraph`, then use one of these entry points:

- Activity Bar: `Codegraph`
- Status Bar: `Codegraph`
- Command Palette: `Codegraph: Open Dashboard`
- Command Palette: `Codegraph: Open Graph Explorer`
- Command Palette: `Codegraph: Search Symbols`
- Keyboard: `Ctrl+Alt+G` on Windows/Linux or `Cmd+Alt+G` on macOS

The dashboard and side view show index status, indexed files, search results,
and related Codegraph actions. Selecting a result opens the source file at the
indexed location.

Search modes:

- **Symbols** searches Codegraph symbols and supports the kind filter.
- **Text in files** searches text inside files listed by the current Codegraph
  index.
- **File names** searches indexed file names and paths.
- **Callers**, **Callees**, and **Impact** search relationships for a symbol.

Graph Explorer opens in a separate panel and renders Codegraph relationships
with pan, zoom, node dragging, focus mode, minimap, hover previews, and detail
actions.

Start with **current code**, **function/class search**, or **project folders**. No graph data is loaded on the start screen. Current code uses the word at the cursor to find callers, falling back to a file-path view when no word is selected.

Use **Results** to find and select nodes by name or path with the keyboard, then inspect a short source preview and choose **Open**. Dashed lines show membership or search grouping; arrows show calls or possible impact. **Layout distance** changes the arrangement, while **Relationship depth** controls 1–2 step impact queries.

Use **Back**, **Forward**, and **View → Collapse last expansion** to retrace exploration. Hidden tabs release graph payloads and restore only small UI descriptors, then fetch current data when shown again. **Next 20 items** expands within the 200-item/400-node budget; source previews are limited to eight lines from files up to 256 KiB.

## Commands

`Ctrl+Alt+G` (`Cmd+Alt+G` on macOS) opens a single live search picker. Type a symbol name, use `/filename` for files or `#text` for indexed text, and use the mode buttons to switch. Arrow keys select a result and show a short source preview; Enter opens its location and Escape cancels the search.

Dashboard and sidebar searches support whole-index, current-folder, and current-file scopes. Open a source file first for the latter two. Optional includes/excludes accept comma-separated `*`, `**`, and `?` patterns, such as `src/**/*.ts` and `*.test.ts, **/generated/**`. Use **Group by file**, match highlighting, and the source inspector to compare results. **Stop** cancels the current operation.

Symbol and relationship searches apply scope filters and ranking to up to 200 CLI candidates, so refine the name when a narrow scope returns no results. Text search reads only indexed files up to 1.5 MB. Search restoration saves inputs and selection keys, never result payloads or source text. On Windows, shell punctuation in queries is rejected for command-script wrappers; text mode can search punctuation directly in indexed file contents.

The CLI timeout is 90 seconds for Windows command scripts and 30 seconds for other executables. Stopping a search dismisses it while the extension terminates its process tree on Windows.

| Command | Purpose |
| --- | --- |
| `Codegraph: Open Dashboard` | Open the main Codegraph dashboard. |
| `Codegraph: Open Graph Explorer` | Open the visual graph panel. |
| `Codegraph: Search Symbols` | Search indexed symbols. |
| `Codegraph: Show Status` | Show Codegraph workspace status. |
| `Codegraph: List Indexed Files` | Browse indexed files. |
| `Codegraph: Refresh` | Clear cached extension state and refresh data. |
| `Codegraph: Install Bundled Agent Skills (Choose Destinations)` | Choose one or more workspace destinations for bundled Codegraph skills. The extension only writes to the selected locations. |
| `Codegraph: Copy Agent Setup Prompt` | Copy a safe, agent-ready prompt for installing and initializing Codegraph in the current workspace. |
| `Codegraph: Open Official Setup Guide` | Open the official [colbymchenry/codegraph](https://github.com/colbymchenry/codegraph) repository. |

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `codegraph.searchLimit` | `20` | Maximum number of search results to show. |
| `codegraph.cliPath` | `codegraph` | Command or path used to run the Codegraph CLI. |
| `codegraph.preloadOnActivation` | `false` | Deprecated compatibility setting. Codegraph now loads workspace data only when a command or view is used. |

## Index Freshness

The extension reads whatever the local Codegraph CLI reports. If your Codegraph
setup automatically re-indexes code changes and writes updates into
`.codegraph`, the extension can pick up those updates without rebuilding the
index itself.

- Graph Explorer watches `.codegraph/**` while the panel is open. When index
  files change, it clears extension-side caches, refreshes index metadata,
  shows the index freshness label, and records activity.
- Graph Explorer shows freshness labels such as `Index just now` and
  `Index 5m ago` based on the newest known `.codegraph` database timestamp.
- Dashboard, side view, command palette search, and status bar reads use short
  CLI caches. Status and file caches live for about 5 seconds; search and
  relationship caches live for about 2 seconds.
- `Codegraph: Refresh` clears extension caches and reloads status/sidebar data.

The extension does not start or manage Codegraph auto-sync. That remains the
responsibility of your Codegraph CLI, MCP, or daemon setup.

## Positioning

Many CodeGraph-style extensions include their own parser, indexer, language
server, MCP server, memory layer, or AI summary workflow. This extension is
deliberately narrower:

- It activates only when a Codegraph command or view is used, then checks the workspace for `.codegraph`.
- Hidden Codegraph views release result data, caches, webview state, and graph watchers, then reload when shown again.
- It calls the local `codegraph` CLI and renders the returned JSON.
- It focuses on fast navigation, indexed file discovery, callers, callees,
  impact, and graph browsing inside VS Code.
- It helps hand selected Codegraph results to coding agents by copying exact
  locations or a structured prompt.
- It stays small enough to use beside any existing Codegraph setup instead of
  owning the whole indexing pipeline.

This project is best described as a Codegraph index explorer and agent handoff
tool, not an official Codegraph sub-extension.

## Development

Install dependencies and copy the packaged webview dependency:

```sh
npm install
npm run sync:vis-network
```

Common development commands:

```sh
npm run compile
npm test
npm run test:extension
npm run package
```

Open this folder in VS Code and press `F5` to launch an Extension Development
Host.

See [the memory optimization report](docs/memory-optimization.md) for the multi-window benchmark, operating model, and reference implementations used by the extension.

## Packaging

Create a local VSIX for development or installation testing:

```sh
npm run package
```

Install the generated `.vsix` from VS Code with
`Extensions: Install from VSIX`.

Public releases use a source-first flow:

1. Update `package.json`, `package-lock.json`, and `CHANGELOG.md` in a release
   pull request, then run `npm run package`.
2. Merge the verified release source into `main` and create the matching
   annotated `v<version>` tag.
3. Let the tag workflow build the VSIX and create the GitHub Release with a
   SHA-256 checksum.
4. Upload that exact GitHub Release VSIX to the Visual Studio Marketplace.
5. Verify the published Marketplace version.

Do not rebuild the Marketplace package from another commit. Before creating the
release pull request:

- Confirm the `publisher` value in `package.json` matches the Marketplace
  publisher account.
- Confirm repository, homepage, and issue tracker metadata point at the public
  GitHub repository.
- Run `npm run package`.
- Confirm `package.json`, `package-lock.json`, and the first `CHANGELOG.md`
  version agree.
- Confirm generated `.vsix` files, local `.codegraph` indexes, test artifacts,
  `out`, and `node_modules` are not committed.
- Confirm generated `.vsix` files, local `.codegraph` indexes, test artifacts,
  and `node_modules` are not committed.

## Repository Contents

- `src/` - extension source code.
- `resources/` - packaged extension assets and bundled Codegraph skill.
- `scripts/` - maintenance and validation scripts.
- `test/` - unit, package, asset, graph, and extension smoke tests.
- `CHANGELOG.md` - release history.
- `README.ko.md` - Korean guide for users.

## License

MIT
