// LinkedIn Analytics - Content Script v1.3
// Modularized for the 1.3 release while preserving the existing analysis flow.
// BUILD: 2026-03-31-MODULAR

// AbortController for cleanup on page navigation
var currentAbortController = null;
let runtimeContextInvalidated = false;
const MAX_SCROLLS = 1200; // Emergency safety cap only (not primary stop condition)
const MAX_IDLE_SCROLLS = 35; // Avoid prolonged idle cycles
const SCROLL_DELAY_BASE = 900; // Faster cadence while still allowing LinkedIn to hydrate cards
const SCROLL_DELAY_JITTER = 120; // Mild jitter
const SCROLL_STEP_PX = 120; // Tiny nudge after each card-focused scroll
const WAIT_FOR_NEW_CARDS_MS = 2400; // Balanced wait for lazy-loaded cards
const SCROLL_POLL_MS = 250; // Poll interval while waiting for new cards
const INITIAL_PAGE_SETTLE_MS = 2200; // Let activity page hydrate before scanning
const TOP_STABILIZE_TIMEOUT_MS = 4200; // Wait for top cards to hydrate before traversal
const TOP_STABILIZE_POLL_MS = 350;
const TOP_STABILIZE_WINDOW = 18; // Number of top cards to verify hydration
const MIN_SCROLL_ROUNDS_WITH_TARGET = 12;
const MIN_SCROLL_ROUNDS_DEFAULT = 8;
const HARD_IDLE_LIMIT_WITH_TARGET = 10;
const HARD_IDLE_LIMIT_DEFAULT = 8;
const BOTTOM_IDLE_LIMIT_WITH_TARGET = 5;
const BOTTOM_IDLE_LIMIT_DEFAULT = 4;
const END_PROBE_ATTEMPTS = 3;
const MIN_POSTS_TO_LOAD = 200; // legacy constant; target logic below controls stopping
const POST_LOAD_BUFFER = 20; // legacy constant; target logic below controls stopping

console.log("[LinkedIn Analytics] Content Script v1.3 loaded");

function safeSendRuntimeMessage(payload, onResponse) {
  if (runtimeContextInvalidated) return false;

  try {
    if (!chrome || !chrome.runtime || !chrome.runtime.id || typeof chrome.runtime.sendMessage !== "function") {
      runtimeContextInvalidated = true;
      return false;
    }

    chrome.runtime.sendMessage(payload, (resp) => {
      const err = chrome.runtime.lastError;
      if (err) {
        const msg = String(err.message || "").toLowerCase();
        if (msg.includes("context invalidated") || msg.includes("extension context invalidated")) {
          runtimeContextInvalidated = true;
        }
      }
      if (typeof onResponse === "function") {
        onResponse(resp, err || null);
      }
    });
    return true;
  } catch (e) {
    const message = String((e && e.message) || e || "").toLowerCase();
    if (message.includes("context invalidated") || message.includes("extension context invalidated")) {
      runtimeContextInvalidated = true;
    }
    return false;
  }
}

// Simple hash function for content-based deduplication
function hashContent(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    const char = str.charCodeAt(i);
    hash = ((hash << 5) - hash) + char;
    hash = hash & hash;
  }
  return hash.toString(36);
}

