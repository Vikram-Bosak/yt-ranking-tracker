/**
 * Google Apps Script Bridge for Automated YouTube Ranking Channel Tracker
 * Paste this into Extensions -> Apps Script inside your Google Sheet,
 * then Deploy -> New deployment -> Web app (Execute as: Me, Who has access: Anyone).
 */
function sanitizeTabName(name) {
  var cleaned = String(name || "Channel").replace(/[\\/?*\[\]:]+/g, "").trim();
  return (cleaned || "Channel").slice(0, 95);
}

function styleHeader(sheet, colCount) {
  sheet.getRange(1, 1, 1, colCount)
    .setFontWeight("bold")
    .setFontSize(12)
    .setBackground("#111827")
    .setFontColor("#FFFFFF");
  sheet.getRange(2, 1, 1, colCount)
    .setFontWeight("bold")
    .setBackground("#1F2937")
    .setFontColor("#FBBF24");
  sheet.getRange(3, 1, 1, colCount)
    .setFontWeight("bold")
    .setBackground("#FF9F0A")
    .setFontColor("#111111");
  sheet.setFrozenRows(3);
}

function upsertChannelSheet(ss, ch, todayDate, scannedAtIst) {
  var tabName = sanitizeTabName(ch.handle || ch.title);
  var sheet = ss.getSheetByName(tabName);
  if (!sheet) {
    sheet = ss.insertSheet(tabName);
  }

  var existingRows = [];
  var lastRow = sheet.getLastRow();
  if (lastRow >= 4) {
    var raw = sheet.getRange(4, 1, lastRow - 3, 7).getValues();
    for (var i = 0; i < raw.length; i++) {
      if (String(raw[i][2] || "").trim()) {
        existingRows.push(raw[i]);
      }
    }
  }

  var byLink = {};
  var merged = [];
  var fresh = ch.videos || [];

  for (var j = 0; j < fresh.length; j++) {
    var v = fresh[j];
    var link = String(v.url || "").trim();
    if (!link || byLink[link]) continue;
    byLink[link] = true;
    var dayStatus = v.upload_date === todayDate ? "TODAY (" + v.upload_date + ")" : v.upload_date;
    merged.push([
      v.topic || "",
      v.title || "",
      link,
      v.search_keywords || "",
      v.upload_date || "",
      v.upload_time || "",
      dayStatus
    ]);
  }

  for (var k = 0; k < existingRows.length; k++) {
    var oldRow = existingRows[k];
    var oldLink = String(oldRow[2] || "").trim();
    if (oldLink && !byLink[oldLink]) {
      byLink[oldLink] = true;
      var oldDate = String(oldRow[4] || "");
      merged.push([
        oldRow[0] || "",
        oldRow[1] || "",
        oldLink,
        oldRow[3] || "",
        oldDate,
        oldRow[5] || "",
        oldDate === todayDate ? "TODAY (" + oldDate + ")" : (oldRow[6] || oldDate)
      ]);
    }
  }

  var todayCount = 0;
  for (var m = 0; m < merged.length; m++) {
    if (String(merged[m][4]) === todayDate) todayCount++;
  }

  sheet.clearContents();
  sheet.getRange(1, 1, 1, 7).setValues([[
    ch.handle + " — Video History & Search Keywords",
    "",
    "Subscribers: " + (ch.subscribers_text || "N/A"),
    "",
    "Last Scan: " + scannedAtIst,
    "",
    ""
  ]]);
  sheet.getRange(2, 1, 1, 7).setValues([[
    "Total Videos",
    merged.length,
    "Uploaded Today (" + todayDate + ")",
    todayCount,
    "",
    "",
    ""
  ]]);
  sheet.getRange(3, 1, 1, 7).setValues([[
    "Topic",
    "Video Title",
    "Video Link",
    "Search Keywords",
    "Upload Date",
    "Upload Time (IST)",
    "Day Status"
  ]]);

  if (merged.length > 0) {
    sheet.getRange(4, 1, merged.length, 7).setValues(merged);
  }
  styleHeader(sheet, 7);
  sheet.autoResizeColumns(1, 7);

  return {
    handle: ch.handle,
    subscribers: ch.subscribers_text || "N/A",
    total: merged.length,
    todayCount: todayCount,
    latestTitle: merged.length > 0 ? merged[0][1] : "",
    latestDate: merged.length > 0 ? merged[0][4] : "",
    latestTime: merged.length > 0 ? merged[0][5] : ""
  };
}

