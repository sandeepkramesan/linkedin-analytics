// LinkedIn Analytics Popup v1.3
// Modularized for the 1.3 release while preserving runtime behavior.

const EXTENSION_VERSION = "1.3";
const SELF_ACTIVITY_URL = "https://www.linkedin.com/in/me/recent-activity/all/";
const SELF_PROFILE_URL = "https://www.linkedin.com/in/me/";
const LINKEDIN_PEOPLE_SEARCH_URL = "https://www.linkedin.com/search/results/people/?keywords=";
const CONTENT_SCRIPT_FILES = ["content.js"];
const ANALYSIS_PAGE_WAIT_MS = 3000;
const ANALYSIS_START_DELAY_MS = 1500;
const ANALYSIS_RETRY_DELAY_MS = 500;
const DOWNLOAD_MENU_STYLE_ID = "linkedinAnalyticsDownloadMenuStyle";

let globalData = [];
let currentGraph = "trend";

let extensionAlive = true;

let reportMode = "All Posts";
let profileMode = "self";
let currentProfileUrl = "https://www.linkedin.com/in/me/";
let requestedMode = "all";
let requestedPostLimit = 200;
let reportPersonName = "My Profile";
let reportCompanyName = "";
let contentQueryFilter = "";
let progressStartMs = 0;
let progressTimer = null;
let lastProgressText = "Ready";
let lastProgressVal = 0;
let targetProgressVal = 0;
let displayedProgressVal = 0;
let lastProgressUpdateMs = 0;
let currentTheme = "dark";
let analysisRunning = false;

chrome.runtime.onConnect.addListener(() => { extensionAlive = true; });

function applyTheme(theme) {
  const resolved = theme === "light" ? "light" : "dark";
  currentTheme = resolved;
  document.body.setAttribute("data-theme", resolved);
  const toggle = document.getElementById("themeToggle");
  if (toggle) {
    toggle.innerText = resolved === "light" ? "Dark" : "Light";
  }
}

function initThemeToggle() {
  const saved = localStorage.getItem("popupTheme") || "dark";
  applyTheme(saved);
  const toggle = document.getElementById("themeToggle");
  if (!toggle) return;
  toggle.addEventListener("click", () => {
    const next = currentTheme === "dark" ? "light" : "dark";
    localStorage.setItem("popupTheme", next);
    applyTheme(next);
  });
}

initThemeToggle();

function setAnalysisRunning(running) {
  analysisRunning = !!running;
  const runBtn = document.getElementById("run");
  const barEl = document.getElementById("bar");
  if (!runBtn) return;
  runBtn.disabled = analysisRunning;
  runBtn.classList.toggle("disabled", analysisRunning);
  if (barEl) {
    barEl.classList.toggle("active", analysisRunning);
  }
}

function playCompletionChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const tones = [
      { freq: 784, dur: 0.11 },
      { freq: 988, dur: 0.11 },
      { freq: 1318, dur: 0.16 }
    ];

    let t = ctx.currentTime + 0.01;
    tones.forEach(({ freq, dur }) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.08, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + dur + 0.02);
      t += dur + 0.04;
    });

    setTimeout(() => {
      if (ctx && typeof ctx.close === "function") {
        ctx.close().catch(() => {});
      }
    }, 900);
  } catch (e) {
    console.log("Completion chime skipped:", e);
  }
}

//////////////////////////////////////////////////////////////
//  POST RANGE MODE TABS
//////////////////////////////////////////////////////////////

document.querySelectorAll(".tab").forEach(tab => {
  tab.addEventListener("click", () => {

    document.querySelectorAll(".tab").forEach(t => t.classList.remove("active"));
    tab.classList.add("active");

    const mode = tab.dataset.mode;

    // hide all sections
    document.getElementById("sliderWrap").classList.add("hidden");
    document.getElementById("dateWrap").classList.add("hidden");
    document.getElementById("allMsg").classList.add("hidden");

    resetUI();

    if (mode === "all") {
      document.getElementById("allMsg").classList.remove("hidden");
    }

    if (mode === "number") {
      document.getElementById("sliderWrap").classList.remove("hidden");
    }

    if (mode === "date") {
      document.getElementById("dateWrap").classList.remove("hidden");
    }

  });
});

//////////////////////////////////////////////////////////////
//  PROFILE MODE TABS
//////////////////////////////////////////////////////////////

const profileTabs = document.querySelectorAll(".profileTab");
const otherProfileWrap = document.getElementById("otherProfileWrap");

if (profileTabs.length) {
  profileTabs.forEach(tab => {
    tab.addEventListener("click", () => {
      profileTabs.forEach(t => t.classList.remove("active"));
      tab.classList.add("active");

      profileMode = tab.dataset.profile || "self";

      if (profileMode === "other") {
        otherProfileWrap.classList.remove("hidden");
      } else {
        otherProfileWrap.classList.add("hidden");
      }

      resetUI();
    });
  });
}

//////////////////////////////////////////////////////////////
//  SLIDER
//////////////////////////////////////////////////////////////

const slider = document.getElementById("postSlider");
const sliderValue = document.getElementById("sliderVal");

if (slider) {
  sliderValue.innerText = `Analyzing past ${slider.value} posts`;
  slider.addEventListener("input", () => {
    sliderValue.innerText = `Analyzing past ${slider.value} posts`;
  });
}

//////////////////////////////////////////////////////////////
//  DATE INPUT RULES
//////////////////////////////////////////////////////////////

const fromDateInput = document.getElementById("fromDate");
const toDateInput = document.getElementById("toDate");

function getTodayIsoDate() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function applyDateInputRules() {
  if (!fromDateInput || !toDateInput) return;

  const todayIso = getTodayIsoDate();
  fromDateInput.max = todayIso;
  toDateInput.max = todayIso;

  if (toDateInput.value && toDateInput.value > todayIso) {
    toDateInput.value = todayIso;
  }
  if (fromDateInput.value && fromDateInput.value > todayIso) {
    fromDateInput.value = todayIso;
  }
}

if (fromDateInput && toDateInput) {
  applyDateInputRules();

  fromDateInput.addEventListener("change", () => {
    applyDateInputRules();
    if (toDateInput.value && fromDateInput.value && fromDateInput.value > toDateInput.value) {
      toDateInput.value = fromDateInput.value;
    }
  });

  toDateInput.addEventListener("change", () => {
    applyDateInputRules();
    if (toDateInput.value && fromDateInput.value && toDateInput.value < fromDateInput.value) {
      fromDateInput.value = toDateInput.value;
    }
  });
}

//////////////////////////////////////////////////////////////
//  ANALYZE BUTTON
//////////////////////////////////////////////////////////////

function buildStartPayload(options = {}) {
  return {
    type: "START",
    mode: options.mode || "all",
    postLimit: options.postLimit || 200,
    fromDate: options.fromDate || null,
    toDate: options.toDate || null,
    profileMode: options.profileMode || "self",
    targetName: options.targetName || "",
    targetCompany: options.targetCompany || "",
    contentQuery: options.contentQuery || "",
    includeReposts: false
  };
}

