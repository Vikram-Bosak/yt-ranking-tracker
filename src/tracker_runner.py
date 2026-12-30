"""Main automated YouTube ranking channel tracker & daily Google Sheet sync runner."""

from __future__ import annotations

import argparse
import json
from collections import defaultdict
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

from sheets_sync import sync_to_google_sheets
from topic_keywords import check_policy_safety, classify_topic, generate_search_keywords
from youtube_scanner import entry_to_dict, fetch_channel_videos, resolve_channel


def load_json(path: Path, default: dict) -> dict:
    if path.exists():
        try:
            return json.loads(path.read_text(encoding="utf-8"))
        except Exception:
            return default
    return default


def build_daily_matrix(channels_payload: list[dict], handles_order: list[str]) -> list[list[str]]:
    """Build [Date, ch1_count, ch2_count, ..., Total] sorted newest date first."""
    date_counts: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    for ch in channels_payload:
        h = ch["handle"]
        for v in ch.get("all_tracked_videos", []):
            d = v.get("upload_date", "")
            if d:
                date_counts[d][h] += 1

    header = ["Upload Date", *handles_order, "Total Uploads"]
    rows = [header]
    for dt_str in sorted(date_counts.keys(), reverse=True)[:60]:
        counts = [date_counts[dt_str].get(h, 0) for h in handles_order]
        rows.append([dt_str, *[str(c) for c in counts], str(sum(counts))])
    return rows


