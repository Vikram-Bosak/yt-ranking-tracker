"""Last 30 Days Viral Radar scanner (separate from the 7-channel tracker).

Inspired by mvanhorn/last30days-skill: collects recent (<= 30 days) high-engagement
viral video/clip candidates across YouTube (zero-config, reliable in GitHub Actions)
and optionally Reddit (gracefully skipped when blocked by runner IP), ranks them by
engagement velocity (views/day + recency + short-clip bonus), and writes a standalone
JSON file `docs/data/last30days.json`.
"""

from __future__ import annotations

import argparse
import html
import json
import math
import re
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

from topic_keywords import classify_topic, generate_search_keywords

YT_USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)
REDDIT_USER_AGENT = "python:yt-ranking-tracker-last30days:v1.0 (viral research dashboard)"

# YouTube search `sp=` token: Upload Date = This Month + Sort by View Count + Video
YT_SP_MONTH_VIEWS = "CAMSBggEEAEYAQ%3D%3D"
# YouTube search `sp=` token: Upload Date = This Month (relevance / rising)
YT_SP_MONTH_RELEVANT = "EgQIBRAB"

RANKING_TITLE_RE = re.compile(
    r"\b(ranking|rank|ranks|ranked|top\s+\d+|try not to laugh|compilation)\b",
    re.IGNORECASE,
)


def _fetch_text(url: str, user_agent: str = YT_USER_AGENT, timeout: int = 18) -> str:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": user_agent,
            "Accept-Language": "en-US,en;q=0.9",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="replace")


def parse_views(text: str) -> int:
    if not text:
        return 0
    s = text.lower().replace(",", "").replace("views", "").replace("view", "").strip()
    m = re.search(r"([\d.]+)\s*([kmb])?", s)
    if not m:
        return 0
    val = float(m.group(1))
    mult = {"k": 1_000, "m": 1_000_000, "b": 1_000_000_000}.get(m.group(2) or "", 1)
    return int(val * mult)


def parse_age_days(text: str) -> float | None:
    """Convert YouTube relative age ('3d ago', '2w ago', '5 hours ago', '1 mo ago') into days."""
    if not text:
        return None
    s = text.lower().strip()
    if "just now" in s or "moment" in s:
        return 0.05
    m = re.search(r"(\d+)\s*(min|minute|minutes|h|hr|hrs|hour|hours|d|day|days|w|wk|wks|week|weeks|mo|month|months|y|yr|year|years)\b", s)
    if not m:
        return None
    n = int(m.group(1))
    unit = m.group(2)
    if unit.startswith("min"):
        return max(0.05, n / 1440.0)
    if unit.startswith("h"):
        return max(0.05, n / 24.0)
    if unit.startswith("d"):
        return float(n)
    if unit.startswith("w"):
        return float(n * 7)
    if unit.startswith("mo"):
        return float(n * 30)
    if unit.startswith("y"):
        return float(n * 365)
    return None


def parse_duration_sec(text: str) -> int:
    if not text:
        return 0
    parts = [p.strip() for p in text.split(":") if p.strip().isdigit()]
    if not parts:
        return 0
    secs = 0
    for p in parts:
        secs = secs * 60 + int(p)
    return secs


def build_search_links(keyword: str, subreddit: str = "") -> dict[str, str]:
    q = urllib.parse.quote_plus(keyword.strip())
    if subreddit:
        reddit_url = f"https://www.reddit.com/r/{urllib.parse.quote(subreddit)}/top/?t=month"
    else:
        reddit_url = f"https://www.reddit.com/search/?q={q}&sort=top&t=month&type=link"
    return {
        "reddit_30d": reddit_url,
        "tiktok": f"https://www.tiktok.com/search/video?q={q}",
        "x_search": f"https://x.com/search?q={q}%20filter%3Avideos&f=top",
        "yt_shorts": f"https://www.youtube.com/results?search_query={q}+shorts&sp=CAMSBggEEAEYAQ%3D%3D",
    }


def extract_query_keyword(title: str, fallback_query: str) -> str:
    kws = generate_search_keywords(title, classify_topic(title))
    first = kws.split(",")[0].strip() if kws else ""
    return first or fallback_query