function dispatchStartToTab(tabId, payload, logPrefix, successMessage) {
  chrome.tabs.sendMessage(tabId, payload, (response) => {
    if (chrome.runtime.lastError) {
      console.log(`${logPrefix} Message error:`, chrome.runtime.lastError);

      if (!chrome.scripting || !chrome.scripting.executeScript) {
        updateProgress(0, "Content script not loaded. Refresh the page and try again.");
        return;
      }

      console.log(`${logPrefix} Injecting content scripts...`);
      chrome.scripting.executeScript(
        {
          target: { tabId },
          files: CONTENT_SCRIPT_FILES
        },
        () => {
          if (chrome.runtime.lastError) {
            console.log(`${logPrefix} Injection error:`, chrome.runtime.lastError);
            updateProgress(0, "Failed to inject content script");
            return;
          }

          console.log(`${logPrefix} Content scripts injected, retrying...`);
          setTimeout(() => {
            chrome.tabs.sendMessage(tabId, payload, () => {
              if (chrome.runtime.lastError) {
                updateProgress(0, "Content script not responding. Refresh and try again.");
              } else {
                console.log(successMessage);
              }
            });
          }, ANALYSIS_RETRY_DELAY_MS);
        }
      );
      return;
    }

    console.log(`${logPrefix} Message sent successfully, response:`, response);
  });
}

document.getElementById("run").onclick = async () => {
  if (analysisRunning) return;

  resetUI();
  startProgressTimer();
  setAnalysisRunning(true);

  const activeMode = document.querySelector(".tab.active").dataset.mode;

  const isOtherProfile = profileMode === "other";
  const targetName = isOtherProfile ? (document.getElementById("otherName").value || "").trim() : "";
  const targetCompany = isOtherProfile ? (document.getElementById("otherCompany").value || "").trim() : "";
  const contentQuery = (document.getElementById("contentQuery")?.value || "").trim();

  reportPersonName = isOtherProfile ? (targetName || "Other profile") : "My Profile";
  reportCompanyName = isOtherProfile ? targetCompany : "";
  contentQueryFilter = contentQuery;

  let mode = "all";
  let postLimit = 200;
  let fromDate = null;
  let toDate = null;

  if (activeMode === "number") {
    mode = "number";
    postLimit = Number.parseInt(slider.value, 10);
  }

  if (activeMode === "date") {
    mode = "date";
    fromDate = document.getElementById("fromDate").value;
    toDate = document.getElementById("toDate").value;
  }

  let baseReportMode = "";
  if (mode === "all") baseReportMode = "All posts (Last 200)";
  if (mode === "number") baseReportMode = `Last ${postLimit} posts`;
  if (mode === "date") baseReportMode = `Date range: ${fromDate || "?"} to ${toDate || "?"}`;
  if (contentQuery) baseReportMode += ` | Contains: "${contentQuery}"`;

  reportMode = baseReportMode;
  requestedMode = mode;
  requestedPostLimit = postLimit;

  updateProgress(10, profileMode === "self" ? "Opening activity page..." : "Checking current profile...");

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || typeof tab.id !== "number") {
    updateProgress(0, "Could not access the active LinkedIn tab");
    return;
  }

  if (profileMode === "self") {
    try {
      await chrome.tabs.update(tab.id, { url: SELF_ACTIVITY_URL });
      currentProfileUrl = SELF_PROFILE_URL;
    } catch (e) {
      console.log(e);
      updateProgress(0, "Could not open LinkedIn activity page");
      return;
    }
  } else {
    if (!targetName) {
      updateProgress(0, "Enter a name to search");
      return;
    }

    const searchQuery = [targetName, targetCompany].filter(Boolean).join(" ");
    const searchUrl = LINKEDIN_PEOPLE_SEARCH_URL + encodeURIComponent(searchQuery);
    try {
      await chrome.tabs.update(tab.id, { url: searchUrl });
    } catch (e) {
      console.log(e);
      updateProgress(0, "Could not open LinkedIn search");
      return;
    }
  }

  // Wait for tab to reach the activity page (status check) before starting.
  // Replaces the old fixed ANALYSIS_PAGE_WAIT_MS timeout, which could fire
  // before the page had actually finished loading on slower connections.
  const waitForSelfPage = setInterval(async () => {
    try {
      const updated = await chrome.tabs.get(tab.id);
      if (
        updated.status === "complete" &&
        updated.url &&
        updated.url.includes("recent-activity")
      ) {
        clearInterval(waitForSelfPage);
        updateProgress(20, "Injecting engine...");

        const payload = buildStartPayload({
          mode,
          postLimit,
          fromDate,
          toDate,
          profileMode,
          targetName,
          targetCompany,
          contentQuery
        });

        const startAnalysis = () => {
          updateProgress(30, "Starting analysis...");
          dispatchStartToTab(tab.id, payload, "[Popup]", "[Popup] Retry successful");
        };

        setTimeout(startAnalysis, ANALYSIS_START_DELAY_MS);
      }
    } catch (e) {
      clearInterval(waitForSelfPage);
      updateProgress(0, "Could not check tab status. Refresh and try again.");
    }
  }, 400);
  setTimeout(() => clearInterval(waitForSelfPage), 15000);
};

//////////////////////////////////////////////////////////////
//  RECEIVE DATA
//////////////////////////////////////////////////////////////

chrome.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || typeof msg !== "object") return;

  if (msg.type === "progress") {
    updateProgress(msg.value, msg.text);
    return;
  }

  if (msg.type === "FOUND_PROFILE") {
    const { profileUrl, targetName, targetCompany, options } = msg;
    const cleanUrl = (profileUrl || "").split("?")[0].replace(/\/$/, "");
    const activityUrl = `${cleanUrl}/recent-activity/all/`;

    currentProfileUrl = cleanUrl || currentProfileUrl;
    reportPersonName = (targetName || "Other profile").trim() || "Other profile";
    reportCompanyName = (targetCompany || "").trim();

    updateProgress(12, "Opening profile activity...");

    const tabId = sender?.tab?.id;
    if (typeof tabId !== "number") return;

    chrome.tabs.update(tabId, { url: activityUrl }, () => {
      const mode = options && options.mode ? options.mode : "all";
      const postLimit = options && options.postLimit ? options.postLimit : 200;
      const fromDate = options && options.fromDate ? options.fromDate : null;
      const toDate = options && options.toDate ? options.toDate : null;
      const contentQuery = options && options.contentQuery ? options.contentQuery : "";

      requestedMode = mode;
      requestedPostLimit = postLimit;
      contentQueryFilter = contentQuery;

      // Wait for tab to reach the profile's activity page before starting.
      const waitForOtherPage = setInterval(async () => {
        try {
          const updatedTab = await chrome.tabs.get(tabId);
          if (
            updatedTab.status === "complete" &&
            updatedTab.url &&
            updatedTab.url.includes("recent-activity")
          ) {
            clearInterval(waitForOtherPage);
            updateProgress(20, "Injecting engine...");

            const payload = buildStartPayload({
              mode,
              postLimit,
              fromDate,
              toDate,
              profileMode: "other",
              targetName,
              targetCompany,
              contentQuery
            });

            const startAnalysis = () => {
              updateProgress(30, "Starting analysis...");
              dispatchStartToTab(tabId, payload, "[Popup] FOUND_PROFILE", "[Popup] FOUND_PROFILE retry successful");
            };

            setTimeout(startAnalysis, ANALYSIS_START_DELAY_MS);
          }
        } catch (e) {
          clearInterval(waitForOtherPage);
          updateProgress(0, "Could not check tab status. Refresh and try again.");
        }
      }, 400);
      setTimeout(() => clearInterval(waitForOtherPage), 15000);
    });

    return;
  }

  if (msg.type === "result") {
    globalData = Array.isArray(msg.data) ? msg.data : [];
    showResults(msg.summary || {}, globalData);
    setAnalysisRunning(false);
    playCompletionChime();

    const chartEl = document.getElementById("chart");
    const trendToggleEl = document.getElementById("trendBtn");
    const monthlyToggleEl = document.getElementById("monthlyBtn");
    const chartNoteEl = document.getElementById("chartNote");

    if (globalData.length <= 1) {
      chartEl.classList.add("hidden");
      trendToggleEl.classList.add("hidden");
      monthlyToggleEl.classList.add("hidden");
      if (chartNoteEl) {
        chartNoteEl.innerText = "Only one post found to analyze. More posts are needed to show charts.";
      }
    } else {
      trendToggleEl.classList.remove("hidden");
      monthlyToggleEl.classList.remove("hidden");
      chartEl.classList.remove("hidden");
      if (chartNoteEl) {
        chartNoteEl.innerText = "";
      }

      trendBtn.classList.add("active");
      monthlyBtn.classList.remove("active");
      drawTrend();
    }

    document.getElementById("downloadBtn").classList.remove("hidden");
  }
});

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

