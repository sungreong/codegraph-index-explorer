import { execFile } from "node:child_process";
import { checkSearchCancelled } from "./searchOptions";

// Kill the owned command tree on Windows: terminating cmd.exe alone leaves its CLI child running.
export function runCodegraphProcess(command: string, args: string[], cwd: string, signal?: AbortSignal): Promise<string> {
  checkSearchCancelled(signal);
  if (process.platform === "win32" && /(?:^|[\\/])cmd(?:\.exe)?$/i.test(command) && args.slice(3).some(arg => /[&|<>^%!\r\n"]/.test(arg))) {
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
      if (cancelled) { reject(new Error(timedOut ? "Search timed out. Narrow the query and retry." : "Search cancelled")); }
      else if (error) { reject(error); }
      else { resolve(stdout); }
    });
    const cancel = () => {
      if (cancelled || !child.pid || child.exitCode !== null) { return; }
      cancelled = true;
      if (process.platform === "win32") {
        execFile("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true }, () => undefined);
      } else { child.kill("SIGTERM"); }
    };
    const timer = setTimeout(() => { timedOut = true; cancel(); }, 30_000);
    timer.unref();
    signal?.addEventListener("abort", cancel, {once:true});
    if (signal?.aborted) { cancel(); }
  });
}
