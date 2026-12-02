export function getGraphUxStyles(): string {
  return `
    .graph-welcome { position: absolute; z-index: 8; inset: 0; overflow: auto; padding: clamp(18px, 5vw, 64px); background: var(--vscode-editor-background); }
    .graph-welcome h2 { margin: 0 0 8px; font-size: 20px; }
    .graph-welcome p { color: var(--vscode-descriptionForeground); }
    .graph-welcome button { display: block; text-align: left; width: min(100%, 520px); margin: 12px 0; padding: 16px; border: 1px solid var(--vscode-panel-border); background: var(--vscode-sideBar-background); color: var(--vscode-foreground); }
    .graph-welcome strong, .graph-welcome span { display: block; }
    .graph-welcome span { margin-top: 6px; color: var(--vscode-descriptionForeground); line-height: 1.5; white-space: normal; }
    .node-list { position: absolute; z-index: 7; top: 60px; left: 8px; bottom: 100px; width: min(330px, calc(100% - 16px)); padding: 12px; overflow: auto; border: 1px solid var(--vscode-panel-border); background: var(--vscode-sideBar-background); }
    .node-list input { width: 100%; margin: 8px 0; }
    .node-list-item { display: block; text-align: left; width: 100%; padding: 9px; margin-top: 5px; color: var(--vscode-foreground); background: transparent; border: 1px solid transparent; }
    .node-list-item[aria-pressed="true"] { border-color: var(--vscode-focusBorder); background: var(--vscode-list-activeSelectionBackground); color: var(--vscode-list-activeSelectionForeground); }
    .node-list-item strong, .node-list-item small { display: block; overflow-wrap: anywhere; white-space: normal; }
    .node-list-item small { margin-top: 4px; color: var(--vscode-descriptionForeground); }
    .graph-status { position: absolute; z-index: 4; bottom: 104px; left: 12px; right: 12px; pointer-events: none; color: var(--vscode-descriptionForeground); background: var(--vscode-editor-background); }
    body.welcome-mode .controls { display: none; }
    body.welcome-mode .graph-shell { grid-template-rows: auto 1fr; }
    body.welcome-mode .summary, body.welcome-mode .activity-strip, body.welcome-mode #toggleControls,
    body.welcome-mode #refreshGraphActivity, body.welcome-mode #indexFreshness { display: none; }
    .topbar #toggleDetailsTop { display: none; }
    @media (max-width: 1100px) { .activity-strip { max-width: 145px; } .topbar-meta { gap: 4px; } }
    .source-location { overflow-wrap: anywhere; color: var(--vscode-textLink-foreground); }
    .source-preview { max-height: 190px; overflow: auto; padding: 10px; background: var(--vscode-textCodeBlock-background); font-family: var(--vscode-editor-font-family); font-size: 12px; white-space: pre; }
    .cluster-fill { fill-opacity: 0.035 !important; stroke-opacity: 0.3 !important; }
    [hidden] { display: none !important; }
    button:focus-visible, input:focus-visible, select:focus-visible { outline: 2px solid var(--vscode-focusBorder); outline-offset: 2px; }
  `;
}