function updateDailyTracker(ss, summaryList, dailyMatrix, scannedAtIst) {
  var tabName = "Daily Tracker";
  var sheet = ss.getSheetByName(tabName);
  if (!sheet) {
    sheet = ss.insertSheet(tabName, 0);
  }
  sheet.clearContents();

  var rows = [];
  rows.push(["YouTube Top Ranking Channels — Daily Tracker", "Last Scan: " + scannedAtIst, "", "", "", "", ""]);
  rows.push(["Channel", "Subscribers", "Total Videos", "Uploaded Today", "Latest Video Title", "Latest Date", "Latest Time (IST)"]);

  for (var i = 0; i < summaryList.length; i++) {
    var s = summaryList[i];
    rows.push([s.handle, s.subscribers, s.total, s.todayCount, s.latestTitle, s.latestDate, s.latestTime]);
  }

  sheet.getRange(1, 1, rows.length, 7).setValues(rows);
  sheet.getRange(1, 1, 1, 7).setFontWeight("bold").setFontSize(12).setBackground("#111827").setFontColor("#FFFFFF");
  sheet.getRange(2, 1, 1, 7).setFontWeight("bold").setBackground("#FF9F0A").setFontColor("#111111");

  if (dailyMatrix && dailyMatrix.length > 0) {
    var startRow = rows.length + 2;
    var cols = dailyMatrix[0].length;
    sheet.getRange(startRow, 1).setValue("Date-wise Upload Count (Per Channel Per Date)").setFontWeight("bold");
    sheet.getRange(startRow + 1, 1, dailyMatrix.length, cols).setValues(dailyMatrix);
    sheet.getRange(startRow + 1, 1, 1, cols).setFontWeight("bold").setBackground("#1F2937").setFontColor("#FFFFFF");
  }
  sheet.autoResizeColumns(1, 7);
}

function doPost(e) {
  var data = JSON.parse(e.postData.contents);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var todayDate = data.today_date || "";
  var scannedAt = data.scanned_at_ist || "";
  var channels = data.channels || [];

  var summaryList = [];
  for (var i = 0; i < channels.length; i++) {
    summaryList.push(upsertChannelSheet(ss, channels[i], todayDate, scannedAt));
  }
  updateDailyTracker(ss, summaryList, data.daily_matrix_rows || [], scannedAt);

  return ContentService
    .createTextOutput(JSON.stringify({ ok: true, synced_channels: summaryList.length, scanned_at: scannedAt }))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheets = ss.getSheets();
  var result = {
    ok: true,
    spreadsheet_id: ss.getId(),
    spreadsheet_url: ss.getUrl(),
    channels: []
  };

  for (var i = 0; i < sheets.length; i++) {
    var sh = sheets[i];
    var name = sh.getName();
    if (name.indexOf("@") !== 0) continue;
    var lastRow = sh.getLastRow();
    var videos = [];
    if (lastRow >= 4) {
      var rows = sh.getRange(4, 1, lastRow - 3, 7).getValues();
      for (var r = 0; r < rows.length; r++) {
        if (!rows[r][2]) continue;
        videos.push({
          topic: String(rows[r][0] || ""),
          title: String(rows[r][1] || ""),
          url: String(rows[r][2] || ""),
          search_keywords: String(rows[r][3] || ""),
          upload_date: String(rows[r][4] || ""),
          upload_time: String(rows[r][5] || ""),
          day_status: String(rows[r][6] || "")
        });
      }
    }
    var r1 = sh.getRange(1, 1, 1, 5).getValues()[0];
    result.channels.push({
      handle: name,
      subscribers_text: String(r1[2] || "").replace("Subscribers: ", ""),
      total_tracked: videos.length,
      videos: videos
    });
  }

  return ContentService
    .createTextOutput(JSON.stringify(result))
    .setMimeType(ContentService.MimeType.JSON);
}