def compute_viral_score(views: int, age_days: float, duration_sec: int, comments: int = 0) -> tuple[int, float]:
    safe_days = max(age_days, 0.5)
    views_per_day = round(views / safe_days, 1)
    # Log-scaled velocity (0..78) + recency bonus (0..12) + short-clip bonus (0..10)
    vel_score = min(78.0, math.log10(max(views_per_day, 1.0)) * 14.5)
    recency_bonus = max(0.0, 12.0 * (1.0 - min(age_days, 30.0) / 30.0))
    if 0 < duration_sec <= 90:
        clip_bonus = 10.0
    elif 90 < duration_sec <= 240:
        clip_bonus = 6.0
    else:
        clip_bonus = 2.0
    if comments > 0:
        clip_bonus = min(14.0, clip_bonus + math.log10(comments + 1) * 2.0)
    total = int(round(min(100.0, vel_score + recency_bonus + clip_bonus)))
    return total, views_per_day


def _parse_yt_results(page_html: str, query: str, lookback_days: int) -> list[dict]:
    m = re.search(r"var ytInitialData\s*=\s*(\{.*?\});\s*</script>", page_html, re.DOTALL)
    if not m:
        return []
    data = json.loads(m.group(1))

    items: list[dict] = []
    seen_ids: set[str] = set()

    def walk(node: object) -> None:
        if isinstance(node, dict):
            vr = node.get("videoRenderer")
            if isinstance(vr, dict):
                vid = (vr.get("videoId") or "").strip()
                if vid and vid not in seen_ids:
                    title = "".join(r.get("text", "") for r in vr.get("title", {}).get("runs", [])).strip()
                    views_txt = (
                        vr.get("viewCountText", {}).get("simpleText")
                        or vr.get("shortViewCountText", {}).get("simpleText")
                        or ""
                    )
                    pub_txt = vr.get("publishedTimeText", {}).get("simpleText") or ""
                    dur_txt = vr.get("lengthText", {}).get("simpleText") or ""
                    channel = "".join(r.get("text", "") for r in vr.get("ownerText", {}).get("runs", [])).strip()
                    age_days = parse_age_days(pub_txt)
                    views = parse_views(views_txt)
                    dur_sec = parse_duration_sec(dur_txt)

                    if title and (age_days is None or age_days <= lookback_days + 0.5) and views >= 500:
                        seen_ids.add(vid)
                        eff_age = age_days if age_days is not None else 15.0
                        score, vpd = compute_viral_score(views, eff_age, dur_sec)
                        is_ranking = bool(RANKING_TITLE_RE.search(title))
                        clip_kind = (
                            "ranking_ref"
                            if is_ranking
                            else ("short_clip" if 0 < dur_sec <= 90 else ("mini_clip" if 0 < dur_sec <= 240 else "long_video"))
                        )
                        topic = classify_topic(title)
                        raw_kws = generate_search_keywords(title, topic)
                        seed_kw = extract_query_keyword(title, query)
                        items.append(
                            {
                                "id": f"yt:{vid}",
                                "video_id": vid,
                                "source": "youtube",
                                "source_label": "YouTube 30d",
                                "title": title,
                                "url": f"https://www.youtube.com/watch?v={vid}",
                                "thumbnail": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
                                "author": channel or "YouTube Creator",
                                "query": query,
                                "views": views,
                                "views_text": views_txt or f"{views:,} views",
                                "comments": 0,
                                "published_text": pub_txt or "Within 30d",
                                "age_days": round(eff_age, 2),
                                "duration_text": dur_txt or "",
                                "duration_sec": dur_sec,
                                "clip_kind": clip_kind,
                                "viral_score": score,
                                "views_per_day": vpd,
                                "topic": topic,
                                "search_keywords": raw_kws,
                                "cross_links": build_search_links(seed_kw),
                            }
                        )
            for key, val in node.items():
                if key != "videoRenderer" and isinstance(val, (dict, list)):
                    walk(val)
        elif isinstance(node, list):
            for el in node:
                walk(el)

    walk(data)
    items.sort(key=lambda x: (x["viral_score"], x["views_per_day"]), reverse=True)
    return items


