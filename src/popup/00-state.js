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
