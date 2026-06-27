import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();

export const popupSourceFiles = [
  "src/popup/00-state.js",
  "src/popup/01-controls.js",
  "src/popup/02-messaging.js",
  "src/popup/03-results.js",
  "src/popup/04-charts.js",
  "src/popup/05-exports.js",
  "src/popup/06-progress.js",
  "src/popup/07-chart-toggle.js"
];

export const popupStyleFiles = [
  "src/styles/00-theme.css",
  "src/styles/01-layout.css",
  "src/styles/02-controls.css",
  "src/styles/03-progress-results.css",
  "src/styles/04-download-footer.css",
  "src/styles/05-cards-charts.css"
];

export const contentSourceFiles = [
  "src/content/00-state.js",
  "src/content/01-extraction.js",
  "src/content/02-scroll.js",
  "src/content/03-analysis.js"
];

export const backgroundSourceFiles = [
  "src/background/main.js"
];

async function readUtf8(relPath) {
  return readFile(path.join(root, relPath), "utf8");
}

async function writeUtf8(relPath, content) {
  return writeFile(path.join(root, relPath), content, "utf8");
}

async function concatFiles(files) {
  const chunks = [];
  for (const file of files) {
    chunks.push((await readUtf8(file)).trimEnd());
  }
  return `${chunks.join("\n\n")}\n`;
}

export async function buildOutputs() {
  const popupBundle = await concatFiles(popupSourceFiles);
  const styleBundle = await concatFiles(popupStyleFiles);
  const backgroundBundle = await concatFiles(backgroundSourceFiles);
  const contentBody = await concatFiles(contentSourceFiles);
  const contentBundle = `;(() => {\n${contentBody}\n})();\n`;

  await writeUtf8("popup.js", popupBundle);
  await writeUtf8("style.css", styleBundle);
  await writeUtf8("background.js", backgroundBundle);
  await writeUtf8("content.js", contentBundle);
}

async function main() {
  await buildOutputs();
  console.log("Build complete.");
  console.log(`Popup modules: ${popupSourceFiles.length}`);
  console.log(`Style modules: ${popupStyleFiles.length}`);
  console.log(`Content modules: ${contentSourceFiles.length}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`Build failed: ${error.message}`);
    process.exitCode = 1;
  });
}
