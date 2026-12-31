
const BLOCKED_POLICY_WORDS_JS = new Set([
  "playground","child","children","childhood","kid","kids","baby","babies",
  "toddler","toddlers","infant","school","classroom","daycare","minor","minors",
  "teen","teens","boy","boys","girl","girls","son","daughter","student",
  "teacher","homework","hallway","swing","seesaw",
  "accident","accidents","injury","injuries","hurt","bleed","blood","hospital",
  "crash","choke","slap","punch","beat","fight","fighting","weapon","gun",
  "knife","chainsaw","suicide","selfharm","dead","death","die","kill","poison",
  "electrocute","firework","stunt","fire",
  "nsfw","nude","naked","sexy","bikini","lingerie","kiss","kissing",
  "drunk","alcohol","drug","drugs","weed","smoke","smoking"
]);
function getVideoSafety(v) {
  if (v && v.policy_safe === false) return { safe: false, flag: v.policy_flag || "policy_risk" };
  if (v && (v.topic === "Babies & Kids" || v.topic === "School & Classroom")) {
    return { safe: false, flag: `topic:${v.topic}` };
  }
  const clean = String(v?.title || "").toLowerCase().replace(/[^a-z0-9\s]/g, " ");
  for (const w of clean.split(/\s+/)) {
    if (BLOCKED_POLICY_WORDS_JS.has(w)) return { safe: false, flag: `keyword:${w}` };
  }
  return { safe: true, flag: "" };
}

const DEFAULT_REPO = "Vikram-Bosak/yt-ranking-tracker";
const WORKFLOW_FILE = "track-channels.yml";

const els = {
  btnOpenSheet: document.getElementById("btnOpenSheet"),
  btnScanNow: document.getElementById("btnScanNow"),
  btnToggleSettings: document.getElementById("btnToggleSettings"),
  settingsPanel: document.getElementById("settingsPanel"),
  ghRepo: document.getElementById("ghRepo"),
  ghToken: document.getElementById("ghToken"),
  appsScriptUrl: document.getElementById("appsScriptUrl"),
  extraChannelsIn: document.getElementById("extraChannelsIn"),
  btnSaveSettings: document.getElementById("btnSaveSettings"),
  btnPullSheet: document.getElementById("btnPullSheet"),
  settingsMsg: document.getElementById("settingsMsg"),
  scanBanner: document.getElementById("scanBanner"),

  kpiChannels: document.getElementById("kpiChannels"),
  kpiTodayLabel: document.getElementById("kpiTodayLabel"),
  kpiTodayCount: document.getElementById("kpiTodayCount"),
  kpiYestCount: document.getElementById("kpiYestCount"),
  kpiTotalVideos: document.getElementById("kpiTotalVideos"),
  kpiLastScan: document.getElementById("kpiLastScan"),
  kpiCountdown: document.getElementById("kpiCountdown"),

  channelCards: document.getElementById("channelCards"),
  dailyChart: document.getElementById("dailyChart"),
  btnToggleMatrix: document.getElementById("btnToggleMatrix"),
  dailyMatrixWrap: document.getElementById("dailyMatrixWrap"),

  activeChannelTitle: document.getElementById("activeChannelTitle"),
  uploaderSyncStats: document.getElementById("uploaderSyncStats"),
  markedStats: document.getElementById("markedStats"),
  markDbStatus: document.getElementById("markDbStatus"),
  filteredCount: document.getElementById("filteredCount"),
  btnExportCsv: document.getElementById("btnExportCsv"),
  searchInput: document.getElementById("searchInput"),
  dateFilter: document.getElementById("dateFilter"),
  topicFilter: document.getElementById("topicFilter"),
  safetyFilter: document.getElementById("safetyFilter"),
  markFilter: document.getElementById("markFilter"),
  btnResetFilters: document.getElementById("btnResetFilters"),
  videosTbody: document.getElementById("videosTbody"),
  toast: document.getElementById("toast"),
};

const MARKS_DB_PATH = "docs/data/marks.json";
const UPLOADER_HISTORY_URL = "https://vikram-bosak.github.io/ranking-shorts-studio/data/history.json";
const UPLOADER_STATE_URL = "https://vikram-bosak.github.io/ranking-shorts-studio/data/state.json";

const TOPIC_STOPWORDS = new Set([
  "ranking","rank","ranked","moments","moment","funniest","funny","hilarious","crazy","craziest",
  "insane","epic","best","top","ever","viral","shorts","short","usa","video","videos","clip","clips",
  "most","the","a","an","of","in","on","at","to","and","or","for","with","when","that","this",
  "nobody","expected","unexpected","amazing","unbelievable","wild","awkward","ultimate","real",
  "fail","fails","failed","prank","pranks","reaction","reactions","accident","accidents",
  "encounter","encounters","caught","camera","people","things","times","time","try","trying",
  "hit","different","core","memory","memories","peak","true","impossible","ignore","just","got","getting"
]);

function normalizeTopicToken(word) {
  let w = String(word || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (!w || TOPIC_STOPWORDS.has(w)) return "";
  if (w.length > 4 && w.endsWith("ies")) {
    w = `${w.slice(0, -3)}y`;
  } else if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us") && !w.endsWith("is")) {
    w = w.slice(0, -1);
  }
  if (w.length >= 6 && w.endsWith("ing")) {
    let base = w.slice(0, -3);
    if (base.length >= 4 && base[base.length - 1] === base[base.length - 2]) {
      base = base.slice(0, -1);
    }
    w = base;
  }
  if (w.length < 3 || TOPIC_STOPWORDS.has(w)) return "";
  return w;
}

