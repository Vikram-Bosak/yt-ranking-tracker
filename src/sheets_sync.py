"""Sync tracked YouTube channel uploads to Google Sheets (Apps Script Webhook or Service Account)."""

from __future__ import annotations

import json
import os
import re
from typing import Any

import requests


def _sanitize_tab_name(name: str) -> str:
    cleaned = re.sub(r"[\\/?*\[\]:]+", "", name).strip()
    return (cleaned or "Channel")[:95]


def sync_via_apps_script(webhook_url: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Post tracking payload to the Google Apps Script Web App attached to the Sheet."""
    resp = requests.post(
        webhook_url.strip(),
        json=payload,
        headers={"Content-Type": "application/json"},
        allow_redirects=True,
        timeout=60,
    )
    resp.raise_for_status()
    try:
        return resp.json()
    except Exception:
        return {"ok": True, "raw": resp.text[:400]}


def sync_via_service_account(sa_json_str: str, payload: dict[str, Any]) -> dict[str, Any]:
    """Fallback sync using Google Sheets API v4 directly with a Service Account JSON."""
    from google.oauth2.service_account import Credentials
    from googleapiclient.discovery import build

    info = json.loads(sa_json_str)
    creds = Credentials.from_service_account_info(
        info, scopes=["https://www.googleapis.com/auth/spreadsheets"]
    )
    service = build("sheets", "v4", credentials=creds, cache_discovery=False)
    spreadsheets = service.spreadsheets()
    spreadsheet_id = payload["spreadsheet_id"]

    meta = spreadsheets.get(spreadsheetId=spreadsheet_id).execute()
    existing_tabs = {
        s["properties"]["title"]: s["properties"]["sheetId"]
        for s in meta.get("sheets", [])
    }

    summary_rows = [
        ["Channel", "Subscribers", "Total Videos", "Uploaded Today", "Latest Video", "Latest Upload Date", "Latest Upload Time"],
    ]

    for ch in payload.get("channels", []):
        tab_name = _sanitize_tab_name(ch["handle"] or ch["title"])
        if tab_name not in existing_tabs:
            add_res = spreadsheets.batchUpdate(
                spreadsheetId=spreadsheet_id,
                body={"requests": [{"addSheet": {"properties": {"title": tab_name}}}]},
            ).execute()
            existing_tabs[tab_name] = add_res["replies"][0]["addSheet"]["properties"]["sheetId"]

        # Read existing links to preserve historical rows & deduplicate
        existing_vals = (
            spreadsheets.values()
            .get(spreadsheetId=spreadsheet_id, range=f"'{tab_name}'!A4:G5000")
            .execute()
            .get("values", [])
        )
        existing_by_link: dict[str, list[str]] = {}
        for row in existing_vals:
            if len(row) >= 3 and row[2].strip():
                existing_by_link[row[2].strip()] = row

        merged_rows: list[list[str]] = []
        seen_links: set[str] = set()
        for v in ch.get("videos", []):
            link = v["url"].strip()
            seen_links.add(link)
            merged_rows.append([
                v["topic"],
                v["title"],
                link,
                v["search_keywords"],
                v["upload_date"],
                v["upload_time"],
                "TODAY" if v["upload_date"] == payload["today_date"] else v["upload_date"],
            ])
        for link, old_row in existing_by_link.items():
            if link not in seen_links:
                padded = (old_row + ["", "", "", "", "", "", ""])[:7]
                merged_rows.append(padded)

        today_count = sum(1 for r in merged_rows if len(r) >= 5 and r[4] == payload["today_date"])
        header_rows = [
            [f"{ch['handle']} — Video History & Search Keywords", "", f"Subscribers: {ch['subscribers_text']}", "", f"Last Scan: {payload['scanned_at_ist']}", "", ""],
            ["Total Videos", str(len(merged_rows)), "Uploaded Today", str(today_count), "", "", ""],
            ["Topic", "Video Title", "Video Link", "Search Keywords", "Upload Date", "Upload Time (IST)", "Day Status"],
        ]

        spreadsheets.values().clear(
            spreadsheetId=spreadsheet_id, range=f"'{tab_name}'!A1:G5000"
        ).execute()
        spreadsheets.values().update(
            spreadsheetId=spreadsheet_id,
            range=f"'{tab_name}'!A1",
            valueInputOption="USER_ENTERED",
            body={"values": header_rows + merged_rows},
        ).execute()

        latest = (ch.get("videos") or [{}])[0]
        summary_rows.append([
            ch["handle"],
            ch["subscribers_text"],
            str(len(merged_rows)),
            str(today_count),
            latest.get("title", ""),
            latest.get("upload_date", ""),
            latest.get("upload_time", ""),
        ])

    # Update Daily Tracker summary tab
    summary_tab = "Daily Tracker"
    if summary_tab not in existing_tabs:
        spreadsheets.batchUpdate(
            spreadsheetId=spreadsheet_id,
            body={"requests": [{"addSheet": {"properties": {"title": summary_tab, "index": 0}}}]},
        ).execute()

    daily_matrix = payload.get("daily_matrix_rows", [])
    full_summary = [
        [f"YouTube Ranking Channels — Daily Upload Tracker (Updated: {payload['scanned_at_ist']})"],
        [""],
        *summary_rows,
        [""],
        ["Date-wise Upload Count (Videos per Channel per Date)"],
        *daily_matrix,
    ]
    spreadsheets.values().clear(
        spreadsheetId=spreadsheet_id, range=f"'{summary_tab}'!A1:Z500"
    ).execute()
    spreadsheets.values().update(
        spreadsheetId=spreadsheet_id,
        range=f"'{summary_tab}'!A1",
        valueInputOption="USER_ENTERED",
        body={"values": full_summary},
    ).execute()
    return {"ok": True, "mode": "service_account", "channels_synced": len(payload.get("channels", []))}


def sync_to_google_sheets(payload: dict[str, Any]) -> dict[str, Any]:
    webhook = os.getenv("APPS_SCRIPT_WEBHOOK_URL", "").strip()
    sa_json = os.getenv("GOOGLE_SERVICE_ACCOUNT_JSON", "").strip()

    if webhook:
        return sync_via_apps_script(webhook, payload)
    if sa_json:
        return sync_via_service_account(sa_json, payload)
    return {"ok": False, "skipped": True, "reason": "No APPS_SCRIPT_WEBHOOK_URL or GOOGLE_SERVICE_ACCOUNT_JSON configured."}
