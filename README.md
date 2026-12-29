# Intersect FieldVisit — Retail Outlet Visit Management System

A BDM-first web application built for the **Intersect Internship Challenge** to help Business Development Managers (BDMs) prepare for retail outlet visits, run structured conversations, record commercial outcomes, track follow-ups, and give management trustworthy operational visibility across Apple iPhone distribution in Tamil Nadu.

---

## 1. Business Problem

Across Tamil Nadu, the distributor works with **820 registered outlet rows** (including 23 suspected duplicate/branch groups) covered by **12 BDMs**.

Inspection of the supplied assignment CSVs revealed three concrete problems:
1. **Shrinking active outlet base:** Monthly active billing outlets (`Value > ₹0`) dropped from **457 in Feb 2026** to **279 in Jul 2026** (−38.9%), with **190 outlets stopping** between Feb and Jul. Total monthly value stayed resilient (₹35.27 Cr → ₹33.27 Cr) only because average order size per active outlet grew.
2. **Misallocated visit effort:** Out of **5,904 historical visit records** (May–Jul 2026), **never-billed outlets received more average visits (7.42/outlet)** than active billing outlets (6.97/outlet). **2,434 visits (41.2%)** went to outlets with zero billing in the 6-month history.
3. **Unreliable visit & master data:** Historical visits contain no GPS evidence, no checklist outcomes, 2,262 blank remarks, 811 missing durations, 478 very short logs (≤5 mins), and 286 cross-territory visits. Meanwhile, `outlets.csv` Status contradicts actual billing on hundreds of outlets (e.g., `OA0016` is marked `dormant` yet billed every single month).

---

## 2. Key Features Implemented

- **BDM Dashboard** — BDM/territory selector (local demo mode), active/inactive/declining KPIs, today's planned visits, in-progress draft reminder, follow-ups due, priority declining outlets, territory 6-month trend chart, and separate recent **App Visits** vs **Historical CSV Log**.
- **Outlet Directory (All 820 Rows)** — Instant search by code, name, owner or territory; filters for BDM, outlet type, billing activity (`Active`, `Stopped`, `Never Billed`), suspected duplicates, and declining-only; sorting by latest billing, 6-month total, sharpest MoM decline, last visit date, name, or ID.
- **Outlet Profile & Visit Prep** — Clear `CSV` (source) vs `APP` (entered in app) badges, 6-month billing bar chart & table distinguishing **missing months** from **explicit `₹0` rows**, MoM deltas, data-backed discussion points, CRM-vs-billing mismatch warning, duplicate/branch record alert, historical visit log, follow-ups, and a prominent **Start Visit** button.
- **6-Stage Visit Workflow (Core Feature, Mobile-Friendly)** —
  1. **Start & Verify:** Auto-records start timestamp; optional browser GPS capture with explicit permission + manual outlet confirmation (clearly labelled as *supporting evidence only*, never proof of an individual counter).
  2. **Outlet-Type Checklist (Max 5 items):** Loads the verified template for `General Trade`, `Mobile Specialist`, `Premium Reseller`, `Multi-Yard`, or `Fallback`.
  3. **Visit Notes:** Performance discussion, retailer challenges, support required, agreed next steps (all optional).
  4. **Commercial Outcomes:** Optional order placed/value, payment collected/amount, outstanding discussed (never pre-filled with fabricated balances), reason for not ordering.
  5. **Follow-up:** Create a linked follow-up with action, responsible person, due date, and priority.
  6. **Complete Visit:** Saves completion timestamp, shows full summary, and supports saving/resuming drafts at any time.
- **Visit History** — Tabbed/filtered view separating **App Visits** from **5,904 Imported Historical CSV Logs**, paginated, searchable, with click-to-inspect detail modal and one-click CSV export of newly recorded app visits (`/api/export/visits.csv`).
- **Follow-up Management** — Overdue, due today, upcoming, open, and completed tracking with one-click Mark Done / Reopen, manual creation, and deletion.
- **Management Dashboard** — Neutral, fact-based executive overview: registered/active/inactive counts, 6-month dual-axis billing vs active outlet trend, visit effort allocation bar, territory coverage table (no misleading visit-count productivity rankings), top declining outlets, data quality audit, and explicit limitations.
- **Configurable Checklists** — View and customize outlet-type checklists (strictly capped at 5 items per type).

---

## 3. Technology Stack

> **Why Python + Vanilla ES Modules instead of Node/React/Vite?**  
> During environment inspection on this Windows machine, **Node.js / npm was not installed**, while **Python 3.10** (with `sqlite3` and `http.server` in the standard library) was ready to run. Choosing Python 3 + zero-dependency HTML/CSS/ES Modules allowed the entire app to be **built, run, tested, and verified end-to-end with zero external installs, zero `node_modules`, and zero internet requirement** during a live demo.

