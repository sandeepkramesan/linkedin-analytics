//////////////////////////////////////////////////////////////
//  RESULTS
//////////////////////////////////////////////////////////////

// XSS-safe text insertion helper
function createSafeElement(tag, text) {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
}

function computeInsights(posts) {
  if (!posts || !posts.length) return [];

  // Each insight is { text: string, type: "strength" | "weakness" | "neutral" }
  const insights = [];
  const safeEngagement = (p) => (typeof p.engagement === "number" ? p.engagement : 0);
  const subject    = profileMode === "other" ? "They"  : "You";
  const possessive = profileMode === "other" ? "their" : "your";

  const push = (text, type = "neutral") => insights.push({ text, type });

  // ── Posting frequency ────────────────────────────────────────────────────
  const totalEngagement = posts.reduce((sum, p) => sum + safeEngagement(p), 0);
  const avgEngagement   = Math.round(totalEngagement / posts.length);

  const timestamps = posts
    .map(p => p.timestamp || (p.date ? new Date(p.date).getTime() : null))
    .filter(Boolean)
    .sort((a, b) => a - b);

  if (timestamps.length >= 2) {
    const spanMs       = timestamps[timestamps.length - 1] - timestamps[0];
    const spanDays     = Math.max(1, spanMs / (1000 * 60 * 60 * 24));
    const postsPerWeek = (posts.length / spanDays) * 7;
    push(
      `${subject} average ${postsPerWeek.toFixed(1)} posts per week with about ${avgEngagement} engagements per post.`,
      postsPerWeek >= 2 ? "strength" : "weakness"
    );
  } else {
    push(`${subject} have ${posts.length} posts with about ${avgEngagement} engagements per post.`, "neutral");
  }

  // ── Best / worst day ─────────────────────────────────────────────────────
  const dayMap = {};
  posts.forEach(p => {
    if (!p.date) return;
    const d = new Date(p.date).toLocaleDateString("en-US", { weekday: "long" });
    dayMap[d] = (dayMap[d] || 0) + safeEngagement(p);
  });

  const sortedDays = Object.entries(dayMap).sort((a, b) => b[1] - a[1]);
  if (sortedDays.length) {
    const [bestDay]  = sortedDays[0];
    const worstEntry = sortedDays[sortedDays.length - 1];
    if (worstEntry && worstEntry[0] !== bestDay) {
      push(`Best engagement is on ${bestDay}; weakest day is ${worstEntry[0]}.`, "neutral");
    } else {
      push(`Best engagement is on ${bestDay}.`, "strength");
    }
  }

  // ── Format comparison ────────────────────────────────────────────────────
  const typeStats = {
    text:  { posts: 0, engagement: 0 },
    image: { posts: 0, engagement: 0 },
    video: { posts: 0, engagement: 0 },
  };

  posts.forEach(p => {
    const e = safeEngagement(p);
    if      (p.videos > 0) { typeStats.video.posts++; typeStats.video.engagement += e; }
    else if (p.images > 0) { typeStats.image.posts++; typeStats.image.engagement += e; }
    else                   { typeStats.text.posts++;  typeStats.text.engagement  += e; }
  });

  const avgType     = (t) => (typeStats[t].posts ? typeStats[t].engagement / typeStats[t].posts : 0);
  const typeEntries = ["text", "image", "video"]
    .map(t => ({ type: t, avg: avgType(t), posts: typeStats[t].posts }))
    .filter(t => t.posts >= 3);

  if (typeEntries.length >= 2) {
    typeEntries.sort((a, b) => b.avg - a.avg);
    const best  = typeEntries[0];
    const worst = typeEntries[typeEntries.length - 1];
    const label = (t) => (t === "text" ? "text-only" : t === "image" ? "image" : "video");

    if (best.avg > 0 && worst.avg > 0) {
      const lift = Math.round(((best.avg - worst.avg) / worst.avg) * 100);
      if (lift > 0) {
        push(`${label(best.type)} posts outperform ${label(worst.type)} posts by about ${lift}% engagement per post.`, "strength");
      } else {
        push(`${label(best.type)} posts currently perform slightly better than ${possessive} other formats.`, "neutral");
      }
    } else {
      push(`${label(best.type)} posts are ${possessive} strongest format so far.`, "strength");
    }
  }

  // ── Caption length ───────────────────────────────────────────────────────
  let longEng = 0, shortEng = 0, longCount = 0, shortCount = 0;
  posts.forEach(p => {
    const len = (p.text || "").length;
    const e   = safeEngagement(p);
    if (len > 220) { longEng += e; longCount++; }
    else           { shortEng += e; shortCount++; }
  });

  if (longCount >= 3 && shortCount >= 3) {
    const longAvg  = longEng  / longCount;
    const shortAvg = shortEng / shortCount;
    if (longAvg > shortAvg) {
      const lift = Math.round(((longAvg - shortAvg) / shortAvg) * 100);
      push(`Long-form captions (>220 chars) earn about ${lift}% more engagement than shorter ones.`, "strength");
    } else if (shortAvg > longAvg) {
      const lift = Math.round(((shortAvg - longAvg) / (longAvg || 1)) * 100);
      push(`Shorter captions outperform long-form posts by roughly ${lift}% — consider tightening ${possessive} copy.`, "weakness");
    }
  }

  // ── Top-post concentration ───────────────────────────────────────────────
  const sorted    = [...posts].sort((a, b) => safeEngagement(b) - safeEngagement(a));
  const mostViral = sorted[0];

  if (sorted.length >= 5 && totalEngagement > 0) {
    const topCount = Math.max(1, Math.round(sorted.length * 0.2));
    const topEng   = sorted.slice(0, topCount).reduce((sum, p) => sum + safeEngagement(p), 0);
    const share    = Math.round((topEng / totalEngagement) * 100);
    // >70% concentration means too reliant on a handful of posts → weakness
    push(
      `Top ${topCount} posts drive about ${share}% of ${possessive} total engagement.`,
      share > 70 ? "weakness" : "strength"
    );
  }

  if (mostViral && mostViral.text) {
    push(`Most viral post: "${mostViral.text.slice(0, 80)}..."`, "neutral");
  }

  return insights;
}