//////////////////////////////////////////////////////////////
//  CHART PAGE (POPUP + PDF SAFE)
//////////////////////////////////////////////////////////////

/* -------------------------------------------------------
   POPUP RENDERING
--------------------------------------------------------*/

function drawTrend() {

  currentGraph = "trend";

  document.getElementById("trendBtn").classList.add("active");
  document.getElementById("monthlyBtn").classList.remove("active");

  const canvas = document.getElementById("chart");
  const ctx = canvas.getContext("2d");
  const tooltip = document.getElementById("chartTooltip");

  canvas.width = 340;
  canvas.height = 180;

  if (!globalData || globalData.length < 2) {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    return;
  }

  const orderedData = [...globalData].sort((a, b) => {
    const ta = Number.isFinite(a.timestamp) ? a.timestamp : new Date(a.date || 0).getTime();
    const tb = Number.isFinite(b.timestamp) ? b.timestamp : new Date(b.date || 0).getTime();
    return ta - tb;
  });

  const vals = orderedData.map(p => p.engagement);
  const dates = orderedData.map(p => p.date);
  const max = Math.max(...vals, 1);

  const pad = 30;
  const w = canvas.width - pad * 2;
  const h = canvas.height - 50;
  const palette = getThemeChartPalette();

  let points = [];

  function render() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = palette.line;
    ctx.lineWidth = 2;
    ctx.beginPath();

    points = [];

    vals.forEach((v, i) => {
      const x = pad + (i / (vals.length - 1)) * w;
      const y = 20 + h - (v / max) * h;

      points.push({ x, y, value: v, date: dates[i] });

      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });

    ctx.stroke();
  }

  render();

  canvas.onmousemove = (e) => {
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    // Only react when inside the chart drawing area
    if (mx < pad || mx > pad + w) {
      tooltip.classList.add("hidden");
      render();
      return;
    }

    const ratio = (mx - pad) / w;
    const index = Math.round(ratio * (points.length - 1));
    const p = points[index];

    if (!p) {
      tooltip.classList.add("hidden");
      render();
      return;
    }

    tooltip.classList.remove("hidden");
    tooltip.innerText = `${p.date} | ${p.value} engagements`;

    // Position tooltip near the actual cursor position (page coordinates)
    const pageX = rect.left + window.scrollX + mx;
    const pageY = rect.top + window.scrollY + my;
    positionTooltip(tooltip, pageX + 10, pageY - 10);

    render();

    ctx.fillStyle = palette.point;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
    ctx.fill();
  };

  canvas.onmouseleave = () => {
    tooltip.classList.add("hidden");
    render();
  };
}

function drawMonthly() {

  currentGraph = "monthly";

  document.getElementById("monthlyBtn").classList.add("active");
  document.getElementById("trendBtn").classList.remove("active");

  const canvas = document.getElementById("chart");
  const ctx = canvas.getContext("2d");
  const tooltip = document.getElementById("chartTooltip");

  canvas.width = 340;
  canvas.height = 180;

  let monthMap = {};
  globalData.forEach(p => {
    const m = p.date.slice(0, 7);
    monthMap[m] = (monthMap[m] || 0) + p.engagement;
  });

  const months = Object.keys(monthMap).sort();
  const vals = months.map(m => monthMap[m]);
  const max = Math.max(...vals, 1);

  const pad = 40;
  const w = canvas.width - pad * 2;
  const h = canvas.height - 60;
  const barW = w / vals.length;
  const palette = getThemeChartPalette();

  let bars = [];

  function render() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    bars = [];

    vals.forEach((v, i) => {
      const x = pad + i * barW;
      const bh = (v / max) * h;
      const y = canvas.height - bh - 20;

      bars.push({ x, y, width: barW * 0.6, height: bh, value: v, month: months[i] });

      ctx.fillStyle = palette.bar;
      ctx.fillRect(x, y, barW * 0.6, bh);

      ctx.fillStyle = palette.label;
      ctx.font = "9px Arial";
      ctx.fillText(months[i].slice(5), x, canvas.height - 5);
    });
  }

  render();

  canvas.onmousemove = (e) => {
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    let found = null;

    bars.forEach((b, i) => {
      if (mx >= b.x && mx <= b.x + b.width) {
        found = i;
      }
    });

    if (found !== null) {
      const b = bars[found];

      tooltip.classList.remove("hidden");
      tooltip.innerText = `${b.month} | ${b.value} engagement`;
      // Position tooltip near cursor (page coordinates)
      const pageX = rect.left + window.scrollX + mx;
      const pageY = rect.top + window.scrollY + my;
      positionTooltip(tooltip, pageX + 10, pageY - 10);

      render();

      ctx.fillStyle = palette.point;
      ctx.fillRect(b.x, b.y, b.width, b.height);

    } else {
      tooltip.classList.add("hidden");
      render();
    }
  };

  canvas.onmouseleave = () => {
    tooltip.classList.add("hidden");
    render();
  };
}

/* -------------------------------------------------------
   PDF EXPORT RENDERING (HIGH RES + TEXT INCLUDED)
--------------------------------------------------------*/