- **Backend:** Python 3 standard library (`http.server.ThreadingHTTPServer`, `csv`, `json`, `sqlite3`, `re`, `datetime`)
- **Frontend:** Responsive HTML5, CSS3, ES Modules JavaScript, and custom zero-dependency inline SVG charts with hover tooltips
- **Source Data:** Read-only loading directly from `DATA/*.csv` (original files are never modified or deleted)
- **Persistence:** Local SQLite database (`local_data/app.db`, auto-created on first run) for newly recorded visits, drafts, follow-ups, planned visits, and checklist templates

---

## 4. Folder Structure

```text
INTERSECT_PROJECT/
├── DATA/                        # Original assignment CSVs (preserved read-only)
│   ├── bdms.csv                 # 12 BDMs across 12 Tamil Nadu territories
│   ├── outlets.csv              # 820 outlet rows
│   ├── billing-monthly.csv      # 2,142 rows (Feb–Jul 2026)
│   └── visit-log.csv            # 5,904 historical visit rows (May–Jul 2026)
├── static/
│   ├── index.html               # App shell (desktop sidebar + mobile bottom nav)
│   ├── styles.css               # Design system & responsive layouts
│   ├── app.js                   # Client router & all 8 views
│   ├── charts.js                # Zero-dependency SVG charts & tooltips
│   └── utils.js                 # INR formatting, badges, API helper, modals
├── tests/
│   └── test_app.py              # Automated unit & persistence tests
├── data_engine.py               # CSV normalization, analytics & SQLite store
├── server.py                    # Local HTTP server & REST API
├── start.bat                    # One-click Windows launcher
├── README.md                    # This file
├── AI-USAGE.md                  # Honest AI usage & caught mistakes log
├── DEMO-SCRIPT.md               # 5-minute demonstration script (uses OA0016)
└── .gitignore                   # Excludes local_data/, __pycache__, secrets
```

---

## 5. Quick Start on Windows (< 2 minutes)

### Prerequisite
- **Python 3.10+** installed (check in PowerShell with `python --version`).
  - No `pip install` or `npm install` is needed!

### Option A — Single Command
Open PowerShell or Command Prompt in `D:\INTERSECT\INTERSECT_PROJECT` and run:

```powershell
python server.py
```

Then open your browser to: **http://127.0.0.1:8000**

### Option B — One-Click Windows Launcher
Double-click `start.bat` inside `D:\INTERSECT\INTERSECT_PROJECT`.

To stop the server, press `Ctrl + C` in the terminal window.

---

## 6. How to Use the Application

1. **Select a BDM** from the top-right dropdown (default: **Sathya N — Coimbatore**).
2. Review KPIs, priority declining outlets, planned visits, and open follow-ups on the **Dashboard**.
3. Open **Outlet Directory** and search for an outlet (e.g., `OA0016` — *Universal Infotech*).
4. Click the outlet to inspect its **Outlet Profile**, 6-month billing chart, status mismatch flag, and visit prep brief.
5. Click **Start Visit** to launch the 6-stage mobile-friendly workflow. Toggle the checklist items, optionally capture GPS + manual outlet confirmation, record notes/outcomes, save a follow-up, and click **Complete Visit**.
6. Refresh the page (`F5`) — your completed visit and follow-ups remain persisted in `local_data/app.db`.
7. Open **Management View** to inspect macro trends, visit effort allocation, territory coverage, and the data quality audit.

---

## 7. Data Inspection Summary & Assumptions

| Dataset | Rows | Key Identifiers & Notes |
| --- | ---: | --- |
| `bdms.csv` | 12 | Unique `BDM Code` (`BDM001`–`BDM012`), 12 unique territories. 1 blank phone, 1 phone = `0`. |
| `outlets.csv` | 820 | Unique `Outlet Code` (`OA0001`–`OA0820`). 23 suspected duplicate/branch groups (46 rows, incl. `OA0801`–`OA0820`, `OA0798`–`OA0800`). 9 blank names, 108 missing lat/lng, 108 missing Credit Days, 77 blank Status, 89 missing/invalid phones. |
| `billing-monthly.csv` | 2,142 | 6 months (`2026-02` to `2026-07`). 0 duplicate `(Outlet Code, Month)` keys, 0 orphan outlets. 492 unique outlets ever billed; 328 never billed. 41 explicit `Units=0, Value=0` rows. |
| `visit-log.csv` | 5,904 | 3 months (`2026-05` to `2026-07`). 0 duplicate `Visit ID`s, 0 orphan BDMs/outlets. 231 blank Outlet Names (176 recovered from master), 14 blank check-ins, 811 missing durations, 534 blank purposes, 2,262 blank remarks, 478 visits ≤5 mins, 286 cross-territory visits, 219 same-day multi-check-in groups. |

