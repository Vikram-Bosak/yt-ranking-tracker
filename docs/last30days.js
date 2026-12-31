/* Separate JS controller for the Last 30 Days Viral Radar tab.
 * Never touches Channel Tracker state (`ytrt_video_marks` / `dashboard.json`).
 */
(function () {
  const SAVED_KEY = "l30d_saved_items";
  const els = {
    tabTracker: document.getElementById("tabTracker"),
    tabRadar: document.getElementById("tabRadar"),
    viewTracker: document.getElementById("viewTracker"),
    viewRadar: document.getElementById("viewRadar"),

    sourceYt: document.getElementById("l30dSourceYt"),
    sourceRd: document.getElementById("l30dSourceRd"),
    btnRefresh: document.getElementById("l30dBtnRefresh"),
    btnExport: document.getElementById("l30dBtnExport"),

    kpiTotal: document.getElementById("l30dKpiTotal"),
    kpiClips: document.getElementById("l30dKpiClips"),
    kpiRefs: document.getElementById("l30dKpiRefs"),
    kpiTopViews: document.getElementById("l30dKpiTopViews"),
    kpiScan: document.getElementById("l30dKpiScan"),
    kpiSaved: document.getElementById("l30dKpiSaved"),

    nicheCards: document.getElementById("l30dNicheCards"),
    activeNiche: document.getElementById("l30dActiveNiche"),
    count: document.getElementById("l30dCount"),
    search: document.getElementById("l30dSearch"),
    typeFilter: document.getElementById("l30dTypeFilter"),
    sourceFilter: document.getElementById("l30dSourceFilter"),
    savedFilter: document.getElementById("l30dSavedFilter"),
    sort: document.getElementById("l30dSort"),
    btnReset: document.getElementById("l30dBtnReset"),
    grid: document.getElementById("l30dGrid"),
  };

  if (!els.tabTracker || !els.tabRadar || !els.viewRadar) return;

  let radarData = null;
  let selectedNiche = "all";
  let lastFiltered = [];
  let savedMap = loadSaved();

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function toast(msg) {
    const t = document.getElementById("toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.remove("hidden");
    setTimeout(() => t.classList.add("hidden"), 1800);
  }

  function compactNum(n) {
    const num = Number(n || 0);
    if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
    if (num >= 1_000) return `${(num / 1_000).toFixed(num >= 100_000 ? 0 : 1)}K`;
    return String(Math.round(num));
  }

  function kindLabel(kind) {
    return (
      {
        short_clip: "SHORT ≤90s",
        mini_clip: "MINI ≤4m",
        ranking_ref: "RANKING REF",
        reddit_video: "REDDIT VIDEO",
        reddit_post: "REDDIT POST",
        long_video: "VIDEO",
      }[kind] || "CLIP"
    );
  }

  function loadSaved() {
    try {
      const obj = JSON.parse(localStorage.getItem(SAVED_KEY) || "{}");
      return obj && typeof obj === "object" ? obj : {};
    } catch {
      return {};
    }
  }

  function persistSaved() {
    localStorage.setItem(SAVED_KEY, JSON.stringify(savedMap));
  }

  function switchView(view) {
    const showRadar = view === "radar";
    els.tabTracker.classList.toggle("active", !showRadar);
    els.tabRadar.classList.toggle("active", showRadar);
    els.tabTracker.setAttribute("aria-selected", String(!showRadar));
    els.tabRadar.setAttribute("aria-selected", String(showRadar));
    els.viewTracker.classList.toggle("hidden", showRadar);
    els.viewRadar.classList.toggle("hidden", !showRadar);

    if (showRadar && !radarData) {
      fetchRadar();
    }
    if (location.hash !== (showRadar ? "#radar" : "#tracker")) {
      history.replaceState(null, "", showRadar ? "#radar" : "#tracker");
    }
  }

  async function fetchRadar() {
    try {
      const res = await fetch(`data/last30days.json?_=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      radarData = await res.json();
      renderAll();
    } catch (err) {
      els.grid.innerHTML = `<div class="hint" style="padding:18px;">⚠️ Last 30 Days डेटा लोड नहीं हो पाया (${esc(err.message)})। GitHub Actions रन होने के बाद यहाँ डेटा दिखेगा।</div>`;
    }
  }

  function renderSourcePills() {
    const yt = radarData?.sources?.youtube_30d || {};
    const rd = radarData?.sources?.reddit_30d || {};

    els.sourceYt.textContent = yt.status === "live" ? `YouTube 30d: Live (${yt.items || 0})` : "YouTube 30d: Pending";
    els.sourceYt.className = `l30d-source-pill ${yt.status === "live" ? "ok" : "warn"}`;

    if (rd.status === "live") {
      els.sourceRd.textContent = `Reddit 30d: Live (${rd.items || 0})`;
      els.sourceRd.className = "l30d-source-pill ok";
    } else {
      els.sourceRd.textContent = "Reddit 30d: 1-Click Links Ready";
      els.sourceRd.className = "l30d-source-pill warn";
      els.sourceRd.title = rd.note || "Reddit blocks cloud runner IPs; use 1-click links on cards";
    }
  }

  function renderKpis() {
    const st = radarData?.stats || {};
    const items = radarData?.items || [];
    const savedCnt = items.filter((it) => Boolean(savedMap[it.id])).length;
    els.kpiTotal.textContent = st.total_items ?? items.length;
    els.kpiClips.textContent = st.raw_or_short_clips ?? 0;
    els.kpiRefs.textContent = st.ranking_refs ?? 0;
    els.kpiTopViews.textContent = compactNum(st.top_views || 0);
    els.kpiScan.textContent = radarData?.scanned_at_ist || "-";
    els.kpiSaved.textContent = `★ ${savedCnt} saved for later`;
  }

  function renderNiches() {
    const niches = radarData?.niches || [];
    const total = (radarData?.items || []).length;
    const cards = [
      `<div class="l30d-niche-card ${selectedNiche === "all" ? "active" : ""}" data-niche="all">
        <div class="l30d-niche-top">
          <span class="l30d-niche-name">🌐 All Niches (${niches.length})</span>
          <span class="l30d-niche-cnt">${total} items</span>
        </div>
        <div class="ch-meta">पिछले 30 दिन के सभी टॉप वायरल क्लिप्स</div>
        <div class="l30d-quick-row">
          <a class="l30d-qlink" href="https://www.reddit.com/r/funny/top/?t=month" target="_blank" rel="noopener">Reddit r/funny ↗</a>
          <a class="l30d-qlink" href="https://www.tiktok.com/search/video?q=funny+moments" target="_blank" rel="noopener">TikTok ↗</a>
        </div>
      </div>`,
    ];

    for (const n of niches) {
      const ql = n.quick_links || {};
      cards.push(`
        <div class="l30d-niche-card ${selectedNiche === n.id ? "active" : ""}" data-niche="${esc(n.id)}">
          <div class="l30d-niche-top">
            <span class="l30d-niche-name">${esc(n.emoji || "🔥")} ${esc(n.name)}</span>
            <span class="l30d-niche-cnt">${n.item_count || 0}</span>
          </div>
          <div class="ch-meta">Top Score: <strong style="color:#d8b4fe;">${n.top_score || 0}/100</strong></div>
          <div class="ch-latest" title="${esc(n.top_title || "")}">${n.top_title ? `▶ ${esc(n.top_title)}` : "No finds yet"}</div>
          <div class="l30d-quick-row">
            ${ql.reddit_30d ? `<a class="l30d-qlink" href="${esc(ql.reddit_30d)}" target="_blank" rel="noopener">Reddit 30d ↗</a>` : ""}
            ${ql.tiktok ? `<a class="l30d-qlink" href="${esc(ql.tiktok)}" target="_blank" rel="noopener">TikTok ↗</a>` : ""}
            ${ql.x_search ? `<a class="l30d-qlink" href="${esc(ql.x_search)}" target="_blank" rel="noopener">X ↗</a>` : ""}
          </div>
        </div>
      `);
    }

    els.nicheCards.innerHTML = cards.join("");
    els.nicheCards.querySelectorAll(".l30d-niche-card").forEach((card) => {
      card.addEventListener("click", (e) => {
        if (e.target.closest("a")) return;
        selectedNiche = card.dataset.niche;
        renderNiches();
        renderGrid();
      });
    });
  }

  function renderGrid() {
    const items = radarData?.items || [];
    const q = els.search.value.trim().toLowerCase();
    const typeVal = els.typeFilter.value;
    const srcVal = els.sourceFilter.value;
    const savedVal = els.savedFilter.value;
    const sortVal = els.sort.value;

    const nicheObj = (radarData?.niches || []).find((n) => n.id === selectedNiche);
    els.activeNiche.textContent = selectedNiche === "all" ? "All Niches" : `${nicheObj?.emoji || ""} ${nicheObj?.name || selectedNiche}`;

    const filtered = items.filter((it) => {
      if (selectedNiche !== "all" && it.niche_id !== selectedNiche) return false;
      if (typeVal !== "all" && it.clip_kind !== typeVal) return false;
      if (srcVal !== "all" && it.source !== srcVal) return false;
      const isSaved = Boolean(savedMap[it.id]);
      if (savedVal === "saved" && !isSaved) return false;
      if (savedVal === "unsaved" && isSaved) return false;
      if (q) {
        const hay = `${it.title} ${it.author} ${it.niche_name} ${it.topic} ${it.search_keywords} ${it.query}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (sortVal === "velocity") return (b.views_per_day || 0) - (a.views_per_day || 0);
      if (sortVal === "views") return (b.views || 0) - (a.views || 0);
      if (sortVal === "newest") return (a.age_days || 99) - (b.age_days || 99);
      return (b.viral_score || 0) - (a.viral_score || 0) || (b.views_per_day || 0) - (a.views_per_day || 0);
    });

    lastFiltered = filtered;
    els.count.textContent = `${filtered.length} viral items shown`;

    if (!filtered.length) {
      els.grid.innerHTML = `<div class="hint" style="padding:18px;grid-column:1/-1;text-align:center;">इस फ़िल्टर के लिए कोई वायरल आइटम नहीं मिला।</div>`;
      return;
    }

    els.grid.innerHTML = filtered
      .map((it) => {
        const isSaved = Boolean(savedMap[it.id]);
        const cl = it.cross_links || {};
        const dupMatches = typeof window.ytrtFindUploadedMatches === "function" ? window.ytrtFindUploadedMatches(it) : [];
        const hasDup = dupMatches.length > 0;
        const dupWarnText = hasDup
          ? `⚠️ पहले बन चुका है: ${dupMatches.map((m) => `${m.channel_name} (${m.time_ist})`).join(" | ")}`
          : "";
        const dupBoxHtml = hasDup
          ? `<div class="dup-alert-box" style="margin:6px 0;"><div class="dup-alert-head">⚠️ पहले अपलोड हो चुका है</div>${dupMatches
              .slice(0, 2)
              .map((m) => `<div class="dup-match-item"><span class="dup-ch-pill">${esc(m.channel_name)}</span><span class="dup-time">🕒 ${esc(m.time_ist || "-")}</span></div>`)
              .join("")}</div>`
          : "";
        const thumbHtml = it.thumbnail
          ? `<img class="l30d-thumb" src="${esc(it.thumbnail)}" alt="" loading="lazy" />`
          : `<div class="l30d-thumb-placeholder">${esc(it.niche_emoji || "🔥")}</div>`;
        return `
          <article class="l30d-item ${isSaved ? "saved" : ""}">
            <a href="${esc(it.url)}" target="_blank" rel="noopener" class="l30d-thumb-wrap">
              ${thumbHtml}
              <span class="l30d-score-badge">🔥 ${it.viral_score}/100</span>
              <span class="l30d-kind-badge ${esc(it.clip_kind)}">${esc(kindLabel(it.clip_kind))}</span>
              ${it.duration_text ? `<span class="l30d-dur-badge">${esc(it.duration_text)}</span>` : ""}
            </a>
            <div class="l30d-body">
              <div class="l30d-meta-top">
                <span class="l30d-niche-pill">${esc(it.niche_emoji || "")} ${esc(it.niche_name || it.topic)}</span>
                <span>${esc(it.author)}</span>
              </div>
              <div class="l30d-title" title="${esc(it.title)}">${esc(it.title)}</div>
              <div class="l30d-stats-row">
                <span class="l30d-stat-views">👁 ${esc(compactNum(it.views))}${it.source === "reddit" ? " up" : ""}</span>
                <span class="l30d-stat-vpd">⚡ ${esc(compactNum(it.views_per_day))}/day</span>
                <span class="l30d-stat-age">${esc(it.published_text)}</span>
              </div>
              ${dupBoxHtml}
              <div class="l30d-kw-row">
                <span title="${esc(it.search_keywords)}">🎯 ${esc(it.search_keywords)}</span>
                <button type="button" class="mini-btn l30d-copy-kw ${hasDup ? "dup-warn" : ""}" data-kw="${esc(it.search_keywords)}" data-dup-warn="${esc(dupWarnText)}">${hasDup ? "⚠️ Copy" : "Copy"}</button>
              </div>
              <div class="l30d-actions">
                <a class="mini-btn" href="${esc(it.url)}" target="_blank" rel="noopener">▶ Watch ↗</a>
                ${cl.reddit_30d ? `<a class="mini-btn" href="${esc(cl.reddit_30d)}" target="_blank" rel="noopener">Reddit ↗</a>` : ""}
                ${cl.tiktok ? `<a class="mini-btn" href="${esc(cl.tiktok)}" target="_blank" rel="noopener">TikTok ↗</a>` : ""}
                ${cl.x_search ? `<a class="mini-btn" href="${esc(cl.x_search)}" target="_blank" rel="noopener">X ↗</a>` : ""}
                <button type="button" class="mini-btn l30d-btn-save ${isSaved ? "active" : ""}" data-save-id="${esc(it.id)}">${isSaved ? "★ Saved" : "☆ Save"}</button>
              </div>
            </div>
          </article>
        `;
      })
      .join("");

    els.grid.querySelectorAll(".l30d-copy-kw").forEach((btn) => {
      btn.addEventListener("click", () => {
        const warn = btn.dataset.dupWarn;
        navigator.clipboard.writeText(btn.dataset.kw).then(() => toast(warn ? `✓ Copied! ${warn}` : "✓ Radar Keywords Copied!")).catch(() => {});
      });
    });

    els.grid.querySelectorAll("[data-save-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.saveId;
        if (savedMap[id]) {
          delete savedMap[id];
          toast("Removed from saved");
        } else {
          savedMap[id] = true;
          toast("★ Saved in Last 30 Days Radar");
        }
        persistSaved();
        renderKpis();
        renderGrid();
      });
    });
  }

  function exportCsv() {
    if (!lastFiltered.length) return;
    const headers = ["Saved", "Viral Score", "Source", "Niche", "Type", "Views", "Views/Day", "Age", "Duration", "Author", "Title", "URL", "Raw Keywords"];
    const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [
      headers.map(q).join(","),
      ...lastFiltered.map((it) =>
        [
          savedMap[it.id] ? "SAVED" : "",
          it.viral_score,
          it.source_label,
          it.niche_name,
          it.clip_kind,
          it.views,
          it.views_per_day,
          it.published_text,
          it.duration_text,
          it.author,
          it.title,
          it.url,
          it.search_keywords,
        ]
          .map(q)
          .join(",")
      ),
    ];
    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `last30days_viral_radar_${selectedNiche}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function renderAll() {
    if (!radarData) return;
    renderSourcePills();
    renderKpis();
    renderNiches();
    renderGrid();
  }

  // Events
  els.tabTracker.addEventListener("click", () => switchView("tracker"));
  els.tabRadar.addEventListener("click", () => switchView("radar"));
  els.btnRefresh.addEventListener("click", fetchRadar);
  els.btnExport.addEventListener("click", exportCsv);
  els.search.addEventListener("input", renderGrid);
  els.typeFilter.addEventListener("change", renderGrid);
  els.sourceFilter.addEventListener("change", renderGrid);
  els.savedFilter.addEventListener("change", renderGrid);
  els.sort.addEventListener("change", renderGrid);
  els.btnReset.addEventListener("click", () => {
    selectedNiche = "all";
    els.search.value = "";
    els.typeFilter.value = "all";
    els.sourceFilter.value = "all";
    els.savedFilter.value = "all";
    els.sort.value = "score";
    renderNiches();
    renderGrid();
  });

  // Preload radar silently so switching tabs feels instant
  fetchRadar();
  if (location.hash === "#radar") {
    switchView("radar");
  }
})();