function extractCoreTokens(text) {
  const out = new Set();
  for (const part of String(text || "").split(/[\s_\-#,/|]+/)) {
    const t = normalizeTopicToken(part);
    if (t) out.add(t);
  }
  return out;
}

let dashData = null;
let selectedChannel = "all";
let lastFilteredRows = [];
let scanPollTimer = null;
let videoMarks = {};
let remoteMarksSha = "";
let dbSyncTimer = null;
let dbSyncInFlight = false;
let uploaderEntries = [];

function buildUploaderEntries(histArr, stateObj) {
  const entries = [];
  const seenIds = new Set();
  const seenKeys = new Set();

  const addEntry = (raw) => {
    const title = String(raw.title || "").trim();
    if (!title) return;
    const status = String(raw.status || raw.privacy_status || "").toLowerCase();
    if (status === "failed") return;
    const dedupKey = raw.youtube_id || `${raw.channel_name || ""}|${title.toLowerCase()}`;
    if (seenKeys.has(dedupKey)) return;
    seenKeys.add(dedupKey);
    if (raw.drive_file_id) seenIds.add(raw.drive_file_id);

    const coreTokens = extractCoreTokens(title);
    if (Array.isArray(raw.topic_tokens)) {
      for (const tk of raw.topic_tokens) {
        const nt = normalizeTopicToken(tk);
        if (nt) coreTokens.add(nt);
      }
    }
    if (!coreTokens.size) return;

    entries.push({
      title,
      channel_name: raw.channel_name || raw.channel_id || "Uploader",
      time_ist: raw.time_ist || raw.uploaded_at_ist || "",
      scheduled_for_ist: raw.scheduled_for_ist || "",
      status: raw.status || raw.privacy_status || "uploaded",
      youtube_url: raw.youtube_url || "",
      youtube_id: raw.youtube_id || "",
      coreTokens,
    });
  };

  if (Array.isArray(histArr)) {
    histArr.forEach(addEntry);
  }
  const uploadedFiles = stateObj?.uploaded_files || {};
  for (const [fid, s] of Object.entries(uploadedFiles)) {
    if (seenIds.has(fid)) continue;
    const cleanTitle = String(s.file_name || "").replace(/\.[^.]+$/, "").replace(/_/g, " ").trim();
    addEntry({
      drive_file_id: fid,
      title: cleanTitle,
      channel_name: s.channel_name || s.channel_id,
      uploaded_at_ist: s.uploaded_at_ist,
      scheduled_for_ist: s.scheduled_for_ist,
      privacy_status: s.privacy_status,
      youtube_url: s.youtube_url,
      youtube_id: s.youtube_id,
    });
  }
  return entries;
}

async function fetchUploaderHistory() {
  try {
    const [hRes, sRes] = await Promise.all([
      fetch(`${UPLOADER_HISTORY_URL}?_=${Date.now()}`, { cache: "no-store" }),
      fetch(`${UPLOADER_STATE_URL}?_=${Date.now()}`, { cache: "no-store" }).catch(() => null),
    ]);
    const histArr = hRes?.ok ? await hRes.json() : [];
    const stateObj = sRes?.ok ? await sRes.json() : {};
    uploaderEntries = buildUploaderEntries(histArr, stateObj);
  } catch (err) {
    console.warn("Uploader history fetch failed:", err);
  }
}

function findUploadedTopicMatches(v) {
  if (!uploaderEntries.length) return [];
  const titleTokens = extractCoreTokens(v?.title || "");
  const kwTokens = extractCoreTokens(v?.search_keywords || "");
  const allTokens = new Set([...titleTokens, ...kwTokens]);
  if (!allTokens.size) return [];

  const matches = [];
  for (const u of uploaderEntries) {
    let overlapCount = 0;
    let hitsTitle = false;
    for (const tk of u.coreTokens) {
      if (allTokens.has(tk)) {
        overlapCount += 1;
        if (titleTokens.has(tk)) hitsTitle = true;
      }
    }
    if (overlapCount === u.coreTokens.size || overlapCount >= 2 || hitsTitle) {
      matches.push(u);
    }
  }
  return matches;
}

window.ytrtFindUploadedMatches = findUploadedTopicMatches;
let dbDirty = false;

function normalizeMarksMap(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [k, v] of Object.entries(raw)) {
    const key = String(k || "").trim();
    if (key && v) out[key] = "yellow";
  }
  return out;
}

function encodeUtf8Base64(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function decodeUtf8Base64(b64) {
  const bin = atob(String(b64 || "").replace(/\s+/g, ""));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

function setDbStatus(mode, text) {
  if (!els.markDbStatus) return;
  if (!text) {
    els.markDbStatus.innerHTML = "";
    return;
  }
  const cls = mode === "ok" ? "ok" : mode === "saving" ? "saving" : "warn";
  if (mode === "warn") {
    els.markDbStatus.innerHTML = `<button type="button" class="db-sync-pill warn" id="btnFixDbPat">${esc(text)}</button>`;
    document.getElementById("btnFixDbPat")?.addEventListener("click", () => {
      els.settingsPanel?.classList.remove("hidden");
      els.ghToken?.focus();
    });
  } else {
    els.markDbStatus.innerHTML = `<span class="db-sync-pill ${cls}">${esc(text)}</span>`;
  }
}

function loadVideoMarks() {
  try {
    const raw = JSON.parse(localStorage.getItem("ytrt_video_marks") || "{}");
    videoMarks = normalizeMarksMap(raw);
  } catch {
    videoMarks = {};
  }
}

function saveVideoMarks() {
  localStorage.setItem("ytrt_video_marks", JSON.stringify(videoMarks));
}

async function fetchMarksFromDatabase() {
  const repo = els.ghRepo?.value.trim() || DEFAULT_REPO;
  const token = els.ghToken?.value.trim() || "";
  let remoteObj = null;

  if (token) {
    try {
      const apiRes = await fetch(
        `https://api.github.com/repos/${repo}/contents/${MARKS_DB_PATH}?ref=main&_=${Date.now()}`,
        {
          headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}` },
          cache: "no-store",
        }
      );
      if (apiRes.ok) {
        const meta = await apiRes.json();
        remoteMarksSha = meta.sha || "";
        remoteObj = JSON.parse(decodeUtf8Base64(meta.content || ""));
      }
    } catch {
      // Fall back to static Pages JSON below
    }
  }

  if (!remoteObj) {
    try {
      const pageRes = await fetch(`data/marks.json?_=${Date.now()}`, { cache: "no-store" });
      if (pageRes.ok) {
        remoteObj = await pageRes.json();
      }
    } catch {
      remoteObj = null;
    }
  }

  if (remoteObj && !dbDirty && !dbSyncInFlight) {
    const remoteMarks = normalizeMarksMap(remoteObj.marks || remoteObj);
    const hasMigrated = localStorage.getItem("ytrt_marks_db_migrated") === "1";
    const localCount = Object.keys(videoMarks).length;
    const remoteCount = Object.keys(remoteMarks).length;

    if (!hasMigrated && localCount > 0 && remoteCount === 0) {
      videoMarks = { ...videoMarks };
      saveVideoMarks();
      if (token) {
        scheduleMarksSync(150);
      } else {
        setDbStatus("warn", "⚠️ Local Only — DB Sync के लिए PAT डालें");
      }
    } else {
      videoMarks = remoteMarks;
      saveVideoMarks();
      if (token) {
        localStorage.setItem("ytrt_marks_db_migrated", "1");
        setDbStatus("ok", "💾 DB Synced");
      } else {
        setDbStatus("warn", "⚠️ DB Read-Only — Save करने को PAT डालें");
      }
    }
  } else if (!token) {
    setDbStatus("warn", "⚠️ Local Only — DB Sync के लिए PAT डालें");
  }
}

async function syncMarksToDatabase(retryOnConflict = true) {
  const repo = els.ghRepo?.value.trim() || DEFAULT_REPO;
  const token = els.ghToken?.value.trim() || "";
  if (!token) {
    setDbStatus("warn", "⚠️ Local Only — DB Sync के लिए PAT डालें");
    return;
  }
  if (dbSyncInFlight) {
    dbDirty = true;
    return;
  }

  dbSyncInFlight = true;
  dbDirty = false;
  setDbStatus("saving", "⏳ Saving to DB...");

  try {
    if (!remoteMarksSha) {
      const getRes = await fetch(
        `https://api.github.com/repos/${repo}/contents/${MARKS_DB_PATH}?ref=main&_=${Date.now()}`,
        {
          headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}` },
          cache: "no-store",
        }
      );
      if (getRes.ok) {
        const meta = await getRes.json();
        remoteMarksSha = meta.sha || "";
      }
    }

    const payload = {
      version: 1,
      updated_at: new Date().toISOString(),
      marks: normalizeMarksMap(videoMarks),
    };
    const putBody = {
      message: "chore: save done video marks [skip ci]",
      content: encodeUtf8Base64(JSON.stringify(payload, null, 2) + "\n"),
      branch: "main",
      ...(remoteMarksSha ? { sha: remoteMarksSha } : {}),
    };

    const putRes = await fetch(`https://api.github.com/repos/${repo}/contents/${MARKS_DB_PATH}`, {
      method: "PUT",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(putBody),
    });

    if (putRes.status === 409 && retryOnConflict) {
      remoteMarksSha = "";
      dbSyncInFlight = false;
      return await syncMarksToDatabase(false);
    }

    if (!putRes.ok) {
      const errTxt = await putRes.text().catch(() => `HTTP ${putRes.status}`);
      throw new Error(errTxt.slice(0, 100));
    }

    const out = await putRes.json();
    remoteMarksSha = out?.content?.sha || remoteMarksSha;
    localStorage.setItem("ytrt_marks_db_migrated", "1");
    setDbStatus("ok", "💾 DB Saved");
  } catch (err) {
    console.error("Failed to save marks DB:", err);
    setDbStatus("warn", "⚠️ DB Save Retry (PAT जांचें)");
  } finally {
    dbSyncInFlight = false;
    if (dbDirty) {
      scheduleMarksSync(250);
    }
  }
}

function scheduleMarksSync(delayMs = 350) {
  dbDirty = true;
  if (dbSyncTimer) clearTimeout(dbSyncTimer);
  dbSyncTimer = setTimeout(() => {
    dbSyncTimer = null;
    syncMarksToDatabase();
  }, delayMs);
}

function getMarkKey(v) {
  return String(v.video_id || v.url || "").trim();
}

function setVideoMark(key) {
  if (!key) return;
  if (videoMarks[key]) {
    delete videoMarks[key];
    showToast("↺ Mark removed");
  } else {
    videoMarks[key] = "yellow";
    showToast("🟡 Marked Done — Saving to DB...");
  }
  saveVideoMarks();
  renderVideosTable();
  scheduleMarksSync(300);
}

function esc(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showToast(msg) {
  els.toast.textContent = msg;
  els.toast.classList.remove("hidden");
  setTimeout(() => els.toast.classList.add("hidden"), 1800);
}

function copyText(txt, label = "Copied!") {
  navigator.clipboard.writeText(txt).then(() => showToast(label)).catch(() => {});
}

function guessRepo() {
  const host = location.hostname;
  const parts = location.pathname.split("/").filter(Boolean);
  if (host.endsWith(".github.io") && parts.length >= 1) {
    return `${host.replace(".github.io", "")}/${parts[0]}`;
  }
  return DEFAULT_REPO;
}

function loadSettings() {
  els.ghRepo.value = localStorage.getItem("ytrt_repo") || guessRepo();
  els.ghToken.value = localStorage.getItem("ytrt_token") || localStorage.getItem("rss_token") || "";
  els.appsScriptUrl.value = localStorage.getItem("ytrt_gas_url") || "";
}

function saveSettings() {
  localStorage.setItem("ytrt_repo", els.ghRepo.value.trim() || DEFAULT_REPO);
  localStorage.setItem("ytrt_token", els.ghToken.value.trim());
  localStorage.setItem("ytrt_gas_url", els.appsScriptUrl.value.trim());
  els.settingsMsg.textContent = "✓ Saved!";
  setTimeout(() => (els.settingsMsg.textContent = ""), 2000);
  if (els.ghToken.value.trim()) {
    fetchMarksFromDatabase().then(() => {
      if (Object.keys(videoMarks).length > 0) scheduleMarksSync(150);
      renderVideosTable();
    });
  }
}

function getYesterdayIstDate(todayStr) {
  const parts = String(todayStr || "").split("-").map(Number);
  if (parts.length !== 3) return "";
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] - 1));
  return dt.toISOString().slice(0, 10);
}

function formatTimeAgo(isoStr) {
  if (!isoStr) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(isoStr).getTime()) / 1000));
  if (Number.isNaN(diffSec)) return "";
  if (diffSec < 3600) return `${Math.max(1, Math.floor(diffSec / 60))}m ago`;
  if (diffSec < 86400) {
    const h = Math.floor(diffSec / 3600);
    const m = Math.floor((diffSec % 3600) / 60);
    return `${h}h ${m}m ago`;
  }
  return `${Math.floor(diffSec / 86400)}d ago`;
}

