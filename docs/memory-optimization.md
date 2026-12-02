# Codegraph Explorer memory optimization

## Graph Explorer in 0.0.71

On 2026-12-01, the installed 0.0.70 and the 0.0.71 build ran in headless Chrome on Windows with their bundled vis-network renderer. Both used the same synthetic list of 10,000 files across ten folders, a display limit of 120 files (133 nodes and 132 edges), reduced motion and a closed minimap. CLI, disk I/O and asynchronous paint time are outside these measurements.

| Operation | 0.0.70 | 0.0.71 |
| --- | ---: | ---: |
| Switch the selected file node | 18.9 ms | 6.5 ms |
| Move to the next page in an open folder’s details | 6.1 ms | 0.3 ms |
| Node and edge records updated per selection switch | 530 | 6 |
| SVG elements retained inside the closed minimap after selection | 265 | 0 |

Each timing is the median of five run medians per build. Each run measured 25 selection switches after five warm-ups and 15 page changes after opening the folder. A separate 12-callee expansion added the same 24 nodes on both builds. The new build sampled just the source coordinate once. The 427,234-byte renderer first loaded when folder exploration began.

## Dashboard and sidebar in 0.0.69

The sidebar follows the compact result toolbar in [Todo Tree](https://github.com/Gruntfuggly/todo-tree#tree-view) and the on-demand detail controls in [Git Graph](https://github.com/mhutchie/vscode-git-graph#features). In Codegraph, filters and the CLI command share one disclosure. The result name opens the source and the adjacent checkbox selects it for copying.

On 2026-12-01, the same completed search with 25 results and a CLI command preview was rendered in Chromium using the installed 0.0.68 and development 0.0.69 sidebar HTML. Distances are CSS pixels from the top of the webview to the first result with search options closed.

| Sidebar width | 0.0.68 | 0.0.69 |
| --- | ---: | ---: |
| 220 px | 571 px | 178 px |
| 300 px | 363 px | 148 px |
| 440 px | 363 px | 148 px |

At all three widths the new sidebar retained checkbox focus after selection, opened the intended source from the adjacent button, and fit horizontally with options open and closed.

[Git Graph](https://github.com/mhutchie/vscode-git-graph#extension-settings) exposes separate initial and subsequent commit load sizes. Codegraph’s CLI returns a flat file list, so the dashboard applies paging between the Extension Host and the webview. The host holds one full filtered list while Indexed Files is visible.

The file-list comparison used the two dashboard panel implementations with identical synthetic CLI responses of 10,003 file records. Opening Search in 0.0.68 enumerated the list once and sent 10,003 records to the webview. In 0.0.69 it enumerated zero times and sent zero records. Opening Indexed Files then sent 25 records at the default page size. Changing pages reused the host list. Leaving the tab released it.

Across five runs per version, the median increase in Node heap after opening Search was 2,801 KiB in 0.0.68 and 2 KiB in 0.0.69. The harness forced GC before and after each load and kept a structured clone of the file payload to model the receiving webview. This measures the cost of retaining file records in the harness. Total VS Code process memory also includes Electron, other extensions, and the renderer.

## Earlier activation and hidden-view measurements

Measured on 2026-10-31 with VS Code 1.144.0 on Windows. The comparison used five isolated VS Code windows, five equivalent minimal workspaces linked to the same `.codegraph` index, empty extension directories, and either the installed 0.0.65 build or the current development extension.

## Results

| Scenario | 0.0.65 | Optimized | Difference |
| --- | ---: | ---: | ---: |
| Five idle Extension Hosts, working set | 1264.5 MiB | 1258.4 MiB | -6.1 MiB |
| Five idle Extension Hosts, private memory | 892.3 MiB | 891.5 MiB | -0.8 MiB |
| Codegraph activation events while idle | 5 | 0 | -100% |
| Five visible Codegraph sidebars, Extension Host working set | 1245.5 MiB | 1233.4 MiB | -12.1 MiB |
| Five visible Codegraph sidebars, Extension Host private memory | 871.7 MiB | 863.1 MiB | -8.6 MiB |
| Five sidebars opened then hidden, all Code processes working set | 5519.6 MiB | 5440.5 MiB | -79.1 MiB |
| Five sidebars opened then hidden, all Code processes private memory | 4086.9 MiB | 3961.8 MiB | -125.1 MiB |

A second six-window check measured the current tab lifecycle directly. With the sidebar visible in three windows and Codegraph never activated in the other three, Extension Host averages were 217.3/142.3 MiB versus 217.7/142.1 MiB (working set/private memory). The difference was within process-measurement noise, so no meaningful per-window increase was detectable for the lightweight sidebar itself.

The same split was then repeated after three windows opened and hid the Codegraph sidebar while three equivalent windows never activated Codegraph. After 45 seconds of settling, the median Extension Host memory was:

| Per-window state | Working set | Private memory |
| --- | ---: | ---: |
| Codegraph never used | 210.9 MiB | 136.3 MiB |
| Codegraph used, then hidden | 212.1 MiB | 137.1 MiB |
| Residual difference | +1.2 MiB | +0.8 MiB |

The full three-window averages were 210.9/135.9 MiB for unused windows and 212.1/137.0 MiB for used-then-hidden windows, a residual of roughly 1 MiB per window. VS Code hosts extensions together in a shared Extension Host process, so these totals include VS Code and built-in extensions and are not a direct heap measurement of this extension alone.

The idle memory totals are dominated by VS Code and built-in extensions, so the small process-total difference is expected. The stronger result is that Codegraph no longer activates, starts its CLI, creates a webview, or loads its UI modules in an unused window. After a sidebar has been used and hidden, private memory was about 25 MiB lower per window in this run.

These numbers are a controlled single-run comparison, not a universal guarantee. Renderer, GPU, allocator, and garbage-collection timing introduce noise. Future checks should use the same window count, settle time, workspace copies, and VS Code build.

## Implemented operating model

- Commands and the Codegraph view activate the extension; merely opening a folder containing `.codegraph` does not.
- Activation performs a cheap availability check only. Status and indexed files are loaded after a Codegraph command or view is used.
- Sidebar, dashboard, graph, and bundled-skill implementations are imported only by the feature that needs them.
- Hidden webviews do not retain their browser context. Extension-side state is posted again when a webview is recreated.
- Hiding the sidebar or a panel invalidates in-flight results, clears result arrays and shared CLI caches, and stops the graph index watcher. Showing it again reloads current data.
- Search results are not buffered for an unopened or hidden sidebar.
- CLI caches use bounded LRU-like TTL storage. Expired, failed, and overflow entries are removed.
- The graph panel cache is bounded to 12 entries with a 30-second TTL and is cleared on disposal or index changes.
- `vis-network.min.js` is served directly from the extension resources through a webview URI instead of being read into an Extension Host string and then copied into HTML.
- Panel, view, watcher, and message subscriptions are disposed with their owning UI object.
- Search UX updates in 0.0.68 reduce dashboard restoration to inputs and selection keys (16 KB maximum). Replaced/hidden/stopped searches abort their owned CLI processes and text scans. Text reads check file size first, allocate at most 1.5 MB, and scan lines without retaining a second full line array. Cancellable jobs bypass shared promise caches so closing one view cannot cancel another view's work.
- Graph UX updates in 0.0.67 keep only UI descriptors (at most 32 KB) through `getState`/`setState`; results, source text, and rendered node arrays are never saved there. History is bounded to eight entries per direction, relationship expansion to twelve steps, base queries to 200 items, and rendered graphs to 400 nodes. Source previews read at most 256 KiB and return at most eight short lines.

## Reference implementations and guidance

- VS Code documents `workspaceContains` as activation whenever a matching workspace is opened, while `onView` activates only when the view is expanded. That makes command/view activation a better fit for an optional explorer: [VS Code activation events](https://code.visualstudio.com/api/references/activation-events).
- VS Code explicitly describes `retainContextWhenHidden` as high-overhead and recommends `getState`/`setState` or extension-side state restoration instead: [VS Code Webview API](https://code.visualstudio.com/api/extension-guides/webview#retaincontextwhenhidden).
- The official webview sample restricts `localResourceRoots`, updates visible panels, and keeps panel-scoped disposables instead of retaining listeners for the extension lifetime: [VS Code webview sample](https://github.com/microsoft/vscode-extension-samples/blob/main/webview-sample/src/extension.ts).
- GitLens registers restoration events for specific graph/settings/timeline webview panel types. It also has always-on Git features, so it still uses `onStartupFinished`; Codegraph Explorer has no equivalent background requirement and can use the stricter command/view-only model: [GitLens package manifest](https://github.com/gitkraken/vscode-gitlens/blob/main/package.json).
- The GitHub Pull Requests extension separates panel restoration through `onWebviewPanel` events and defaults automatic query refresh to disabled (`0`), which supports keeping network/data work tied to visible or explicit user workflows: [GitHub Pull Requests manifest](https://github.com/microsoft/vscode-pull-request-github/blob/main/package.json).
- ESLint validates individual files during editing and makes whole-workspace linting opt-in, a useful precedent for avoiding broad eager scans in developer tooling: [VS Code ESLint README](https://github.com/microsoft/vscode-eslint/blob/main/README.md).

## Regression budget

- An unused Codegraph workspace must produce no Codegraph activation log entry and no Codegraph CLI child process.
- Opening the sidebar may activate the extension, but must not import dashboard or graph modules.
- Hiding a webview must not keep `retainContextWhenHidden` enabled.
- A hidden Codegraph view must not retain incoming search results, result arrays, graph caches, or an index watcher.
- CLI cache sizes must remain bounded under unique searches, and failed or expired entries must be removed.
- A five-window benchmark should be rerun before a release that changes activation, caching, webviews, or graph rendering.