def main() -> int:
    parser = argparse.ArgumentParser(description="Automated YouTube Ranking Channel Tracker")
    parser.add_argument("--config", default="channels.json")
    parser.add_argument("--state", default="data/state.json")
    parser.add_argument("--output", default="output/latest_report.json")
    parser.add_argument("--dashboard-out", default="docs/data/dashboard.json")
    parser.add_argument("--extra-channels", default="", help="Comma-separated extra @handles or URLs")
    parser.add_argument("--dry-run", action="store_true", help="Scan YouTube without posting to Google Sheets")
    args = parser.parse_args()

    cfg_path = Path(args.config)
    state_path = Path(args.state)
    out_path = Path(args.output)
    state_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.parent.mkdir(parents=True, exist_ok=True)

    cfg = load_json(cfg_path, {})
    tz_name = cfg.get("timezone", "Asia/Kolkata")
    min_subs = int(cfg.get("min_subscribers", 1_000_000))
    enforce_min = bool(cfg.get("enforce_min_subscribers", False))

    channel_refs: list[str] = list(cfg.get("channels", []))
    if args.extra_channels.strip():
        for part in args.extra_channels.split(","):
            clean = part.strip()
            if clean and clean not in channel_refs:
                channel_refs.append(clean)

    state = load_json(state_path, {"channels": {}})
    now_local = datetime.now(ZoneInfo(tz_name))
    now_usa = datetime.now(ZoneInfo("America/New_York"))
    today_date = now_local.strftime("%Y-%m-%d")
    usa_today_date = now_usa.strftime("%Y-%m-%d")
    scanned_at_ist = now_local.strftime("%Y-%m-%d %I:%M %p IST")
    scanned_at_usa = now_usa.strftime(f"%Y-%m-%d %I:%M %p {now_usa.tzname() or 'ET'}")

    channels_payload: list[dict] = []
    handles_order: list[str] = []

    for ref in channel_refs:
        print(f"Scanning channel: {ref} ...")
        info = resolve_channel(ref)
        if enforce_min and info.subscribers_count and info.subscribers_count < min_subs:
            print(f"  Skipping {info.handle} ({info.subscribers_text} < {min_subs:,})")
            continue

        ch_state = state["channels"].setdefault(info.channel_id, {"videos": {}})
        known_dates = {vid: v.get("published_utc", "") for vid, v in ch_state["videos"].items()}

        fresh_videos = fetch_channel_videos(
            info,
            tz_name=tz_name,
            known_video_dates=known_dates,
            topic_classifier=classify_topic,
            keyword_generator=generate_search_keywords,
        )

        new_count = 0
        for v in fresh_videos:
            if v.video_id not in ch_state["videos"]:
                new_count += 1
            ch_state["videos"][v.video_id] = entry_to_dict(v)

        # Ensure all historical entries in state also reflect updated short raw keywords & topics
        for vid, v_obj in ch_state["videos"].items():
            v_title = v_obj.get("title", "")
            if v_title:
                t = classify_topic(v_title)
                v_obj["topic"] = t
                v_obj["search_keywords"] = generate_search_keywords(v_title, t)
                is_safe, risk_reason = check_policy_safety(v_title, t)
                v_obj["policy_safe"] = is_safe
                v_obj["policy_flag"] = risk_reason

        ch_state["handle"] = info.handle
        ch_state["title"] = info.title
        ch_state["subscribers_text"] = info.subscribers_text
        ch_state["subscribers_count"] = info.subscribers_count
        ch_state["last_scanned"] = scanned_at_ist

        all_tracked = sorted(
            ch_state["videos"].values(),
            key=lambda x: x.get("published_utc", ""),
            reverse=True,
        )
        today_uploads = [v for v in all_tracked if v.get("upload_date") == today_date]

        handles_order.append(info.handle)
        channels_payload.append({
            "channel_id": info.channel_id,
            "handle": info.handle,
            "title": info.title,
            "subscribers_text": info.subscribers_text,
            "subscribers_count": info.subscribers_count,
            "new_this_run": new_count,
            "today_uploads_count": len(today_uploads),
            "total_tracked": len(all_tracked),
            "videos": [entry_to_dict(v) for v in fresh_videos],
            "all_tracked_videos": all_tracked,
        })
        print(
            f"  {info.handle} ({info.subscribers_text}) | "
            f"Fetched {len(fresh_videos)} recent | New: {new_count} | Today ({today_date}): {len(today_uploads)}"
        )

    daily_matrix_rows = build_daily_matrix(channels_payload, handles_order)
    payload = {
        "spreadsheet_id": cfg.get("spreadsheet_id", ""),
        "timezone": tz_name,
        "today_date": today_date,
        "scanned_at_ist": scanned_at_ist,
        "daily_matrix_rows": daily_matrix_rows,
        "channels": [
            {k: v for k, v in ch.items() if k != "all_tracked_videos"}
            for ch in channels_payload
        ],
    }

    state_path.write_text(json.dumps(state, indent=2, ensure_ascii=False), encoding="utf-8")
    out_path.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")

    if args.dashboard_out:
        dash_path = Path(args.dashboard_out)
        dash_path.parent.mkdir(parents=True, exist_ok=True)
        dashboard_payload = {
            "spreadsheet_id": cfg.get("spreadsheet_id", ""),
            "spreadsheet_url": f"https://docs.google.com/spreadsheets/d/{cfg.get('spreadsheet_id', '')}/edit",
            "timezone": tz_name,
            "today_date": today_date,
            "usa_today_date": usa_today_date,
            "scanned_at_ist": scanned_at_ist,
            "scanned_at_usa": scanned_at_usa,
            "scanned_at_utc": datetime.now(ZoneInfo("UTC")).isoformat(),
            "scan_interval_hours": 3,
            "daily_matrix_rows": daily_matrix_rows,
            "channels": [
                {
                    "channel_id": ch["channel_id"],
                    "handle": ch["handle"],
                    "title": ch["title"],
                    "subscribers_text": ch["subscribers_text"],
                    "subscribers_count": ch["subscribers_count"],
                    "today_uploads_count": ch["today_uploads_count"],
                    "total_tracked": ch["total_tracked"],
                    "videos": ch["all_tracked_videos"],
                }
                for ch in channels_payload
            ],
        }
        dash_path.write_text(json.dumps(dashboard_payload, indent=2, ensure_ascii=False), encoding="utf-8")

    if args.dry_run:
        print("Dry-run mode enabled: skipped Google Sheets push.")
        return 0

    sync_res = sync_to_google_sheets(payload)
    print("Sheets sync result:", json.dumps(sync_res, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
