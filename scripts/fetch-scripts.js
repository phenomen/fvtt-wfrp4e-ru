// Downloads the WFRP4e system's effect scripts into scripts/source (not tracked by git).
// Usage: bun run fetch-scripts [tag]. Defaults to the latest published release.
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";

const repo = "moo-man/WFRP4e-FoundryVTT";
const outdir = "scripts/source";

const download = async (url) => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${url}: ${response.status} ${response.statusText}`);
  }
  return response;
};

const latestTag = async () => {
  const response = await download(`https://api.github.com/repos/${repo}/releases/latest`);
  const release = await response.json();
  return release.tag_name;
};

const tag = process.argv[2] ?? (await latestTag());
const tarball = await download(`https://codeload.github.com/${repo}/tar.gz/refs/tags/${tag}`);
const files = await new Bun.Archive(await tarball.blob()).files("*/scripts/*.js");

if (files.size === 0) {
  throw new Error(`No scripts found in ${repo} ${tag}`);
}

// Clear the folder only after a successful download, so removed scripts do not linger.
await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });
await Promise.all(
  [...files].map(([name, file]) => Bun.write(path.join(outdir, path.basename(name)), file)),
);

console.log(`WFRP4e ${tag}: ${files.size} scripts saved to ${outdir}`);
