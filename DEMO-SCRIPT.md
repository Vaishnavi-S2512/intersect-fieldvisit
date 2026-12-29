# 5-Minute Demonstration Video Script

**Application:** Intersect FieldVisit — Retail Outlet Visit Management System  
**Demo Outlet (Real CSV Row):** **`OA0016` — Universal Infotech** (Coimbatore, General Trade, Owner: Suresh Babu, Assigned BDM: **Sathya N / `BDM008`**)  
**Target Length:** ~5 minutes

---

## Preparation Before Recording
1. Start the app with `python server.py` (or double-click `start.bat`).
2. Open **http://127.0.0.1:8000** in Chrome/Edge at ~1280×800 resolution.
3. Ensure the BDM selector in the top-right shows **Sathya N (Coimbatore)**.
4. Have `DATA/outlets.csv` open briefly (or ready in a second tab) if you want to show the raw row for `OA0016`.

---

## Timeline & Narration

### 0:00 – 0:45 | 1. The Business Problem & Overview
- **On screen:** Start on **BDM Dashboard** (`#/dashboard`), then briefly open **Management View** (`#/management`).
- **Say:**
  > "This is Intersect FieldVisit, built for an Apple iPhone distributor covering Tamil Nadu with 12 BDMs and 820 outlet rows in `outlets.csv`. While inspecting the real assignment CSVs, we found two urgent problems: first, active billing outlets fell from **457 in February 2026 to 279 in July 2026**—a 39% drop—even though total billing stayed near ₹33 crore. Second, **over 41% of all 5,904 historical visits went to outlets that never billed a single rupee in 6 months**—averaging 7.42 visits per never-billed outlet versus 6.97 for active ones. This app helps BDMs run structured, value-driven visits and gives management trustworthy visibility from the same workflow."

### 0:45 – 1:30 | 2. Actual Outlet Row from CSV Data (`OA0016`)
- **On screen:** Click **Outlet Directory** (`#/outlets`), confirm it shows **820 rows** (none silently discarded), type `OA0016` into search, and click **Universal Infotech**.
- **Say:**
  > "Here is a real outlet straight from `outlets.csv`: **OA0016 — Universal Infotech**, a General Trade counter in Coimbatore owned by Suresh Babu, with 30-day credit terms. Notice two real data issues surfaced right on the profile: first, there is no `BDM Code` column in `outlets.csv`, so BDM Sathya N (`BDM008`) is transparently inferred from normalized Town-to-Territory matching. Second, look at this red badge: **`Status ≠ Billing`**—the source CSV marks `OA0016` as **`dormant`**, yet actual billing proves it purchased **every single month**."

### 1:30 – 2:20 | 3. Six-Month Billing History & Performance
- **On screen:** Hover over the **6-Month Billing History** chart bars on `OA0016`'s profile and point to the table & Visit Preparation Brief.
- **Say:**
  > "The 6-month billing chart clearly separates source CSV data from app-entered data. `OA0016` peaked at **₹36.12 lakh (28 units) in February 2026**, billed **₹15.64 lakh (23 units) in June**, and dropped **49.5% month-on-month to ₹7.90 lakh (10 units) in July**. Missing months and explicit zero-value rows are tracked distinctly. And look at the Visit Preparation Brief: our last historical visit was **25 June 2026**, with the remark *'asked for better margin'*, after earlier remarks *'will order next week'* and *'collection pending'*—and no visit logged in July. Notice we also explicitly state that actual outstanding receivable balances are **not supplied in the CSV**—only Credit Days—so the app never fabricates a balance."

### 2:20 – 3:45 | 4. Starting & Completing a Visit + Checklist
- **On screen:** Click **Start Visit** on `OA0016`. Walk smoothly through Stages 1–4.
- **Say:**
  > "Clicking **Start Visit** automatically records the start timestamp and creates a draft saved in local SQLite, so a BDM on the road can exit and resume anytime."
  > - **Stage 1 (Location & Outlet Verification):** "Because adjacent shops share walls—and 20 pairs in `outlets.csv` share exact coordinates—GPS is requested only with explicit permission as *supporting evidence*, never proof of a counter visit. I manually confirm I am at `OA0016`."
  > - **Stage 2 (Checklist):** "This loads the **General Trade** checklist—strictly capped at **5 concise items**. I'll tick off reviewing billing, checking stock, and discussing trade schemes."
  > - **Stage 3 (Notes):** "Capture what actually happened: *'Reviewed 49.5% June-to-July drop; retailer flagged margin pressure against competing offers.'*"
  > - **Stage 4 (Commercial Outcomes):** "All fields are optional. Suppose the owner promised a **₹4,50,000** replenishment order once the scheme is clarified. No fake balances are pre-filled."

### 3:45 – 4:25 | 5. Saving a Follow-up & Persistence Check
- **On screen:** Move to **Stage 5 (Follow-up)**, enter *"Share Q3 iPhone scheme sheet & confirm 5-unit order"*, set High priority, click **+ Save Follow-up**. Move to **Stage 6**, click **Complete Visit**, then press **F5** to refresh and open **Visit History → App Visits** and **Follow-ups**.
- **Say:**
  > "In Stage 5, I create a high-priority follow-up linked directly to this visit. In Stage 6, I complete the visit and get a clean summary. If I refresh the browser—or restart the server—both the completed visit under **App Visits** (clearly separated from the 5,904 imported historical CSV logs) and the follow-up remain persisted in `local_data/app.db`."

### 4:25 – 5:00 | 6. One Deliberate Omission & Closing
- **On screen:** Return briefly to **Management View** (`#/management`), scroll past the **Data Quality Audit** and **Known Data Limitations** cards.
- **Say:**
  > "One deliberate omission worth highlighting: we **intentionally excluded a BDM productivity leaderboard or score based on visit count**, as well as **GPS-only auto-verification and covert tracking**. In this dataset, ranking BDMs by visits would reward logging short visits to never-billed outlets, and GPS cannot tell two adjacent counters apart. Instead, the system focuses on helping BDMs prepare for the right outlets, run a fast 5-item visit checklist, close follow-ups, and give management honest, auditable facts."
  > "Thank you for watching!"