function getUsaDateTime(v) {
  if (v.usa_date && v.usa_time) {
    return { usaDate: v.usa_date, usaTime: v.usa_time };
  }
  if (!v.published_utc) return { usaDate: "", usaTime: "" };
  try {
    const d = new Date(v.published_utc);
    const usaDate = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(d);
    const usaTime = new Intl.DateTimeFormat("en-US", {
      timeZone: "America/New_York",
      hour: "2-digit",
      minute: "2-digit",
      hour12: true,
      timeZoneName: "short",
    }).format(d);
    return { usaDate, usaTime };
  } catch {
    return { usaDate: "", usaTime: "" };
  }
}

async function fetchDashboardData() {
  const gasUrl = els.appsScriptUrl.value.trim();
  // Always load GitHub Pages pre-built dashboard.json + permanent marks DB + uploader history in parallel
  try {
    const [res] = await Promise.all([
      fetch(`data/dashboard.json?_=${Date.now()}`, { cache: "no-store" }),
      fetchMarksFromDatabase(),
      fetchUploaderHistory(),
    ]);
    if (res.ok) {
      dashData = await res.json();
    }
  } catch (err) {
    console.error("Failed loading dashboard.json:", err);
  }

  // Optional live overlay from Google Apps Script doGet() if user added Web App URL
  if (gasUrl) {
    try {
      const gRes = await fetch(`${gasUrl}?_=${Date.now()}`, { cache: "no-store" });
      if (gRes.ok) {
        const gJson = await gRes.json();
        if (gJson?.ok && Array.isArray(gJson.channels) && gJson.channels.length) {
          mergeLiveSheetChannels(gJson);
        }
      }
    } catch {}
  }

  if (dashData) {
    renderAll();
  }
}

