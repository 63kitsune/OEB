import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { zipSync } from "fflate";
import { archiveFiles } from "./archive-files.mjs";

const root = fileURLToPath(new URL("./", import.meta.url));
const output = join(root, "release");

// Read the original bytes directly, independent of the minified release build.
const files = await archiveFiles(join(root, "source"));
if (!files["firefox.manifest.json"]) throw new Error("Missing source/firefox.manifest.json");
files["manifest.json"] = files["firefox.manifest.json"];
delete files["firefox.manifest.json"];
delete files["chrome.manifest.json"];
files["bek.json"] = await readFile(join(root, "bek.json"));

const { version } = JSON.parse(new TextDecoder().decode(files["manifest.json"]));
const name = `OEB-${version}-firefox-source.zip`;
await mkdir(output, { recursive: true });
await writeFile(join(output, name), zipSync(files, { level: 0 }));
console.log(`Packaged release/${name}`);
