import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export async function archiveFiles(directory, relative = "", files = {}) {
  for (const entry of await readdir(join(directory, relative), { withFileTypes: true })) {
    const path = join(relative, entry.name);
    if (entry.isDirectory()) await archiveFiles(directory, path, files);
    else files[path.replaceAll("\\", "/")] = new Uint8Array(await readFile(join(directory, path)));
  }
  return files;
}
