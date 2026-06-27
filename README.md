# LinkedIn Analytics Extension

LinkedIn Analytics is a Manifest V3 Chrome extension that analyzes LinkedIn post performance directly in the browser and exports reports as PDF, Excel, or JSON.

The source of truth is modular under `src/`. Root files such as `popup.js`, `content.js`, `background.js`, and `style.css` are generated build artifacts used by Chrome at runtime.

## Version

This workspace contains the 1.3 release of the extension.

## Structure

- `manifest.json`: Chrome extension manifest and runtime wiring
- `popup.html`: popup shell that loads the generated popup assets
- `src/popup/`: popup state, controls, messaging, results, charts, exports, and progress modules
- `src/content/`: LinkedIn content-script engine split into state, extraction, scrolling, and analysis modules
- `src/background/`: background notification worker
- `src/styles/`: popup stylesheet modules
- `jspdf.js`: bundled third-party PDF dependency
- `tools/build.mjs`: build script that generates runtime bundle files from `src/`
- `tools/verify.mjs`: release verification script for syntax and wiring checks
- `QA_CHECKLIST.md`: manual release checklist for live Chrome and LinkedIn validation

## Load In Chrome

1. Open `chrome://extensions`.
2. Enable Developer mode.
3. Choose Load unpacked.
4. Select this folder.

## Build

Run:

```powershell
node tools/build.mjs
```

This regenerates the runtime bundle files used by Chrome.

## Verify Before Packaging

Run:

```powershell
node tools/verify.mjs
```

The verifier rebuilds the runtime assets, checks version sync, validates modular runtime wiring, parses all first-party source and generated JavaScript files, and checks a few known regression risks from the previous bundled codebase.

## Contact

**@ramesan_sandeep**
**ftw.co@zohomail.in**
