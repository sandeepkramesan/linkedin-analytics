# Security Review

Reviewed on: March 31, 2026
Release: 1.3

## Scope

Reviewed the first-party extension code, manifest permissions, popup runtime, content-script extraction logic, background notification handling, and local export flows.

## Summary

No evidence of remote data exfiltration or backend communication was found in the first-party code. The extension remains a local-processing tool that works against LinkedIn pages the user intentionally opens.

## Findings Addressed In 1.3

- Version drift fixed: the extension now consistently reports itself as 1.3 instead of mixing older identifiers across files.
- Popup message handling hardened: runtime listeners now guard against malformed messages before reading properties.
- Content-script fallback injection hardened: popup reinjection now injects the full ordered content-script module set instead of assuming a single legacy bundle file.
- DOM construction hardened: the download menu no longer uses `innerHTML` for button creation.
- UI cleanup hardened: temporary download-menu styles are explicitly removed on close/reset to avoid stale style nodes.
- Selector safety improved: unsupported `:contains(...)` selectors were removed from the unused impression selector set to avoid future invalid-selector regressions.

## Residual Risks

- The main operational risk is DOM fragility: LinkedIn markup changes can still break scraping or filtering behavior.
- Exported reports can contain profile names, captions, and engagement metrics; those downloaded files should be handled as user data.
- `jspdf.js` is a bundled third-party dependency and should be periodically reviewed or upgraded.

## Permission Review

- `activeTab`: needed to act on the currently active LinkedIn tab
- `scripting`: needed for fallback content-script reinjection
- `notifications`: needed for local completion notifications
- `https://www.linkedin.com/*`: needed for profile/search/activity analysis

## Recommendation

Keep the current permission set, rerun verification after selector changes, and test against live LinkedIn activity pages whenever LinkedIn updates its UI.
