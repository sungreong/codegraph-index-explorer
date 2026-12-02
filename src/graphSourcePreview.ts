import * as path from "node:path";
import { open, realpath } from "node:fs/promises";

const MAX_PREVIEW_BYTES = 256 * 1024;

export async function readGraphSourcePreview(workspacePath: string, file: string, line = 1): Promise<string> {
  const root = await realpath(workspacePath);
  const target = await realpath(path.resolve(workspacePath, file));
  const relative = path.relative(root, target);
  if (relative.startsWith(`..${path.sep}`) || relative === ".." || path.isAbsolute(relative)) {
    throw new Error("Preview is available only for files inside this workspace.");
  }
  const handle = await open(target, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_PREVIEW_BYTES) {
      throw new Error("Open source to inspect this large file. Preview is limited to 256 KiB.");
    }
    const buffer = Buffer.alloc(Math.min(stat.size, MAX_PREVIEW_BYTES));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    if (buffer.subarray(0, bytesRead).includes(0)) {
      throw new Error("Open source to inspect this binary file.");
    }
    const lines = buffer.toString("utf8", 0, bytesRead).split(/\r?\n/);
    const selected = Math.max(1, Math.min(lines.length, Number.isFinite(line) ? Math.floor(line) : 1));
    const start = Math.max(0, selected - 4);
    return lines.slice(start, Math.min(lines.length, selected + 4))
      .map((text, offset) => `${start + offset + 1 === selected ? ">" : " "} ${start + offset + 1}  ${text.slice(0, 400)}`)
      .join("\n");
  } finally {
    await handle.close();
  }
}
