# ExamDesk – Exam Scheduling & Invigilator Management

A complete React + Node.js application for scheduling university exams and distributing invigilators across examination halls.

## Requirements
- **Node.js 22.5 or newer** (uses the built-in `node:sqlite` database, so there is nothing native to compile)

## Run it

```bash
npm install
npm run build      # build the React app
npm start          # serves app + API on http://localhost:3001
```

For development with hot reload (React on :5173, API on :3001):

```bash
npm run dev
```

**Default admin login:** `admin` / `admin123`. Change it right away under *Change password*, or set `ADMIN_USERNAME` / `ADMIN_PASSWORD` before the first start.

Environment variables (optional): `PORT` (default 3001), `DATA_DIR` (default `./data`, where the SQLite database `exams.db` is kept), `JWT_SECRET` (otherwise generated once and stored in `DATA_DIR`), `TZ` (the server's time zone decides what "today" is for check-in).

## Quick start with sample data

```bash
npm run sample-data
```

This creates `sample-data/hall-map.xlsx` (30 halls), `invigilators.xlsx` (80 people, 10 per college) and `exam-schedule.xlsx` (4 days × 2 periods × 12 halls, starting today). Upload them on **Excel Import**, then go to **Exam Schedule → Auto-assign**.

## Excel formats
Headers are detected automatically (English or Arabic, any column order, header may be in the first 10 rows). Use `.xlsx` or `.csv`. Templates can be downloaded from the Import page. Re-uploading an updated file updates the data.

**1. Invigilators (TAs) and their days.** One row per person.
- `Name` / `الاسم` is the only required column.
- College comes from a `College` column (abbreviation or name), **or** from the **colour of the name cell**. On the first upload of a coloured file you choose the college for each colour once; the choice is remembered.
- Duty columns: one per day (header = the date: `20/12`, `20/12/2026`, `السبت 20/12`, `20 ديسمبر`, a real Excel date…) **or one per period**: a row of dates (merged over the day's periods) plus a row of times (`10:00-12:00`, `1:00-3:00`). Put `1` (or ✓) where the person is on duty; `X`, `0` or empty = not. A person listed in such a sheet with no `1` at all is not assigned. The college can also be a code in the name: `ريهام محمد (CS)`. A legend row such as `كلية حاسبات | اخضر | CS` names the colleges.

**2. Exam places & times.** Either one tab per day/period with the date in the tab name (`السبت 26/12 فتره اولي`, `الاثنين 2812`, `السبت 21` = 2/1 – the weekday in the name settles ambiguous dates and the year) holding hall | time | college code with no header row, or a single tab with a Date column. The first time, the site asks which college each code is (and can take the codes, sheet colours and names for its colleges). Otherwise: One row per hall per exam: `Date`, `Time` (`9-11`, `09:00 - 11:00`, `من 9 ص إلى 11 ص`) or `Start` + `End`, `Building`, `Hall`, optional `Floor`, `Capacity`, `College`, `Subject`. Halls that are missing from the hall map are created automatically (A101 → building A, floor 1). Rows with no college use the hall's college or a default you pick before importing.

**Hall map (optional).** `Building` (A/B/C), `Floor` (1–5), `Hall`, `Capacity`, optional `College`.

## Google Sheets (live link instead of uploading)
On **Excel Import → Google Sheets link**, paste the link of the invigilators sheet and/or the exam places & times sheet. They can be the same file, with a tab name for each.

The sheet must be shared as *Anyone with the link → Viewer* (or published to the web). The server downloads it as .xlsx, so colours and 1-marks are kept, and runs the normal import.

- **Sync now:** imports right away. The first time, it asks you to map any new colours to colleges.
- **Sync automatically:** every 15 / 30 / 60 / 180 minutes. Colours with no college chosen yet are reported in the sync status.
- **Master list option:** exams removed from the sheet, or whose time changed there, are removed or moved in the site too. This is skipped if any row can't be read.
- **Link for invigilators:** shown as a button in the invigilator portal.

The computer running the server needs internet access to reach docs.google.com.

## Two-way sync (duty marks)
With a Google Sheet linked, choose *Sync automatically → Every minute* so sheet edits reach the site within about a minute.

To make duty edits on the site go into the sheet:
1. On *Excel Import → Google Sheets → Two-way*, click *Set up*.
2. Paste the generated Apps Script (it contains a secret token) into the invigilators sheet: *Extensions → Apps Script*.
3. Deploy it as a Web app: *Execute as: Me*, *Who has access: Anyone*.
4. Paste the Web app URL into the site and click *Test*.

From then on, marking or unmarking a period writes `1` / empty into the matching cell. The script checks that the row still holds that person's name; if rows moved, the site re-reads the sheet and retries. If the sheet can't be written, the change is not saved on the site either. Exams, hall assignments, attendance and accounts are not written to the sheets.

## Duty days
The **Duty Days** page is a grid of invigilators × exam days, like the Excel sheet. Click a cell to mark or unmark a day. Each day shows how many people are marked against how many are needed at its busiest time. Each cell also shows the person's committees that day and their attendance (attended / absent / not checked in).

Auto-assign only uses people who are marked for that day. People with no marks at all can be assigned on any day.

## Accounts
- Every invigilator gets an account automatically (username + initial password, visible to the admin).
- **Self-registration** (on by default, Settings): on the sign-in page a TA clicks *First time? Create your account*, finds their name from the uploaded list, and chooses a username and password. The admin approves or rejects them on the Invigilators page. Until then they cannot sign in.
- The Invigilators page shows who has signed in, who is waiting for approval, and who never signed in.
- After 8 wrong passwords for one username, sign-in for that username is blocked for 15 minutes.

## Distribution rules (Auto-assign)
1. Every exam hall gets **2 invigilators**, chosen only from people marked for that day (see Duty days).
2. At least one must belong to the hall's designated college (the college set on the exam session). The second can be from any college.
3. Committees go to whoever has the **lowest workload**, so totals stay as equal as possible.
4. Nobody is ever assigned to two **overlapping periods** (this is checked by actual time overlap, not only identical slots).
5. **Fill empty slots** keeps existing assignments and attendance. **Regenerate everything** starts from scratch.

If a rule cannot be met (for example, not enough free invigilators from a college in a period), the slot is filled from another college or left empty. The result lists every case, and the hall card shows a warning.

Manual changes (assign, replace, remove) enforce the same rules. Overlaps are always blocked. Breaking the college rule needs an explicit "assign anyway".

## Roles
- **Admin:** dashboard, imports, halls, colleges (name, abbreviation, colour), exam schedule (add, edit or delete sessions, bulk-add many halls to one period), auto and manual assignment, attendance monitoring (Present / Absent / Not checked in), replacing absent invigilators, attendance history, workload statistics, Excel export of the schedule, workload and accounts.
- **Invigilator:** sees only their own schedule (date, time, hall, building, floor, college, co-invigilator), confirms their own attendance (by default only on the exam day; this is configurable in Settings), and can change their password.

A username and an initial password are generated for each invigilator. The admin can see the initial passwords (Invigilators page → *Show initial passwords*, or *Export accounts*) so they can be handed out. A password is hidden once the user changes it. The admin can reset any password.

## Project layout
```
server/        Express API, SQLite schema, distribution engine, Excel import/export
src/           React app (pages/, components/)
scripts/       sample-data generator
data/          SQLite database (created on first start)
```

## النشر على Vercel (صفحة البحث بس، من غير داتابيز)

على Vercel الموقع هو **صفحة البحث عن جدول المراقبات بس**. بيقرا الشيتين من Google Sheets على طول، وأي تعديل في الشيت بيظهر في خلال دقيقة تقريباً. مفيش داتابيز، ومفيش دخول إدارة ولا تأكيد حضور: التعديل بيتعمل من الشيت.

1. في Vercel: **Add New → Project → Import** للريبو ده. Vercel بتعرف الإعدادات لوحدها من `vercel.json`، ومحتاجش تغيّر حاجة.
2. اضغط **Deploy**.
3. لازم الشيتين يكونوا متشيّرين بـ **Anyone with the link – Viewer**.

**لو غيّرت لينكات الشيتات** (اختياري): من **Settings → Environment Variables** في Vercel، وبعدها اعمل Redeploy:
- `EXAMS_SHEET_URL`: لينك شيت المواعيد
- `TAS_SHEET_URL`: لينك شيت المعيدين

لو ما حطّيتهمش، بيتاخد اللينكين اللي في `server/ecu-defaults.js`.

النسخة الكاملة، بالإدارة والحضور والتعديل من الموقع، بتشتغل على جهازك بـ `npm start`.

## النشر على Render (مجاني، من غير ما يتقفل في نص الشهر)

نفس صفحة البحث، بتقرا الشيتين من Google Sheets على طول. الخطة المجانية فيها 750 ساعة في الشهر، وده بيكفي الشهر كله. لو محدش فتح الموقع 15 دقيقة بينام، وأول واحد يفتحه بعدها بيستنى حوالي دقيقة.

1. ادخل [render.com](https://render.com) بحساب GitHub.
2. **New → Blueprint**، واختار الريبو ده. Render بيقرا الإعدادات من `render.yaml` لوحده.
3. دوس **Apply / Deploy**، واستنى لحد ما يكتب **Live**. اللينك بيبقى زي `ecu-exam-invigilation.onrender.com`.

لو عايز تغيّر لينكات الشيتات: من صفحة الخدمة على Render ← **Environment**، وضيف `EXAMS_SHEET_URL` و `TAS_SHEET_URL`.

## النشر على GitHub Pages (مجاني، من غير سيرفر، ومش بيتقفل)

GitHub بيقرا الشيتين لوحده كل 10 دقايق تقريباً (ملف `.github/workflows/pages.yml`)، ويعمل منهم `data.json`، وبعدين بينشر صفحة البحث. اللينك: `https://sieff74.github.io/ecu-exam-invigilation/`

مرة واحدة بس:
1. الريبو ← **Settings** ← **General** ← تحت خالص **Change repository visibility** ← **Public**.
2. **Settings** ← **Pages** ← **Source: GitHub Actions**.
3. **Actions** ← **Publish schedule lookup** ← **Run workflow**.

لو Google ما ردّش في مرة، الموقع بيفضل على آخر نسخة سليمة لحد المرة الجاية.
