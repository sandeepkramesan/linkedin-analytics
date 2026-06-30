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