// Stable selector strategies - prioritizes data attributes over class names
const SELECTORS = {
  // Post card containers - comprehensive coverage for all LinkedIn post formats
  postCards: [
    // Primary activity/share post containers
    "[data-urn*='urn:li:activity:']",
    "[data-urn*='urn:li:share:']",
    "article[data-urn*='urn:li:activity:']",
    "article[data-urn*='urn:li:share:']",
    "div[data-urn*='urn:li:activity:']",
    "div[data-urn*='urn:li:share:']",
    // Feed update containers
    "div.feed-shared-update-v2",
    "article.feed-shared-update-v2",
    "div.feed-shared-update",
    // Newer LinkedIn activity/feed wrappers observed in profile activity pages
    "[class*='profile-creator-shared-feed-update']",
    "[class*='occludable-update']",
    "li.scaffold-finite-scroll__content"
  ].join(","),

  // Content/description - specific selectors for post text only
  // Priority: description containers, then text spans within them
  contentContainers: [
    ".feed-shared-update-v2__description",
    ".update-components-text",
    ".feed-shared-text",
    "[class*='update-components-text']",
    "[class*='feed-shared-text']"
  ].join(","),

  contentSpans: [
    ".feed-shared-update-v2__description span:first-child",
    ".update-components-text span:first-child",
    ".feed-shared-text span:first-child",
    "[class*='update-components-text'] span:first-child",
    "[class*='feed-shared-text'] span:first-child"
  ].join(","),

  // Engagement buttons with aria-labels
  engagementButtons: "button[aria-label*='reaction'], button[aria-label*='like'], button[aria-label*='comment'], button[aria-label*='repost'], button[aria-label*='share']",

  // Social counts container
  socialCounts: [
    ".social-details-social-counts",
    ".social-details-social-counts__reactions",
    ".feed-shared-social-details__social-count"
  ].join(","),

  // Impression indicators
  impressions: [
    "[aria-label*='impression']",
    "[aria-label*='view']",
    "[class*='impression'] span",
    "[class*='view-count'] span"
  ].join(","),

  // Video elements with view counts
  videoElements: "video, [class*='video'], div[data-id*='video']",

  // Date/time indicators
  dateSpans: "span[aria-hidden='true'], span.time, time, span.update-components-actor__subdescription"
};

// Query DOM with multiple selector strategies
function querySelectStable(root, selectorStr) {
  const selectors = selectorStr.split(",").map(s => s.trim()).filter(Boolean);
  for (const selector of selectors) {
    const el = root.querySelector(selector);
    if (el) return el;
  }
  return null;
}

function querySelectAllStable(root, selectorStr) {
  const selectors = selectorStr.split(",").map(s => s.trim()).filter(Boolean);
  const results = [];
  for (const selector of selectors) {
    const els = root.querySelectorAll(selector);
    els.forEach(el => results.push(el));
  }
  // Deduplicate
  return Array.from(new Set(results));
}

function getCanonicalPostContainer(node) {
  if (!node || !node.closest) return node;
  const ownOrAncestor = node.closest([
    "article[data-urn*='urn:li:activity:']",
    "article[data-urn*='urn:li:share:']",
    "div[data-urn*='urn:li:activity:']",
    "div[data-urn*='urn:li:share:']",
    "div.feed-shared-update-v2",
    "article.feed-shared-update-v2"
  ].join(", "));
  if (ownOrAncestor) return ownOrAncestor;

  // If wrapper card has inner activity/share node, canonicalize to that.
  const innerUrnNode = node.querySelector([
    "article[data-urn*='urn:li:activity:']",
    "article[data-urn*='urn:li:share:']",
    "div[data-urn*='urn:li:activity:']",
    "div[data-urn*='urn:li:share:']"
  ].join(", "));
  if (innerUrnNode) return innerUrnNode;

  return node;
}

function getCanonicalCardId(card) {
  if (!card) return "";
  let urn = (card.getAttribute("data-urn") || "").trim();
  if (!urn) {
    const innerUrnNode = card.querySelector("[data-urn*='urn:li:activity:'], [data-urn*='urn:li:share:']");
    urn = (innerUrnNode?.getAttribute("data-urn") || "").trim();
  }
  if (urn) return `urn:${urn}`;

  const dataId = (card.getAttribute("data-id") || "").trim();
  if (dataId) return `data:${dataId}`;

  const permalinkEl = card.querySelector("a[href*='/posts/'], a[href*='/activity/'], a[href*='/feed/update/']");
  if (permalinkEl) {
    const href = (permalinkEl.getAttribute("href") || "").split("?")[0].replace(/\/$/, "");
    if (href) return `link:${href}`;
  }

  return "";
}

function getCardFingerprint(card) {
  if (!card) return "";
  const urn = (card.getAttribute("data-urn") || "").trim();
  if (urn) return `urn:${urn}`;

  const text = (card.innerText || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 600);

  const firstLines = (card.innerText || "")
    .split("\n")
    .map(s => s.trim())
    .filter(Boolean)
    .slice(0, 10)
    .join(" | ")
    .toLowerCase();

  return hashContent(`${text}::${firstLines}`);
}

// Extract post content text with smart filtering
