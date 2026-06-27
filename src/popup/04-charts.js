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

