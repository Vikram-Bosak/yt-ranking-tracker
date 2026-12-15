# YouTube Top Ranking Channels — Automated Google Sheet Tracker

Automatically scans top YouTube ranking channels every 30 minutes via GitHub Actions, detects newly uploaded Shorts/videos with exact upload **Date & Time (IST)**, classifies **Topic**, generates **Search Keywords**, and syncs a **separate tab per channel** plus a **`Daily Tracker`** sheet inside Google Sheets.

## Setup (1-Minute Apps Script Bridge)
1. Open your Google Sheet → **Extensions → Apps Script**.
2. Paste the contents of [`apps_script/Code.gs`](apps_script/Code.gs) and save.
3. Click **Deploy → New deployment → Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**
4. Copy the Web App URL and add it as GitHub Secret `APPS_SCRIPT_WEBHOOK_URL` in this repository.
5. Add channel handles/URLs inside [`channels.json`](channels.json).