function mergeLiveSheetChannels(gJson) {
  if (!dashData) {
    dashData = {
      spreadsheet_id: gJson.spreadsheet_id,
      spreadsheet_url: gJson.spreadsheet_url,
      today_date: new Date().toISOString().slice(0, 10),
      scanned_at_ist: "Live from Google Sheet",
      channels: [],
      daily_matrix_rows: [],
    };
  }
  const byHandle = new Map((dashData.channels || []).map((c) => [c.handle, c]));
  for (const ch of gJson.channels) {
    const prev = byHandle.get(ch.handle) || {};
    const todayDate = dashData.today_date;
    const todayCnt = (ch.videos || []).filter((v) => v.upload_date === todayDate).length;
    byHandle.set(ch.handle, {
      ...prev,
      handle: ch.handle,
      subscribers_text: ch.subscribers_text || prev.subscribers_text || "",
      total_tracked: ch.videos.length,
      today_uploads_count: todayCnt,
      videos: ch.videos,
    });
  }
  dashData.channels = [...byHandle.values()];
}

function renderAll() {
  if (!dashData) return;
  if (dashData.spreadsheet_url) {
    els.btnOpenSheet.href = dashData.spreadsheet_url;
  }

  const channels = dashData.channels || [];
  const today = dashData.today_date || "";
  const yesterday = getYesterdayIstDate(today);

  let todayTotal = 0;
  let yestTotal = 0;
  let totalVideos = 0;
  const topicSet = new Set();
  const dateSet = new Set();

  for (const ch of channels) {
    totalVideos += ch.videos?.length || ch.total_tracked || 0;
    for (const v of ch.videos || []) {
      if (v.upload_date === today) todayTotal++;
      if (v.upload_date === yesterday) yestTotal++;
      if (v.topic) topicSet.add(v.topic);
      if (v.upload_date) dateSet.add(v.upload_date);
    }
  }

  els.kpiChannels.textContent = channels.length;
  els.kpiTodayLabel.textContent = today || "Today";
  els.kpiTodayCount.textContent = todayTotal;
  els.kpiYestCount.textContent = yestTotal;
  els.kpiTotalVideos.textContent = totalVideos;
  els.kpiLastScan.textContent = dashData.scanned_at_ist || "-";

  // Populate Topic & Date filters
  const prevTopic = els.topicFilter.value;
  els.topicFilter.innerHTML = `<option value="all">All Topics (${topicSet.size})</option>` +
    [...topicSet].sort().map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join("");
  if ([...topicSet].includes(prevTopic)) els.topicFilter.value = prevTopic;

  const prevDate = els.dateFilter.value;
  const usaToday = dashData.usa_today_date || "";
  const extraDates = [...dateSet].sort().reverse().slice(0, 30);
  els.dateFilter.innerHTML = `
    <option value="all">All Dates</option>
    <option value="24h">Last 24 Hours</option>
    <option value="today">Today 🇮🇳 (${esc(today)})</option>
    <option value="usa_today">Today 🇺🇸 (${esc(usaToday || today)})</option>
    <option value="yesterday">Yesterday (${esc(yesterday)})</option>
    ${extraDates.map((d) => `<option value="${esc(d)}">${esc(d)}</option>`).join("")}
  `;
  if (["all", "24h", "today", "usa_today", "yesterday", ...extraDates].includes(prevDate)) {
    els.dateFilter.value = prevDate;
  }

  renderChannelCards(channels, today);
  renderDailyChartAndMatrix();
  renderVideosTable();
  updateCountdown();
}

