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
