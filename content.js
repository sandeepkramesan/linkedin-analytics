;(() => {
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

// Parse a stored outerHTML string back into a DOM element.
// Used instead of cloneNode(true) when caching cards, to reduce memory
// footprint by ~60-80% for large scroll sessions (200+ posts).
function parseCardHtml(html) {
  const t = document.createElement("template");
  t.innerHTML = html;
  return t.content.firstElementChild;
}

function normalizeExtractedPostText(text) {
  return String(text || "")
    .replace(/\bhashtag\s*(?=#)/gi, "")
    .replace(/\n/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function extractPostContent(card) {
  // Strategy 1: Find the description container first, then get its text
  // These are the most reliable containers for post content on LinkedIn
  const containerSelectors = [
    ".feed-shared-update-v2__description",
    ".update-components-text",
    ".feed-shared-text",
    ".update-components-text .ember-view",
    "[data-urn*='activity'] .feed-shared-update-v2__description"
  ];
  
  for (const selector of containerSelectors) {
    const container = card.querySelector(selector);
    if (container) {
      const text = normalizeExtractedPostText(container.innerText);
      // Validate: should be substantial text, not just a name or UI element
      if (text && text.length > 20) {
        // Additional check: if text looks like a name (2-3 capitalized words), skip
        const namePattern = /^[A-Z][a-z]+\s+[A-Z][a-z]+(\s+[A-Z][a-z]+)?\s*$/;
        if (!namePattern.test(text)) {
          return text;
        }
      }
    }
  }

  // Strategy 2: Look for the longest text span that's not a UI element
  // Focus on spans inside the update description area
  const descriptionArea = card.querySelector(".feed-shared-update-v2__description, .update-components-text, .feed-shared-text");
  let candidateText = "";
  
  if (descriptionArea) {
    const spans = descriptionArea.querySelectorAll("span");
    for (const span of spans) {
      const text = span.innerText.trim();
      if (text.length > candidateText.length && text.length > 30) {
        // Skip if looks like a name
        const namePattern = /^[A-Z][a-z]+\s+[A-Z][a-z]+(\s+[A-Z][a-z]+)?\s*$/;
        if (!namePattern.test(text)) {
          candidateText = text;
        }
      }
    }
  }
  
  if (candidateText && candidateText.length > 20) {
    return normalizeExtractedPostText(candidateText);
  }

  // Strategy 3: Fallback - find any span with substantial text content
  const allSpans = Array.from(card.querySelectorAll("span"));
  
  // Filter and score spans
  const scoredSpans = allSpans
    .map(span => {
      const text = span.innerText.trim();
      let score = 0;
      
      if (!text || text.length < 20) return null;
      
      // Bonus for longer text (likely post content)
      score += Math.min(text.length / 10, 50);
      
      // Penalty for name-like patterns
      if (/^[A-Z][a-z]+\s+[A-Z][a-z]+$/.test(text)) {
        score -= 100;
      }
      
      // Penalty for UI patterns
      const uiPatterns = ["View profile", "Connections", "Follow", "Like", "Comment", "Repost", "Send message", "See translation"];
      for (const pattern of uiPatterns) {
        if (text.includes(pattern)) score -= 50;
      }
      
      // Penalty for date patterns
      if (/\d+\s*(mo|w|d|yr|h)\b/i.test(text)) {
        score -= 50;
      }
      
      // Bonus for containing punctuation (posts have sentences)
      if (/[.,!?]/.test(text)) {
        score += 20;
      }
      
      // Bonus for being inside a description-like container
      const parent = span.parentElement;
      if (parent) {
        const parentClass = parent.className || "";
        if (parentClass.includes("description") || parentClass.includes("text")) {
          score += 30;
        }
        if (parentClass.includes("actor") || parentClass.includes("header")) {
          score -= 100;
        }
      }
      
      return { text, score };
    })
    .filter(s => s !== null && s.score > 0);
  
  // Sort by score and take the best
  scoredSpans.sort((a, b) => b.score - a.score);
  
  if (scoredSpans.length > 0) {
    return normalizeExtractedPostText(scoredSpans[0].text);
  }

  // Strategy 4: Last resort - use card text with cleanup
  const fullText = normalizeExtractedPostText(card.innerText);
  
  return fullText;
}

// Extract date element from post card with multiple strategies
function extractDateElement(card) {
  const RELATIVE = /(\d+)\s*(mo|w|d|yr|h)/i;
  const ABSOLUTE = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2},?\s+\d{4}/i;
  const MONTH_YEAR = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{4}\b/i;

  // Strategy 1: Look for spans with relative time patterns near the actor info
  const actorArea = card.querySelector(".feed-shared-actor__subdescription, .update-components-actor__subdescription");
  if (actorArea) {
    const spans = actorArea.querySelectorAll("span");
    for (const span of spans) {
      const text = span.innerText.trim();
      if (RELATIVE.test(text) || ABSOLUTE.test(text) || MONTH_YEAR.test(text)) {
        return span;
      }
    }
  }

  // Strategy 2: Look for any span with time-like content in the card header
  const headerArea = card.querySelector(".feed-shared-header, .update-components-header");
  if (headerArea) {
    const spans = headerArea.querySelectorAll("span");
    for (const span of spans) {
      const text = span.innerText.trim();
      if ((RELATIVE.test(text) || ABSOLUTE.test(text) || MONTH_YEAR.test(text)) && text.length < 50) {
        return span;
      }
    }
  }

  // Strategy 3: Look for spans with aria-hidden="true" (common for timestamps)
  const timeSpans = card.querySelectorAll("span[aria-hidden='true']");
  for (const span of timeSpans) {
    const text = span.innerText.trim();
    if (RELATIVE.test(text) || ABSOLUTE.test(text) || MONTH_YEAR.test(text)) {
      return span;
    }
  }

  // Strategy 4: Fallback — any span matching a date pattern
  const allSpans = card.querySelectorAll("span");
  for (const span of allSpans) {
    const text = span.innerText.trim();
    if ((RELATIVE.test(text) || ABSOLUTE.test(text) || MONTH_YEAR.test(text)) && text.length < 100) {
      return span;
    }
  }

  return null;
}

// Check if LinkedIn is showing rate limit or error screen
function detectRateLimit() {
  const bodyText = document.body.innerText.toLowerCase();
  return bodyText.includes("too fast") ||
         bodyText.includes("try again later") ||
         bodyText.includes("unusual traffic") ||
         bodyText.includes("rate limit");
}

function detectSignedOutLinkedIn() {
  const href = String(window.location.href || "").toLowerCase();
  if (
    href.includes("/login") ||
    href.includes("/authwall") ||
    href.includes("/checkpoint") ||
    href.includes("/signup") ||
    href.includes("/uas/login")
  ) {
    return true;
  }

  const hasPasswordField = !!document.querySelector("input[type='password']");
  const hasAuthForm = !!document.querySelector("form[action*='login'], form[action*='checkpoint']");
  const hasSignedInNav = !!document.querySelector(".global-nav, a[href*='/feed/'], a[href*='/in/me/']");
  const bodyText = String(document.body?.innerText || "").toLowerCase();
  const hasAuthPrompt =
    bodyText.includes("sign in to linkedin") ||
    bodyText.includes("join linkedin") ||
    bodyText.includes("sign in to see") ||
    bodyText.includes("sign in to stay updated");

  return (hasPasswordField || hasAuthForm || hasAuthPrompt) && !hasSignedInNav;
}

// Check if engagement counts are hidden (e.g., "See who reacted")
function areCountsHidden(card) {
  const socialRow = querySelectStable(card, SELECTORS.socialCounts);
  if (!socialRow) return false;
  const text = socialRow.innerText.toLowerCase();
  return text.includes("see who") || text.includes("view all") || !/\d/.test(text);
}

function clickLoadMoreControls() {
  const buttonSelectors = [
    "button.scaffold-finite-scroll__load-button",
    "button[aria-label*='Show more']",
    "button[aria-label*='Load more']",
    "button[aria-label*='See more']",
    "button[aria-label*='more results']",
    "button.artdeco-button"
  ];

  let clicked = 0;
  for (const selector of buttonSelectors) {
    const buttons = Array.from(document.querySelectorAll(selector));
    for (const btn of buttons) {
      if (btn.disabled) continue;
      if (btn.offsetParent === null) continue;
      const txt = ((btn.innerText || btn.getAttribute("aria-label") || "").toLowerCase()).trim();
      // Known LinkedIn load button class: click directly even when text is empty/non-standard.
      const isKnownLoadBtn = btn.classList.contains("scaffold-finite-scroll__load-button");
      if (!isKnownLoadBtn) {
        if (!txt) continue;
        if (!(txt.includes("show more") || txt.includes("load more") || txt.includes("more results") || txt.includes("see more") || txt.includes("more posts"))) {
          continue;
        }
      }
      try {
        btn.click();
        clicked++;
      } catch (_) {}
    }
  }
  return clicked;
}

function hasPendingLoadMoreControls() {
  const candidates = Array.from(document.querySelectorAll("button.scaffold-finite-scroll__load-button, button[aria-label*='Show more'], button[aria-label*='Load more']"));
  return candidates.some(btn => !btn.disabled && btn.offsetParent !== null);
}

function getFeedItems() {
  const scaffoldItems = Array.from(document.querySelectorAll("li.scaffold-finite-scroll__content"));
  if (scaffoldItems.length) return scaffoldItems;

  // Layout fallback: some activity pages render cards without scaffold list items.
  return Array.from(document.querySelectorAll(SELECTORS.postCards));
}

function getPrimaryFeedScrollContainer() {
  const firstFeedItem = getFeedItems()[0];
  if (firstFeedItem) {
    let node = firstFeedItem.parentElement;
    while (node && node !== document.body) {
      const isScrollable = node.scrollHeight > node.clientHeight + 20;
      if (isScrollable) {
        const style = window.getComputedStyle(node);
        const overflowY = style.overflowY || "";
        if (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") {
          return node;
        }
      }
      node = node.parentElement;
    }
  }

  return document.scrollingElement || document.documentElement || null;
}

function scrollAllRelevantContainers() {
  const step = Math.max(70, SCROLL_STEP_PX);
  const primary = getPrimaryFeedScrollContainer();
  if (primary && typeof primary.scrollTop === "number") {
    primary.scrollTop += step;
  }

  const doc = document.scrollingElement || document.documentElement;
  if (doc && doc !== primary) doc.scrollTop += Math.floor(step / 2);
  window.scrollBy(0, Math.floor(step / 2));
}

function nudgeLastFeedItemIntoView() {
  const feedItems = getFeedItems();
  const last = feedItems[feedItems.length - 1];
  if (!last) return;
  try {
    last.scrollIntoView({ block: "end", behavior: "auto" });
  } catch (_) {}
}

function resetScrollToTopAllContainers() {
  try {
    window.scrollTo(0, 0);
  } catch (_) {}

  const primary = getPrimaryFeedScrollContainer();
  if (primary && typeof primary.scrollTop === "number") primary.scrollTop = 0;

  const doc = document.scrollingElement || document.documentElement;
  if (doc) doc.scrollTop = 0;

  const containerSelectors = [".scaffold-finite-scroll", ".application-outlet", "main"];
  for (const selector of containerSelectors) {
    const els = document.querySelectorAll(selector);
    els.forEach(el => {
      if (el && typeof el.scrollTop === "number") el.scrollTop = 0;
    });
  }
}

function scrollOneCardStep(scrolledKeys) {
  const feedItems = getFeedItems();
  if (!feedItems.length) {
    scrollAllRelevantContainers();
    return;
  }

  const canonicalItems = feedItems
    .map(item => getCanonicalPostContainer(item))
    .filter(Boolean);

  let target = null;
  let targetKey = "";

  for (const item of canonicalItems) {
    const key = getCanonicalCardId(item) || `fp:${getCardFingerprint(item)}`;
    if (!key) continue;
    if (!scrolledKeys.has(key)) {
      target = item;
      targetKey = key;
      break;
    }
  }

  if (!target) {
    target = canonicalItems[canonicalItems.length - 1];
    targetKey = getCanonicalCardId(target) || `fp:${getCardFingerprint(target)}`;
  }

  if (targetKey) scrolledKeys.add(targetKey);
  try {
    target.scrollIntoView({ block: "start", behavior: "auto" });
  } catch (_) {}

  const primary = getPrimaryFeedScrollContainer();
  const nudge = Math.max(35, Math.floor(SCROLL_STEP_PX / 3));
  if (primary && typeof primary.scrollTop === "number") {
    primary.scrollTop += nudge;
  } else {
    window.scrollBy(0, nudge);
  }
}

async function runAnalysis(msg, signal) {
  const mode = msg.mode || "all";
  const postLimit = msg.postLimit || 200;
  const fromDate = msg.fromDate ? new Date(msg.fromDate) : null;
  const toDate = msg.toDate ? new Date(msg.toDate) : null;
  const profileMode = msg.profileMode || "self";
  const targetName = (msg.targetName || "").toLowerCase().trim();
  const targetCompany = (msg.targetCompany || "").toLowerCase().trim();
  const contentQuery = (msg.contentQuery || "").toLowerCase().trim();
  // Reposts are always excluded. The popup no longer exposes include-reposts.
  const includeReposts = false;
  const desiredCardTarget = mode === "all" ? 200 : null;

  // Debug: log received parameters
  console.log('[LinkedIn Analytics] Starting analysis with:', {
    mode,
    postLimit,
    includeReposts
  });

  function progress(v, t) {
    if (signal.aborted) return;
    safeSendRuntimeMessage({ type: "progress", value: v, text: t });
  }

  function parseCount(text) {
    if (!text) return 0;
    const cleaned = String(text).toLowerCase().replace(/,/g, "").trim();
    const match = cleaned.match(/(\d+(?:\.\d+)?)\s*([kmb])?/i);
    if (!match) return 0;
    const value = parseFloat(match[1]);
    const suffix = (match[2] || "").toLowerCase();
    if (!Number.isFinite(value)) return 0;
    if (suffix === "k") return Math.round(value * 1000);
    if (suffix === "m") return Math.round(value * 1000000);
    if (suffix === "b") return Math.round(value * 1000000000);
    return Math.round(value);
  }

  function parseLikesFromSocialText(text) {
    const raw = String(text || "").toLowerCase();
    if (!raw) return 0;

    // LinkedIn pattern: "Name and 368 others"
    const andOthers = raw.match(/and\s+(\d[\d,]*(?:\.\d+)?\s*[kmb]?)\s*others?/i);
    if (andOthers) {
      return parseCount(andOthers[1]) + 1;
    }

    // Fallback: "368 others"
    const othersOnly = raw.match(/(\d[\d,]*(?:\.\d+)?\s*[kmb]?)\s*others?/i);
    if (othersOnly) {
      return parseCount(othersOnly[1]) + 1;
    }

    return 0;
  }

  function parseEngagementFromAriaLabels(card) {
    let likes = 0;
    let comments = 0;
    let reposts = 0;

    const nodes = card ? card.querySelectorAll("[aria-label]") : [];
    nodes.forEach(node => {
      const label = String(node.getAttribute("aria-label") || "").toLowerCase();
      if (!label) return;
      const n = parseCount(label);
      if (!n) return;

      if (label.includes("reaction") || label.includes("like")) likes = Math.max(likes, n);
      if (label.includes("comment")) comments = Math.max(comments, n);
      if (label.includes("repost") || label.includes("share")) reposts = Math.max(reposts, n);
    });

    return { likes, comments, reposts };
  }

  function parseEngagementFromText(text) {
    const raw = String(text || "").toLowerCase();
    if (!raw) return { likes: 0, comments: 0, reposts: 0 };
    const normalized = raw
      .replace(/[•·|]/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    let likes = parseLikesFromSocialText(normalized);
    let comments = 0;
    let reposts = 0;

    const likesMatch = normalized.match(/(\d[\d,]*(?:\.\d+)?\s*[kmb]?)\s*(reactions?|likes?)/i);
    if (!likes && likesMatch) likes = parseCount(likesMatch[1]);

    const commentsMatch = normalized.match(/(\d[\d,]*(?:\.\d+)?\s*[kmb]?)\s*comments?/i);
    if (commentsMatch) comments = parseCount(commentsMatch[1]);

    const repostsMatch = normalized.match(/(\d[\d,]*(?:\.\d+)?\s*[kmb]?)\s*(reposts?|shares?)/i);
    if (repostsMatch) reposts = parseCount(repostsMatch[1]);

    return { likes, comments, reposts };
  }

  function parseEngagementFromCardText(card) {
    const lines = String(card?.innerText || "")
      .split("\n")
      .map(s => s.trim())
      .filter(Boolean);
    const tailText = lines.slice(-14).join(" ").toLowerCase();
    if (!tailText) return { likes: 0, comments: 0, reposts: 0 };

    let likes = parseLikesFromSocialText(tailText);
    let comments = 0;
    let reposts = 0;

    const likesMatch = tailText.match(/(\d[\d,]*(?:\.\d+)?\s*[kmb]?)\s*(reactions?|likes?)/i);
    if (!likes && likesMatch) likes = parseCount(likesMatch[1]);

    const commentsMatch = tailText.match(/(\d[\d,]*(?:\.\d+)?\s*[kmb]?)\s*comments?/i);
    if (commentsMatch) comments = parseCount(commentsMatch[1]);

    const repostsMatch = tailText.match(/(\d[\d,]*(?:\.\d+)?\s*[kmb]?)\s*(reposts?|shares?)/i);
    if (repostsMatch) reposts = parseCount(repostsMatch[1]);

    return { likes, comments, reposts };
  }

  function extractEngagementSnapshot(card) {
    let likes = 0;
    let comments = 0;
    let reposts = 0;

    if (!card) return { likes, comments, reposts };

    card.querySelectorAll(SELECTORS.engagementButtons).forEach((b) => {
      const label = (b.getAttribute("aria-label") || "").toLowerCase();
      const n = parseCount(label);
      if (!n) return;
      if (label.includes("reaction") || label.includes("like")) likes = Math.max(likes, n);
      if (label.includes("comment")) comments = Math.max(comments, n);
      if (label.includes("repost") || label.includes("share")) reposts = Math.max(reposts, n);
    });

    const reactionNode = card.querySelector(
      [
        ".social-details-social-counts__reactions-count",
        ".social-details-social-counts__reactions-count span[aria-hidden='true']",
        ".social-details-social-counts__reactions span[aria-hidden='true']",
        ".social-details-social-counts__reactions button span[aria-hidden='true']",
        ".social-details-social-counts__social-proof-fallback-number"
      ].join(", ")
    );
    if (reactionNode) {
      likes = Math.max(likes, parseCount(reactionNode.textContent || ""));
    }

    const reactionsBlock = card.querySelector(".social-details-social-counts__reactions");
    const reactionsText = reactionsBlock ? (reactionsBlock.textContent || "").toLowerCase() : "";
    const numericOnly = reactionsText.match(/(\d[\d,]*(?:\.\d+)?\s*[kmb]?)/i);
    if (numericOnly) likes = Math.max(likes, parseCount(numericOnly[1]));
    if (reactionsText) likes = Math.max(likes, parseLikesFromSocialText(reactionsText));

    const socialRow = card.querySelector(SELECTORS.socialCounts) || card;
    const socialText = (socialRow.textContent || "").toLowerCase();
    const likesMatch = socialText.match(/(\d[\d,]*(?:\.\d+)?\s*[kmb]?)\s*(reactions?|likes?)/i);
    if (likesMatch) likes = Math.max(likes, parseCount(likesMatch[1]));
    likes = Math.max(likes, parseLikesFromSocialText(socialText));
    const commentsMatch = socialText.match(/(\d[\d,]*(?:\.\d+)?\s*[kmb]?)\s*comments?/i);
    if (commentsMatch) comments = Math.max(comments, parseCount(commentsMatch[1]));
    const repostsMatch = socialText.match(/(\d[\d,]*(?:\.\d+)?\s*[kmb]?)\s*(reposts?|shares?)/i);
    if (repostsMatch) reposts = Math.max(reposts, parseCount(repostsMatch[1]));

    const tail = parseEngagementFromCardText(card);
    likes = Math.max(likes, Number(tail.likes || 0));
    comments = Math.max(comments, Number(tail.comments || 0));
    reposts = Math.max(reposts, Number(tail.reposts || 0));

    const text = parseEngagementFromText((card.innerText || "") + " " + (card.textContent || ""));
    likes = Math.max(likes, Number(text.likes || 0));
    comments = Math.max(comments, Number(text.comments || 0));
    reposts = Math.max(reposts, Number(text.reposts || 0));

    const aria = parseEngagementFromAriaLabels(card);
    likes = Math.max(likes, Number(aria.likes || 0));
    comments = Math.max(comments, Number(aria.comments || 0));
    reposts = Math.max(reposts, Number(aria.reposts || 0));

    return { likes, comments, reposts };
  }

  function parseRelativeDateToTimestamp(text) {
    const raw = String(text || "").trim();
    const lower = raw.toLowerCase();

    // ── Relative dates ───────────────────────────────────────────────────────
    const m = lower.match(/(\d+)\s*(yr|yrs|year|years|mo|mos|month|months|w|wk|wks|week|weeks|d|day|days|h|hr|hrs|hour|hours)\b/);
    if (m) {
      const value = parseInt(m[1], 10);
      const unit  = m[2];
      if (!Number.isFinite(value)) return null;

      const d = new Date();
      if (unit === "mo" || unit === "mos" || unit === "month" || unit === "months") {
        d.setMonth(d.getMonth() - value);
      } else if (unit === "yr" || unit === "yrs" || unit === "year" || unit === "years") {
        d.setFullYear(d.getFullYear() - value);
      } else if (unit === "w" || unit === "wk" || unit === "wks" || unit === "week" || unit === "weeks") {
        d.setDate(d.getDate() - (value * 7));
      } else if (unit === "d" || unit === "day" || unit === "days") {
        d.setDate(d.getDate() - value);
      } else {
        d.setHours(d.getHours() - value);
      }
      return d.getTime();
    }

    // ── Absolute dates ───────────────────────────────────────────────────────
    const MONTHS = {
      jan:0, feb:1, mar:2, apr:3, may:4, jun:5,
      jul:6, aug:7, sep:8, oct:9, nov:10, dec:11
    };

    // "January 15, 2024" or "Jan 15 2024"
    const mAbs = lower.match(/([a-z]+)\s+(\d{1,2}),?\s+(\d{4})/);
    if (mAbs) {
      const mon = MONTHS[mAbs[1].slice(0, 3)];
      if (mon !== undefined) {
        const d = new Date(parseInt(mAbs[3]), mon, parseInt(mAbs[2]));
        if (!isNaN(d.getTime())) return d.getTime();
      }
    }

    // "Jan 2024" or "January 2024"
    const mMonYear = lower.match(/([a-z]+)\s+(\d{4})$/);
    if (mMonYear) {
      const mon = MONTHS[mMonYear[1].slice(0, 3)];
      if (mon !== undefined) {
        const d = new Date(parseInt(mMonYear[2]), mon, 1);
        if (!isNaN(d.getTime())) return d.getTime();
      }
    }

    // ISO "2024-01-15" or "2024-01-15T09:30:00.000Z"
    const mIso = raw.match(/(\d{4})-(\d{2})-(\d{2})/);
    if (mIso) {
      const d = new Date(parseInt(mIso[1]), parseInt(mIso[2]) - 1, parseInt(mIso[3]));
      if (!isNaN(d.getTime())) return d.getTime();
    }

    return null;
  }

  function getUrnSortKey(sourceId) {
    const raw = String(sourceId || "");
    const m = raw.match(/urn:urn:li:(?:activity|share):(\d+)/i);
    if (!m || !m[1]) return "";
    // Keep as string to avoid Number precision issues on large IDs.
    return m[1];
  }

  function comparePostsByRecency(a, b) {
    const at = Number.isFinite(a?.timestamp) ? a.timestamp : 0;
    const bt = Number.isFinite(b?.timestamp) ? b.timestamp : 0;
    if (bt !== at) return bt - at;

    const au = getUrnSortKey(a?.sourceId);
    const bu = getUrnSortKey(b?.sourceId);
    if (au && bu && au !== bu) {
      if (au.length !== bu.length) return bu.length - au.length;
      return bu.localeCompare(au);
    }

    const ao = Number.isFinite(a?.feedOrder) ? a.feedOrder : Number.MAX_SAFE_INTEGER;
    const bo = Number.isFinite(b?.feedOrder) ? b.feedOrder : Number.MAX_SAFE_INTEGER;
    return ao - bo;
  }

  function escapeRegExp(value) {
    return String(value || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  function matchesContentQuery(post, queryRaw) {
    const query = String(queryRaw || "").trim().toLowerCase();
    if (!query) return true;

    const searchable = String(post.searchText || post.text || "").toLowerCase();
    if (!searchable) return false;

    if (query.startsWith("#")) {
      const tag = query.slice(1).trim();
      if (!tag) return searchable.includes("#");

      const hashtagRegex = new RegExp(`(^|[^a-z0-9_])#${escapeRegExp(tag)}(?=$|[^a-z0-9_])`, "i");
      if (hashtagRegex.test(searchable)) return true;

      return searchable.includes(`#${tag}`) || searchable.includes(tag);
    }

    return searchable.includes(query);
  }

  function normalizePersonName(value) {
    return String(value || "")
      .toLowerCase()
      .replace(/[\u2019']/g, "")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  const normalizedTargetName = normalizePersonName(targetName);
  const targetNameTokens = normalizedTargetName.split(" ").filter(Boolean);

  function textMatchesTargetPerson(text) {
    if (!normalizedTargetName) return true;
    const normalizedText = normalizePersonName(text);
    if (!normalizedText) return false;

    if (normalizedText.includes(normalizedTargetName)) return true;

    // Fallback: require strong token overlap for abbreviated/variant names.
    let matched = 0;
    for (const tok of targetNameTokens) {
      if (tok.length < 2) continue;
      if (normalizedText.includes(tok)) matched++;
    }
    return matched >= Math.min(2, targetNameTokens.length);
  }

  function extractActorName(card) {
    const normalizeActorText = (v) => {
      const txt = String(v || "").replace(/\s+/g, " ").trim();
      if (!txt) return "";
      const mid = Math.floor(txt.length / 2);
      // Handle OCR/UI duplication patterns like "NameName".
      if (txt.length % 2 === 0 && txt.slice(0, mid) === txt.slice(mid)) {
        return txt.slice(0, mid).trim();
      }
      return txt;
    };

    const nameSelectors = [
      ".update-components-actor__title span[dir='ltr']",
      ".update-components-actor__title",
      ".feed-shared-actor__name",
      ".feed-shared-actor__title",
      "a[href*='/in/'] span[dir='ltr']",
      "a[href*='/in/']"
    ];

    for (const selector of nameSelectors) {
      const el = card.querySelector(selector);
      const txt = normalizeActorText(el?.textContent || "");
      if (txt && txt.length > 1) return txt;
    }
    return "";
  }

  function extractRepostBannerText(card) {
    const nodes = card.querySelectorAll([
      ".feed-shared-actor__sub-description",
      ".update-components-actor__sub-description",
      ".update-components-header",
      ".feed-shared-header"
    ].join(", "));

    const text = Array.from(nodes)
      .map(n => (n.textContent || "").replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join(" ");

    if (text) return text;

    return (card.innerText || "")
      .split("\n")
      .map(s => s.trim())
      .filter(Boolean)
      .slice(0, 6)
      .join(" ");
  }

  // Repost detection tuned to LinkedIn UI cues:
  // "X reposted this" / "X shared this" banner near the top of a card.
  function isRepostActivity(card, lowerText) {
    const t = String(lowerText || "").replace(/\s+/g, " ").trim();

    // 1) Strong structural signal used by LinkedIn for reshares
    const urn = card.getAttribute("data-urn") || "";
    if (urn.includes("reshare")) {
      return true;
    }

    // 2) Explicit reshare marker (guarded).
    // Some original cards may carry `data-reshare-id` in nested widgets,
    // so require an accompanying textual repost cue.
    const reshareNode = card.querySelector("[data-reshare-id]");
    if (reshareNode) {
      const markerText = ((reshareNode.textContent || "") + " " + (reshareNode.getAttribute("aria-label") || ""))
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();
      if (/\b(reposted this|shared this|reposted by|shared by|reshared)\b/i.test(markerText)) {
        return true;
      }
    }

    const repostPhrase = /\b(reposted this|shared this|reposted by|shared by|reshared)\b/i;
    const strongRepostPhrase = repostPhrase;

    // 3) Check actor/header text only (avoid full-card false positives)
    const headerNodes = card.querySelectorAll([
      ".feed-shared-actor__sub-description",
      ".update-components-actor__sub-description",
      ".update-components-actor__description",
      ".feed-shared-header",
      ".update-components-header",
      ".update-components-actor"
    ].join(", "));

    for (const node of headerNodes) {
      const headerText = (node.textContent || "").toLowerCase().replace(/\s+/g, " ").trim();
      if (headerText && repostPhrase.test(headerText)) {
        return true;
      }
    }

    // 4) Fallback: first visible lines of card often contain "X reposted this"
    const topLinesText = (card.innerText || "")
      .split("\n")
      .map(s => s.trim())
      .filter(Boolean)
      .slice(0, 8)
      .join(" ")
      .toLowerCase()
      .replace(/\s+/g, " ");

    if (topLinesText && strongRepostPhrase.test(topLinesText)) {
      return true;
    }

    // 5) Conservative container hint (must include explicit repost phrase)
    const repostContainer = card.querySelector("[class*='repost'], [class*='reshare']");
    if (repostContainer) {
      const repostText = (repostContainer.textContent || "")
        .toLowerCase()
        .replace(/\s+/g, " ")
        .trim();
      if (repostText && repostPhrase.test(repostText)) {
        return true;
      }
    }

    // 6) Last-resort low-confidence scan near the beginning of the card.
    // Use explicit phrases only, never generic "shared".
    const textStart = t.slice(0, 1200);
    const strongFallbackPhrase = repostPhrase;
    if (strongFallbackPhrase.test(textStart)) return true;

    return false;
  }

  /////////////////////////////////////////////////////////////
  // 🔍 PROFILE SEARCH FLOW FOR "OTHER" MODE
  /////////////////////////////////////////////////////////////

  const href = window.location.href;
  const isSearchPage = href.includes("/search/results/");
  const isActivityPage = href.includes("/recent-activity/");

  if (detectSignedOutLinkedIn()) {
    progress(0, "Sign in to LinkedIn first, then use the extension.");
    return;
  }

  if (profileMode === "other" && isSearchPage && targetName) {
    progress(15, "Finding profile match...");

    const normalize = (v) => String(v || "")
      .toLowerCase()
      .replace(/\(.*?\)/g, " ")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();

    const nameTokens = normalize(targetName).split(" ").filter(Boolean);

    const candidates = [];
    const profileLinks = Array.from(document.querySelectorAll('a[href*="/in/"]'));

    const findScopedCard = (linkEl) => {
      const byClosest = linkEl.closest(
        "li.reusable-search__result-container, div.reusable-search__result-container, li.search-result, div.entity-result, li[data-chameleon-result-urn], div[data-chameleon-result-urn]"
      );
      if (byClosest) return byClosest;

      let node = linkEl.parentElement;
      let hops = 0;
      while (node && hops < 7) {
        const txt = (node.innerText || "").trim();
        if (txt && txt.length >= 20 && txt.length <= 2500) return node;
        node = node.parentElement;
        hops++;
      }
      return null;
    };

    profileLinks.forEach(link => {
      const hrefRaw = link.href || "";
      const match = hrefRaw.match(/https:\/\/www\.linkedin\.com\/in\/[^\/?#]+\/?/i);
      if (!match) return;
      const hrefClean = match[0].replace(/\/$/, "");

      const scopedCard = findScopedCard(link);
      if (!scopedCard) return;

      const rawText = scopedCard.innerText || "";
      if (!rawText || rawText.length > 2500) return;

      const text = normalize(rawText);
      const displayName = normalize(link.textContent || "");
      const nameWords = displayName.split(" ").filter(Boolean);

      const firstToken = nameTokens[0] || "";
      const secondToken = nameTokens[1] || "";

      let nameScore = 0;

      if (firstToken) {
        if (nameWords[0] === firstToken) nameScore += 12;
        else if (nameWords.some(w => w.startsWith(firstToken))) nameScore += 7;
        else nameScore -= 6;
      }

      if (secondToken) {
        const lastWord = nameWords[nameWords.length - 1] || "";
        if (secondToken.length === 1) {
          if (lastWord.startsWith(secondToken)) nameScore += 10;
          else if (nameWords.some(w => w.startsWith(secondToken))) nameScore += 4;
          else nameScore -= 8;
        } else if (nameWords.some(w => w === secondToken)) {
          nameScore += 10;
        } else if (nameWords.some(w => w.startsWith(secondToken))) {
          nameScore += 7;
        } else if (text.includes(secondToken)) {
          nameScore += 2;
        } else {
          nameScore -= 6;
        }
      }

      const fullName = nameTokens.join(" ");
      if (fullName && displayName.includes(fullName)) nameScore += 6;

      nameTokens.forEach(tok => {
        if (tok && text.includes(tok)) nameScore += 1;
      });

      const companyNormalized = normalize(targetCompany);
      const companyMatched = !!(companyNormalized && text.includes(companyNormalized));
      const companyScore = companyMatched ? 12 : (companyNormalized ? -6 : 0);

      const score = nameScore + companyScore;
      const isExactName = !!(fullName && displayName === fullName);
      candidates.push({ href: hrefClean, score, nameScore, companyMatched, isExactName });
    });

    const uniqueByHref = new Map();
    candidates.forEach(c => {
      const prev = uniqueByHref.get(c.href);
      if (!prev || c.score > prev.score) {
        uniqueByHref.set(c.href, c);
      }
    });
    const unique = Array.from(uniqueByHref.values());

    if (!unique.length) {
      progress(0, "Could not confidently match profile. Refine name/company.");
      return;
    }

    const exactNameMatches = unique.filter(c => c.isExactName);
    const candidatesWithCompany = unique.filter(c => c.companyMatched);
    const pool = exactNameMatches.length
      ? exactNameMatches
      : (candidatesWithCompany.length ? candidatesWithCompany : unique);

    pool.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.nameScore - a.nameScore;
    });

    const best = pool[0];
    const minScore = pool.length === 1 ? -5 : (targetCompany ? 10 : 2);

    if (best.score < minScore) {
      progress(0, "Could not confidently match profile. Refine name/company.");
      return;
    }

    safeSendRuntimeMessage({
      type: "FOUND_PROFILE",
      profileUrl: best.href,
      profileMode,
      targetName,
      targetCompany,
      options: {
        mode,
        postLimit,
        fromDate: msg.fromDate || null,
        toDate: msg.toDate || null,
        contentQuery: msg.contentQuery || "",
        includeReposts: false
      }
    });

    return;
  }

  /////////////////////////////////////////////////////////////
  // ✅ PROFILE CROSS-CHECK ON ACTIVITY PAGE
  /////////////////////////////////////////////////////////////

  if (profileMode === "other" && isActivityPage && targetName) {
    const pageText = document.body.innerText.toLowerCase();
    const nameTokens = targetName.split(/\s+/).filter(Boolean);

    const nameMatch = nameTokens.some(tok => pageText.includes(tok));
    const companyMatch = targetCompany ? pageText.includes(targetCompany) : true;

    if (!nameMatch && !companyMatch) {
      progress(0, "Profile check failed. Open the correct profile & try again.");
      return;
    }
  }

  /////////////////////////////////////////////////////////////
  async function waitForTopFeedHydration() {
    const startTs = Date.now();
    let stableRounds = 0;
    let lastSignature = "";

    while ((Date.now() - startTs) < TOP_STABILIZE_TIMEOUT_MS) {
      if (signal.aborted) return;

      resetScrollToTopAllContainers();

      const topItems = Array.from(document.querySelectorAll("li.scaffold-finite-scroll__content"))
        .slice(0, TOP_STABILIZE_WINDOW)
        .map(item => getCanonicalPostContainer(item))
        .filter(Boolean);

      const uniqueTop = Array.from(new Set(topItems));
      if (!uniqueTop.length) {
        await new Promise(r => setTimeout(r, TOP_STABILIZE_POLL_MS));
        continue;
      }

      let hydratedCount = 0;
      const sigParts = [];
      uniqueTop.forEach(card => {
        const id = getCanonicalCardId(card) || `fp:${getCardFingerprint(card)}`;
        const actor = extractActorName(card);
        const dateEl = extractDateElement(card);
        const hydrated = !!id && (!!actor || !!dateEl);
        if (hydrated) hydratedCount++;
        sigParts.push(id || "no-id");
      });

      const signature = sigParts.join("|");
      if (signature === lastSignature) stableRounds++;
      else stableRounds = 0;
      lastSignature = signature;

      const hydrationRatio = hydratedCount / Math.max(1, uniqueTop.length);
      if (hydrationRatio >= 0.8 && stableRounds >= 2) {
        return;
      }

      await new Promise(r => setTimeout(r, TOP_STABILIZE_POLL_MS));
    }
  }
  // 🚀 IMPROVED SCROLL ENGINE WITH BETTER DETECTION
  /////////////////////////////////////////////////////////////

  const collectedCardClones = new Map();
  const cardStates = new Map();
  const PHASE_SEEN = "seen";
  const PHASE_HYDRATED = "hydrated";
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));

  function getBottomFeedKey() {
    const feedItems = getFeedItems();
    if (!feedItems.length) return "";
    const last = getCanonicalPostContainer(feedItems[feedItems.length - 1]);
    if (!last) return "";
    return getCanonicalCardId(last) || `fp:${getCardFingerprint(last)}`;
  }

  function isNearFeedBottom() {
    const primary = getPrimaryFeedScrollContainer();
    if (primary && primary.scrollHeight > primary.clientHeight) {
      const remaining = primary.scrollHeight - (primary.scrollTop + primary.clientHeight);
      if (remaining < 250) return true;
    }
    const main = document.scrollingElement || document.documentElement;
    if (main && main.scrollHeight > main.clientHeight) {
      const remaining = main.scrollHeight - (main.scrollTop + main.clientHeight);
      if (remaining < 250) return true;
    }
    return false;
  }

  function computeSnapshot(card, key) {
    const actorName = extractActorName(card);
    const dateEl = extractDateElement(card);
    const dateText = (dateEl?.innerText || "").trim();
    const timestamp = dateText ? parseRelativeDateToTimestamp(dateText) : null;
    const content = extractPostContent(card);
    const text = (card.innerText || "").replace(/\s+/g, " ").trim();
    const hasMedia = !!card.querySelector("img, video");
    const hasSocial = !!querySelectStable(card, SELECTORS.socialCounts) || !!card.querySelector(SELECTORS.engagementButtons);
    const hasPermalink = !!card.querySelector("a[href*='/posts/'], a[href*='/activity/'], a[href*='/feed/update/']");
    const hasSubstantialText = text.length > 80;
    const tailEngagement = parseEngagementFromCardText(card);
    const engagementSignal = (tailEngagement.likes || 0) + (tailEngagement.comments || 0) + (tailEngagement.reposts || 0);
    const hasPostSignal = content.length > 0 || hasMedia || hasSocial || hasPermalink || hasSubstantialText;
    const hasIdentitySignal = !!actorName || !!dateText || key.startsWith("urn:");
    const eligible = key.startsWith("urn:")
      ? true
      : (hasPostSignal && (hasIdentitySignal || content.length > 24 || hasMedia || hasSocial));
    const hydrated = eligible && (!!actorName || !!dateText || content.length > 24 || hasMedia || hasSocial);
    const score =
      (key.startsWith("urn:") ? 4 : key.startsWith("link:") ? 2 : key.startsWith("data:") ? 2 : 1) +
      (actorName ? 2 : 0) +
      (dateText ? 2 : 0) +
      (hasMedia ? 1 : 0) +
      (hasSocial ? 1 : 0) +
      (content.length > 20 ? 2 : 0) +
      (hasSubstantialText ? 1 : 0) +
      Math.min(5, engagementSignal > 0 ? 1 + Math.floor(Math.log10(engagementSignal + 1)) : 0);

    return {
      actorName,
      dateText,
      timestamp,
      eligible,
      hydrated,
      score,
      engagementSignal,
      textLength: text.length
    };
  }

  function resolveCollectionKey(card, allowFingerprint) {
    const canonicalId = getCanonicalCardId(card);
    if (canonicalId) return canonicalId;
    if (!allowFingerprint) return "";
    return `fp:${getCardFingerprint(card)}`;
  }

  function upsertCardState(card, allowFingerprint = true) {
    const key = resolveCollectionKey(card, allowFingerprint);
    if (!key) return { added: 0, upgraded: 0 };

    const snapshot = computeSnapshot(card, key);
    if (!snapshot.eligible) return { added: 0, upgraded: 0 };

    const existing = cardStates.get(key);
    if (!existing) {
      const phase = snapshot.hydrated ? PHASE_HYDRATED : PHASE_SEEN;
      cardStates.set(key, {
        key,
        phase,
        score: snapshot.score,
        engagementSignal: snapshot.engagementSignal || 0,
        textLength: snapshot.textLength || 0,
        timestamp: snapshot.timestamp || null,
        firstSeenAt: Date.now(),
        lastSeenAt: Date.now()
      });
      collectedCardClones.set(key, card.outerHTML);
      return { added: 1, upgraded: 0 };
    }

    let upgraded = 0;
    existing.lastSeenAt = Date.now();
    if (!existing.timestamp && snapshot.timestamp) {
      existing.timestamp = snapshot.timestamp;
    }

    const shouldUpgrade =
      (existing.phase !== PHASE_HYDRATED && snapshot.hydrated) ||
      snapshot.score > existing.score ||
      (snapshot.engagementSignal || 0) > (existing.engagementSignal || 0) ||
      (snapshot.textLength || 0) > ((existing.textLength || 0) + 80);

    if (shouldUpgrade) {
      existing.score = snapshot.score;
      existing.engagementSignal = snapshot.engagementSignal || existing.engagementSignal || 0;
      existing.textLength = Math.max(existing.textLength || 0, snapshot.textLength || 0);
      if (snapshot.hydrated) existing.phase = PHASE_HYDRATED;
      collectedCardClones.set(key, card.outerHTML);
      upgraded = 1;
    }

    return { added: 0, upgraded };
  }

  function captureVisibleCards(allowFingerprint = true) {
    const cards = Array.from(document.querySelectorAll(SELECTORS.postCards))
      .map(getCanonicalPostContainer)
      .filter(Boolean);
    const uniqueCards = Array.from(new Set(cards));

    let added = 0;
    let upgraded = 0;
    uniqueCards.forEach(card => {
      const result = upsertCardState(card, allowFingerprint);
      added += result.added;
      upgraded += result.upgraded;
    });

    return { added, upgraded };
  }

  function countCollectedCards() {
    let count = 0;
    cardStates.forEach(state => {
      if (state.phase === PHASE_HYDRATED || state.score >= 6) count++;
    });
    return count;
  }

  function isLikelyOriginalCandidate(card) {
    const textBlock = (card.innerText || "").toLowerCase();
    if (isRepostActivity(card, textBlock)) return false;

    if (profileMode === "other" && normalizedTargetName) {
      const actorName = extractActorName(card);
      const topOwnershipText = (card.innerText || "")
        .split("\n")
        .map(s => s.trim())
        .filter(Boolean)
        .slice(0, 8)
        .join(" ");
      const actorMatchesTarget = textMatchesTargetPerson(actorName || "");
      const topLineStartsWithTarget = normalizedTargetName && normalizePersonName(topOwnershipText).startsWith(normalizedTargetName);
      if (!actorMatchesTarget && !( !actorName && topLineStartsWithTarget )) {
        return false;
      }
    }

    return true;
  }

  function countOriginalCandidates() {
    let count = 0;
    for (const html of collectedCardClones.values()) {
      const card = parseCardHtml(html);
      if (!card) continue;
      if (isLikelyOriginalCandidate(card)) count++;
    }
    return count;
  }

  function clampProgressValue(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function reportLoadingProgress(currentCardCount, scrollCount, label = "Scanning feed") {
    const targetForVisual = desiredCardTarget !== null
      ? Math.max(desiredCardTarget, 30)
      : mode === "number"
        ? Math.max(postLimit * 4, 30)
        : mode === "date"
          ? 90
          : 120;
    const collectionRatio = Math.min(1, currentCardCount / Math.max(1, targetForVisual));
    const scrollRatio = Math.min(1, scrollCount / 28);
    const ratio = Math.max(collectionRatio * 0.72, scrollRatio * 0.55);
    const value = clampProgressValue(30 + Math.round(ratio * 28), 30, 58);
    progress(value, `${label}... ${currentCardCount} posts loaded`);
  }

  function reportParsingProgress(processed, total) {
    const safeTotal = Math.max(1, total);
    const ratio = Math.min(1, processed / safeTotal);
    const value = clampProgressValue(60 + Math.round(ratio * 14), 60, 74);
    progress(value, `Reading post details... ${Math.min(processed, safeTotal)}/${safeTotal}`);
  }

  function reportSelectionProgress(label, completed, total, start = 76, span = 8) {
    const safeTotal = Math.max(1, total);
    const ratio = Math.min(1, completed / safeTotal);
    const value = clampProgressValue(start + Math.round(ratio * span), start, start + span);
    progress(value, `${label}... ${Math.min(completed, safeTotal)}/${safeTotal}`);
  }

  if (!signal.aborted) {
    let scrolls = 0;
    let idleRounds = 0;
    let bottomStableRounds = 0;
    let errorRetries = 0;
    let lastBottomKey = "";
    let lastReportedCount = 0;
    const MAX_ERROR_RETRIES = 3;
    const HARD_IDLE_LIMIT = desiredCardTarget !== null ? HARD_IDLE_LIMIT_WITH_TARGET : HARD_IDLE_LIMIT_DEFAULT;
    const BOTTOM_IDLE_LIMIT = desiredCardTarget !== null ? BOTTOM_IDLE_LIMIT_WITH_TARGET : BOTTOM_IDLE_LIMIT_DEFAULT;
    const MIN_SCROLL_ROUNDS = desiredCardTarget !== null ? MIN_SCROLL_ROUNDS_WITH_TARGET : MIN_SCROLL_ROUNDS_DEFAULT;
    const MAX_END_PROBE_ATTEMPTS = END_PROBE_ATTEMPTS;
    const requireOriginalQuota = mode === "number";
    const originalQuotaTarget = requireOriginalQuota ? Math.max(1, postLimit) : 0;
    const ORIGINAL_QUOTA_BUFFER = 2;
    let endProbeAttempts = 0;
    let lastReportedOriginalCount = 0;

    const scrollFeedByStep = () => {
      const primary = getPrimaryFeedScrollContainer();
      const viewport = Math.max(500, window.innerHeight || 800);
      const step = Math.max(140, Math.floor(viewport * 0.38));
      if (primary && typeof primary.scrollTop === "number") {
        primary.scrollTop += step;
        return;
      }
      window.scrollBy(0, step);
    };

    const runEndProbe = async () => {
      const beforeProbeCount = countCollectedCards();
      let observedGrowth = false;
      for (let i = 0; i < END_PROBE_ATTEMPTS && !signal.aborted; i++) {
        clickLoadMoreControls();
        scrollFeedByStep();
        await sleep(450 + (i * 250));
        const delta = captureVisibleCards(true);
        if (delta.added > 0 || delta.upgraded > 0) {
          observedGrowth = true;
          break;
        }
      }
      return observedGrowth || countCollectedCards() > beforeProbeCount;
    };

    // Force deterministic top-first pass before any downward traversal.
    resetScrollToTopAllContainers();
    await sleep(INITIAL_PAGE_SETTLE_MS);
    await waitForTopFeedHydration();

    for (let i = 0; i < 3; i++) {
      if (signal.aborted) break;
      resetScrollToTopAllContainers();
      clickLoadMoreControls();
      captureVisibleCards(false);
      await sleep(450);
      captureVisibleCards(true);
      await sleep(220);
    }

    lastReportedCount = countCollectedCards();
    if (requireOriginalQuota) {
      lastReportedOriginalCount = countOriginalCandidates();
    }
    reportLoadingProgress(lastReportedCount, scrolls, "Scanning feed");

    while (!signal.aborted) {
      if (detectRateLimit()) {
        errorRetries++;
        if (errorRetries >= MAX_ERROR_RETRIES) {
          progress(0, "Rate limit detected. Please wait a moment and try again.");
          break;
        }
        progress(25, `Rate limit detected. Waiting before retry (${errorRetries}/${MAX_ERROR_RETRIES})...`);
        await sleep(5000 * errorRetries);
      }

      const beforeCount = countCollectedCards();
      let progressObserved = false;

      clickLoadMoreControls();
      for (let pass = 0; pass < 2 && !signal.aborted; pass++) {
        const preScrollCapture = captureVisibleCards(true);
        if (preScrollCapture.added > 0 || preScrollCapture.upgraded > 0) {
          progressObserved = true;
        }
        if (pass === 0) await sleep(350);
      }

      scrollFeedByStep();
      scrolls++;

      const settleStart = Date.now();
      while (!signal.aborted && (Date.now() - settleStart) < WAIT_FOR_NEW_CARDS_MS) {
        await sleep(SCROLL_POLL_MS);
        clickLoadMoreControls();
        const delta = captureVisibleCards(true);
        if (delta.added > 0 || delta.upgraded > 0) {
          progressObserved = true;
        }
        if (!hasPendingLoadMoreControls() && (Date.now() - settleStart) > 700 && !progressObserved) {
          break;
        }
      }

      const currentCardCount = countCollectedCards();
      const currentOriginalCandidateCount = requireOriginalQuota ? countOriginalCandidates() : 0;
      const originalQuotaSatisfied = !requireOriginalQuota || currentOriginalCandidateCount >= (originalQuotaTarget + ORIGINAL_QUOTA_BUFFER);
      if (currentCardCount > lastReportedCount) {
        lastReportedCount = currentCardCount;
        reportLoadingProgress(currentCardCount, scrolls, "Scanning feed");
      } else if (requireOriginalQuota && currentOriginalCandidateCount > lastReportedOriginalCount) {
        reportLoadingProgress(currentCardCount, scrolls, "Scanning feed");
      } else if ((scrolls % 4) === 0) {
        reportLoadingProgress(currentCardCount, scrolls, progressObserved ? "Scanning feed" : "Loading feed");
      }
      if (requireOriginalQuota) {
        lastReportedOriginalCount = Math.max(lastReportedOriginalCount, currentOriginalCandidateCount);
      }

      if (desiredCardTarget !== null && currentCardCount >= desiredCardTarget) {
        progress(58, `Target reached. ${currentCardCount} posts loaded`);
        break;
      }

      const bottomKey = getBottomFeedKey();
      if (!progressObserved && bottomKey && bottomKey === lastBottomKey) {
        bottomStableRounds++;
      } else {
        bottomStableRounds = 0;
      }
      if (bottomKey) lastBottomKey = bottomKey;

      if (currentCardCount > beforeCount || progressObserved) {
        idleRounds = 0;
        endProbeAttempts = 0;
      } else {
        idleRounds++;
      }

      if (
        scrolls >= MIN_SCROLL_ROUNDS &&
        bottomStableRounds >= BOTTOM_IDLE_LIMIT &&
        isNearFeedBottom() &&
        !hasPendingLoadMoreControls()
      ) {
        const quotaAwareProbeLimit = originalQuotaSatisfied ? MAX_END_PROBE_ATTEMPTS : (MAX_END_PROBE_ATTEMPTS + 4);
        if (endProbeAttempts < quotaAwareProbeLimit) {
          progress(56, `Verifying feed end... ${currentCardCount} posts loaded`);
          const grewAfterProbe = await runEndProbe();
          if (grewAfterProbe) {
            idleRounds = 0;
            bottomStableRounds = 0;
            endProbeAttempts = 0;
            continue;
          }
          endProbeAttempts++;
          continue;
        }

        if (requireOriginalQuota && !originalQuotaSatisfied) {
          progress(58, `Finished loading. ${currentCardCount} posts captured`);
          break;
        }
        progress(58, `Finished loading. ${currentCardCount} posts captured`);
        break;
      }

      if (scrolls >= MIN_SCROLL_ROUNDS && idleRounds >= HARD_IDLE_LIMIT && !hasPendingLoadMoreControls()) {
        const quotaAwareProbeLimit = originalQuotaSatisfied ? MAX_END_PROBE_ATTEMPTS : (MAX_END_PROBE_ATTEMPTS + 4);
        if (endProbeAttempts < quotaAwareProbeLimit) {
          progress(56, `Checking for more posts... ${currentCardCount} loaded`);
          const grewAfterProbe = await runEndProbe();
          if (grewAfterProbe) {
            idleRounds = 0;
            bottomStableRounds = 0;
            endProbeAttempts = 0;
            continue;
          }
          endProbeAttempts++;
          continue;
        }

        if (requireOriginalQuota && !originalQuotaSatisfied) {
          progress(58, `Finished loading. ${currentCardCount} posts captured`);
          break;
        }
        progress(58, `Finished loading. ${currentCardCount} posts captured`);
        break;
      }

      if (scrolls >= MAX_SCROLLS) {
        progress(58, `Reached scroll limit. ${currentCardCount} posts captured`);
        break;
      }

      const jitter = Math.random() * SCROLL_DELAY_JITTER;
      await sleep(SCROLL_DELAY_BASE + jitter);
    }

    // Final top-of-feed hydration pass to refresh engagement-heavy recent cards
    // before raw extraction/mode slicing.
    if (!signal.aborted) {
      resetScrollToTopAllContainers();
      await sleep(700);
      for (let i = 0; i < 3 && !signal.aborted; i++) {
        captureVisibleCards(true);
        await sleep(320);
      }
    }
  }
  progress(60, "Collecting loaded posts...");

  /////////////////////////////////////////////////////////////
  // 🧠 RAW POST DETECTION
  /////////////////////////////////////////////////////////////

  let rawCards = Array.from(collectedCardClones.values()).map(parseCardHtml).filter(Boolean);
  if (!rawCards.length) {
    rawCards = Array.from(document.querySelectorAll(SELECTORS.postCards));
  }

  console.log(`[LinkedIn Analytics] Found ${rawCards.length} raw cards before canonicalization`);

  // Canonicalize to the nearest actual post container to avoid nested duplicates.
  rawCards = rawCards.map(getCanonicalPostContainer);
  rawCards = Array.from(new Set(rawCards));

  // Stable deduplication with canonical IDs and content fingerprints.
  const seenIds = new Set();
  const seenFingerprints = new Set();
  rawCards = rawCards.filter((card) => {
    const canonicalId = getCanonicalCardId(card);
    const fingerprint = getCardFingerprint(card);

    // Prefer stable ID-based dedupe. Use fingerprint only when no canonical ID exists.
    if (canonicalId) {
      if (seenIds.has(canonicalId)) return false;
      seenIds.add(canonicalId);
      return true;
    }

    if (fingerprint) {
      if (seenFingerprints.has(fingerprint)) return false;
      seenFingerprints.add(fingerprint);
    }
    return true;
  });

  console.log(`[LinkedIn Analytics] ${rawCards.length} unique cards after canonicalization/dedupe`);

  /////////////////////////////////////////////////////////////
  // 📊 SMART COLLECTION WITH ENHANCED METRICS
  /////////////////////////////////////////////////////////////

  let allPosts = [];
  let repostsFiltered = 0;
  let totalRepostsDetected = 0;
  let otherActivitiesFiltered = 0;
  const seenPostKeys = new Set();
  const diagnostics = [];
  let rawCardOrder = 0;
  const rawProgressStep = Math.max(1, Math.floor(Math.max(1, rawCards.length) / 12));

  function recordDiagnostic(entry) {
    diagnostics.push(entry);
  }

  for (let rawIndex = 0; rawIndex < rawCards.length; rawIndex++) {
    const card = rawCards[rawIndex];
    const feedOrder = rawCardOrder++;
    if (signal.aborted) break;

    if (rawIndex === 0 || ((rawIndex + 1) % rawProgressStep) === 0 || rawIndex === rawCards.length - 1) {
      reportParsingProgress(rawIndex + 1, rawCards.length);
    }

    const textBlock = card.innerText.toLowerCase();
    const activitySignalText = [
      card.querySelector(".feed-shared-actor__sub-description")?.innerText || "",
      card.querySelector(".update-components-actor__sub-description")?.innerText || "",
      card.querySelector(".update-components-header")?.innerText || ""
    ].join(" ").toLowerCase();
    const urn = card.getAttribute("data-urn") || "";
    const cardId = getCanonicalCardId(card) || urn || "no-id";

    // ❌ Remove unwanted activities
    if (activitySignalText.includes("promoted")) continue;

    // Check if this is a repost
    const isRepost = isRepostActivity(card, textBlock);
    const actorName = extractActorName(card);
    const repostBannerText = extractRepostBannerText(card);

    // ===== VALIDATE: Must have post-like characteristics =====
    // Actual posts should have either:
    // 1. A description/content area with substantial text
    // 2. Media (image/video)
    
    const contentEl = card.querySelector(".feed-shared-update-v2__description, .update-components-text, .feed-shared-text");
    const hasContent = !!(contentEl && contentEl.innerText.trim().length > 0);
    const contentLength = hasContent ? contentEl.innerText.trim().length : 0;
    
    const hasMedia = card.querySelectorAll("img").length > 0 || card.querySelectorAll("video").length > 0;
    const hasSocialSignals = !!card.querySelector(SELECTORS.socialCounts) || !!card.querySelector(SELECTORS.engagementButtons);
    const hasSubstantialText = textBlock.replace(/\s+/g, " ").trim().length > 80;
    const hasPermalink = !!card.querySelector("a[href*='/posts/'], a[href*='/activity/'], a[href*='/feed/update/']");
    const imgCount = card.querySelectorAll("img").length;
    
    // Avoid dropping valid cards too early; keep if there is media, text, or social structure.
    const topTextForFallback = (card.innerText || "")
      .split("\n")
      .map(s => s.trim())
      .filter(Boolean)
      .slice(0, 4)
      .join(" ");
    const looksLikeTargetFallback =
      profileMode === "other" &&
      normalizedTargetName &&
      normalizePersonName(topTextForFallback).includes(normalizedTargetName);

    if (!hasContent && !hasMedia && !hasSocialSignals && !hasSubstantialText && !looksLikeTargetFallback && !hasPermalink) {
      console.log(`[FILTERED] No content/media - URN=${urn}`);
      otherActivitiesFiltered++;
      recordDiagnostic({
        decision: "filtered",
        reason: "no_content_media_signals",
        isRepost,
        actorName,
        cardId
      });
      continue;
    }

    const nonPostKeywords = [
      "commented on",
      "likes this",
      "liked this",
      "reacted to",
      "is celebrating",
      "congratulated",
      "supported",
      "endorsed",
      "followed",
      "joined",
      "posted an article",
      "published an article",
      "wrote an article",
      "created a poll",
      "added a job",
      "shared a job",
      "posted a job",
      "sent a newsletter",
      "published a newsletter",
      "created an event",
      "voted on",
      "invited you to",
      "completed a course",
      "earned a certificate",
      "passed a test",
      "updated their profile",
      "changed their profile picture",
      "added a skill",
      "took a skill assessment",
      "received a skill endorsement",
      "received a recommendation",
      "gave a recommendation",
      "started following",
      "connected with",
      "was hired by",
      "started working at",
      "promoted to",
      "changed jobs"
    ];
    const matchedNonPostKeyword = nonPostKeywords.find(k => activitySignalText.includes(k));
    if (matchedNonPostKeyword) {
      otherActivitiesFiltered++;
      recordDiagnostic({
        decision: "filtered",
        reason: `non_post_activity:${matchedNonPostKeyword}`,
        isRepost,
        actorName,
        cardId
      });
      continue;
    }

    // In "other profile" mode, keep only activities that belong to the target person.
    // Original post: actor name should match target.
    // Repost activity: repost banner/header should match target.
    if (profileMode === "other" && normalizedTargetName) {
      const topOwnershipText = (card.innerText || "")
        .split("\n")
        .map(s => s.trim())
        .filter(Boolean)
        .slice(0, 8)
        .join(" ");
      const ownershipSource = [actorName, activitySignalText, topOwnershipText].filter(Boolean).join(" ");
      const repostOwnershipSource = [repostBannerText, activitySignalText, topOwnershipText].filter(Boolean).join(" ");
      const hasExplicitRepostBanner = /\b(reposted this|shared this|reposted by|shared by|reshared)\b/i.test(repostOwnershipSource);
      const actorMatchesTarget = textMatchesTargetPerson(actorName || "");
      const topLineStartsWithTarget = normalizedTargetName && normalizePersonName(topOwnershipText).startsWith(normalizedTargetName);
      const isOriginalByTarget = !isRepost && (actorMatchesTarget || (!actorName && topLineStartsWithTarget));
      const isRepostByTarget = isRepost && hasExplicitRepostBanner && textMatchesTargetPerson(repostOwnershipSource);
      if (!isOriginalByTarget && !isRepostByTarget) {
        otherActivitiesFiltered++;
        recordDiagnostic({
          decision: "filtered",
          reason: "ownership_mismatch",
          isRepost,
          actorName,
          cardId
        });
        continue;
      }
    }

    /////////////////////////////////////////////////////////////
    // CONTENT - Enhanced selector strategy
    /////////////////////////////////////////////////////////////

    const fullTextContent = extractPostContent(card);
    const textContent = fullTextContent.slice(0, 500);

    /////////////////////////////////////////////////////////////
    // DATE ENGINE - Improved with dedicated extractor
    /////////////////////////////////////////////////////////////

    const dateEl = extractDateElement(card);
    let rawDate = dateEl ? dateEl.innerText.trim().toLowerCase() : "";

    let postDate = new Date();

    const dateMatch = rawDate && rawDate.match(/(\d+)\s*(mo|w|d|yr|h)/);
    if (dateMatch) {
      const value = parseInt(dateMatch[1], 10);
      const unit = dateMatch[2];

      if (unit === "mo") {
        postDate.setMonth(postDate.getMonth() - value);
      } else if (unit === "yr") {
        postDate.setFullYear(postDate.getFullYear() - value);
      } else if (unit === "w") {
        postDate.setDate(postDate.getDate() - (value * 7));
      } else if (unit === "d") {
        postDate.setDate(postDate.getDate() - value);
      } else if (unit === "h") {
        postDate.setHours(postDate.getHours() - value);
      }
    }

    const finalDate = postDate.toISOString().split("T")[0];

    /////////////////////////////////////////////////////////////
    // ENGAGEMENT - Enhanced with hidden count detection
    /////////////////////////////////////////////////////////////

    let likes = 0,
      comments = 0,
      reposts = 0,
      impressions = 0,
      videoViews = 0;

    // Check if counts are hidden
    const countsAreHidden = areCountsHidden(card);

    card.querySelectorAll(SELECTORS.engagementButtons).forEach(b => {
      const label = (b.getAttribute("aria-label") || "").toLowerCase();
      const n = parseCount(label);
      if (!n) return;

      if (label.includes("reaction") || label.includes("like")) likes = Math.max(likes, n);
      if (label.includes("comment")) comments = Math.max(comments, n);
      if (label.includes("repost") || label.includes("share")) reposts = Math.max(reposts, n);
    });

    // Fallback: reaction count in spans
    if (!likes) {
      const reactionNode = card.querySelector(
        [
          ".social-details-social-counts__reactions-count",
          ".social-details-social-counts__reactions-count span[aria-hidden='true']",
          ".social-details-social-counts__reactions span[aria-hidden='true']",
          ".social-details-social-counts__reactions button span[aria-hidden='true']",
          ".social-details-social-counts__social-proof-fallback-number"
        ].join(", ")
      );
      if (reactionNode) {
        likes = parseCount(reactionNode.textContent || "");
      }
    }

    // Numeric-only fallback for reaction cluster
    if (!likes) {
      const reactionsBlock = card.querySelector(".social-details-social-counts__reactions");
      const reactionsText = reactionsBlock ? (reactionsBlock.textContent || "").toLowerCase() : "";
      const numericOnly = reactionsText.match(/(\d[\d,]*(?:\.\d+)?\s*[kmb]?)/i);
      if (numericOnly) {
        likes = parseCount(numericOnly[1]);
      }
      if (!likes && reactionsText) {
        likes = parseLikesFromSocialText(reactionsText);
      }
    }

    // Fallback: parse social counts row text
    if (!likes || !comments || !reposts) {
      const socialRow = card.querySelector(SELECTORS.socialCounts) || card;
      const socialText = (socialRow.textContent || "").toLowerCase();
      if (!likes) {
        const m = socialText.match(/(\d[\d,]*(?:\.\d+)?\s*[kmb]?)\s*(reactions?|likes?)/i);
        if (m) likes = parseCount(m[1]);
        if (!likes) likes = parseLikesFromSocialText(socialText);
      }
      if (!comments) {
        const m = socialText.match(/(\d[\d,]*(?:\.\d+)?\s*[kmb]?)\s*comments?/i);
        if (m) comments = parseCount(m[1]);
      }
      if (!reposts) {
        const m = socialText.match(/(\d[\d,]*(?:\.\d+)?\s*[kmb]?)\s*(reposts?|shares?)/i);
        if (m) reposts = parseCount(m[1]);
      }
    }

    // Final fallback from the card's visible tail text
    // (captures patterns like "Name and 368 others · 106 comments · 5 reposts")
    if (!likes || !comments || !reposts) {
      const tailEngagement = parseEngagementFromCardText(card);
      if (!likes) likes = Math.max(likes, tailEngagement.likes);
      if (!comments) comments = Math.max(comments, tailEngagement.comments);
      if (!reposts) reposts = Math.max(reposts, tailEngagement.reposts);
    }

    if (!likes || !comments || !reposts) {
      const ariaEngagement = parseEngagementFromAriaLabels(card);
      likes = Math.max(likes, ariaEngagement.likes);
      comments = Math.max(comments, ariaEngagement.comments);
      reposts = Math.max(reposts, ariaEngagement.reposts);

      const textEngagement = parseEngagementFromText((card.innerText || "") + " " + (card.textContent || ""));
      likes = Math.max(likes, textEngagement.likes);
      comments = Math.max(comments, textEngagement.comments);
      reposts = Math.max(reposts, textEngagement.reposts);
    }

    // Impressions
    const spanNodes = card.querySelectorAll("span");
    for (const s of spanNodes) {
      let t = s.innerText.toLowerCase();
      if (t.includes("impression") || t.includes("view")) {
        let m = t.match(/(\d[\d,]*(?:\.\d+)?\s*[kmb]?)/i);
        if (m) {
          impressions = parseCount(m[1]);
          break;
        }
      }
    }

    /////////////////////////////////////////////////////////////
    // VIDEO VIEWS EXTRACTION
    /////////////////////////////////////////////////////////////

    const videoElements = card.querySelectorAll("video, [class*='video-player'], div[data-id*='video']");
    const videoCount = videoElements.length;

    if (videoCount > 0) {
      // Try to extract view count from video overlay or adjacent text
      for (const vid of videoElements) {
        const parent = vid.parentElement;
        if (parent) {
          const parentText = parent.innerText.toLowerCase();
          const viewMatch = parentText.match(/(\d[\d,]*(?:\.\d+)?\s*[kmb]?)\s*(views?|plays?)/i);
          if (viewMatch) {
            videoViews = parseCount(viewMatch[1]);
            break;
          }
        }
      }

      // Fallback: look for view count in nearby spans
      if (!videoViews) {
        const nearbySpans = card.querySelectorAll("span");
        for (const s of nearbySpans) {
          const t = s.innerText.toLowerCase();
          if (t.includes("view") || t.includes("play")) {
            const m = t.match(/(\d[\d,]*(?:\.\d+)?\s*[kmb]?)/i);
            if (m) {
              videoViews = parseCount(m[1]);
              break;
            }
          }
        }
      }
    }

    /////////////////////////////////////////////////////////////
    // MEDIA DETECTION
    /////////////////////////////////////////////////////////////

    const imageCount = card.querySelectorAll("img").length;

    // More inclusive filtering - keep posts that have:
    // 1. Text content (even short), OR
    // 2. Media (images/videos), OR
    // 3. Any engagement/impressions (even if text extraction failed)
    const postHasMedia = imageCount > 0 || videoCount > 0;
    const hasEngagement = (likes + comments + reposts + impressions + videoViews) > 0;
    const hasText = textContent && textContent.length > 0;

    // Only skip if truly empty - no text, no media, no engagement
    if (!hasText && !postHasMedia && !hasEngagement) continue;

    // Additional validation: if we have text, it shouldn't look like a name or UI element
    if (hasText && !postHasMedia && !hasEngagement) {
      const namePattern = /^[A-Z][a-z]+\s+[A-Z][a-z]+(\s+[A-Z][a-z]+)?\s*$/;
      if (namePattern.test(textContent) && textContent.length < 50) {
        // Text looks like just a name, skip
        recordDiagnostic({
          decision: "filtered",
          reason: "name_like_text_only",
          isRepost,
          actorName,
          cardId
        });
        continue;
      }
    }

    // Count/filter reposts only after card is confirmed as a valid post activity.
    if (isRepost) totalRepostsDetected++;
    if (isRepost) {
      repostsFiltered++;
      recordDiagnostic({
        decision: "filtered",
        reason: "repost_filtered_toggle_off",
        isRepost,
        actorName,
        cardId
      });
      continue;
    }

    const postKeyBase =
      getCanonicalCardId(card) ||
      `${finalDate}|${(actorName || "").toLowerCase()}|${textContent.slice(0, 120).toLowerCase()}|${likes}|${comments}|${reposts}|${imageCount}|${videoCount}`;
    const postKey = hashContent(postKeyBase);
    if (seenPostKeys.has(postKey)) {
      recordDiagnostic({
        decision: "filtered",
        reason: "duplicate_post_key",
        isRepost,
        actorName,
        cardId
      });
      continue;
    }
    seenPostKeys.add(postKey);

    const fingerprint = getCardFingerprint(card);

    allPosts.push({
      date: finalDate,
      timestamp: postDate.getTime(),
      feedOrder,
      sourceId: cardId,
      fingerprint,
      actorName: actorName || "",
      text: textContent,
      searchText: fullTextContent,
      isRepost,
      impressions,
      likes,
      comments,
      reposts,
      images: imageCount,
      videos: videoCount,
      videoViews,
      countsHidden: countsAreHidden
    });

    recordDiagnostic({
      decision: "included",
      reason: isRepost ? "included_repost" : "included_original",
      isRepost,
      actorName,
      cardId
    });
  }

  if (signal.aborted) {
    progress(0, "Analysis cancelled");
    return;
  }

  progress(75, "Selecting posts for the report...");

  /////////////////////////////////////////////////////////////
  // 🎯 MODE LOGIC
  /////////////////////////////////////////////////////////////

  // Sort newest first
  allPosts.sort(comparePostsByRecency);

  async function forceFeedTopPosition() {
    for (let i = 0; i < 6; i++) {
      if (signal.aborted) return;
      resetScrollToTopAllContainers();
      await sleep(120);

      const primary = getPrimaryFeedScrollContainer();
      if (primary && typeof primary.scrollTop === "number") {
        primary.scrollTop = 0;
      }

      const firstItem = getFeedItems()[0];
      if (firstItem) {
        try {
          firstItem.scrollIntoView({ block: "start", behavior: "auto" });
        } catch (_) {}
      }
      await sleep(100);
    }
  }

  async function collectRecentOriginalKeysFromTop(targetCount) {
    const wanted = Math.max(1, Number(targetCount) || 1);
    const result = [];
    const seen = new Set();
    let rounds = 0;
    let idleRounds = 0;
    const MAX_ROUNDS = 220;
    const progressLabel = mode === "date"
      ? "Scanning recent original posts"
      : "Selecting recent original posts";

    reportSelectionProgress(progressLabel, 0, wanted, 76, 6);
    await forceFeedTopPosition();
    await waitForTopFeedHydration();
    await sleep(320);

    while (!signal.aborted && rounds < MAX_ROUNDS && result.length < wanted) {
      clickLoadMoreControls();
      const feedItems = getFeedItems();
      let newlySeen = 0;

      for (const item of feedItems) {
        if (signal.aborted || result.length >= wanted) break;

        try {
          item.scrollIntoView({ block: "start", behavior: "auto" });
        } catch (_) {}
        await sleep(120);

        const card = getCanonicalPostContainer(item);
        if (!card) continue;

        const key = getCanonicalCardId(card) || `fp:${getCardFingerprint(card)}`;
        if (!key || seen.has(key)) continue;
        seen.add(key);
        newlySeen++;

        const originalCandidate = isLikelyOriginalCandidate(card);
        if (!originalCandidate) continue;
        result.push(key);
      }

      if (result.length >= wanted) break;

      if (newlySeen > 0) {
        idleRounds = 0;
      } else {
        idleRounds++;
      }

      if (rounds === 0 || newlySeen > 0 || (rounds % 4) === 0) {
        reportSelectionProgress(progressLabel, result.length, wanted, 76, 6);
      }

      const lastItem = feedItems[feedItems.length - 1];
      if (lastItem) {
        try {
          lastItem.scrollIntoView({ block: "end", behavior: "auto" });
        } catch (_) {}
      } else {
        scrollAllRelevantContainers();
      }
      await sleep(280);

      if (idleRounds >= 14 && !hasPendingLoadMoreControls() && isNearFeedBottom()) {
        break;
      }
      // Safety: if traversal is not finding any new cards for a while, stop.
      if (idleRounds >= 18) {
        break;
      }
      rounds++;
    }
    reportSelectionProgress(progressLabel, result.length, wanted, 76, 6);
    return result.slice(0, wanted);
  }

  async function refreshEngagementFromLiveDom(selectedPosts) {
    if (!Array.isArray(selectedPosts) || !selectedPosts.length) return;
    if (signal.aborted) return;

    const bySourceId = new Map();
    selectedPosts.forEach(post => {
      const key = String(post?.sourceId || "");
      if (key && !bySourceId.has(key)) {
        bySourceId.set(key, post);
      }
      const fpKey = post?.fingerprint ? `fp:${String(post.fingerprint)}` : "";
      if (fpKey && !bySourceId.has(fpKey)) {
        bySourceId.set(fpKey, post);
      }
    });
    if (!bySourceId.size) return;
    const totalTargets = bySourceId.size;
    let lastReportedResolved = -1;

    const refreshPostFromCard = async (post, liveCard) => {
      if (!post || !liveCard) return;
      try {
        liveCard.scrollIntoView({ block: "center", behavior: "auto" });
      } catch (_) {}
      await sleep(140);

      const refreshed = extractEngagementSnapshot(liveCard);
      post.likes = Math.max(Number(post.likes || 0), Number(refreshed.likes || 0));
      post.comments = Math.max(Number(post.comments || 0), Number(refreshed.comments || 0));
      post.reposts = Math.max(Number(post.reposts || 0), Number(refreshed.reposts || 0));
    };

    resetScrollToTopAllContainers();
    await sleep(500);
    reportSelectionProgress("Refreshing engagement data", 0, totalTargets, 84, 8);

    let loops = 0;
    let idleLoops = 0;
    let lastRemaining = bySourceId.size;
    const MAX_LOOPS = 200;

    while (!signal.aborted && bySourceId.size > 0 && loops < MAX_LOOPS) {
      clickLoadMoreControls();

      const visibleCards = getFeedItems()
        .map(getCanonicalPostContainer)
        .filter(Boolean);
      const uniqueVisible = Array.from(new Set(visibleCards));

      for (const card of uniqueVisible) {
        const canonicalKey = getCanonicalCardId(card);
        const fallbackKey = `fp:${getCardFingerprint(card)}`;
        const key = (canonicalKey && bySourceId.has(canonicalKey))
          ? canonicalKey
          : (bySourceId.has(fallbackKey) ? fallbackKey : "");
        if (!key) continue;
        const post = bySourceId.get(key);
        await refreshPostFromCard(post, card);
        bySourceId.delete(key);
      }

      const resolvedCount = totalTargets - bySourceId.size;
      if (resolvedCount !== lastReportedResolved && (resolvedCount > 0 || loops === 0)) {
        lastReportedResolved = resolvedCount;
        reportSelectionProgress("Refreshing engagement data", resolvedCount, totalTargets, 84, 8);
      }

      if (bySourceId.size === 0) break;

      if (bySourceId.size < lastRemaining) {
        idleLoops = 0;
        lastRemaining = bySourceId.size;
      } else {
        idleLoops++;
      }

      if (idleLoops >= 12 && !hasPendingLoadMoreControls() && isNearFeedBottom()) {
        break;
      }

      const primary = getPrimaryFeedScrollContainer();
      const step = Math.max(110, Math.floor((window.innerHeight || 800) * 0.24));
      if (primary && typeof primary.scrollTop === "number") {
        primary.scrollTop += step;
      } else {
        window.scrollBy(0, step);
      }

      loops++;
      await sleep(220);
    }

    // Final targeted pass: try direct key lookup for any remaining posts.
    for (const [key, post] of Array.from(bySourceId.entries())) {
      if (signal.aborted) break;
      const liveCard = getLiveCardByKey(key);
      if (!liveCard) continue;
      await refreshPostFromCard(post, liveCard);
      bySourceId.delete(key);
      const resolvedCount = totalTargets - bySourceId.size;
      if (resolvedCount !== lastReportedResolved) {
        lastReportedResolved = resolvedCount;
        reportSelectionProgress("Refreshing engagement data", resolvedCount, totalTargets, 84, 8);
      }
    }
  }

  function getLiveCardByKey(key) {
    const normalizedKey = String(key || "");
    if (!normalizedKey) return null;

    if (normalizedKey.startsWith("urn:")) {
      const rawUrn = normalizedKey.slice(4);
      const exact = document.querySelector(`[data-urn="${rawUrn}"]`);
      if (exact) return getCanonicalPostContainer(exact);

      const idPart = rawUrn.split(":").pop();
      if (idPart) {
        const byPart = document.querySelector(`[data-urn*="${idPart}"]`);
        if (byPart) return getCanonicalPostContainer(byPart);
      }
    }

    if (normalizedKey.startsWith("fp:")) {
      const cards = Array.from(document.querySelectorAll(SELECTORS.postCards))
        .map(getCanonicalPostContainer)
        .filter(Boolean);
      for (const card of cards) {
        const fp = `fp:${getCardFingerprint(card)}`;
        if (fp === normalizedKey) return card;
      }
    }

    return null;
  }

  function buildPostFromLiveCard(card, feedOrderHint = 0) {
    if (!card) return null;

    const textBlock = String(card.innerText || "").toLowerCase();
    const isRepost = isRepostActivity(card, textBlock);
    const actorName = extractActorName(card);
    const fullTextContent = extractPostContent(card);
    const textContent = fullTextContent.slice(0, 500);
    const sourceId = getCanonicalCardId(card) || "no-id";
    const fingerprint = getCardFingerprint(card);

    const dateEl = extractDateElement(card);
    const dateText = (dateEl?.innerText || "").trim();
    let timestamp = parseRelativeDateToTimestamp(dateText);
    if (!Number.isFinite(timestamp)) timestamp = Date.now();
    const isoDate = new Date(timestamp).toISOString().split("T")[0];

    const engagement = extractEngagementSnapshot(card);
    const likes = Number(engagement.likes || 0);
    const comments = Number(engagement.comments || 0);
    const reposts = Number(engagement.reposts || 0);

    return {
      date: isoDate,
      timestamp,
      feedOrder: Number(feedOrderHint) || 0,
      sourceId,
      fingerprint,
      actorName: actorName || "",
      text: textContent,
      searchText: fullTextContent,
      isRepost,
      impressions: 0,
      likes,
      comments,
      reposts,
      images: card.querySelectorAll("img").length,
      videos: card.querySelectorAll("video, [class*='video-player'], div[data-id*='video']").length,
      videoViews: 0,
      countsHidden: areCountsHidden(card)
    };
  }

  // Original-only analysis pool.
  const analysisPool = allPosts.filter(p => p.isRepost !== true);

  function mapOrderedKeysToPosts(orderedKeys, basePool) {
    const keys = Array.isArray(orderedKeys) ? orderedKeys : [];
    if (!keys.length) return [];

    const bySourceId = new Map();
    (basePool || []).forEach(p => {
      const key = String(p?.sourceId || "");
      if (key && !bySourceId.has(key)) bySourceId.set(key, p);
      const fpKey = p?.fingerprint ? `fp:${String(p.fingerprint)}` : "";
      if (fpKey && !bySourceId.has(fpKey)) bySourceId.set(fpKey, p);
    });

    const picked = [];
    const used = new Set();
    keys.forEach((key, idx) => {
      const rawKey = String(key || "");
      let post = bySourceId.get(rawKey);

      if (!post) {
        const liveCard = getLiveCardByKey(rawKey);
        const livePost = buildPostFromLiveCard(liveCard, idx);
        if (livePost && livePost.isRepost !== true) {
          post = livePost;
          const src = String(livePost.sourceId || "");
          if (src && !bySourceId.has(src)) bySourceId.set(src, livePost);
          const fp = livePost.fingerprint ? `fp:${String(livePost.fingerprint)}` : "";
          if (fp && !bySourceId.has(fp)) bySourceId.set(fp, livePost);
        }
      }

      if (!post) return;
      const uniqueKey = String(post.sourceId || (post.fingerprint ? `fp:${post.fingerprint}` : ""));
      if (!uniqueKey || used.has(uniqueKey)) return;
      used.add(uniqueKey);
      picked.push(post);
    });

    return picked;
  }

  function inDateRange(post, fromStartTs, toEndTs) {
    const ts = Number.isFinite(post?.timestamp)
      ? post.timestamp
      : (post?.date ? new Date(post.date).getTime() : null);
    if (!Number.isFinite(ts)) return false;
    if (fromStartTs !== null && ts < fromStartTs) return false;
    if (toEndTs !== null && ts > toEndTs) return false;
    return true;
  }

  let posts = [];

  if (mode === "all") {
    posts = analysisPool.slice(0, 200);
  }

  if (mode === "number") {
    progress(76, "Selecting recent original posts...");
    const orderedKeys = await collectRecentOriginalKeysFromTop(postLimit);
    if (orderedKeys.length > 0) {
      const picked = mapOrderedKeysToPosts(orderedKeys, analysisPool);

      // Fallback fill if any DOM card could not map to a parsed post.
      if (picked.length < postLimit) {
        const used = new Set(
          picked
            .map(p => String(p?.sourceId || (p?.fingerprint ? `fp:${p.fingerprint}` : "")))
            .filter(Boolean)
        );
        for (const p of analysisPool) {
          const uniqueKey = String(p.sourceId || (p.fingerprint ? `fp:${p.fingerprint}` : ""));
          if (!uniqueKey || used.has(uniqueKey)) continue;
          used.add(uniqueKey);
          picked.push(p);
          if (picked.length >= postLimit) break;
        }
      }

      posts = picked.slice(0, postLimit);
    } else {
      posts = analysisPool.slice(0, postLimit);
    }
  }

  if (mode === "date") {
    progress(76, "Matching posts to the selected date range...");
    const fromStartTs = fromDate
      ? new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate(), 0, 0, 0, 0).getTime()
      : null;
    const toEndTs = toDate
      ? new Date(toDate.getFullYear(), toDate.getMonth(), toDate.getDate(), 23, 59, 59, 999).getTime()
      : null;
    // Bounded key scan for date mode; remaining posts are still covered via merged analysisPool.
    const targetForDateScan = Math.min(120, Math.max(50, Math.floor(analysisPool.length * 0.6) + 30));
    const orderedKeys = await collectRecentOriginalKeysFromTop(targetForDateScan);
    if (orderedKeys.length > 0) {
      const orderedPool = mapOrderedKeysToPosts(orderedKeys, analysisPool);
      const mergedPool = [];
      const seen = new Set();

      orderedPool.forEach(p => {
        const k = String(p.sourceId || (p.fingerprint ? `fp:${p.fingerprint}` : ""));
        if (!k || seen.has(k)) return;
        seen.add(k);
        mergedPool.push(p);
      });

      analysisPool.forEach(p => {
        const k = String(p.sourceId || (p.fingerprint ? `fp:${p.fingerprint}` : ""));
        if (!k || seen.has(k)) return;
        seen.add(k);
        mergedPool.push(p);
      });

      posts = mergedPool.filter(p => inDateRange(p, fromStartTs, toEndTs));
    } else {
      posts = analysisPool.filter(p => inDateRange(p, fromStartTs, toEndTs));
    }
  }

  if (contentQuery) {
    posts = posts.filter(p => matchesContentQuery(p, contentQuery));
  }

  if ((mode === "number" || mode === "date") && posts.length > 0) {
    await refreshEngagementFromLiveDom(posts);
  }

  /////////////////////////////////////////////////////////////
  // 📈 CALCULATIONS
  /////////////////////////////////////////////////////////////

  let totalLikes = 0,
    totalComments = 0,
    totalReposts = 0,
    totalImpressions = 0,
    totalVideoViews = 0;

  progress(92, "Calculating totals...");

  posts.forEach(p => {
    p.engagement = p.likes + p.comments + p.reposts;
    p.engagementRate =
      p.impressions > 0
        ? ((p.engagement / p.impressions) * 100).toFixed(2)
        : 0;

    totalLikes += p.likes;
    totalComments += p.comments;
    totalReposts += p.reposts;
    totalImpressions += p.impressions;
    totalVideoViews += p.videoViews;
  });

  const sortedPosts = [...posts].sort((a, b) => b.engagement - a.engagement);
  const originalPostsCount = posts.filter(p => p.isRepost !== true).length;
  const repostPostsCount = posts.filter(p => p.isRepost === true).length;

  const top5 = sortedPosts.slice(0, 5);
  const mostViral = sortedPosts[0] || null;

  progress(95, "Preparing dashboard...");

  // Log filtering stats
  console.log(`[LinkedIn Analytics] ===== ANALYSIS COMPLETE =====`);
  console.log(`[LinkedIn Analytics] Raw cards: ${rawCards.length}`);
  console.log(`[LinkedIn Analytics] Posts analyzed: ${posts.length}`);
  console.log(`[LinkedIn Analytics] Reposts detected: ${totalRepostsDetected}`);
  console.log(`[LinkedIn Analytics] Reposts filtered: ${repostsFiltered}`);
  console.log(`[LinkedIn Analytics] Other activities filtered: ${otherActivitiesFiltered}`);
  console.log(`[LinkedIn Analytics] includeReposts setting: ${includeReposts}`);
  console.log(`[LinkedIn Analytics] ==============================`);

  /////////////////////////////////////////////////////////////
  // 📤 SEND RESULTS
  /////////////////////////////////////////////////////////////

  safeSendRuntimeMessage({
    type: "result",
    mode,
    includeReposts,
    data: posts,
    diagnostics,
    summary: {
      mode,
      includeReposts,
      posts: posts.length,
      originalPosts: originalPostsCount,
      repostPosts: repostPostsCount,
      impressions: totalImpressions,
      likes: totalLikes,
      comments: totalComments,
      reposts: totalReposts,
      engagement: totalLikes + totalComments + totalReposts,
      videoViews: totalVideoViews,
      top5,
      mostViral
    }
  });

  progress(100, "Done");

  setTimeout(() => {
    window.__linkedinAnalyticsRunning = false;
  }, 1000);
}

if (window.__linkedinAnalyticsOnMessageListener) {
  try {
    chrome.runtime.onMessage.removeListener(window.__linkedinAnalyticsOnMessageListener);
  } catch (e) {
    console.log("[LinkedIn Analytics] Could not remove previous listener:", e);
  }
}

const onRuntimeMessage = (msg, sender, sendResponse) => {
  const type = msg && typeof msg === "object" ? msg.type : "";
  console.log("[Content Script] Received message:", type);

  if (type !== "START") return;

  console.log("[Content Script] START message received (original posts only mode)");
  if (typeof sendResponse === "function") {
    sendResponse({ status: "received", includeReposts: false });
  }

  if (currentAbortController) {
    currentAbortController.abort();
  }
  currentAbortController = new AbortController();

  runAnalysis(msg, currentAbortController.signal);
  return true;
};

window.__linkedinAnalyticsOnMessageListener = onRuntimeMessage;
window.__linkedinAnalyticsContentScriptLoaded = true;
chrome.runtime.onMessage.addListener(onRuntimeMessage);

})();