// Enhanced monthly growth with 3-month average and YoY comparison
function computeMonthlyGrowth(posts) {
  if (!posts || !posts.length) return null;

  const monthMap = {};
  posts.forEach(p => {
    const engagement = typeof p.engagement === "number" ? p.engagement : Number(p.engagement || 0);
    if (!Number.isFinite(engagement)) return;

    let m = "";
    if (typeof p.timestamp === "number" && Number.isFinite(p.timestamp)) {
      const d = new Date(p.timestamp);
      m = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    } else if (p.date) {
      m = String(p.date).slice(0, 7); // YYYY-MM
    }

    if (!m) return;
    monthMap[m] = (monthMap[m] || 0) + engagement;
  });

  const months = Object.keys(monthMap).sort();
  if (months.length < 2) return null;

  const latest = months[months.length - 1];
  const prev = months[months.length - 2];
  const latestVal = monthMap[latest] || 0;
  const prevVal = monthMap[prev] || 0;

  // Calculate 3-month average for latest
  const lastThreeMonths = months.slice(-3);
  const threeMonthAvg = lastThreeMonths.reduce((sum, m) => sum + (monthMap[m] || 0), 0) / lastThreeMonths.length;

  // Calculate previous 3-month average for comparison
  const prevThreeMonths = months.slice(-6, -3);
  const prevThreeMonthAvg = prevThreeMonths.length > 0
    ? prevThreeMonths.reduce((sum, m) => sum + (monthMap[m] || 0), 0) / prevThreeMonths.length
    : null;

  // Year-over-year comparison (same month last year)
  const latestYear = parseInt(latest.slice(0, 4));
  const latestMonth = latest.slice(5);
  const sameMonthLastYear = `${latestYear - 1}-${latestMonth}`;
  const yoyVal = monthMap[sameMonthLastYear] || null;

  // Month-over-month change
  let momChangePct = null;
  if (prevVal) {
    momChangePct = ((latestVal - prevVal) / prevVal) * 100;
  }

  // 3-month trend
  let threeMonthTrendPct = null;
  if (prevThreeMonthAvg && prevThreeMonthAvg > 0) {
    threeMonthTrendPct = ((threeMonthAvg - prevThreeMonthAvg) / prevThreeMonthAvg) * 100;
  }

  // YoY change
  let yoyChangePct = null;
  if (yoyVal && yoyVal > 0) {
    yoyChangePct = ((latestVal - yoyVal) / yoyVal) * 100;
  }

  return {
    latest,
    prev,
    latestVal,
    prevVal,
    momChangePct,
    threeMonthAvg: Math.round(threeMonthAvg),
    threeMonthTrendPct,
    yoyVal,
    yoyChangePct,
    months
  };
}