function renderChannelCards(channels, today) {
  const totalToday = channels.reduce((s, c) => s + (c.today_uploads_count || 0), 0);
  const totalAll = channels.reduce((s, c) => s + (c.videos?.length || 0), 0);

  const cards = [
    `<div class="ch-card ${selectedChannel === "all" ? "active" : ""}" data-ch="all">
      <div class="ch-top">
        <span class="ch-handle">🌐 All Channels (${channels.length})</span>
        <span class="ch-today ${totalToday > 0 ? "has" : ""}">${totalToday} Today</span>
      </div>
      <div class="ch-meta">Total Tracked: ${totalAll} videos</div>
      <div class="ch-latest">Click to view combined feed</div>
    </div>`,
  ];

  for (const ch of channels) {
    const latest = (ch.videos || [])[0] || {};
    const { usaDate, usaTime } = getUsaDateTime(latest);
    const ago = formatTimeAgo(latest.published_utc);
    const cnt = ch.today_uploads_count || 0;
    cards.push(`
      <div class="ch-card ${selectedChannel === ch.handle ? "active" : ""}" data-ch="${esc(ch.handle)}">
        <div class="ch-top">
          <span class="ch-handle">${esc(ch.handle)}</span>
          <span class="ch-today ${cnt > 0 ? "has" : ""}">${cnt > 0 ? `+${cnt} Today` : "0 Today"}</span>
        </div>
        <div class="ch-meta">${esc(ch.subscribers_text || "")} · ${ch.videos?.length || 0} videos</div>
        <div class="ch-latest" title="${esc(latest.title || "")}">
          ${latest.title ? `▶ ${esc(latest.title)}` : "No recent videos"}
        </div>
        <div class="ch-meta" style="color:#67e8f9;font-weight:600;">
          🇺🇸 ${esc(usaTime || "-")} (${esc(usaDate || "")}) ${ago ? `· ${esc(ago)}` : ""}
        </div>
        <div class="ch-meta">
          🇮🇳 ${esc(latest.upload_time || "")} (${esc(latest.upload_date || "")})
        </div>
      </div>
    `);
  }

  els.channelCards.innerHTML = cards.join("");
  els.channelCards.querySelectorAll(".ch-card").forEach((card) => {
    card.addEventListener("click", () => {
      selectedChannel = card.dataset.ch;
      renderChannelCards(dashData.channels || [], dashData.today_date || "");
      renderVideosTable();
    });
  });
}

