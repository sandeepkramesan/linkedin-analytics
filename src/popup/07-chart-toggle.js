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



