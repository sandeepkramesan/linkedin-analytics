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