function renderDailyChartAndMatrix() {
  const rows = dashData.daily_matrix_rows || [];
  if (rows.length < 2) {
    els.dailyChart.innerHTML = `<div class="hint">No daily matrix data yet.</div>`;
    return;
  }

  const header = rows[0];
  const dataRows = rows.slice(1, 15).reverse(); // oldest -> newest for chart left-to-right
  const maxTotal = Math.max(1, ...dataRows.map((r) => Number(r[r.length - 1] || 0)));

  els.dailyChart.innerHTML = dataRows
    .map((r) => {
      const dateStr = r[0];
      const total = Number(r[r.length - 1] || 0);
      const hPct = Math.max(8, Math.round((total / maxTotal) * 85));
      return `
        <div class="bar-col" title="${esc(dateStr)}: ${total} uploads">
          <span class="bar-count">${total}</span>
          <div class="bar-fill" style="height:${hPct}%"></div>
          <span class="bar-date">${esc(dateStr.slice(5))}</span>
        </div>
      `;
    })
    .join("");

  // Full matrix table (newest first)
  const thHtml = header.map((h) => `<th>${esc(h)}</th>`).join("");
  const tbHtml = rows
    .slice(1)
    .map((r) => `<tr>${r.map((cell, idx) => `<td>${idx === 0 || idx === r.length - 1 ? `<strong>${esc(cell)}</strong>` : esc(cell)}</td>`).join("")}</tr>`)
    .join("");

  els.dailyMatrixWrap.innerHTML = `
    <table class="data-table">
      <thead><tr>${thHtml}</tr></thead>
      <tbody>${tbHtml}</tbody>
    </table>
  `;
}

