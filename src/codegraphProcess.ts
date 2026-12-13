import { execFile } from "node:child_process";
import { checkSearchCancelled } from "./searchOptions";

// Kill the owned command tree on Windows: terminating cmd.exe alone leaves its CLI child running.
export function runCodegraphProcess(command: string, args: string[], cwd: string, signal?: AbortSignal): Promise<string> {
  checkSearchCancelled(signal);
  const windowsWrapper = process.platform === "win32" && /(?:^|[\\/])cmd(?:\.exe)?$/i.test(command);
  if (windowsWrapper && args.slice(3).some(arg => /[&|<>^%!\r\n"]/.test(arg))) {
    return Promise.reject(new Error("This CLI wrapper cannot safely search shell punctuation. Use Text in files, or configure a native CLI executable."));
  }
  return new Promise((resolve, reject) => {
    let cancelled = false;
    let timedOut = false;
    const child = execFile(command, args, {
      cwd, windowsHide: true, maxBuffer: 10 * 1024 * 1024,
      env: { ...process.env, FORCE_COLOR: "0", NO_COLOR: "1", TERM: "dumb" },
    }, (error, stdout) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      if (cancelled) { return; }
      if (error) { reject(error); }
      else { resolve(stdout); }
    });
    const cancel = () => {
      if (cancelled) { return; }
      cancelled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      // Waiting for taskkill to exit can hold the UI open for several seconds.
      reject(new Error(timedOut ? "Codegraph timed out. Check the CLI and index, then retry." : "Search cancelled"));
      if (!child.pid || child.exitCode !== null || child.signalCode !== null) { return; }
      if (process.platform === "win32") {
        execFile("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, timeout: 30_000 }, error => {
          if (error && child.exitCode === null && child.signalCode === null) { child.kill(); }
        });
      } else { child.kill("SIGTERM"); }
    };
    // npm's Windows wrapper launches cmd, the npm shim, then the bundled CLI.
    const timeoutMs = windowsWrapper ? 90_000 : 30_000;
    const timer = setTimeout(() => { timedOut = true; cancel(); }, timeoutMs);
    timer.unref();
    signal?.addEventListener("abort", cancel, {once:true});
    if (signal?.aborted) { cancel(); }
  });
}