function getMonthlyGrowthDataset(posts) {
  if (!Array.isArray(posts) || posts.length === 0) return [];
  // Always evaluate growth on original posts only.
  return posts.filter(p => p && p.isRepost !== true);
}

function getOriginalPostsNotice(actualCount) {
  if (contentQueryFilter) {
    return `Only ${actualCount} posts containing "${contentQueryFilter}" were found.`;
  }

  let expectedCount = 0;

  if (requestedMode === "all") {
    expectedCount = 200;
  } else if (requestedMode === "number" && requestedPostLimit > 0) {
    expectedCount = requestedPostLimit;
  }

  if (expectedCount > 0 && actualCount < expectedCount) {
    return `Only ${actualCount} original posts were found on this profile.`;
  }
  return "";
}

function positionTooltip(tooltip, desiredLeft, desiredTop) {
  const edgePad = 8;
  tooltip.style.left = desiredLeft + "px";
  tooltip.style.top = desiredTop + "px";

  const tipRect = tooltip.getBoundingClientRect();
  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;

  let left = desiredLeft;
  let top = desiredTop;

  if (tipRect.right > viewportW - edgePad) {
    left -= (tipRect.right - (viewportW - edgePad));
  }
  if (tipRect.left < edgePad) {
    left = edgePad;
  }
  if (tipRect.bottom > viewportH - edgePad) {
    top -= (tipRect.bottom - (viewportH - edgePad));
  }
  if (tipRect.top < edgePad) {
    top = edgePad;
  }

  tooltip.style.left = left + "px";
  tooltip.style.top = top + "px";
}

function getThemeChartPalette() {
  const isLight = document.body.getAttribute("data-theme") === "light";
  if (isLight) {
    return {
      line: "#0a66c2",
      point: "#0a66c2",
      bar: "#0a66c2",
      label: "#334155"
    };
  }
  return {
    line: "#ffffff",
    point: "#ffffff",
    bar: "#9ca3af",
    label: "#777777"
  };
}