function renderVideosTable() {
  const channels = dashData.channels || [];
  const today = dashData.today_date || "";
  const usaToday = dashData.usa_today_date || "";
  const yesterday = getYesterdayIstDate(today);
  const q = els.searchInput.value.trim().toLowerCase();
  const dVal = els.dateFilter.value;
  const tVal = els.topicFilter.value;
  const sVal = els.safetyFilter ? els.safetyFilter.value : "safe";
  const mVal = els.markFilter ? els.markFilter.value : "all";
  const cutoff24h = Date.now() - 24 * 3600 * 1000;

  els.activeChannelTitle.textContent = selectedChannel === "all" ? "All 7 Channels" : selectedChannel;

  let flat = [];
  for (const ch of channels) {
    if (selectedChannel !== "all" && ch.handle !== selectedChannel) continue;
    for (const v of ch.videos || []) {
      const { usaDate, usaTime } = getUsaDateTime(v);
      const markKey = getMarkKey(v);
      const markColor = videoMarks[markKey] || "";
      flat.push({ ...v, channel: ch.handle, usaDate, usaTime, markKey, markColor });
    }
  }

  flat.sort((a, b) => String(b.published_utc || b.upload_date).localeCompare(String(a.published_utc || a.upload_date)));

  for (const v of flat) {
    v.uploaderMatches = findUploadedTopicMatches(v);
  }

  const markedTotal = flat.filter((v) => Boolean(v.markColor)).length;
  const dupTotal = flat.filter((v) => v.uploaderMatches.length > 0).length;
  if (els.uploaderSyncStats) {
    els.uploaderSyncStats.textContent = uploaderEntries.length
      ? `🎬 ${uploaderEntries.length} Uploaded · ⚠️ ${dupTotal} Topic Matches`
      : "🎬 Uploader Sync: 0";
  }
  if (els.markedStats) {
    els.markedStats.textContent = `✓ ${markedTotal} Marked · ${flat.length - markedTotal} Pending`;
  }

  const filtered = flat.filter((v) => {
    if (dVal === "24h") {
      const ts = new Date(v.published_utc || 0).getTime();
      if (!ts || ts < cutoff24h) return false;
    } else if (dVal === "today" && v.upload_date !== today) {
      return false;
    } else if (dVal === "usa_today" && v.usaDate !== usaToday) {
      return false;
    } else if (dVal === "yesterday" && v.upload_date !== yesterday) {
      return false;
    } else if (!["all", "24h", "today", "usa_today", "yesterday"].includes(dVal) && v.upload_date !== dVal) {
      return false;
    }
    const sf = getVideoSafety(v);
    if (sVal === "safe" && !sf.safe) return false;
    if (sVal === "blocked" && sf.safe) return false;
    if (tVal !== "all" && v.topic !== tVal) return false;
    if (mVal === "unmarked" && v.markColor) return false;
    if (mVal === "yellow" && v.markColor !== "yellow") return false;
    if (mVal === "uploaded_dup" && !v.uploaderMatches.length) return false;
    if (mVal === "not_uploaded" && v.uploaderMatches.length > 0) return false;
    if (q) {
      const hay = `${v.channel} ${v.topic} ${v.title} ${v.search_keywords}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  lastFilteredRows = filtered;
  els.filteredCount.textContent = `${filtered.length} videos shown`;

  if (!filtered.length) {
    els.videosTbody.innerHTML = `<tr><td colspan="6" class="hint" style="padding:18px;text-align:center;">इस फ़िल्टर के लिए कोई वीडियो नहीं मिला।</td></tr>`;
    return;
  }

  els.videosTbody.innerHTML = filtered
    .map((v) => {
      const isToday = v.upload_date === today;
      const ago = formatTimeAgo(v.published_utc);
      const isDone = v.markColor === "yellow";
      const sf = getVideoSafety(v);
      const matches = v.uploaderMatches || [];
      const hasDup = matches.length > 0;
      const dupWarnText = hasDup
        ? `⚠️ पहले बन चुका है: ${matches.map((m) => `${m.channel_name} (${m.time_ist})`).join(" | ")}`
        : "";
      const safetyWarnText = !sf.safe
        ? `⚠️ DANGER (${sf.flag}): Child Safety / Policy Risk — चैनल टर्मिनेट हो सकता है, ध्यान से यूज़ करें!`
        : "";
      const rowCls = [
        !sf.safe ? "row-policy-blocked" : "",
        isDone ? "row-marked-yellow" : "",
        hasDup ? "row-uploaded-dup" : "",
      ].filter(Boolean).join(" ");

      const safetyAlertHtml = !sf.safe
        ? `<div class="dup-alert-box" style="border-color:rgba(239,68,68,.65);background:rgba(239,68,68,.15);color:#fecaca;">
            <div class="dup-alert-head" style="color:#fca5a5;">⚠️ DANGER (${esc(sf.flag)}) — Child Safety / Policy Risk</div>
            <div style="font-size:10.5px;">चैनल टर्मिनेट होने का ख़तरा है — बहुत ध्यान से यूज़ करें।</div>
          </div>`
        : "";

      const dupHtml = hasDup
        ? `
          <div class="dup-alert-box">
            <div class="dup-alert-head">⚠️ इस टॉपिक पर पहले से वीडियो बन/अपलोड हो चुका है (${matches.length})</div>
            ${matches
              .slice(0, 3)
              .map(
                (m) => `
              <div class="dup-match-item" title="${esc(m.title)}">
                <span class="dup-ch-pill">${esc(m.channel_name)}</span>
                <span class="dup-time">🕒 ${esc(m.time_ist || "-")}${m.scheduled_for_ist ? ` · 📅 Sched: ${esc(m.scheduled_for_ist)}` : ""}</span>
                ${m.youtube_url ? `<a class="dup-yt-link" href="${esc(m.youtube_url)}" target="_blank" rel="noopener">▶ YT ↗</a>` : ""}
              </div>`
              )
              .join("")}
          </div>`
        : "";

      return `
        <tr class="${rowCls}">
          <td>
            <div class="mark-controls">
              <button type="button" class="mark-toggle-btn ${isDone ? "active" : ""}" data-mark-key="${esc(v.markKey)}" title="Yellow Done Toggle (Saves Permanently)">
                <span class="dot-y"></span>
                <span>${isDone ? "✓ DONE" : "Mark Done"}</span>
              </button>
            </div>
          </td>
          <td>
            <span class="pill-ch" data-pick-ch="${esc(v.channel)}">${esc(v.channel)}</span>
          </td>
          <td>
            <div class="time-stack">
              <div class="time-usa">🇺🇸 ${esc(v.usaTime || "-")} <span class="hint">(${esc(v.usaDate || "")})</span></div>
              <div class="time-ist">🇮🇳 ${esc(v.upload_time)} · ${esc(v.upload_date)}</div>
              <div class="time-ago">${isToday ? `<span class="pill-today">TODAY</span> ` : ""}${esc(ago)}</div>
            </div>
          </td>
          <td>
            <div class="vid-title">${esc(v.title)}</div>
            <div class="vid-links">
              <a class="mini-btn" href="${esc(v.url)}" target="_blank" rel="noopener">▶ Watch ↗</a>
              <button type="button" class="mini-btn btn-copy-url" data-copy="${esc(v.url)}">📋 Copy URL</button>
            </div>
          </td>
          <td><span class="pill-topic">${esc(v.topic)}</span>${!sf.safe ? `<div style="margin-top:4px;font-size:0.7rem;font-weight:700;color:#fca5a5;">⚠️ DANGER (${esc(sf.flag)})</div>` : ""}</td>
          <td>
            <div class="kw-box">
              <span class="kw-text" style="${!sf.safe ? "color:#fecaca;font-weight:600;" : ""}">${esc(v.search_keywords)}</span>
              <button type="button" class="mini-btn btn-copy-kw ${(hasDup || !sf.safe) ? "dup-warn" : ""}" data-copy="${esc(v.search_keywords)}" data-dup-warn="${esc([safetyWarnText, dupWarnText].filter(Boolean).join(" | "))}">${(hasDup || !sf.safe) ? "⚠️ Copy" : "📋 Copy"}</button>
            </div>
            ${safetyAlertHtml}
            ${dupHtml}
          </td>
        </tr>
      `;
    })
    .join("");

  els.videosTbody.querySelectorAll("[data-mark-key]").forEach((btn) => {
    btn.addEventListener("click", () => {
      setVideoMark(btn.dataset.markKey);
    });
  });

  els.videosTbody.querySelectorAll("[data-pick-ch]").forEach((el) => {
    el.addEventListener("click", () => {
      selectedChannel = el.dataset.pickCh;
      renderChannelCards(dashData.channels || [], dashData.today_date || "");
      renderVideosTable();
    });
  });
  els.videosTbody.querySelectorAll(".btn-copy-url").forEach((btn) => {
    btn.addEventListener("click", () => copyText(btn.dataset.copy, "✓ Video Link Copied!"));
  });
  els.videosTbody.querySelectorAll(".btn-copy-kw").forEach((btn) => {
    btn.addEventListener("click", () => {
      const warn = btn.dataset.dupWarn;
      copyText(btn.dataset.copy, warn ? `✓ Copied! ${warn}` : "✓ Keywords Copied!");
    });
  });
}

function exportFilteredCsv() {
  if (!lastFilteredRows.length) return;
  const headers = ["Mark Status", "Already Uploaded Match", "Channel", "USA Date", "USA Time", "India Date", "India Time (IST)", "Topic", "Video Title", "Video Link", "Search Keywords"];
  const csvEscape = (val) => `"${String(val || "").replace(/"/g, '""')}"`;
  const lines = [
    headers.map(csvEscape).join(","),
    ...lastFilteredRows.map((v) => {
      const dupStr = (v.uploaderMatches || []).map((m) => `${m.channel_name} (${m.time_ist}) - ${m.title}`).join(" | ");
      return [v.markColor ? `DONE (${v.markColor.toUpperCase()})` : "Pending", dupStr, v.channel, v.usaDate, v.usaTime, v.upload_date, v.upload_time, v.topic, v.title, v.url, v.search_keywords].map(csvEscape).join(",");
    }),
  ];
  const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `yt_ranking_tracker_${selectedChannel === "all" ? "all" : selectedChannel}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

async function triggerScanNow() {
  const repo = els.ghRepo.value.trim() || DEFAULT_REPO;
  const token = els.ghToken.value.trim();
  if (!token) {
    els.settingsPanel.classList.remove("hidden");
    els.settingsMsg.textContent = "Scan Now चलाने के लिए पहले GitHub PAT भरें (या हर 3 घंटे में ऑटो-स्कैन अपने-आप चलेगा)।";
    return;
  }

  const extra = els.extraChannelsIn.value.trim();
  els.btnScanNow.disabled = true;
  els.scanBanner.classList.remove("hidden");
  els.scanBanner.innerHTML = "🚀 GitHub Actions पर सभी चैनलों का लाइव स्कैन शुरू हो रहा है (~45s)...";

  const dispatchedAt = Date.now();
  try {
    const res = await fetch(
      `https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOW_FILE}/dispatches`,
      {
        method: "POST",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          ref: "main",
          inputs: { extra_channels: extra },
        }),
      }
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    if (scanPollTimer) clearInterval(scanPollTimer);
    scanPollTimer = setInterval(async () => {
      const rRes = await fetch(
        `https://api.github.com/repos/${repo}/actions/workflows/${WORKFLOW_FILE}/runs?per_page=5&_=${Date.now()}`,
        { headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}` }, cache: "no-store" }
      );
      if (!rRes.ok) return;
      const rData = await rRes.json();
      const target = (rData.workflow_runs || []).find(
        (r) => new Date(r.created_at).getTime() >= dispatchedAt - 15000
      );
      if (!target) return;

      if (target.status !== "completed") {
        els.scanBanner.innerHTML = `🔄 GitHub Scan Run #${target.run_number} (${target.status}) चल रहा है... पूरा होते ही डैशबोर्ड ऑटो-रिफ्रेश होगा।`;
        return;
      }

      clearInterval(scanPollTimer);
      scanPollTimer = null;
      els.btnScanNow.disabled = false;
      els.scanBanner.innerHTML = `✅ Scan #${target.run_number} (${target.conclusion}) पूरा हुआ! नया डेटा लोड हो रहा है...`;
      await fetchDashboardData();
      setTimeout(() => els.scanBanner.classList.add("hidden"), 4500);
    }, 4000);
  } catch (err) {
    els.btnScanNow.disabled = false;
    els.scanBanner.innerHTML = `❌ Scan dispatch failed: ${esc(err.message)}`;
  }
}