### Monthly Billing Trend (Feb–Jul 2026)

| Month | Active Outlets (`Value > ₹0`) | Rows Present (`₹0` rows) | Units | Billing Value | MoM Value |
| --- | ---: | ---: | ---: | ---: | ---: |
| 2026-02 | 457 | 466 (9) | 4,171 | ₹35.27 Cr | — |
| 2026-03 | 413 | 421 (8) | 3,794 | ₹33.50 Cr | −5.0% |
| 2026-04 | 356 | 362 (6) | 4,155 | ₹35.86 Cr | +7.0% |
| 2026-05 | 314 | 322 (8) | 3,605 | ₹30.99 Cr | −13.6% |
| 2026-06 | 282 | 286 (4) | 3,540 | ₹31.15 Cr | +0.5% |
| 2026-07 | 279 | 285 (6) | 3,696 | ₹33.27 Cr | +6.8% |

### Explicit Definitions & Assumptions
- **Active billing outlet:** Has a row in `billing-monthly.csv` for the latest month (`2026-07`) with `Value > 0` (**279 outlets**).
- **Stopped outlet:** Had `Value > 0` in at least one month from Feb–Jun 2026, but not in Jul 2026 (**213 outlets**).
- **Never-billed outlet:** Zero rows in `billing-monthly.csv` across all 6 available months (**328 outlets**).
- **Inactive total:** Stopped + Never-billed = **541 outlets** (`279 + 213 + 328 = 820`).
- **BDM Assignment:** `outlets.csv` has no `BDM Code` column; outlets are linked to BDMs by normalizing messy `Town` spellings/aliases (e.g., `Madras`→`Chennai`, `CBE`→`Coimbatore`, `Mdu`→`Madurai`, `Tiruchirappalli`→`Trichy`, `Tiruppur`→`Tirupur`, `Tanjore`→`Thanjavur`, `Nellai`→`Tirunelveli`) and joining to `bdms.csv` `Territory` (confirmed by **5,618 / 5,904 = 95.2%** of historical visit records matching).
- **Missing vs Zero Billing:** A missing `(Outlet Code, Month)` row is displayed as `"No row"`, distinct from the 41 explicit `Units=0, Value=0` rows.

---

## 8. Deliberate Omissions & Why

1. **No Login / Password Authentication:** A BDM selector is used for local demo convenience so evaluators can instantly switch territories without creating accounts. Production would require role-based auth (SSO/JWT).
2. **No Automated GPS-Only "Verified Visit" Claim:** Multiple outlets can share a wall (and 20 pairs share exact coordinates in `outlets.csv`). GPS is captured only with explicit permission as *supporting evidence* paired with manual outlet confirmation.
3. **No Facial Recognition, Covert Tracking, or Photo Surveillance:** Invasive surveillance hurts BDM trust and adoption without solving core visit quality.
4. **No BDM Productivity Leaderboard/Score:** Raw visit counts in this dataset reward visiting never-billed outlets and cross-territory anomalies. Management receives neutral factual metrics instead.
5. **No Fabricated Outstanding Balances or SKUs:** The CSVs supply `Credit Days` only (no invoice balances or iPhone model names), so those figures are left optional for the BDM to record during an actual visit.

---

## 9. Known Limitations & Future Improvements

- **Single-machine storage:** `local_data/app.db` is a local SQLite database for demonstration, not a shared multi-user cloud database.
- **No offline-first PWA sync queue yet:** Future work can add Service Worker caching and background sync to PostgreSQL for spotty rural mobile coverage.
- **No automated duplicate merge workflow:** Suspected duplicate outlets (`23 groups`) are flagged for visibility rather than merged automatically; future versions should add an admin review/merge tool.
- **ERP / Tally Integration:** Connecting live invoice aging and SKU-level sell-in feeds would populate real outstanding receivables and model-mix insights.
- **Automated Reminders:** Connecting follow-ups to WhatsApp/email/push notifications for overdue commitments.

---

## 10. Running Automated Tests

```powershell
python tests/test_app.py
```

The test suite verifies CSV row counts, duplicate flagging, explicit zero-row vs missing-month handling, `OA0016` MoM math, search/filter/sort accuracy, checklist 5-item cap, SQLite persistence across reload, and management total consistency.

---

## 11. GitHub Initialization Commands

> Note: This project has **not** been pushed to GitHub automatically. Run these commands to initialize and push it to your own repository:

```powershell
git init
git add .
git status
git commit -m "Initial commit: Intersect FieldVisit Retail Outlet Visit Management System"
git branch -M main
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```

Before pushing, confirm whether the Intersect assignment permits including the supplied `DATA/*.csv` files in a public repository (if private data rules apply, add `DATA/` to `.gitignore` or use a private repo).
