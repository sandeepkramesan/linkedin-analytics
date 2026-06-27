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
