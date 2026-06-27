# Changelog

## 1.3 - March 31, 2026

- Refactored the extension into modular popup, content, background, and style files under `src/`.
- Added a build step that generates runtime bundle files from the modular `src/` source tree.
- Fixed version inconsistencies so the extension now reports 1.3 consistently.
- Hardened popup runtime message handling and content-script reinjection flow.
- Replaced download-menu `innerHTML` construction with explicit DOM creation.
- Added release documentation and a verification script for syntax and wiring checks.
