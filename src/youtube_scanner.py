"""YouTube channel resolver + latest uploads scanner with exact IST timestamps."""

from __future__ import annotations

import json
import re
import time
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from dataclasses import asdict, dataclass
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36"
)


@dataclass(frozen=True)
class ChannelInfo:
    input_ref: str
    channel_id: str
    handle: str
    title: str
    subscribers_text: str
    subscribers_count: int


@dataclass(frozen=True)
class VideoEntry:
    video_id: str
    title: str
    url: str
    published_utc: str
    upload_date: str
    upload_time: str
    usa_date: str
    usa_time: str
    topic: str
    search_keywords: str


def _fetch_text(url: str, timeout: int = 20, retries: int = 3) -> str:
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept-Language": "en-US,en;q=0.9",
        },
    )
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read().decode("utf-8", errors="replace")
        except urllib.error.HTTPError as exc:
            last_err = exc
            if exc.code in (429, 500, 502, 503, 504) and attempt < retries - 1:
                time.sleep(2 * (attempt + 1))
                continue
            raise
        except Exception as exc:
            last_err = exc
            if attempt < retries - 1:
                time.sleep(2 * (attempt + 1))
                continue
            raise
    if last_err:
        raise last_err
    return ""


def parse_subscriber_number(text: str) -> int:
    """Convert '3.14M subscribers', '3.14 million subscribers', or '850K subscribers' into an integer."""
    if not text:
        return 0
    m = re.search(r"([\d.,]+)\s*(BILLION|MILLION|THOUSAND|[KMB])?", text.upper())
    if not m:
        return 0
    num = float(m.group(1).replace(",", ""))
    unit = m.group(2) or ""
    mult = {
        "K": 1_000,
        "THOUSAND": 1_000,
        "M": 1_000_000,
        "MILLION": 1_000_000,
        "B": 1_000_000_000,
        "BILLION": 1_000_000_000,
    }.get(unit, 1)
    return int(num * mult)


def normalize_channel_url(ref: str) -> str:
    raw = ref.strip().rstrip("/")
    if raw.startswith("http://") or raw.startswith("https://"):
        raw = re.sub(r"/(?:shorts|videos|streams|playlists|community|featured|about)$", "", raw, flags=re.IGNORECASE)
        return raw.rstrip("/")
    if raw.startswith("UC") and len(raw) >= 22:
        return f"https://www.youtube.com/channel/{raw}"
    handle = raw if raw.startswith("@") else f"@{raw}"
    return f"https://www.youtube.com/{handle}"


def resolve_channel(ref: str) -> ChannelInfo:
    """Resolve a YouTube @handle, URL, or UC... ID into ChannelInfo."""
    url = normalize_channel_url(ref)
    html = _fetch_text(url)

    cid_match = (
        re.search(r'"externalId"\s*:\s*"(UC[A-Za-z0-9_-]{20,})"', html)
        or re.search(r'channel_id=(UC[A-Za-z0-9_-]{20,})', html)
        or re.search(r'https://www\.youtube\.com/channel/(UC[A-Za-z0-9_-]{20,})', html)
    )
    if not cid_match:
        raise RuntimeError(f"Could not resolve YouTube channel ID for: {ref}")
    channel_id = cid_match.group(1)

    title_match = re.search(r'<meta property="og:title" content="([^"]+)"', html)
    title = title_match.group(1).strip() if title_match else ref.strip()

    url_handle = re.search(r'youtube\.com/(@[A-Za-z0-9_.-]+)', url)
    vanity_handle = re.search(r'"vanityChannelUrl"\s*:\s*"https?://(?:www\.)?youtube\.com/(@[A-Za-z0-9_.-]+)"', html)
    canonical_handle = re.search(r'<link rel="canonical" href="https://www\.youtube\.com/(@[A-Za-z0-9_.-]+)"', html)
    if ref.strip().startswith("@"):
        handle = ref.strip()
    elif url_handle:
        handle = url_handle.group(1)
    elif vanity_handle:
        handle = vanity_handle.group(1)
    elif canonical_handle:
        handle = canonical_handle.group(1)
    else:
        handle = title

    subs_match = re.search(
        r'([\d.,]+\s*(?:billion|million|thousand|[KMB])?\s+subscribers)',
        html,
        re.IGNORECASE,
    )
    subs_text = subs_match.group(1).strip() if subs_match else "Unknown"
    subs_num = parse_subscriber_number(subs_text)

    return ChannelInfo(
        input_ref=ref.strip(),
        channel_id=channel_id,
        handle=handle,
        title=title,
        subscribers_text=subs_text,
        subscribers_count=subs_num,
    )


def _format_local_dt(iso_ts: str, tz_name: str) -> tuple[str, str]:
    dt_utc = datetime.fromisoformat(iso_ts.replace("Z", "+00:00"))
    dt_local = dt_utc.astimezone(ZoneInfo(tz_name))
    tz_abbr = "IST" if tz_name == "Asia/Kolkata" else (dt_local.tzname() or "ET")
    return dt_local.strftime("%Y-%m-%d"), dt_local.strftime(f"%I:%M %p {tz_abbr}")


