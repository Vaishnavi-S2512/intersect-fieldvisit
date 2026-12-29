# AI Usage Log

This document honestly records how AI assistance was used to build the **Intersect FieldVisit — Retail Outlet Visit Management System**, including specific mistakes caught during development and how they were fixed.

---

## 1. AI Tool Used

- **Antigravity (Gemini)** — AI coding agent used inside the local project workspace for:
  - Inspecting and profiling all four CSV datasets with Python scripts.
  - Designing the data normalization rules, REST API, SQLite schema, and responsive UI layout.
  - Generating the backend (`data_engine.py`, `server.py`), frontend (`static/index.html`, `styles.css`, `app.js`, `charts.js`, `utils.js`), unit test suite (`tests/test_app.py`), Windows launcher (`start.bat`), and documentation.
  - Executing automated tests, HTTP smoke checks, and browser QA verification against the live running server.

---

## 2. Tasks Assisted by AI

| Area | What AI Helped With | Verification Performed |
| --- | --- | --- |
| **Data Profiling** | Wrote Python inspection scripts to detect schemas, missing values, mixed date formats, town aliases, CRM status mismatches, 23 suspected duplicate groups, 41 zero-value billing rows, and 286 cross-territory visits. | Cross-checked raw CSV lines directly and verified totals in `tests/test_app.py`. |
| **Backend & Analytics** | Authored `data_engine.py` and `server.py` using Python standard library (`http.server` + `sqlite3`) after confirming Node.js was not installed on this Windows machine. | Passed all 7 unit tests in `tests/test_app.py` and HTTP `POST`/`PUT`/`DELETE` smoke checks. |
| **Frontend UI/UX** | Designed and implemented the Navy/Blue responsive SPA shell, 8 views, 6-stage visit stepper, and zero-dependency inline SVG charts. | Verified live HTTP serving (`200 OK`, proper MIME types) and browser QA testing. |
| **Documentation** | Drafted `README.md`, `AI-USAGE.md`, `DEMO-SCRIPT.md`, and `.gitignore`. | Verified every referenced number matches the actual CSV inspection outputs. |

---

## 3. Specific AI Mistakes Discovered & Fixed

### Mistake 1: `defaultdict(dict)` Mutation Falsely Reported Zero Visits to Never-Billed Outlets
- **What happened:** In the exploratory Python script (`analyze_deep.py`), `bill_by_outlet` was defined as `defaultdict(dict)`. Later in the script, a candidate-selection loop ran `bill_by_outlet.get(oc, {})` — wait: actually, earlier lines checked `m.get(...)` via `bill_by_outlet[oc]` or indexing (`bill_by_outlet[oc]`) for every outlet in `outlets.csv`. That silently inserted empty `{}` entries for all **328 never-billed outlets**. As a result, a downstream check (`oc not in bill_by_outlet`) falsely printed:
  ```text
  Visits to never-billed outlets: 0 (0.0%)
  ```
- **How it was detected:** The output directly contradicted the earlier count of `328 outlets with zero billing rows ever` and the business context that BDMs frequently visit non-billing outlets.
- **How it was fixed:** Re-ran an explicit read-only verification using a plain `set` comprehension (`ever = {r['Outlet Code'].strip().upper() for r in bills}`), which revealed the true critical business insight:
  - Active (`2026-07 > ₹0`): **1,946 visits** (6.97 avg/outlet)
  - Stopped (previously billed, not in Jul): **1,524 visits** (7.15 avg/outlet)
  - Never billed (0 rows in 6m): **2,434 visits (41.2%, 7.42 avg/outlet)**
- **Prevention in production code:** In `data_engine.py`, `self.billing_by_outlet` is always read with `.get(oc, {})` inside analytics and `outlet_obj["activity_status"]` is computed explicitly from positive-value billing months rather than dict key presence.

### Mistake 2: PowerShell Inline Quote Escaping Broke `python -c` Smoke Tests
- **What happened:** Inline `python -c` one-liners containing nested double quotes and f-string dictionary lookups (`s["value"]`) failed with `SyntaxError: f-string expression part cannot include a backslash` on Windows PowerShell 5.1.
- **How it was detected:** Immediate non-zero exit code during verification.
- **How it was fixed:** Replaced fragile inline shell one-liners with clean standalone Python scripts (`verify_details.py`, `smoke_http.py`), making all checks readable and repeatable.

---

## 4. Human / Evaluator Review Reminder

Because AI generated the initial implementation rapidly, evaluators and the author should review:
- Normalization aliases in `TOWN_ALIASES` (`data_engine.py`) against any future territories.
- Checklist wording in `DEFAULT_CHECKLISTS` (`data_engine.py`) with real field BDMs.
- Whether `DATA/*.csv` files are permitted to remain in a public GitHub repository.