function buildChartForPDF() {

  const exportCanvas = document.createElement("canvas");
  exportCanvas.width = 800;
  exportCanvas.height = 500;

  const ctx = exportCanvas.getContext("2d");

  const w = exportCanvas.width;
  const h = exportCanvas.height;

  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);

  if (!globalData || globalData.length < 2) {
    ctx.fillStyle = "#000";
    ctx.font = "18px Arial";
    ctx.fillText("Not enough data to render chart.", 40, 80);
    return exportCanvas.toDataURL("image/png");
  }

  const orderedData = [...globalData].sort((a, b) => {
    const ta = Number.isFinite(a.timestamp) ? a.timestamp : new Date(a.date || 0).getTime();
    const tb = Number.isFinite(b.timestamp) ? b.timestamp : new Date(b.date || 0).getTime();
    return ta - tb;
  });

  const vals = orderedData.map(p => p.engagement);
  const max = Math.max(...vals, 1);

  const padding = 80;
  const chartHeight = 250;

  /* ----------- TITLE ----------- */

  ctx.fillStyle = "#111";
  ctx.font = "bold 26px Arial";
  ctx.fillText("Engagement Trends", 60, 50);

  ctx.font = "16px Arial";
  ctx.fillStyle = "#666";
  ctx.fillText("Post performance over time", 60, 75);

  /* ----------- LINE CHART ----------- */

  ctx.strokeStyle = "#111827";
  ctx.lineWidth = 3;
  ctx.beginPath();

  vals.forEach((v, i) => {
    const x = padding + (i / (vals.length - 1)) * (w - padding * 2);
    const y = 120 + (chartHeight - (v / max) * chartHeight);

    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });

  ctx.stroke();

  /* ----------- MONTHLY BARS ----------- */

  let monthMap = {};
  orderedData.forEach(p => {
    const m = p.date.slice(0, 7);
    monthMap[m] = (monthMap[m] || 0) + p.engagement;
  });

  const months = Object.keys(monthMap).sort();
  const monthVals = months.map(m => monthMap[m]);
  const monthMax = Math.max(...monthVals, 1);

  const barStartY = 420;
  const barWidth = (w - padding * 2) / months.length;

  monthVals.forEach((v, i) => {
    const x = padding + i * barWidth;
    const barHeight = (v / monthMax) * 120;

    ctx.fillStyle = "#374151";
    ctx.fillRect(x, barStartY - barHeight, barWidth * 0.6, barHeight);
  });

  /* ----------- INSIGHTS TEXT ----------- */

  const peak = Math.max(...vals);
  const avg = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);

  const bestMonth = months.sort((a, b) => monthMap[b] - monthMap[a])[0];

  ctx.fillStyle = "#111";
  ctx.font = "bold 16px Arial";
  ctx.fillText(`Peak engagement: ${peak}`, 60, 470);
  ctx.fillText(`Average engagement: ${avg}`, 320, 470);
  ctx.fillText(`Best month: ${bestMonth}`, 580, 470);

  return exportCanvas.toDataURL("image/png");
}

//////////////////////////////////////////////////////////////
//  RESET CANVAS
//////////////////////////////////////////////////////////////

//////////////////////////////////////////////////////////////
//  DOWNLOAD REPORT - ENHANCED WITH CSV/JSON
//////////////////////////////////////////////////////////////
document.getElementById("downloadBtn").addEventListener("click", showDownloadMenu);

function removeDownloadMenuArtifacts() {
  const existingMenu = document.getElementById("downloadMenu");
  if (existingMenu) {
    existingMenu.remove();
  }

  const existingStyle = document.getElementById(DOWNLOAD_MENU_STYLE_ID);
  if (existingStyle) {
    existingStyle.remove();
  }
}

function showDownloadMenu() {
  const existingMenu = document.getElementById("downloadMenu");
  if (existingMenu) {
    removeDownloadMenuArtifacts();
    return;
  }

  const menu = document.createElement("div");
  menu.id = "downloadMenu";
  menu.className = "downloadMenu";
  [
    { format: "pdf", label: "PDF Report" },
    { format: "excel", label: "Excel Workbook" },
    { format: "json", label: "JSON Data" }
  ].forEach(({ format, label }) => {
    const button = createSafeElement("button", label);
    button.className = "downloadOption";
    button.type = "button";
    button.dataset.format = format;
    menu.appendChild(button);
  });

  const style = document.createElement("style");
  style.id = DOWNLOAD_MENU_STYLE_ID;
  style.textContent = `
    .downloadMenu {
      display: flex;
      gap: 8px;
      margin-top: 10px;
      padding: 8px;
      background: rgba(255,255,255,0.05);
      border-radius: 10px;
      border: 1px solid rgba(255,255,255,0.1);
    }
    .downloadOption {
      flex: 1;
      padding: 10px 8px;
      border: 1px solid rgba(255,255,255,0.15);
      border-radius: 8px;
      background: #1a1a1a;
      color: #fff;
      font-size: 12px;
      cursor: pointer;
      transition: all 0.2s;
      white-space: nowrap;
    }
    .downloadOption:hover {
      background: #2a2a2a;
      border-color: rgba(255,255,255,0.3);
    }
  `;
  document.head.appendChild(style);

  document.getElementById("downloadBtn").after(menu);

  menu.querySelectorAll(".downloadOption").forEach(btn => {
    btn.addEventListener("click", () => {
      const format = btn.dataset.format;
      if (format === "pdf") {
        generatePDF();
      } else if (format === "excel") {
        exportExcelWorkbook();
      } else if (format === "json") {
        exportJSON();
      }
      removeDownloadMenuArtifacts();
    });
  });
}

function getExportImpressionsValue(post) {
  if (profileMode === "other") return "N/A";
  return Number(post.impressions || 0);
}

function getExportEngagementRateValue(post) {
  if (profileMode === "other") return "N/A";
  const impressions = Number(post.impressions || 0);
  if (impressions <= 0) return 0;
  return Number(post.engagementRate || 0);
}

function getPostEngagementValue(post) {
  return Number(post.engagement || (Number(post.likes || 0) + Number(post.comments || 0) + Number(post.reposts || 0)));
}

function getWorkbookHeaders(includeRank = false) {
  const headers = [];
  if (includeRank) headers.push("Rank");
  headers.push(
    "Date",
    "Text",
    "Likes",
    "Comments",
    "Reposts",
    "Engagement",
    "Impressions",
    "Video Views",
    "Images",
    "Videos",
    "Engagement Rate"
  );
  return headers;
}

function getWorkbookRow(post, options = {}) {
  const { includeRank = false, rank = null } = options;
  const fullText = String(post.searchText || post.text || "").replace(/\s+/g, " ").trim();
  const row = [];
  if (includeRank) row.push(rank);
  row.push(
    post.date || "",
    fullText,
    Number(post.likes || 0),
    Number(post.comments || 0),
    Number(post.reposts || 0),
    getPostEngagementValue(post),
    getExportImpressionsValue(post),
    Number(post.videoViews || 0),
    Number(post.images || 0),
    Number(post.videos || 0),
    getExportEngagementRateValue(post)
  );
  return row;
}