def _format_ist_and_usa(iso_ts: str, tz_name: str) -> tuple[str, str, str, str]:
    up_date, up_time = _format_local_dt(iso_ts, tz_name)
    usa_date, usa_time = _format_local_dt(iso_ts, "America/New_York")
    return up_date, up_time, usa_date, usa_time


def _fetch_watch_publish_iso(video_id: str) -> str | None:
    """Fallback exact upload timestamp lookup from watch page metadata."""
    try:
        html = _fetch_text(f"https://www.youtube.com/watch?v={video_id}", timeout=15)
        m = re.search(r'"publishDate"\s*:\s*"([^"]+)"', html) or re.search(
            r'itemprop="uploadDate"\s+content="([^"]+)"', html
        )
        if m:
            val = m.group(1).strip()
            if len(val) == 10:
                return f"{val}T00:00:00+00:00"
            return val
    except Exception:
        return None
    return None


def _extract_shorts_tab_ids(channel_id: str, limit: int = 20) -> list[tuple[str, str]]:
    """Fetch recent (video_id, title) from /shorts tab to catch high-frequency uploaders."""
    try:
        html = _fetch_text(f"https://www.youtube.com/channel/{channel_id}/shorts")
        m = re.search(r"var ytInitialData\s*=\s*(\{.*?\});\s*</script>", html, re.DOTALL)
        if not m:
            return []
        data = json.loads(m.group(1))
    except Exception:
        return []

    found: list[tuple[str, str]] = []
    seen: set[str] = set()

    def walk(node: object) -> None:
        if len(found) >= limit:
            return
        if isinstance(node, list):
            for item in node:
                walk(item)
            return
        if not isinstance(node, dict):
            return
        sm = node.get("shortsLockupViewModel")
        if isinstance(sm, dict):
            vid = (
                sm.get("onTap", {})
                .get("innertubeCommand", {})
                .get("reelWatchEndpoint", {})
                .get("videoId")
            )
            title = (
                sm.get("overlayMetadata", {}).get("primaryText", {}).get("content")
                or sm.get("accessibilityText")
                or ""
            )
            if vid and vid not in seen:
                seen.add(vid)
                found.append((vid, str(title).strip()))
        for val in node.values():
            if isinstance(val, (dict, list)):
                walk(val)

    walk(data)
    return found


def fetch_channel_videos(
    channel: ChannelInfo,
    tz_name: str = "Asia/Kolkata",
    known_video_dates: dict[str, str] | None = None,
    topic_classifier=None,
    keyword_generator=None,
) -> list[VideoEntry]:
    """Fetch latest channel uploads from YouTube RSS + /shorts fallback."""
    rss_url = f"https://www.youtube.com/feeds/videos.xml?channel_id={channel.channel_id}"
    xml_text = _fetch_text(rss_url)
    root = ET.fromstring(xml_text)
    ns = {
        "a": "http://www.w3.org/2005/Atom",
        "yt": "http://www.youtube.com/xml/schemas/2015",
    }

    videos_by_id: dict[str, VideoEntry] = {}
    for entry in root.findall("a:entry", ns):
        vid_el = entry.find("yt:videoId", ns)
        title_el = entry.find("a:title", ns)
        pub_el = entry.find("a:published", ns)
        if vid_el is None or title_el is None or pub_el is None:
            continue
        vid = (vid_el.text or "").strip()
        title = (title_el.text or "").strip()
        pub_iso = (pub_el.text or "").strip()
        if not vid or not pub_iso:
            continue

        up_date, up_time, usa_date, usa_time = _format_ist_and_usa(pub_iso, tz_name)
        topic = topic_classifier(title) if topic_classifier else "Viral Moments"
        kw = keyword_generator(title, topic) if keyword_generator else title
        videos_by_id[vid] = VideoEntry(
            video_id=vid,
            title=title,
            url=f"https://www.youtube.com/watch?v={vid}",
            published_utc=pub_iso,
            upload_date=up_date,
            upload_time=up_time,
            usa_date=usa_date,
            usa_time=usa_time,
            topic=topic,
            search_keywords=kw,
        )

    # Supplement with /shorts tab if any recent Short wasn't in the 15-item RSS feed
    known = known_video_dates or {}
    for vid, s_title in _extract_shorts_tab_ids(channel.channel_id, limit=20):
        if vid in videos_by_id:
            continue
        pub_iso = known.get(vid) or _fetch_watch_publish_iso(vid)
        if not pub_iso:
            continue
        title = s_title or f"Short {vid}"
        up_date, up_time, usa_date, usa_time = _format_ist_and_usa(pub_iso, tz_name)
        topic = topic_classifier(title) if topic_classifier else "Viral Moments"
        kw = keyword_generator(title, topic) if keyword_generator else title
        videos_by_id[vid] = VideoEntry(
            video_id=vid,
            title=title,
            url=f"https://www.youtube.com/watch?v={vid}",
            published_utc=pub_iso,
            upload_date=up_date,
            upload_time=up_time,
            usa_date=usa_date,
            usa_time=usa_time,
            topic=topic,
            search_keywords=kw,
        )

    ordered = sorted(videos_by_id.values(), key=lambda v: v.published_utc, reverse=True)
    return ordered


def entry_to_dict(entry: VideoEntry) -> dict:
    return asdict(entry)
