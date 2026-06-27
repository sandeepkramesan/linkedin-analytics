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