function xmlEscape(value) {
  return String(value == null ? "" : value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function buildWorkbookWorksheetXml(name, rows) {
  const sheetRows = rows.map((row, rowIndex) => {
    const styleAttr = rowIndex === 0 ? ' ss:StyleID="sHeader"' : "";
    const cells = row.map((value) => {
      const isNumber = typeof value === "number" && Number.isFinite(value);
      const type = isNumber ? "Number" : "String";
      return `<Cell><Data ss:Type="${type}">${xmlEscape(value)}</Data></Cell>`;
    }).join("");
    return `<Row${styleAttr}>${cells}</Row>`;
  }).join("");

  return `<Worksheet ss:Name="${xmlEscape(name)}"><Table>${sheetRows}</Table></Worksheet>`;
}

function exportExcelWorkbook() {
  if (!globalData || globalData.length === 0) {
    alert("No data to export");
    return;
  }

  const originalPostsRows = [
    getWorkbookHeaders(false),
    ...globalData.map(post => getWorkbookRow(post))
  ];

  const topPosts = [...globalData]
    .sort((a, b) => getPostEngagementValue(b) - getPostEngagementValue(a))
    .slice(0, 5);

  const topPostsRows = [
    getWorkbookHeaders(true),
    ...topPosts.map((post, index) => getWorkbookRow(post, { includeRank: true, rank: index + 1 }))
  ];

  const workbookXml = [
    '<?xml version="1.0"?>',
    '<?mso-application progid="Excel.Sheet"?>',
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet" xmlns:html="http://www.w3.org/TR/REC-html40">',
    '<DocumentProperties xmlns="urn:schemas-microsoft-com:office:office">',
    `<Author>${xmlEscape(reportPersonName || "LinkedIn Analytics")}</Author>`,
    `<Created>${xmlEscape(new Date().toISOString())}</Created>`,
    '</DocumentProperties>',
    '<Styles>',
    '<Style ss:ID="Default" ss:Name="Normal"><Alignment ss:Vertical="Bottom"/><Borders/><Font/><Interior/><NumberFormat/><Protection/></Style>',
    '<Style ss:ID="sHeader"><Font ss:Bold="1"/><Interior ss:Color="#DCE6F1" ss:Pattern="Solid"/></Style>',
    '</Styles>',
    buildWorkbookWorksheetXml("original posts", originalPostsRows),
    buildWorkbookWorksheetXml("top 5 posts", topPostsRows),
    '</Workbook>'
  ].join("");

  downloadFile(workbookXml, "application/vnd.ms-excel", `${getExportFilenameBase()}.xls`);
}

// JSON Export
function exportJSON() {
  if (!globalData || globalData.length === 0) {
    alert("No data to export");
    return;
  }

  const exportData = {
    exportDate: new Date().toISOString(),
    profileName: reportPersonName,
    company: reportCompanyName,
    reportMode: reportMode,
    totalPosts: globalData.length,
    summary: {
      totalLikes: globalData.reduce((a, b) => a + b.likes, 0),
      totalComments: globalData.reduce((a, b) => a + b.comments, 0),
      totalReposts: globalData.reduce((a, b) => a + b.reposts, 0),
      totalEngagement: globalData.reduce((a, b) => a + b.engagement, 0),
      totalImpressions: globalData.reduce((a, b) => a + b.impressions, 0),
      totalVideoViews: globalData.reduce((a, b) => a + (b.videoViews || 0), 0)
    },
    posts: globalData
  };

  const json = JSON.stringify(exportData, null, 2);
  downloadFile(json, "application/json", `${getExportFilenameBase()}.json`);
}

function downloadFile(content, mimeType, filename) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function getExportFilenameBase() {
  const safeName = String(reportPersonName || "")
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return `LinkedIn_Analytics_${safeName || "Profile"}`;
}

async function generatePDF() {
  try {

  const { jsPDF } = window.jspdf || window;
  const doc = new jsPDF({ unit: "pt", format: "a4" });

  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 60;
  const CONTENT_WIDTH = W - 2 * M;

  let y = 0;
  let page = 1;

  //////////////////////////////////////////////////////////////
  //  DESIGN HELPERS
  //////////////////////////////////////////////////////////////

  function footer() {
    doc.setFontSize(9);
    doc.setTextColor(150);
    doc.text("LinkedIn Analytics Report | by FTW Co.", M, H - 20);
    doc.text(`Page ${page}`, W - M, H - 20, { align: "right" });
  }

  function newPage() {
    footer();
    doc.addPage();
    page++;
    y = 80;
  }

  function header(title, subtitle = null) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(20);
    doc.setTextColor(20);
    doc.text(title, M, 60);

    let ruleY = 90;
    if (subtitle) {
      doc.setFontSize(11);
      doc.setTextColor(120);
      const subtitleLines = wrapText(subtitle, CONTENT_WIDTH, 2);
      doc.text(subtitleLines, M, 78);
      const subtitleHeight = Array.isArray(subtitleLines) ? subtitleLines.length * 12 : 12;
      ruleY = Math.max(90, 78 + subtitleHeight + 2);
    }

    doc.setDrawColor(220);
    doc.line(M, ruleY, W - M, ruleY);

    // Light content border for this page
    doc.rect(M - 10, 40, W - 2 * (M - 10), H - 80);

    y = ruleY + 30;
  }

  function metric(label, value) {
    doc.setFontSize(11);
    doc.setTextColor(120);
    doc.text(label, M, y);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(16);
    doc.setTextColor(0);
    doc.text(String(value), W - M, y, { align: "right" });

    y += 28;
  }

  function sanitizeForPDF(text) {
    if (!text) return "";
    return String(text)
      .replace(/[^\x20-\x7E]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function sanitizeForFilename(text) {
    const safe = String(text || "")
      .replace(/[<>:"/\\|?*\x00-\x1F]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (!safe) return "Profile";
    return safe.replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "Profile";
  }

  function toTitleCase(value) {
    const safe = sanitizeForPDF(value || "");
    if (!safe) return "";
    const isAllCapsAcronym = (w) => /^[A-Z0-9&/+.-]{2,5}$/.test(w);
    const keepTokenAsIs = (w) => /[A-Z][a-z].*[A-Z]/.test(w) || /[a-z].*[A-Z]/.test(w);

    const titleSimple = (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();

    const titleBySeparator = (w, sep) =>
      w
        .split(sep)
        .map(part => {
          if (!part) return part;
          if (isAllCapsAcronym(part)) return part;
          return titleSimple(part);
        })
        .join(sep);

    return safe
      .split(/\s+/)
      .filter(Boolean)
      .map(word => {
        if (keepTokenAsIs(word) || isAllCapsAcronym(word)) return word;
        if (word.includes("-")) return titleBySeparator(word, "-");
        if (word.includes("'")) return titleBySeparator(word, "'");
        return titleSimple(word);
      })
      .join(" ");
  }

  function fitTextLine(text, maxWidth) {
    const safe = sanitizeForPDF(text || "");
    if (!safe) return "";
    let line = safe;
    while (line.length > 0 && doc.getTextWidth(line) > maxWidth) {
      line = line.slice(0, -1).trim();
    }
    return line.length < safe.length ? `${line}...` : line;
  }

  function wrapText(text, maxWidth, maxLines) {
    const safe = sanitizeForPDF(text || "");
    if (!safe) return [""];
    const lines = doc.splitTextToSize(safe, maxWidth) || [""];
    if (!maxLines || lines.length <= maxLines) return lines;
    const trimmed = lines.slice(0, maxLines);
    trimmed[maxLines - 1] = fitTextLine(trimmed[maxLines - 1], maxWidth);
    return trimmed;
  }

  function ensureSpace(requiredHeight) {
    if (y + requiredHeight > H - 60) {
      newPage();
    }
  }

  function drawWrappedTextBlock(lines, x, maxWidth, lineHeight = 13) {
    const safeLines = Array.isArray(lines) ? lines : wrapText(lines, maxWidth);
    safeLines.forEach(line => {
      ensureSpace(lineHeight + 8);
      doc.text(line, x, y, { maxWidth });
      y += lineHeight;
    });
  }

  //////////////////////////////////////////////////////////////
  //  COVER PAGE
  //////////////////////////////////////////////////////////////

  doc.setFillColor(10, 10, 10);
  doc.rect(0, 0, W, H, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(34);
  doc.text("Analytics Report", W / 2, H / 2 - 10, { align: "center" });

  doc.setFontSize(14);
  doc.setFont("helvetica", "normal");
  doc.text("by FTW Co.", W / 2, H / 2 + 20, { align: "center" });

  doc.setFontSize(10);
  doc.setTextColor(190);

  let coverY = H / 2 + 50;
  const personLabel = toTitleCase(reportPersonName || "My Profile");
  const companyLabel = toTitleCase(reportCompanyName || "");

  const coverPerson = fitTextLine(`Person: ${personLabel}`, CONTENT_WIDTH - 40);
  doc.text(coverPerson, W / 2, coverY, { align: "center" });
  coverY += 14;

  if (companyLabel) {
    const coverCompany = fitTextLine(`Company: ${companyLabel}`, CONTENT_WIDTH - 40);
    doc.text(coverCompany, W / 2, coverY, { align: "center" });
    coverY += 14;
  }

  doc.setFontSize(12);
  doc.setTextColor(210);
  const coverModeLines = wrapText(reportMode, CONTENT_WIDTH - 40, 2);
  doc.text(coverModeLines, W / 2, coverY + 4, { align: "center" });

  doc.setFontSize(10);
  doc.setTextColor(150);
  doc.text(new Date().toDateString(), W / 2, coverY + 28, { align: "center" });

  newPage();

  //////////////////////////////////////////////////////////////
  //  EXECUTIVE SUMMARY
  //////////////////////////////////////////////////////////////

  header("Executive Summary", reportMode);

  const totalPosts = globalData.length;
  const totalLikes = globalData.reduce((a, b) => a + b.likes, 0);
  const totalComments = globalData.reduce((a, b) => a + b.comments, 0);
  const totalReposts = globalData.reduce((a, b) => a + b.reposts, 0);
  const totalEngagement = globalData.reduce((a, b) => a + b.engagement, 0);
  const totalImpressions = globalData.reduce((a, b) => a + b.impressions, 0);
  const totalVideoViews = globalData.reduce((a, b) => a + (b.videoViews || 0), 0);
  const originalPostsNotice = getOriginalPostsNotice(totalPosts);

  const profileText = fitTextLine(`Profile: ${currentProfileUrl || ""}`, CONTENT_WIDTH - 24);
  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(220);
  doc.roundedRect(M, y - 6, CONTENT_WIDTH, 24, 6, 6, "FD");
  doc.setFont("helvetica", "normal");
  doc.setFontSize(10);
  doc.setTextColor(70);
  doc.text(profileText, M + 10, y + 9);
  y += 38;

  if (originalPostsNotice) {
    doc.setFillColor(255, 247, 237);
    doc.setDrawColor(253, 186, 116);
    doc.roundedRect(M, y - 4, CONTENT_WIDTH, 24, 6, 6, "FD");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(146, 64, 14);
    doc.text(fitTextLine(originalPostsNotice, CONTENT_WIDTH - 20), M + 10, y + 11);
    y += 34;
  }

  const metrics = [
    { label: "Total Posts", value: totalPosts, accent: false },
    { label: "Total Likes", value: totalLikes, accent: false },
    { label: "Total Comments", value: totalComments, accent: false },
    { label: "Total Reposts", value: totalReposts, accent: false },
    { label: "Total Engagement", value: totalEngagement, accent: true },
    { label: "Total Impressions", value: profileMode === "other" ? null : totalImpressions, accent: false },
    { label: "Total Video Views", value: totalVideoViews > 0 ? totalVideoViews : null, accent: false }
  ].filter(m => m.value !== null && m.value !== undefined && m.value !== "");

  const gap = 12;
  const cardW = (CONTENT_WIDTH - gap) / 2;
  const cardH = 66;
  const rows = Math.ceil(metrics.length / 2);
  ensureSpace(rows * (cardH + 10) + 10);

  metrics.forEach((m, idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = M + col * (cardW + gap);
    const cy = y + row * (cardH + 10);

    if (m.accent) {
      doc.setFillColor(17, 24, 39);
      doc.setDrawColor(17, 24, 39);
      doc.roundedRect(x, cy, cardW, cardH, 8, 8, "FD");
      doc.setTextColor(148, 163, 184);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.text(m.label, x + 12, cy + 20);
      doc.setTextColor(255, 255, 255);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(22);
      doc.text(String(m.value), x + 12, cy + 47);
    } else {
      doc.setFillColor(249, 250, 251);
      doc.setDrawColor(228);
      doc.roundedRect(x, cy, cardW, cardH, 8, 8, "FD");
      doc.setTextColor(110);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.text(m.label, x + 12, cy + 20);
      doc.setTextColor(20);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(20);
      doc.text(String(m.value), x + 12, cy + 46);
    }
  });

  y += rows * (cardH + 10) + 2;

  newPage();

  //////////////////////////////////////////////////////////////
  //  PERFORMANCE INSIGHTS
  //////////////////////////////////////////////////////////////

  header("Performance Insights", "Key behavioural patterns");

  const pdfInsights = computeInsights(globalData).map(i => sanitizeForPDF(i.text)).filter(Boolean);

  // Soft card background sized to number of insights
  const insightsPanelHeight = pdfInsights.length * 26 + 30;
  ensureSpace(insightsPanelHeight + 10);
  const insightsPanelTop = y - 15;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(230);
  doc.rect(M - 5, insightsPanelTop, CONTENT_WIDTH + 10, insightsPanelHeight, "FD");
  doc.setTextColor(40);

  pdfInsights.forEach(i => {
    doc.setFontSize(12);
    doc.setTextColor(40);
    doc.text("- " + i, M, y, { maxWidth: CONTENT_WIDTH });
    y += 26;
  });

  const hasComparativeSections = globalData.length > 1;
  if (hasComparativeSections) {
    newPage();

    //////////////////////////////////////////////////////////////
    //  CHART PAGE (PDF PAGE)
    //////////////////////////////////////////////////////////////

    header("Engagement Trends", "Post performance over time");

    const exportCanvas = document.createElement("canvas");
    exportCanvas.width = 1400;
    exportCanvas.height = 900;

    const ctx = exportCanvas.getContext("2d");
    const w = exportCanvas.width;
    const h = exportCanvas.height;

    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);

    const hasTrendChartData = !!(globalData && globalData.length >= 2);

    if (!hasTrendChartData) {
      ctx.fillStyle = "#111";
      ctx.font = "bold 40px Arial";
      ctx.fillText("Not enough data to render chart", 200, 300);
    } else {

      //  LINE CHART
      const orderedData = [...globalData].sort((a, b) => {
        const ta = Number.isFinite(a.timestamp) ? a.timestamp : new Date(a.date || 0).getTime();
        const tb = Number.isFinite(b.timestamp) ? b.timestamp : new Date(b.date || 0).getTime();
        return ta - tb;
      });
      const vals = orderedData.map(p => p.engagement);
      const max = Math.max(...vals, 1);

      const pad = 120;
      const chartTop = 160;
      const chartH = 350;

      // grid
      ctx.strokeStyle = "#e5e7eb";
      ctx.lineWidth = 2;
      for (let i = 0; i < 4; i++) {
        let gy = chartTop + (chartH / 3) * i;
        ctx.beginPath();
        ctx.moveTo(pad, gy);
        ctx.lineTo(w - pad, gy);
        ctx.stroke();
      }

      // line
      ctx.strokeStyle = "#111";
      ctx.lineWidth = 5;
      ctx.beginPath();

      vals.forEach((v, i) => {
        const x = pad + (i / (vals.length - 1)) * (w - pad * 2);
        const y = chartTop + chartH - (v / max) * chartH;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });

      ctx.stroke();

      //  MONTHLY BAR
      let monthMap = {};
      orderedData.forEach(p => {
        const m = p.date.slice(0, 7);
        monthMap[m] = (monthMap[m] || 0) + p.engagement;
      });

      const months = Object.keys(monthMap).sort();
      const mVals = months.map(m => monthMap[m]);
      const mMax = Math.max(...mVals, 1);

      const barBase = 760;
      const barMaxH = 180;
      const barW = (w - pad * 2) / months.length;

      mVals.forEach((v, i) => {
        const x = pad + i * barW;
        const bh = (v / mMax) * barMaxH;
        ctx.fillStyle = "#111";
        ctx.fillRect(x, barBase - bh, barW * 0.6, bh);

        ctx.fillStyle = "#444";
        ctx.font = "18px Arial";
        ctx.fillText(months[i], x, barBase + 28);
      });

      // insights
      const peak = Math.max(...vals);
      const avg = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);

      ctx.fillStyle = "#111";
      ctx.font = "bold 24px Arial";
      ctx.fillText(`Peak engagement: ${peak}`, pad, 860);
      ctx.fillText(`Average engagement: ${avg}`, pad + 350, 860);
    }

    // add to pdf FULL WIDTH
    const img = exportCanvas.toDataURL("image/png", 1.0);
    doc.addImage(img, "PNG", M, y, W - (M * 2), 420);

    if (hasTrendChartData) {
      // Brief explanation under chart
      y += 440;
      doc.setFontSize(11);
      doc.setTextColor(60);
      doc.text("How to read this page:", M, y);
      y += 18;

      const growthInfo = computeMonthlyGrowth(getMonthlyGrowthDataset(globalData));
      let chartExplanation = "The line above shows total engagement per post over time, while the bars show total engagement by month.";

      if (growthInfo && growthInfo.momChangePct !== null) {
        const rounded = Math.round(Math.abs(growthInfo.momChangePct));
        const dirText = growthInfo.momChangePct >= 0 ? "increase" : "decrease";
        chartExplanation += ` Latest month (${growthInfo.latest}) shows a ${rounded}% ${dirText} in engagement compared to ${growthInfo.prev}.`;
      }

      doc.text(sanitizeForPDF(chartExplanation), M, y, { maxWidth: CONTENT_WIDTH });
    }

    newPage();

    ////////////////////////////////////////////////////////////
    //  TOP 5 POSTS
    ////////////////////////////////////////////////////////////

    header("Top Performing Posts", "Ranked by engagement");

    const top = [...globalData].sort((a, b) => b.engagement - a.engagement).slice(0, 5);

    top.forEach((p, i) => {
      const postLines = wrapText(p.text || "No caption text available.", CONTENT_WIDTH - 22, 3);
      const blockH = 30 + (postLines.length * 13) + 14;
      ensureSpace(blockH + 10);

      doc.setFillColor(249, 250, 251);
      doc.setDrawColor(230);
      doc.roundedRect(M, y - 12, CONTENT_WIDTH, blockH, 8, 8, "FD");

      doc.setFontSize(12);
      doc.setFont("helvetica", "bold");
      doc.setTextColor(25);
      doc.text(`#${i + 1} - ${p.engagement} engagements`, M + 12, y + 8);

      doc.setFont("helvetica", "normal");
      doc.setFontSize(10);
      doc.setTextColor(70);
      doc.text(postLines, M + 12, y + 26, { maxWidth: CONTENT_WIDTH - 24 });

      y += blockH + 10;
    });

    newPage();

    ////////////////////////////////////////////////////////////
    //  MOST VIRAL POST
    ////////////////////////////////////////////////////////////

    header("Most Viral Post", "Highest engagement");

    if (top[0]) {
      const p = top[0];
      const viralLines = wrapText(p.searchText || p.text || "No caption text available.", CONTENT_WIDTH - 24);
      const showViralImpressions = profileMode !== "other" && Number.isFinite(p.impressions) && p.impressions > 0;
      const showViralViews = (p.videoViews || 0) > 0;
      const viralMetrics = [
        { label: "Likes", value: p.likes || 0, accent: false },
        { label: "Comments", value: p.comments || 0, accent: false },
        { label: "Reposts", value: p.reposts || 0, accent: false },
        { label: "Total Engagement", value: p.engagement || 0, accent: true }
      ];
      if (showViralImpressions) {
        viralMetrics.push({ label: "Impressions", value: p.impressions || 0, accent: false });
      }
      if (showViralViews) {
        viralMetrics.push({ label: "Video Views", value: p.videoViews || 0, accent: false });
      }

      const metricGap = 12;
      const metricCardW = (CONTENT_WIDTH - metricGap) / 2;
      const metricCardH = 54;
      const metricRows = Math.ceil(viralMetrics.length / 2);
      const viralSummaryH = 20 + metricRows * (metricCardH + 10);
      ensureSpace(viralSummaryH + 36);

      doc.setFillColor(249, 250, 251);
      doc.setDrawColor(228);
      doc.roundedRect(M, y - 8, CONTENT_WIDTH, viralSummaryH, 10, 10, "FD");

      viralMetrics.forEach((metricItem, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const cardX = M + col * (metricCardW + metricGap);
        const cardY = y + row * (metricCardH + 10);

        if (metricItem.accent) {
          doc.setFillColor(17, 24, 39);
          doc.setDrawColor(17, 24, 39);
          doc.roundedRect(cardX, cardY, metricCardW, metricCardH, 8, 8, "FD");
          doc.setFont("helvetica", "normal");
          doc.setFontSize(10);
          doc.setTextColor(148, 163, 184);
          doc.text(metricItem.label, cardX + 12, cardY + 18);
          doc.setFont("helvetica", "bold");
          doc.setFontSize(18);
          doc.setTextColor(255, 255, 255);
          doc.text(String(metricItem.value), cardX + 12, cardY + 39);
        } else {
          doc.setFillColor(255, 255, 255);
          doc.setDrawColor(228);
          doc.roundedRect(cardX, cardY, metricCardW, metricCardH, 8, 8, "FD");
          doc.setFont("helvetica", "normal");
          doc.setFontSize(10);
          doc.setTextColor(110);
          doc.text(metricItem.label, cardX + 12, cardY + 18);
          doc.setFont("helvetica", "bold");
          doc.setFontSize(18);
          doc.setTextColor(20);
          doc.text(String(metricItem.value), cardX + 12, cardY + 39);
        }
      });

      y += viralSummaryH + 16;

      doc.setFont("helvetica", "bold");
      doc.setFontSize(12);
      doc.setTextColor(25);
      doc.text("Full Post Text", M, y);
      y += 20;

      doc.setTextColor(70);
      doc.setFont("helvetica", "normal");
      doc.setFontSize(11);
      drawWrappedTextBlock(viralLines, M, CONTENT_WIDTH, 13);
      y += 10;
    }
  }

  footer();

  //////////////////////////////////////////////////////////////
  // SAVE
  //////////////////////////////////////////////////////////////

  doc.save(`${getExportFilenameBase()}.pdf`);
  drawTrend();

  } catch (pdfError) {
    console.error("[LinkedIn Analytics] PDF generation failed:", pdfError);
    updateProgress(0, "PDF export failed — try again or use CSV/Excel instead.");
  }

};

//////////////////////////////////////////////////////////////
//  PROGRESS
//////////////////////////////////////////////////////////////

function updateProgress(val, text) {
  lastProgressVal = val;
  targetProgressVal = Math.max(0, Math.min(100, Number(val) || 0));
  lastProgressText = text || "Working...";
  lastProgressUpdateMs = Date.now();

  // Terminal states should resolve immediately instead of animating slowly.
  if (targetProgressVal === 0 || targetProgressVal >= 100 || /^done\b/i.test(lastProgressText) || /^ready$/i.test(lastProgressText)) {
    displayedProgressVal = targetProgressVal;
  } else if (displayedProgressVal > targetProgressVal) {
    displayedProgressVal = targetProgressVal;
  }

  renderProgressBar();
  renderProgressStatus();

  if (targetProgressVal >= 100 || /^done\b/i.test(lastProgressText) || /^ready$/i.test(lastProgressText)) {
    stopProgressTimer();
    setAnalysisRunning(false);
  }

  // Error terminal states should re-enable Analyze button.
  if (targetProgressVal === 0 && lastProgressText && !/^ready$/i.test(lastProgressText)) {
    stopProgressTimer();
    setAnalysisRunning(false);
  }
}

function getProgressStageCeiling(target) {
  if (target >= 100 || target <= 0) return target;
  if (target < 20) return target;
  if (target < 30) return Math.min(32, target + 3);
  if (target < 40) return Math.min(45, target + 6);
  if (target < 70) return Math.min(76, target + 8);
  if (target < 85) return Math.min(89, target + 6);
  if (target < 95) return Math.min(96, target + 3);
  return target;
}

function animateProgressBar() {
  if (!analysisRunning && targetProgressVal < 100) return;

  if (displayedProgressVal < targetProgressVal) {
    const delta = targetProgressVal - displayedProgressVal;
    displayedProgressVal = Math.min(targetProgressVal, displayedProgressVal + Math.max(0.7, delta * 0.22));
  } else if (analysisRunning && targetProgressVal > 0 && targetProgressVal < 95) {
    const stageCeiling = getProgressStageCeiling(targetProgressVal);
    const staleForMs = Date.now() - lastProgressUpdateMs;
    if (staleForMs > 700 && displayedProgressVal < stageCeiling) {
      displayedProgressVal = Math.min(stageCeiling, displayedProgressVal + 0.22);
    }
  }

  renderProgressBar();
}

function renderProgressBar() {
  const barEl = document.getElementById("bar");
  if (!barEl) return;
  const width = Math.max(0, Math.min(100, displayedProgressVal));
  barEl.style.width = `${width.toFixed(1)}%`;
}

function renderProgressStatus() {
  const statusEl = document.getElementById("status");
  if (!statusEl) return;
  if (!progressStartMs || lastProgressVal >= 100) {
    statusEl.innerText = lastProgressText;
    return;
  }
  const elapsedSec = Math.max(0, Math.floor((Date.now() - progressStartMs) / 1000));
  const spinnerFrames = ["", ".", "..", "..."];
  const spinner = spinnerFrames[Math.floor(Date.now() / 400) % spinnerFrames.length];
  statusEl.innerText = `${lastProgressText}${spinner} | ${elapsedSec}s`;
}

function startProgressTimer() {
  stopProgressTimer();
  progressStartMs = Date.now();
  lastProgressUpdateMs = progressStartMs;
  progressTimer = setInterval(() => {
    animateProgressBar();
    renderProgressStatus();
  }, 120);
}

function stopProgressTimer() {
  if (progressTimer) {
    clearInterval(progressTimer);
    progressTimer = null;
  }
  progressStartMs = 0;
}

//////////////////////////////////////////////////////////////
//  RESET UI
//////////////////////////////////////////////////////////////

function resetUI() {
  globalData = [];
  setAnalysisRunning(false);
  stopProgressTimer();
  lastProgressText = "Ready";
  lastProgressVal = 0;
  targetProgressVal = 0;
  displayedProgressVal = 0;

  document.getElementById("postsCard").classList.add("hidden");
  document.getElementById("engagementCard").classList.add("hidden");
  document.getElementById("impressionCard").classList.add("hidden");
  document.getElementById("growthCard").classList.add("hidden");
  document.getElementById("insightCard").classList.add("hidden");

  document.getElementById("chart").classList.add("hidden");
  document.getElementById("trendBtn").classList.add("hidden");
  document.getElementById("monthlyBtn").classList.add("hidden");
  document.getElementById("downloadBtn").classList.add("hidden");
  const postsNoticeEl = document.getElementById("postsNotice");
  if (postsNoticeEl) {
    postsNoticeEl.innerText = "";
    postsNoticeEl.classList.add("hidden");
  }
  const chartNoteEl = document.getElementById("chartNote");
  if (chartNoteEl) {
    chartNoteEl.innerText = "";
  }

  removeDownloadMenuArtifacts();

  updateProgress(0, "Ready");
}

//////////////////////////////////////////////////////////////
//  CHART TOGGLE BUTTONS
//////////////////////////////////////////////////////////////

const trendBtn = document.getElementById("trendBtn");
const monthlyBtn = document.getElementById("monthlyBtn");

if (trendBtn && monthlyBtn) {

  trendBtn.onclick = () => {
    trendBtn.classList.add("active");
    monthlyBtn.classList.remove("active");
    drawTrend();
  };

  //////////////////////////////////////////////////////////////
  //  CHART TOOLTIP ENGINE (PRO)
  //////////////////////////////////////////////////////////////

  const canvas = document.getElementById("chart");
  const note = document.getElementById("chartNote");

  if (canvas) {
    // Tooltip is handled directly in drawTrend/drawMonthly using the floating chartTooltip element
  }

  monthlyBtn.onclick = () => {
    monthlyBtn.classList.add("active");
    trendBtn.classList.remove("active");
    drawMonthly();
  };

}