def fetch_youtube_last30(query: str, lookback_days: int = 30, limit: int = 8) -> list[dict]:
    encoded = urllib.parse.quote_plus(query)
    items: list[dict] = []
    seen_ids: set[str] = set()
    for sp in (YT_SP_MONTH_VIEWS, YT_SP_MONTH_RELEVANT):
        url = f"https://www.youtube.com/results?search_query={encoded}&sp={sp}"
        page_html = _fetch_text(url, YT_USER_AGENT, timeout=20)
        for row in _parse_yt_results(page_html, query, lookback_days):
            if row["id"] not in seen_ids:
                seen_ids.add(row["id"])
                items.append(row)
        if len(items) >= max(3, limit // 2):
            break
    items.sort(key=lambda x: (x["viral_score"], x["views_per_day"]), reverse=True)
    return items[:limit]


def fetch_reddit_last30(subreddit: str, limit: int = 8) -> tuple[list[dict], str]:
    """Attempt Reddit top posts from past month. Returns (items, status)."""
    url = f"https://www.reddit.com/r/{urllib.parse.quote(subreddit)}/top.json?t=month&limit={limit}&raw_json=1"
    try:
        raw = _fetch_text(url, REDDIT_USER_AGENT, timeout=10)
        data = json.loads(raw)
    except Exception as exc:
        msg = str(exc)
        if "403" in msg or "429" in msg:
            return [], "blocked"
        return [], "error"

    now_ts = datetime.now(timezone.utc).timestamp()
    out: list[dict] = []
    for child in data.get("data", {}).get("children", []):
        p = child.get("data", {})
        if p.get("over_18") or p.get("stickied"):
            continue
        pid = p.get("id", "")
        title = html.unescape(str(p.get("title") or "")).strip()
        if not pid or not title:
            continue
        created_utc = float(p.get("created_utc") or now_ts)
        age_days = max(0.05, (now_ts - created_utc) / 86400.0)
        if age_days > 31:
            continue
        ups = int(p.get("ups") or p.get("score") or 0)
        comments = int(p.get("num_comments") or 0)
        if ups < 50:
            continue
        is_video = bool(p.get("is_video")) or "v.redd.it" in str(p.get("url") or "")
        # Normalize Reddit upvotes into approximate attention scale for unified score
        est_attention = ups * 12 + comments * 40
        score, apd = compute_viral_score(est_attention, age_days, 30 if is_video else 0, comments=comments)
        permalink = f"https://www.reddit.com{p.get('permalink', '')}"
        thumb = str(p.get("thumbnail") or "")
        if not thumb.startswith("http"):
            thumb = ""
        topic = classify_topic(title)
        raw_kws = generate_search_keywords(title, topic)
        seed_kw = extract_query_keyword(title, subreddit)
        out.append(
            {
                "id": f"rd:{pid}",
                "video_id": pid,
                "source": "reddit",
                "source_label": f"r/{subreddit}",
                "title": title,
                "url": permalink,
                "thumbnail": thumb,
                "author": f"r/{subreddit}",
                "query": subreddit,
                "views": ups,
                "views_text": f"{ups:,} upvotes",
                "comments": comments,
                "published_text": f"{int(max(1, round(age_days)))}d ago" if age_days >= 1 else "today",
                "age_days": round(age_days, 2),
                "duration_text": "Video" if is_video else "Post",
                "duration_sec": 30 if is_video else 0,
                "clip_kind": "reddit_video" if is_video else "reddit_post",
                "viral_score": score,
                "views_per_day": apd,
                "topic": topic,
                "search_keywords": raw_kws,
                "cross_links": build_search_links(seed_kw, subreddit=subreddit),
            }
        )
    return out, "ok"


def main() -> int:
    parser = argparse.ArgumentParser(description="Last 30 Days Viral Radar Scanner")
    parser.add_argument("--config", default="last30days_config.json")
    parser.add_argument("--output", default="docs/data/last30days.json")
    parser.add_argument("--no-reddit", action="store_true")
    args = parser.parse_args()

    cfg_path = Path(args.config)
    out_path = Path(args.output)
    cfg = json.loads(cfg_path.read_text(encoding="utf-8"))

    lookback_days = int(cfg.get("lookback_days", 30))
    max_per_q = int(cfg.get("max_results_per_query", 8))
    max_per_niche = int(cfg.get("max_items_per_niche", 16))
    include_reddit = bool(cfg.get("include_reddit", True)) and not args.no_reddit
    tz_name = cfg.get("timezone", "Asia/Kolkata")

    now_utc = datetime.now(timezone.utc)
    now_ist = now_utc.astimezone(ZoneInfo(tz_name))
    now_usa = now_utc.astimezone(ZoneInfo("America/New_York"))

    global_seen: set[str] = set()
    all_items: list[dict] = []
    niches_summary: list[dict] = []

    yt_ok = 0
    yt_fail = 0
    rd_status = "disabled"
    rd_count = 0
    rd_blocked = False

    for niche in cfg.get("niches", []):
        nid = niche["id"]
        nname = niche["name"]
        nemoji = niche.get("emoji", "🔥")
        queries = niche.get("queries", [])
        subreddits = niche.get("subreddits", [])
        print(f"[Last30Days] Scanning niche: {nname} ...")

        niche_items: list[dict] = []
        for q in queries:
            try:
                rows = fetch_youtube_last30(q, lookback_days=lookback_days, limit=max_per_q)
                yt_ok += 1
                for r in rows:
                    if r["id"] in global_seen:
                        continue
                    global_seen.add(r["id"])
                    r["niche_id"] = nid
                    r["niche_name"] = nname
                    r["niche_emoji"] = nemoji
                    niche_items.append(r)
                print(f"  YT '{q}' -> {len(rows)} items")
            except Exception as exc:
                yt_fail += 1
                print(f"  YT '{q}' FAILED: {exc}")

        if include_reddit and not rd_blocked:
            for sub in subreddits:
                rows, st = fetch_reddit_last30(sub, limit=6)
                if st == "blocked":
                    rd_blocked = True
                    rd_status = "blocked"
                    print(f"  Reddit blocked on this IP ({sub}) — switching to 1-click links.")
                    break
                if st == "ok":
                    rd_status = "live"
                    for r in rows:
                        if r["id"] in global_seen:
                            continue
                        global_seen.add(r["id"])
                        r["niche_id"] = nid
                        r["niche_name"] = nname
                        r["niche_emoji"] = nemoji
                        niche_items.append(r)
                        rd_count += 1
                    print(f"  Reddit r/{sub} -> {len(rows)} items")

        niche_items.sort(key=lambda x: (x["viral_score"], x["views_per_day"]), reverse=True)
        niche_items = niche_items[:max_per_niche]
        all_items.extend(niche_items)

        primary_sub = subreddits[0] if subreddits else ""
        primary_q = queries[0] if queries else nname
        niches_summary.append(
            {
                "id": nid,
                "name": nname,
                "emoji": nemoji,
                "queries": queries,
                "subreddits": subreddits,
                "item_count": len(niche_items),
                "top_score": niche_items[0]["viral_score"] if niche_items else 0,
                "top_title": niche_items[0]["title"] if niche_items else "",
                "quick_links": build_search_links(primary_q, subreddit=primary_sub),
            }
        )

    all_items.sort(key=lambda x: (x["viral_score"], x["views_per_day"]), reverse=True)
    yt_items = [x for x in all_items if x["source"] == "youtube"]
    raw_clips_cnt = sum(1 for x in all_items if x["clip_kind"] in {"short_clip", "mini_clip", "reddit_video"})
    ranking_ref_cnt = sum(1 for x in all_items if x["clip_kind"] == "ranking_ref")

    payload = {
        "version": 1,
        "engine": "last30days-viral-radar",
        "inspired_by": "https://github.com/mvanhorn/last30days-skill",
        "lookback_days": lookback_days,
        "scanned_at_utc": now_utc.isoformat(),
        "scanned_at_ist": now_ist.strftime("%Y-%m-%d %I:%M %p IST"),
        "scanned_at_usa": now_usa.strftime(f"%Y-%m-%d %I:%M %p {now_usa.tzname() or 'ET'}"),
        "sources": {
            "youtube_30d": {
                "status": "live" if yt_ok > 0 else "error",
                "queries_ok": yt_ok,
                "queries_failed": yt_fail,
                "items": len(yt_items),
            },
            "reddit_30d": {
                "status": rd_status,
                "items": rd_count,
                "note": (
                    "Live Reddit posts fetched"
                    if rd_status == "live"
                    else "Blocked on cloud IP — 1-click Reddit Top (30d) links ready"
                ),
            },
            "tiktok_x_links": {
                "status": "links_ready",
                "note": "No API key needed — 1-click viral search links included on every item",
            },
        },
        "stats": {
            "total_items": len(all_items),
            "raw_or_short_clips": raw_clips_cnt,
            "ranking_refs": ranking_ref_cnt,
            "niches_count": len(niches_summary),
            "top_views": max((x["views"] for x in yt_items), default=0),
        },
        "niches": niches_summary,
        "items": all_items,
    }

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"[Last30Days] Saved {len(all_items)} viral items -> {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
