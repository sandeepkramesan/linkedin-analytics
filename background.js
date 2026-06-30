// LinkedIn Analytics Background Service Worker v1.3
// Kept intentionally minimal and stable.

chrome.runtime.onInstalled.addListener(() => {
  console.log("LinkedIn Analytics extension installed");
});

function buildCompletionMessage(msg) {
  const summary = msg && msg.summary ? msg.summary : {};
  const data = Array.isArray(msg && msg.data) ? msg.data : [];

  const posts = Number.isFinite(summary.posts) ? summary.posts : data.length;
  const originalPosts = Number.isFinite(summary.originalPosts)
    ? summary.originalPosts
    : data.filter(p => p && p.isRepost !== true).length;
  const mode = String(summary.mode || msg.mode || "").toLowerCase();

  const postWord = posts === 1 ? "post" : "posts";
  if (mode === "number") {
    return `Analyzed ${posts} ${postWord} (${originalPosts} original).`;
  }
  return `Analyzed ${posts} ${postWord} (${originalPosts} original).`;
}

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || typeof msg !== "object" || msg.type !== "result") return;

  try {
    chrome.notifications.create("linkedin-analytics-complete", {
      type: "basic",
      iconUrl: "icons/icon128.png",
      title: "LinkedIn Analytics Complete",
      message: buildCompletionMessage(msg),
      priority: 2
    });
  } catch (e) {
    console.log("Notification failed:", e);
  }
});