function updateCountdown() {
  if (!dashData?.scanned_at_utc) return;
  const lastMs = new Date(dashData.scanned_at_utc).getTime();
  if (!lastMs) return;
  const nextMs = lastMs + 3 * 3600 * 1000;
  const diff = nextMs - Date.now();
  if (diff <= 0) {
    els.kpiCountdown.textContent = "Next 3h auto-scan due soon";
    return;
  }
  const hrs = Math.floor(diff / 3600000);
  const mins = Math.floor((diff % 3600000) / 60000);
  els.kpiCountdown.textContent = `Next auto-scan in ~${hrs}h ${mins}m`;
}

// Events
els.btnToggleSettings.addEventListener("click", () => els.settingsPanel.classList.toggle("hidden"));
els.btnSaveSettings.addEventListener("click", saveSettings);
els.btnPullSheet.addEventListener("click", fetchDashboardData);
els.btnScanNow.addEventListener("click", triggerScanNow);
els.btnToggleMatrix.addEventListener("click", () => els.dailyMatrixWrap.classList.toggle("hidden"));
els.btnExportCsv.addEventListener("click", exportFilteredCsv);
els.searchInput.addEventListener("input", renderVideosTable);
els.dateFilter.addEventListener("change", renderVideosTable);
els.topicFilter.addEventListener("change", renderVideosTable);
els.safetyFilter?.addEventListener("change", renderVideosTable);
els.markFilter?.addEventListener("change", renderVideosTable);
els.btnResetFilters.addEventListener("click", () => {
  selectedChannel = "all";
  els.searchInput.value = "";
  els.dateFilter.value = "all";
  els.topicFilter.value = "all";
  if (els.safetyFilter) els.safetyFilter.value = "all";
  if (els.markFilter) els.markFilter.value = "all";
  renderChannelCards(dashData?.channels || [], dashData?.today_date || "");
  renderVideosTable();
});

// Boot
loadVideoMarks();
loadSettings();
fetchDashboardData();
setInterval(updateCountdown, 30000);
setInterval(fetchDashboardData, 5 * 60 * 1000);
