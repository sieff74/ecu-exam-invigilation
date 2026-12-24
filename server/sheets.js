// Google Sheets link support: the admin pastes a Google Sheet link and the server downloads it as .xlsx
// (colours, dates and all tabs included) and runs the normal Excel import on it.
// The sheet must be shared as "Anyone with the link – Viewer" (or published to the web).

const NOT_SHARED = 'Google did not return the sheet. Open it in Google Sheets → Share → General access → "Anyone with the link" → Viewer, then try again.';

/** Turns any Google Sheets link into its .xlsx download link. Throws for anything that is not a Google Sheet. */
export function toExportUrl(link) {
  let u;
  try { u = new URL(String(link || '').trim()); } catch { throw new Error('This is not a valid link.'); }
  if (u.protocol !== 'https:' || u.hostname !== 'docs.google.com') throw new Error('Paste a Google Sheets link (https://docs.google.com/spreadsheets/...).');
  // Published to the web: /spreadsheets/d/e/<key>/pubhtml
  let m = u.pathname.match(/^\/spreadsheets\/d\/e\/([\w-]+)/);
  if (m) return `https://docs.google.com/spreadsheets/d/e/${m[1]}/pub?output=xlsx`;
  // Normal link: /spreadsheets/d/<id>/edit#gid=0, /view, /edit?usp=sharing …
  m = u.pathname.match(/^\/spreadsheets\/d\/([\w-]{20,})/);
  if (m) return `https://docs.google.com/spreadsheets/d/${m[1]}/export?format=xlsx`;
  throw new Error('Paste a Google Sheets link (https://docs.google.com/spreadsheets/d/…).');
}

/** Downloads the sheet. Returns a Buffer holding an .xlsx file. */
export async function fetchSheet(link) {
  const url = toExportUrl(link);
  let res;
  try {
    res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(30000) });
  } catch (e) {
    throw new Error(`Could not reach Google Sheets (${e.name === 'TimeoutError' ? 'timed out' : e.message}). Check this computer's internet connection.`);
  }
  if (res.status === 404) throw new Error('Google says this sheet does not exist. Check the link.');
  if (res.status === 401 || res.status === 403) throw new Error(NOT_SHARED);
  if (!res.ok) throw new Error(`Google Sheets answered with error ${res.status}. Try again in a minute.`);
  const buf = Buffer.from(await res.arrayBuffer());
  // An .xlsx file is a zip archive ("PK"); a login / permission page is HTML.
  if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) throw new Error(NOT_SHARED);
  return buf;
}

/**
 * Runs `runSync()` whenever the configured interval has passed. Checks once a minute;
 * `getMinutes()` returns the interval (0 = off) so a settings change applies without a restart.
 */
export function startAutoSync(getMinutes, runSync) {
  let last = 0;
  let running = false;
  const tick = async () => {
    const minutes = Number(getMinutes()) || 0;
    if (!minutes || running || Date.now() - last < minutes * 60000) return;
    running = true;
    last = Date.now();
    try { await runSync(); } catch (e) { console.error('Google Sheets auto-sync failed:', e.message); }
    finally { running = false; }
  };
  const timer = setInterval(tick, 20000); // checks every 20 s so a 1-minute interval really runs about every minute
  timer.unref?.();
  return timer;
}

// ───────── writing back to the sheet (Google Apps Script web app) ─────────
// Google only lets a website write into a sheet with the owner's permission. The simplest way that needs no
// Google Cloud keys: a tiny script inside the sheet (Extensions → Apps Script), deployed as a web app.
// The website sends {token, tab, nameCol, writes:[{row, col, value, name}]}; the script checks the token and that
// each row still holds that person's name (rows can move), then writes the cells.

export function appsScriptCode(token) {
  return `// ExamDesk – lets the website write duty marks (1) into this sheet.
// Paste into Extensions → Apps Script, then Deploy → New deployment → Web app
// (Execute as: Me, Who has access: Anyone) and paste the Web app URL into the website.
const TOKEN = '${token}';

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return out({ ok: false, error: 'bad request' }); }
  if (req.token !== TOKEN) return out({ ok: false, error: 'wrong token' });
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (req.action === 'ping') return out({ ok: true, tabs: ss.getSheets().map(function (s) { return s.getName(); }) });
  const sh = req.tab ? ss.getSheetByName(req.tab) : ss.getSheets()[0];
  if (!sh) return out({ ok: false, error: 'tab not found: ' + req.tab });
  const moved = [];
  let written = 0;
  (req.writes || []).forEach(function (w) {
    const here = String(sh.getRange(w.row, req.nameCol).getValue());
    if (norm(here).indexOf(norm(w.name)) === -1) { moved.push({ row: w.row, name: w.name, found: here }); return; }
    sh.getRange(w.row, w.col).setValue(w.value);
    written++;
  });
  return out({ ok: moved.length === 0, written: written, moved: moved });
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

function norm(s) {
  return String(s).replace(/\\([^)]*\\)/g, ' ').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
    .replace(/\\s+/g, ' ').trim().toLowerCase();
}
`;
}

export function checkScriptUrl(url) {
  let u;
  try { u = new URL(String(url || '').trim()); } catch { throw new Error('This is not a valid link.'); }
  if (u.protocol !== 'https:' || u.hostname !== 'script.google.com' || !/^\/macros\/s\/[\w-]+\/exec$/.test(u.pathname))
    throw new Error('Paste the Web app URL from Apps Script (https://script.google.com/macros/s/…/exec).');
  return u.toString();
}

/** Calls the sheet's Apps Script. Returns its JSON answer. */
export async function callSheetScript(url, payload) {
  let res;
  try {
    // Apps Script answers a POST with a redirect to the result; fetch follows it.
    res = await fetch(checkScriptUrl(url), { method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify(payload), redirect: 'follow', signal: AbortSignal.timeout(45000) });
  } catch (e) {
    throw new Error(`Could not reach the sheet's script (${e.name === 'TimeoutError' ? 'timed out' : e.message}).`);
  }
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch {
    throw new Error(res.status === 401 || res.status === 403 || /accounts\.google|signin/i.test(text)
      ? 'Google asked for a sign-in: deploy the script with "Who has access: Anyone".'
      : `The sheet's script did not answer correctly (status ${res.status}). Check the Web app URL and that the latest version is deployed.`);
  }
  if (data.error === 'wrong token') throw new Error('The script in the sheet has a different code – copy the code from the website again and redeploy.');
  return data;
}
