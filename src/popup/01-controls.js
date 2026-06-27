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