function showResults(summary, posts) {

  if (profileMode === "self") {
    const actorName = Array.isArray(posts)
      ? String(posts.find(p => p && p.actorName)?.actorName || "").trim()
      : "";
    if (actorName) {
      reportPersonName = actorName;
    }
  }

  ////////////////////////////////////////////////////
  // SHOW CARDS
  ////////////////////////////////////////////////////

  document.getElementById("postsCard").classList.remove("hidden");
  document.getElementById("engagementCard").classList.remove("hidden");
  document.getElementById("impressionCard").classList.remove("hidden");
  document.getElementById("growthCard").classList.remove("hidden");
  document.getElementById("insightCard").classList.remove("hidden");

  ////////////////////////////////////////////////////
  // FILL DATA
  ////////////////////////////////////////////////////

  document.getElementById("totalPosts").innerText = summary.posts;
  const postsNoticeEl = document.getElementById("postsNotice");
  const postsNoticeText = getOriginalPostsNotice(summary.posts);
  if (postsNoticeEl) {
    if (postsNoticeText) {
      postsNoticeEl.innerText = postsNoticeText;
      postsNoticeEl.classList.remove("hidden");
    } else {
      postsNoticeEl.innerText = "";
      postsNoticeEl.classList.add("hidden");
    }
  }
  
  document.getElementById("likes").innerText = summary.likes;
  document.getElementById("comments").innerText = summary.comments;
  document.getElementById("reposts").innerText = summary.reposts;
  document.getElementById("videoViews").innerText = summary.videoViews || 0;
  document.getElementById("engagement").innerText = summary.engagement;
  const impressionsEl = document.getElementById("impressions");
  const impressionSubLabel = document.querySelector("#impressionCard .subLabel");

  if (profileMode === "other") {
    impressionsEl.innerText = "N/A";
    if (impressionSubLabel) {
      impressionSubLabel.innerText = "Impressions are only visible to the post author";
    }
  } else {
    impressionsEl.innerText = summary.impressions;
    if (impressionSubLabel) {
      impressionSubLabel.innerText = "Total impressions";
    }
  }

  ////////////////////////////////////////////////////
  //  INSIGHTS ENGINE - XSS SAFE
  ////////////////////////////////////////////////////

  const insights = computeInsights(posts);
  const insightsBox = document.getElementById("insightsBox");
  insightsBox.replaceChildren();
  insights.forEach((insight) => {
    const row = document.createElement("div");
    row.className = "insight";

    const dot = document.createElement("span");
    dot.className = `insightDot ${insight.type}`;
    dot.setAttribute("aria-hidden", "true");

    const text = createSafeElement("span", insight.text);

    row.appendChild(dot);
    row.appendChild(text);
    insightsBox.appendChild(row);
  });

  ////////////////////////////////////////////////////
  //  MONTHLY GROWTH SECTION - ENHANCED
  ////////////////////////////////////////////////////

  const growthPosts = getMonthlyGrowthDataset(posts);
  const growth = computeMonthlyGrowth(growthPosts);
  const growthMetric = document.getElementById("growthMetric");
  const growthLabel = document.getElementById("growthLabel");

  if (!growth || growth.momChangePct === null) {
    growthMetric.innerText = "--";
    growthLabel.innerText = "Not enough history to compare months";
  } else {
    const rounded = Math.round(Math.abs(growth.momChangePct) * 10) / 10;
    const isUp = growth.momChangePct >= 0;
    const arrow = isUp ? "+" : "-";
    const signText = isUp ? "increase" : "decrease";

    // Build enhanced label with 3-month and YoY info
    let labelParts = [`${signText} vs ${growth.prev} (${growth.latest} latest)`];

    if (growth.threeMonthTrendPct !== null) {
      const threeMonthRounded = Math.round(Math.abs(growth.threeMonthTrendPct));
      const threeMonthDir = growth.threeMonthTrendPct >= 0 ? "up " : "down ";
      labelParts.push(`3-mo avg: ${growth.threeMonthAvg} (${threeMonthDir}${threeMonthRounded}%)`);
    }

    if (growth.yoyChangePct !== null) {
      const yoyRounded = Math.round(Math.abs(growth.yoyChangePct));
      const yoyDir = growth.yoyChangePct >= 0 ? "up " : "down ";
      labelParts.push(`YoY: ${yoyDir}${yoyRounded}%`);
    }

    growthMetric.innerText = `${arrow} ${rounded}%`;
    labelParts.push("Basis: original posts only");
    growthLabel.innerText = labelParts.join(" | ");
  }

}
