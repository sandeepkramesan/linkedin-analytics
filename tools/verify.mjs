import { access, readFile } from "node:fs/promises";
import { constants as fsConstants } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {
  backgroundSourceFiles,
  buildOutputs,
  contentSourceFiles,
  popupSourceFiles,
  popupStyleFiles
} from "./build.mjs";

const root = process.cwd();
const expectedVersion = "1.3";

const popupScripts = [...popupSourceFiles];
const popupStyles = [...popupStyleFiles];
const contentScripts = [...contentSourceFiles];
const backgroundScript = backgroundSourceFiles[0];
const generatedRuntimeFiles = ["popup.js", "content.js", "background.js"];
const syntaxFiles = [...popupScripts, ...contentScripts, backgroundScript, ...generatedRuntimeFiles];
const legacyVersionMarkers = [
  ["1", "2"].join("."),
  `v${1}.${1}.${1}`
];

async function readUtf8(relPath) {
  return readFile(path.join(root, relPath), "utf8");
}

async function assertExists(relPath) {
  await access(path.join(root, relPath), fsConstants.F_OK);
}

function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

async function runSyntaxCheck(relPath) {
  const source = await readUtf8(relPath);
  new vm.Script(source, { filename: relPath });
}

async function main() {
  await buildOutputs();

  const manifest = JSON.parse(await readUtf8("manifest.json"));
  const popupHtml = await readUtf8("popup.html");
  const privacyPolicy = await readUtf8("PRIVACY_POLICY.md");

  assert(manifest.version === expectedVersion, `manifest.json version must be ${expectedVersion}`);
  assert(manifest.background?.service_worker === "background.js", "background service worker must point to the generated bundle");

  const manifestContentScripts = manifest.content_scripts?.[0]?.js || [];
  assert(
    JSON.stringify(manifestContentScripts) === JSON.stringify(["content.js"]),
    "manifest content script list must point to the generated content bundle"
  );

  for (const relPath of [...popupScripts, ...popupStyles, ...contentScripts, backgroundScript, ...generatedRuntimeFiles, "style.css", "jspdf.js"]) {
    await assertExists(relPath);
  }

  assert(popupHtml.includes('<script src="popup.js"></script>'), "popup.html must load popup.js");
  assert(popupHtml.includes('<link rel="stylesheet" href="style.css">'), "popup.html must load style.css");

  assert(privacyPolicy.includes(`Version reviewed in this policy: ${expectedVersion}`), "privacy policy version marker is missing");

  const versionTargets = [
    "manifest.json",
    "PRIVACY_POLICY.md",
    "src/content/00-state.js",
    "src/background/main.js",
    "CHANGELOG.md"
  ];

  for (const relPath of versionTargets) {
    const text = await readUtf8(relPath);
    for (const marker of legacyVersionMarkers) {
      assert(!text.includes(marker), `${relPath} still contains legacy version marker: ${marker}`);
    }
  }

  const contentState = await readUtf8("src/content/00-state.js");
  assert(!contentState.includes(":contains("), "unsupported :contains selector still exists in src/content/00-state.js");

  const popupState = await readUtf8("src/popup/00-state.js");
  assert(popupState.includes('const CONTENT_SCRIPT_FILES = ["content.js"];'), "popup source must inject the generated content bundle");

  const generatedContent = await readUtf8("content.js");
  assert(generatedContent.startsWith(";(() => {"), "generated content.js must be wrapped in an IIFE");
  assert(generatedContent.includes("chrome.runtime.onMessage.addListener(onRuntimeMessage);"), "generated content.js is missing the runtime listener");

  for (const relPath of syntaxFiles) {
    await runSyntaxCheck(relPath);
  }

  console.log("Verification complete.");
  console.log(`Version: ${expectedVersion}`);
  console.log(`Popup scripts: ${popupScripts.length}`);
  console.log(`Popup styles: ${popupStyles.length}`);
  console.log(`Content scripts: ${contentScripts.length}`);
  console.log(`Generated runtime files: ${generatedRuntimeFiles.length + 1}`);
}

main().catch((error) => {
  console.error(`Verification failed: ${error.message}`);
  process.exitCode = 1;
});
