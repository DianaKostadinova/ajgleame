// Builds the extension into dist/, the folder Chrome loads. `node build.mjs --watch` rebuilds on save.
// Chrome wants one plain script per place it runs in, so each main.ts is bundled with its imports.
import { cp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import * as esbuild from "esbuild";

const OUT = "dist";
const SCRIPTS = ["background", "content", "page", "popup", "website", "welcome"];
const readJson = async (path) => JSON.parse(await readFile(path, "utf8"));

/** The server's addresses live only in settings.json, and are put into the manifest here. */
async function writeManifest() {
  const manifest = await readJson("static/manifest.json");
  const { allowedSites } = (await readJson("src/config/settings.json")).server;
  manifest.host_permissions = allowedSites;
  manifest.content_scripts.find(({ js }) => js.includes("website.js")).matches = allowedSites;
  await writeFile(`${OUT}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
}

/** config.json (server link and key) is yours alone: copied if you have one, never committed. */
async function copyStaticFiles() {
  await cp("static", OUT, { recursive: true });
  if (existsSync("config.json")) await cp("config.json", `${OUT}/config.json`);
  await writeManifest();
}

const options = {
  entryPoints: Object.fromEntries(SCRIPTS.map((name) => [name, `src/${name}/main.ts`])),
  outdir: OUT,
  bundle: true,
  format: "iife",
  target: "chrome120",
  logLevel: "info",
  plugins: [{ name: "static-files", setup: (build) => build.onEnd(copyStaticFiles) }],
};

await rm(OUT, { recursive: true, force: true });
if (process.argv.includes("--watch")) await (await esbuild.context(options)).watch();
else await esbuild.build(options);
