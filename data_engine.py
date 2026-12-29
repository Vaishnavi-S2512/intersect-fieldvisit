"""Data loading, normalization, analytics, and SQLite persistence engine.

Reads the original four CSV files from DATA/ in read-only mode (never modifying
or discarding any row). Stores newly recorded application data (visits, drafts,
follow-ups, planned visits, checklist templates) in a local SQLite database.
"""

from __future__ import annotations

import csv
import json
import os
import re
import sqlite3
import uuid
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from typing import Any, Dict, List, Optional, Tuple

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "DATA")
LOCAL_DATA_DIR = os.path.join(BASE_DIR, "local_data")
DB_PATH = os.path.join(LOCAL_DATA_DIR, "app.db")

TOWN_ALIASES: Dict[str, str] = {
    "madras": "Chennai",
    "chennai": "Chennai",
    "chn": "Chennai",
    "cbe": "Coimbatore",
    "covai": "Coimbatore",
    "kovai": "Coimbatore",
    "coimbatore": "Coimbatore",
    "mdu": "Madurai",
    "madurai": "Madurai",
    "trichy": "Trichy",
    "tiruchirappalli": "Trichy",
    "tiruchirapalli": "Trichy",
    "tirupur": "Tirupur",
    "tiruppur": "Tirupur",
    "thanjavur": "Thanjavur",
    "tanjore": "Thanjavur",
    "tjv": "Thanjavur",
    "tirunelveli": "Tirunelveli",
    "nellai": "Tirunelveli",
    "tvl": "Tirunelveli",
    "dindigul": "Dindigul",
    "dgl": "Dindigul",
    "salem": "Salem",
    "slm": "Salem",
    "erode": "Erode",
    "erd": "Erode",
    "karur": "Karur",
    "krr": "Karur",
    "vellore": "Vellore",
    "vlr": "Vellore",
}

DEFAULT_CHECKLISTS: Dict[str, List[str]] = {
    "General Trade": [
        "Review last month vs current month iPhone billing",
        "Check visible counter stock & hero model availability",
        "Discuss trade schemes, pricing or margin concerns",
        "Follow up on credit terms & payment collection status",
        "Confirm next order quantity or agree specific follow-up date",
    ],
    "Mobile Specialist": [
        "Verify active iPhone model range, storage mix & demo units",
        "Compare MoM sell-in drop/growth against specialist peer trend",
        "Review promotional display, financing & exchange support needs",
        "Check credit term compliance & pending payment discussions",
        "Secure replenishment order or log specific barrier to ordering",
    ],
    "Premium Reseller": [
        "Audit Apple display norms, fixtures & demo unit readiness",
        "Review sell-in volume, high-ASP Pro mix & MoM trajectory",
        "Discuss launch allocation, marketing/co-op & scheme support",
        "Confirm settlement timeline within agreed credit days",
        "Lock next replenishment commitment & escalation owners",
    ],
    "Multi-Yard": [
        "Review consolidated outlet & branch purchasing trend",
        "Confirm stock movement across key models and fast-movers",
        "Check competitive distributor pricing or margin blockers",
        "Align payment collection schedule across agreed credit terms",
        "Agree next bulk order plan & follow-up owner",
    ],
    "Fallback": [
        "Review recent billing history & outlet activity status",
        "Discuss current stock level & retailer demand",
        "Capture challenges, objections or support requested",
        "Check payment discussion & credit terms",
        "Record agreed next step & follow-up date",
    ],
}


def now_iso() -> str:
    return datetime.now().replace(microsecond=0).isoformat()


def parse_flexible_date(raw: str) -> Optional[str]:
    s = (raw or "").strip()
    if not s:
        return None
    for fmt in ("%Y-%m-%d", "%d/%m/%Y", "%d-%b-%y", "%d-%m-%Y"):
        try:
            return datetime.strptime(s, fmt).strftime("%Y-%m-%d")
        except ValueError:
            continue
    return None


def normalize_town(raw: str) -> str:
    key = re.sub(r"\s+", " ", (raw or "").strip().lower())
    return TOWN_ALIASES.get(key, (raw or "").strip().title() or "Unknown")


def normalize_name_for_match(raw: str) -> str:
    s = re.sub(r"\s+", " ", (raw or "").strip().lower())
    s = re.sub(r"\s*-\s*branch$", "", s)
    return s


def normalize_status(raw: str) -> str:
    s = (raw or "").strip().lower()
    if not s:
        return "Unspecified"
    return s.title()


def normalize_credit_days(raw: str) -> Tuple[Optional[int], str]:
    s = (raw or "").strip()
    if not s:
        return None, "Not specified"
    if s.upper() == "COD":
        return 0, "COD"
    m = re.match(r"^(\d+)", s)
    if m:
        d = int(m.group(1))
        return d, "0 days (Immediate)" if d == 0 else f"{d} days"
    return None, s


def normalize_purpose(raw: str) -> str:
    s = (raw or "").strip().lower()
    if not s:
        return "Unspecified"
    mapping = {
        "routine visit": "Routine visit",
        "routine": "Routine visit",
        "followup": "Follow up",
        "follow up": "Follow up",
        "collection": "Collection",
        "order": "Order",
        "complaint": "Complaint",
        "new onboarding": "New onboarding",
        "stock check": "Stock check",
    }
    return mapping.get(s, raw.strip())


def format_phone_display(raw: str) -> Tuple[str, bool]:
    s = (raw or "").strip()
    if not s:
        return "", False
    digits = re.sub(r"\D", "", s)
    if len(digits) < 10:
        return s, False
    return s, True


class DataStore:
    """In-memory index over the read-only source CSVs + SQLite persistence for app data."""

    def __init__(self, data_dir: str = DATA_DIR, db_path: str = DB_PATH) -> None:
        self.data_dir = data_dir
        self.db_path = db_path
        self.bdms: List[Dict[str, Any]] = []
        self.bdm_by_code: Dict[str, Dict[str, Any]] = {}
        self.bdm_by_territory: Dict[str, Dict[str, Any]] = {}

        self.outlets: List[Dict[str, Any]] = []
        self.outlet_by_code: Dict[str, Dict[str, Any]] = {}
        self.duplicate_groups: List[Dict[str, Any]] = []

        self.billing_rows: List[Dict[str, Any]] = []
        self.billing_months: List[str] = []
        self.latest_month: str = ""
        self.prev_month: str = ""
        self.billing_by_outlet: Dict[str, Dict[str, Dict[str, Any]]] = defaultdict(dict)

        self.historical_visits: List[Dict[str, Any]] = []
        self.hist_visits_by_outlet: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
        self.visit_months: List[str] = []

        self.data_quality: Dict[str, Any] = {}
        self.limitations: List[str] = []

        self._init_db()
        self.load_source_csvs()

    # ---------- SQLite Setup ----------

    def _connect(self) -> sqlite3.Connection:
        os.makedirs(os.path.dirname(self.db_path), exist_ok=True)
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_db(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS checklist_templates (
                    outlet_type TEXT PRIMARY KEY,
                    items_json TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS app_visits (
                    id TEXT PRIMARY KEY,
                    outlet_code TEXT NOT NULL,
                    bdm_code TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'draft',
                    current_stage INTEGER NOT NULL DEFAULT 1,
                    started_at TEXT NOT NULL,
                    completed_at TEXT,
                    updated_at TEXT NOT NULL,
                    checklist_json TEXT NOT NULL DEFAULT '[]',
                    notes_discussion TEXT NOT NULL DEFAULT '',
                    notes_challenges TEXT NOT NULL DEFAULT '',
                    notes_support TEXT NOT NULL DEFAULT '',
                    notes_next_steps TEXT NOT NULL DEFAULT '',
                    order_placed TEXT NOT NULL DEFAULT '',
                    order_value REAL,
                    payment_collected TEXT NOT NULL DEFAULT '',
                    payment_amount REAL,
                    outstanding_discussed REAL,
                    reason_no_order TEXT NOT NULL DEFAULT '',
                    location_status TEXT NOT NULL DEFAULT 'not_captured',
                    gps_lat REAL,
                    gps_lng REAL,
                    gps_accuracy REAL,
                    gps_captured_at TEXT,
                    manual_confirmed INTEGER NOT NULL DEFAULT 0,
                    manual_confirmed_at TEXT,
                    location_note TEXT NOT NULL DEFAULT '',
                    followup_created_id TEXT
                );

                CREATE TABLE IF NOT EXISTS follow_ups (
                    id TEXT PRIMARY KEY,
                    outlet_code TEXT NOT NULL,
                    visit_id TEXT,
                    bdm_code TEXT NOT NULL,
                    responsible_person TEXT NOT NULL,
                    action TEXT NOT NULL,
                    due_date TEXT NOT NULL,
                    priority TEXT NOT NULL DEFAULT 'medium',
                    status TEXT NOT NULL DEFAULT 'open',
                    created_at TEXT NOT NULL,
                    completed_at TEXT
                );

                CREATE TABLE IF NOT EXISTS planned_visits (
                    id TEXT PRIMARY KEY,
                    outlet_code TEXT NOT NULL,
                    bdm_code TEXT NOT NULL,
                    plan_date TEXT NOT NULL,
                    purpose TEXT NOT NULL DEFAULT 'Routine visit',
                    created_at TEXT NOT NULL
                );
                """
            )
            # Seed default checklist templates if not present
            for otype, items in DEFAULT_CHECKLISTS.items():
                conn.execute(
                    "INSERT OR IGNORE INTO checklist_templates (outlet_type, items_json, updated_at) VALUES (?, ?, ?)",
                    (otype, json.dumps(items[:5]), now_iso()),
                )

    # ---------- CSV Loading & Normalization ----------

    def _read_csv(self, filename: str) -> Tuple[List[str], List[Dict[str, str]]]:
        path = os.path.join(self.data_dir, filename)
        with open(path, "r", encoding="utf-8-sig", newline="") as f:
            reader = csv.DictReader(f)
            return list(reader.fieldnames or []), list(reader)

    def load_source_csvs(self) -> None:
        bdm_cols, raw_bdms = self._read_csv("bdms.csv")
        outlet_cols, raw_outlets = self._read_csv("outlets.csv")
        bill_cols, raw_bills = self._read_csv("billing-monthly.csv")
        visit_cols, raw_visits = self._read_csv("visit-log.csv")

        # 1. BDMs
        self.bdms = []
        self.bdm_by_code = {}
        self.bdm_by_territory = {}
        bdm_invalid_phones = 0
        for r in raw_bdms:
            code = r["BDM Code"].strip()
            terr = r["Territory"].strip()
            phone_disp, phone_valid = format_phone_display(r.get("Phone", ""))
            if not phone_valid:
                bdm_invalid_phones += 1
            item = {
                "bdm_code": code,
                "name": r["Name"].strip(),
                "territory": terr,
                "phone": phone_disp,
                "phone_valid": phone_valid,
                "joined": parse_flexible_date(r.get("Joined", "")) or r.get("Joined", "").strip(),
            }
            self.bdms.append(item)
            self.bdm_by_code[code] = item
            self.bdm_by_territory[terr.lower()] = item

        # 2. Billing (indexed by outlet code & month)
        self.billing_rows = []
        self.billing_by_outlet = defaultdict(dict)
        months_set = set()
        zero_billing_rows = 0
        dup_billing_keys = 0
        seen_bill_keys = set()
        for r in raw_bills:
            oc = r["Outlet Code"].strip().upper()
            month = r["Month"].strip()
            units = int(round(float(r["Units"]))) if (r.get("Units") or "").strip() else 0
            value = float(r["Value"]) if (r.get("Value") or "").strip() else 0.0
            key = (oc, month)
            if key in seen_bill_keys:
                dup_billing_keys += 1
            seen_bill_keys.add(key)
            if value == 0 or units == 0:
                zero_billing_rows += 1
            months_set.add(month)
            rec = {
                "outlet_code": oc,
                "month": month,
                "units": units,
                "value": value,
                "is_zero_row": value == 0,
            }
            self.billing_rows.append(rec)
            # If ever duplicated, sum safely rather than overwriting
            if month in self.billing_by_outlet[oc]:
                self.billing_by_outlet[oc][month]["units"] += units
                self.billing_by_outlet[oc][month]["value"] += value
                self.billing_by_outlet[oc][month]["is_zero_row"] = self.billing_by_outlet[oc][month]["value"] == 0
            else:
                self.billing_by_outlet[oc][month] = dict(rec)

        self.billing_months = sorted(months_set)
        self.latest_month = self.billing_months[-1] if self.billing_months else ""
        self.prev_month = self.billing_months[-2] if len(self.billing_months) >= 2 else ""

        # 3. Outlets (preserve ALL 820 rows, normalize + flag quality issues)
        self.outlets = []
        self.outlet_by_code = {}
        blank_outlet_names = 0
        missing_coords = 0
        missing_credit_days = 0
        missing_status = 0
        missing_or_bad_outlet_phones = 0
        town_normalized_count = 0
        onboard_formats = Counter()

        dup_match_buckets: Dict[Tuple[str, str, str], List[str]] = defaultdict(list)
        coord_buckets: Dict[Tuple[str, str], List[str]] = defaultdict(list)

        for r in raw_outlets:
            code = r["Outlet Code"].strip().upper()
            raw_name = r.get("Outlet Name", "")
            trimmed_name = raw_name.strip()
            name_missing = not bool(trimmed_name)
            if name_missing:
                blank_outlet_names += 1
            display_name = trimmed_name if trimmed_name else f"[Unnamed Outlet – {code}]"

            raw_town = r.get("Town", "").strip()
            norm_town = normalize_town(raw_town)
            if raw_town != norm_town:
                town_normalized_count += 1

            raw_onboard = r.get("Onboarded", "").strip()
            if re.match(r"^\d{4}-\d{2}-\d{2}$", raw_onboard):
                onboard_formats["YYYY-MM-DD"] += 1
            elif re.match(r"^\d{2}/\d{2}/\d{4}$", raw_onboard):
                onboard_formats["DD/MM/YYYY"] += 1
            elif re.match(r"^\d{2}-[A-Za-z]{3}-\d{2}$", raw_onboard):
                onboard_formats["DD-Mon-YY"] += 1

            credit_days_num, credit_days_label = normalize_credit_days(r.get("Credit Days", ""))
            if not (r.get("Credit Days", "") or "").strip():
                missing_credit_days += 1

            raw_status = (r.get("Status", "") or "").strip()
            if not raw_status:
                missing_status += 1
            crm_status = normalize_status(raw_status)

            lat_s = (r.get("Latitude", "") or "").strip()
            lng_s = (r.get("Longitude", "") or "").strip()
            lat = float(lat_s) if lat_s else None
            lng = float(lng_s) if lng_s else None
            if lat is None or lng is None:
                missing_coords += 1
            else:
                coord_buckets[(lat_s, lng_s)].append(code)

            phone_disp, phone_valid = format_phone_display(r.get("Phone", ""))
            if not phone_valid:
                missing_or_bad_outlet_phones += 1

            assigned_bdm = self.bdm_by_territory.get(norm_town.lower())
            otype = (r.get("Type", "") or "").strip() or "Unspecified"
            owner = (r.get("Owner Name", "") or "").strip()

            if trimmed_name:
                dup_match_buckets[(normalize_name_for_match(trimmed_name), norm_town.lower(), owner.lower())].append(code)

            # Compute billing summary for this outlet
            bmap = self.billing_by_outlet.get(code, {})
            latest_rec = bmap.get(self.latest_month) if self.latest_month else None
            prev_rec = bmap.get(self.prev_month) if self.prev_month else None

            latest_value = latest_rec["value"] if latest_rec else None
            latest_units = latest_rec["units"] if latest_rec else None
            prev_value = prev_rec["value"] if prev_rec else None
            prev_units = prev_rec["units"] if prev_rec else None

            # Activity classification (clearly defined on 2026-07 positive billing)
            billed_months_pos = sorted([m for m, rec in bmap.items() if rec["value"] > 0])
            billed_months_any = sorted(bmap.keys())
            last_pos_month = billed_months_pos[-1] if billed_months_pos else None
            total_6m_value = sum(rec["value"] for rec in bmap.values())
            total_6m_units = sum(rec["units"] for rec in bmap.values())

            if latest_value is not None and latest_value > 0:
                activity_status = "Active"
            elif billed_months_pos:
                activity_status = "Stopped"
            else:
                activity_status = "Never Billed"

            # Month-on-month comparison (latest vs previous)
            mom_diff: Optional[float] = None
            mom_pct: Optional[float] = None
            if latest_value is not None and prev_value is not None:
                mom_diff = latest_value - prev_value
                if prev_value > 0:
                    mom_pct = round(((latest_value - prev_value) / prev_value) * 100.0, 1)
            elif prev_value is not None and prev_value > 0 and latest_value is None:
                # Explicitly flagged: billed >0 in prev month, no billing row in latest month
                mom_diff = -prev_value
                mom_pct = -100.0

            is_declining = (
                prev_value is not None
                and prev_value > 0
                and ((latest_value or 0.0) < prev_value)
            )
            status_mismatch = (
                (crm_status == "Active" and activity_status != "Active")
                or (crm_status in ("Dormant", "Inactive", "Hold") and activity_status == "Active")
            )

            outlet_obj = {
                "outlet_code": code,
                "outlet_name": display_name,
                "raw_outlet_name": raw_name,
                "name_missing": name_missing,
                "outlet_type": otype,
                "territory": norm_town,
                "raw_town": raw_town,
                "owner_name": owner,
                "phone": phone_disp,
                "phone_valid": phone_valid,
                "onboarded": parse_flexible_date(raw_onboard) or raw_onboard,
                "raw_onboarded": raw_onboard,
                "credit_days": credit_days_num,
                "credit_days_label": credit_days_label,
                "raw_credit_days": (r.get("Credit Days", "") or "").strip(),
                "latitude": lat,
                "longitude": lng,
                "crm_status": crm_status,
                "raw_status": raw_status,
                "assigned_bdm_code": assigned_bdm["bdm_code"] if assigned_bdm else None,
                "assigned_bdm_name": assigned_bdm["name"] if assigned_bdm else "Unassigned",
                "bdm_assignment_source": "inferred_from_town_territory",
                "activity_status": activity_status,
                "status_mismatch": status_mismatch,
                "latest_month": self.latest_month,
                "latest_value": latest_value,
                "latest_units": latest_units,
                "latest_row_exists": latest_rec is not None,
                "prev_month": self.prev_month,
                "prev_value": prev_value,
                "prev_units": prev_units,
                "prev_row_exists": prev_rec is not None,
                "mom_diff": mom_diff,
                "mom_pct": mom_pct,
                "is_declining": is_declining,
                "last_billed_month": last_pos_month,
                "billed_months_count": len(billed_months_pos),
                "billed_months_any_count": len(billed_months_any),
                "total_6m_value": total_6m_value,
                "total_6m_units": total_6m_units,
                "suspected_duplicate_codes": [],
                "shares_exact_coords_with": [],
                "hist_visit_count": 0,
                "last_hist_visit_date": None,
                "last_hist_visit_remarks": "",
                "cross_territory_visit_count": 0,
                "visiting_bdm_codes": [],
            }
            self.outlets.append(outlet_obj)
            self.outlet_by_code[code] = outlet_obj

        # Flag suspected duplicates (by normalized name + town + owner) and exact shared coords
        self.duplicate_groups = []
        for (nname, town_l, owner_l), codes in sorted(dup_match_buckets.items(), key=lambda x: x[1][0]):
            if len(codes) > 1:
                self.duplicate_groups.append({
                    "codes": codes,
                    "name": self.outlet_by_code[codes[0]]["outlet_name"],
                    "territory": self.outlet_by_code[codes[0]]["territory"],
                    "owner": self.outlet_by_code[codes[0]]["owner_name"],
                })
                for c in codes:
                    self.outlet_by_code[c]["suspected_duplicate_codes"] = [x for x in codes if x != c]

        shared_coord_pairs = 0
        for coords, codes in coord_buckets.items():
            if len(codes) > 1:
                shared_coord_pairs += 1
                for c in codes:
                    self.outlet_by_code[c]["shares_exact_coords_with"] = [x for x in codes if x != c]

        # 4. Historical Visit Log
        self.historical_visits = []
        self.hist_visits_by_outlet = defaultdict(list)
        v_months_set = set()
        missing_v_outlet_name = 0
        recovered_v_outlet_name = 0
        missing_v_checkin = 0
        missing_v_duration = 0
        missing_v_purpose = 0
        missing_v_remarks = 0
        short_visits_le5 = 0
        cross_territory_visits = 0
        v_date_formats = Counter()
        same_day_groups = Counter()

        for r in raw_visits:
            vid = r["Visit ID"].strip()
            bc = r["BDM Code"].strip()
            bn = r["BDM Name"].strip()
            oc = r["Outlet Code"].strip().upper()
            raw_oname = (r.get("Outlet Name") or "").strip()
            outlet_ref = self.outlet_by_code.get(oc)

            if not raw_oname:
                missing_v_outlet_name += 1
                if outlet_ref and not outlet_ref["name_missing"]:
                    recovered_v_outlet_name += 1
                    display_oname = outlet_ref["outlet_name"]
                else:
                    display_oname = f"[Unnamed Outlet – {oc}]"
            else:
                display_oname = raw_oname

            raw_vd = (r.get("Visit Date") or "").strip()
            if re.match(r"^\d{4}-\d{2}-\d{2}$", raw_vd):
                v_date_formats["YYYY-MM-DD"] += 1
            elif re.match(r"^\d{2}/\d{2}/\d{4}$", raw_vd):
                v_date_formats["DD/MM/YYYY"] += 1
            iso_date = parse_flexible_date(raw_vd) or raw_vd
            month = iso_date[:7] if len(iso_date) >= 7 else ""
            if month:
                v_months_set.add(month)

            ci = (r.get("Check In") or "").strip()
            if not ci:
                missing_v_checkin += 1

            dur_s = (r.get("Duration (mins)") or "").strip()
            dur = int(dur_s) if dur_s.isdigit() else None
            if dur is None:
                missing_v_duration += 1
            elif dur <= 5:
                short_visits_le5 += 1

            raw_purp = (r.get("Purpose") or "").strip()
            if not raw_purp:
                missing_v_purpose += 1
            norm_purp = normalize_purpose(raw_purp)

            remarks = (r.get("Remarks") or "").strip()
            if not remarks:
                missing_v_remarks += 1

            same_day_groups[(bc, oc, iso_date)] += 1

            assigned_bc = outlet_ref["assigned_bdm_code"] if outlet_ref else None
            is_cross_terr = bool(assigned_bc and bc != assigned_bc)
            if is_cross_terr:
                cross_territory_visits += 1

            v_obj = {
                "id": vid,
                "source": "historical",
                "bdm_code": bc,
                "bdm_name": bn,
                "outlet_code": oc,
                "outlet_name": display_oname,
                "raw_outlet_name": raw_oname,
                "outlet_name_recovered": (not bool(raw_oname)) and bool(outlet_ref and not outlet_ref["name_missing"]),
                "territory": outlet_ref["territory"] if outlet_ref else "Unknown",
                "visit_date": iso_date,
                "raw_visit_date": raw_vd,
                "visit_month": month,
                "check_in": ci,
                "duration_mins": dur,
                "purpose": norm_purp,
                "raw_purpose": raw_purp,
                "remarks": remarks,
                "is_cross_territory": is_cross_terr,
                "is_short_visit": dur is not None and dur <= 5,
                "location_status": "unverified_historical",
            }
            self.historical_visits.append(v_obj)
            self.hist_visits_by_outlet[oc].append(v_obj)

        self.visit_months = sorted(v_months_set)
        # Sort historical visits newest first
        self.historical_visits.sort(key=lambda x: (x["visit_date"], x["check_in"] or "00:00", x["id"]), reverse=True)
        for oc, vlist in self.hist_visits_by_outlet.items():
            vlist.sort(key=lambda x: (x["visit_date"], x["check_in"] or "00:00", x["id"]), reverse=True)
            if oc in self.outlet_by_code:
                o = self.outlet_by_code[oc]
                o["hist_visit_count"] = len(vlist)
                o["last_hist_visit_date"] = vlist[0]["visit_date"]
                o["last_hist_visit_remarks"] = vlist[0]["remarks"]
                o["cross_territory_visit_count"] = sum(1 for v in vlist if v["is_cross_territory"])
                o["visiting_bdm_codes"] = sorted({v["bdm_code"] for v in vlist})

        same_day_dup_groups = sum(1 for c in same_day_groups.values() if c > 1)
        same_day_extra_rows = sum(c - 1 for c in same_day_groups.values() if c > 1)

        # Cross-territory 13-visit repeating anomaly count
        cross_pairs = Counter(
            (v["outlet_code"], v["bdm_code"])
            for v in self.historical_visits
            if v["is_cross_territory"]
        )
        repeating_cross_pairs = sum(1 for c in cross_pairs.values() if c >= 10)

        never_visited_outlets = [o["outlet_code"] for o in self.outlets if o["hist_visit_count"] == 0]
        orphan_bill_outlets = len({r["outlet_code"] for r in self.billing_rows} - set(self.outlet_by_code.keys()))
        orphan_visit_outlets = len({v["outlet_code"] for v in self.historical_visits} - set(self.outlet_by_code.keys()))
        orphan_visit_bdms = len({v["bdm_code"] for v in self.historical_visits} - set(self.bdm_by_code.keys()))

        self.data_quality = {
            "files": {
                "bdms": {"rows": len(raw_bdms), "columns": bdm_cols},
                "outlets": {"rows": len(raw_outlets), "columns": outlet_cols},
                "billing": {"rows": len(raw_bills), "columns": bill_cols},
                "visits": {"rows": len(raw_visits), "columns": visit_cols},
            },
            "outlets": {
                "total_rows": len(self.outlets),
                "unique_codes": len(self.outlet_by_code),
                "suspected_duplicate_groups": len(self.duplicate_groups),
                "suspected_duplicate_outlets": sum(len(g["codes"]) for g in self.duplicate_groups),
                "exact_shared_coord_pairs": shared_coord_pairs,
                "blank_outlet_names": blank_outlet_names,
                "missing_coordinates": missing_coords,
                "missing_credit_days": missing_credit_days,
                "missing_status": missing_status,
                "missing_or_invalid_phones": missing_or_bad_outlet_phones,
                "town_values_normalized": town_normalized_count,
                "onboarded_date_formats": dict(onboard_formats),
                "crm_status_vs_billing_mismatches": sum(1 for o in self.outlets if o["status_mismatch"]),
                "never_visited_outlets": never_visited_outlets,
            },
            "bdms": {
                "total": len(self.bdms),
                "missing_or_invalid_phones": bdm_invalid_phones,
            },
            "billing": {
                "total_rows": len(self.billing_rows),
                "unique_outlets_ever_billed": len(self.billing_by_outlet),
                "outlets_never_billed": len(self.outlets) - len(self.billing_by_outlet),
                "zero_value_rows": zero_billing_rows,
                "duplicate_outlet_month_keys": dup_billing_keys,
                "orphan_outlet_codes": orphan_bill_outlets,
                "months": self.billing_months,
            },
            "visits": {
                "total_rows": len(self.historical_visits),
                "unique_outlets_visited": len(self.hist_visits_by_outlet),
                "orphan_outlet_codes": orphan_visit_outlets,
                "orphan_bdm_codes": orphan_visit_bdms,
                "missing_outlet_name": missing_v_outlet_name,
                "recovered_outlet_name_from_master": recovered_v_outlet_name,
                "missing_check_in": missing_v_checkin,
                "missing_duration": missing_v_duration,
                "missing_purpose": missing_v_purpose,
                "missing_remarks": missing_v_remarks,
                "short_visits_le_5_mins": short_visits_le5,
                "date_formats": dict(v_date_formats),
                "same_day_repeat_groups": same_day_dup_groups,
                "same_day_extra_rows": same_day_extra_rows,
                "cross_territory_visits": cross_territory_visits,
                "cross_territory_outlet_bdm_pairs": len(cross_pairs),
                "repeating_cross_territory_pairs": repeating_cross_pairs,
                "months": self.visit_months,
            },
        }

        self.limitations = [
            "No explicit BDM Code column exists in outlets.csv; each outlet is mapped to a BDM by joining normalized Town to bdms.csv Territory (confirmed by 95.2% of visit-log records matching).",
            "No actual outstanding receivable balances or invoice aging figures are provided in the CSVs—only Credit Days terms (0/COD/15/30/45/blank). Outstanding amounts are never fabricated.",
            "No product SKU or iPhone model names exist in billing-monthly.csv; only aggregate monthly Units and Value per outlet are available.",
            "Historical visit-log.csv records contain no GPS coordinates, checklist results, structured order values, or proof of physical visit presence. They are clearly labelled as imported unverified historical logs.",
            "outlets.csv contains 820 rows including 23 suspected duplicate/branch groups (e.g., OA0801–OA0820 and OA0798–OA0800). All 820 rows are preserved and flagged rather than silently dropped.",
            "Missing billing months are not equal to zero-value rows: billing-monthly.csv has 41 explicit Units=0, Value=0 rows. Both are tracked distinctly.",
            "Local SQLite storage (local_data/app.db) persists visits and follow-ups on this machine for demonstration; it is not a multi-user cloud production database.",
        ]

    # ---------- Checklist Templates ----------

    def get_checklists(self) -> Dict[str, List[str]]:
        with self._connect() as conn:
            rows = conn.execute("SELECT outlet_type, items_json FROM checklist_templates ORDER BY outlet_type").fetchall()
        out = {}
        for r in rows:
            out[r["outlet_type"]] = json.loads(r["items_json"])[:5]
        return out

    def get_checklist_for_type(self, outlet_type: str) -> Tuple[str, List[str]]:
        all_tpl = self.get_checklists()
        if outlet_type in all_tpl:
            return outlet_type, all_tpl[outlet_type][:5]
        return "Fallback", all_tpl.get("Fallback", DEFAULT_CHECKLISTS["Fallback"])[:5]

    def update_checklist(self, outlet_type: str, items: List[str]) -> Dict[str, Any]:
        cleaned = [str(i).strip() for i in items if str(i).strip()]
        if not cleaned:
            raise ValueError("Checklist must contain at least 1 item.")
        if len(cleaned) > 5:
            raise ValueError("Each checklist may contain at most 5 items.")
        with self._connect() as conn:
            conn.execute(
                """INSERT INTO checklist_templates (outlet_type, items_json, updated_at)
                   VALUES (?, ?, ?)
                   ON CONFLICT(outlet_type) DO UPDATE SET items_json = excluded.items_json, updated_at = excluded.updated_at""",
                (outlet_type, json.dumps(cleaned), now_iso()),
            )
        return {"outlet_type": outlet_type, "items": cleaned}

    # ---------- App Visits CRUD ----------

    def _serialize_app_visit(self, row: sqlite3.Row) -> Dict[str, Any]:
        d = dict(row)
        d["source"] = "app"
        d["checklist"] = json.loads(d.pop("checklist_json") or "[]")
        d["manual_confirmed"] = bool(d["manual_confirmed"])
        oc = d["outlet_code"]
        outlet = self.outlet_by_code.get(oc)
        bdm = self.bdm_by_code.get(d["bdm_code"])
        d["outlet_name"] = outlet["outlet_name"] if outlet else oc
        d["outlet_type"] = outlet["outlet_type"] if outlet else "Unspecified"
        d["territory"] = outlet["territory"] if outlet else "Unknown"
        d["bdm_name"] = bdm["name"] if bdm else d["bdm_code"]
        d["visit_date"] = (d["started_at"] or "")[:10]
        completed_count = sum(1 for item in d["checklist"] if item.get("done"))
        d["checklist_completed"] = completed_count
        d["checklist_total"] = len(d["checklist"])
        return d

    def list_app_visits(
        self,
        bdm_code: Optional[str] = None,
        outlet_code: Optional[str] = None,
        status: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        clauses = []
        params: List[Any] = []
        if bdm_code:
            clauses.append("bdm_code = ?")
            params.append(bdm_code)
        if outlet_code:
            clauses.append("outlet_code = ?")
            params.append(outlet_code.upper())
        if status and status != "all":
            clauses.append("status = ?")
            params.append(status)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        with self._connect() as conn:
            rows = conn.execute(
                f"SELECT * FROM app_visits {where} ORDER BY COALESCE(completed_at, updated_at, started_at) DESC",
                params,
            ).fetchall()
        return [self._serialize_app_visit(r) for r in rows]

    def get_app_visit(self, visit_id: str) -> Optional[Dict[str, Any]]:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM app_visits WHERE id = ?", (visit_id,)).fetchone()
        return self._serialize_app_visit(row) if row else None

    def create_app_visit(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        oc = str(payload.get("outlet_code", "")).strip().upper()
        if oc not in self.outlet_by_code:
            raise ValueError(f"Unknown outlet code: {oc}")
        outlet = self.outlet_by_code[oc]
        bc = str(payload.get("bdm_code") or outlet["assigned_bdm_code"] or "").strip()
        if bc not in self.bdm_by_code:
            raise ValueError(f"Unknown BDM code: {bc}")

        tpl_type, tpl_items = self.get_checklist_for_type(outlet["outlet_type"])
        checklist = [
            {"id": f"c{idx+1}", "label": label, "done": False, "template_type": tpl_type}
            for idx, label in enumerate(tpl_items[:5])
        ]
        vid = f"APP-{datetime.now().strftime('%Y%m%d%H%M%S')}-{uuid.uuid4().hex[:4].upper()}"
        ts = now_iso()
        with self._connect() as conn:
            conn.execute(
                """INSERT INTO app_visits (
                    id, outlet_code, bdm_code, status, current_stage, started_at, updated_at, checklist_json
                ) VALUES (?, ?, ?, 'draft', 1, ?, ?, ?)""",
                (vid, oc, bc, ts, ts, json.dumps(checklist)),
            )
        return self.get_app_visit(vid)  # type: ignore

    def update_app_visit(self, visit_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        existing = self.get_app_visit(visit_id)
        if not existing:
            raise KeyError(f"Visit not found: {visit_id}")

        def _opt_float(key: str, current: Any) -> Optional[float]:
            if key not in payload:
                return current
            v = payload[key]
            if v is None or str(v).strip() == "":
                return None
            return float(v)

        checklist = payload.get("checklist", existing["checklist"])
        if isinstance(checklist, list):
            checklist = checklist[:5]  # enforce max 5 items

        new_status = payload.get("status", existing["status"])
        if new_status not in ("draft", "completed"):
            raise ValueError("Invalid visit status.")

        completed_at = existing["completed_at"]
        if new_status == "completed" and not completed_at:
            completed_at = now_iso()

        manual_confirmed = 1 if payload.get("manual_confirmed", existing["manual_confirmed"]) else 0
        manual_confirmed_at = existing["manual_confirmed_at"]
        if manual_confirmed and not manual_confirmed_at:
            manual_confirmed_at = now_iso()

        gps_lat = _opt_float("gps_lat", existing["gps_lat"])
        gps_lng = _opt_float("gps_lng", existing["gps_lng"])
        gps_acc = _opt_float("gps_accuracy", existing["gps_accuracy"])
        gps_ts = payload.get("gps_captured_at", existing["gps_captured_at"])
        loc_status = payload.get("location_status", existing["location_status"])

        # Normalize location status honestly
        if loc_status not in (
            "not_captured",
            "gps_captured_unconfirmed",
            "gps_and_manual_confirmed",
            "manual_confirmed_no_gps",
            "denied_or_unavailable",
        ):
            if gps_lat is not None and manual_confirmed:
                loc_status = "gps_and_manual_confirmed"
            elif gps_lat is not None:
                loc_status = "gps_captured_unconfirmed"
            elif manual_confirmed:
                loc_status = "manual_confirmed_no_gps"
            else:
                loc_status = "not_captured"

        with self._connect() as conn:
            conn.execute(
                """UPDATE app_visits SET
                    status = ?,
                    current_stage = ?,
                    completed_at = ?,
                    updated_at = ?,
                    checklist_json = ?,
                    notes_discussion = ?,
                    notes_challenges = ?,
                    notes_support = ?,
                    notes_next_steps = ?,
                    order_placed = ?,
                    order_value = ?,
                    payment_collected = ?,
                    payment_amount = ?,
                    outstanding_discussed = ?,
                    reason_no_order = ?,
                    location_status = ?,
                    gps_lat = ?,
                    gps_lng = ?,
                    gps_accuracy = ?,
                    gps_captured_at = ?,
                    manual_confirmed = ?,
                    manual_confirmed_at = ?,
                    location_note = ?,
                    followup_created_id = ?
                WHERE id = ?""",
                (
                    new_status,
                    int(payload.get("current_stage", existing["current_stage"])),
                    completed_at,
                    now_iso(),
                    json.dumps(checklist),
                    str(payload.get("notes_discussion", existing["notes_discussion"]) or ""),
                    str(payload.get("notes_challenges", existing["notes_challenges"]) or ""),
                    str(payload.get("notes_support", existing["notes_support"]) or ""),
                    str(payload.get("notes_next_steps", existing["notes_next_steps"]) or ""),
                    str(payload.get("order_placed", existing["order_placed"]) or ""),
                    _opt_float("order_value", existing["order_value"]),
                    str(payload.get("payment_collected", existing["payment_collected"]) or ""),
                    _opt_float("payment_amount", existing["payment_amount"]),
                    _opt_float("outstanding_discussed", existing["outstanding_discussed"]),
                    str(payload.get("reason_no_order", existing["reason_no_order"]) or ""),
                    loc_status,
                    gps_lat,
                    gps_lng,
                    gps_acc,
                    gps_ts,
                    manual_confirmed,
                    manual_confirmed_at,
                    str(payload.get("location_note", existing["location_note"]) or ""),
                    payload.get("followup_created_id", existing["followup_created_id"]),
                    visit_id,
                ),
            )
        return self.get_app_visit(visit_id)  # type: ignore

    def delete_app_visit(self, visit_id: str) -> None:
        with self._connect() as conn:
            conn.execute("DELETE FROM app_visits WHERE id = ?", (visit_id,))

    # ---------- Follow-ups CRUD ----------

    def _serialize_followup(self, row: sqlite3.Row) -> Dict[str, Any]:
        d = dict(row)
        oc = d["outlet_code"]
        outlet = self.outlet_by_code.get(oc)
        bdm = self.bdm_by_code.get(d["bdm_code"])
        d["outlet_name"] = outlet["outlet_name"] if outlet else oc
        d["territory"] = outlet["territory"] if outlet else "Unknown"
        d["bdm_name"] = bdm["name"] if bdm else d["bdm_code"]
        today_s = date.today().isoformat()
        if d["status"] == "completed":
            d["timing"] = "completed"
        elif d["due_date"] < today_s:
            d["timing"] = "overdue"
        elif d["due_date"] == today_s:
            d["timing"] = "today"
        elif d["due_date"] <= (date.today() + timedelta(days=7)).isoformat():
            d["timing"] = "upcoming"
        else:
            d["timing"] = "scheduled"
        return d

    def list_follow_ups(
        self,
        bdm_code: Optional[str] = None,
        outlet_code: Optional[str] = None,
        status: Optional[str] = None,
        priority: Optional[str] = None,
    ) -> List[Dict[str, Any]]:
        clauses = []
        params: List[Any] = []
        if bdm_code:
            clauses.append("bdm_code = ?")
            params.append(bdm_code)
        if outlet_code:
            clauses.append("outlet_code = ?")
            params.append(outlet_code.upper())
        if status and status != "all":
            if status == "overdue":
                clauses.append("status = 'open' AND due_date < ?")
                params.append(date.today().isoformat())
            else:
                clauses.append("status = ?")
                params.append(status)
        if priority and priority != "all":
            clauses.append("priority = ?")
            params.append(priority)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        with self._connect() as conn:
            rows = conn.execute(
                f"SELECT * FROM follow_ups {where} ORDER BY CASE status WHEN 'open' THEN 0 ELSE 1 END, due_date ASC, created_at DESC",
                params,
            ).fetchall()
        return [self._serialize_followup(r) for r in rows]

    def create_follow_up(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        oc = str(payload.get("outlet_code", "")).strip().upper()
        if oc not in self.outlet_by_code:
            raise ValueError(f"Unknown outlet code: {oc}")
        outlet = self.outlet_by_code[oc]
        bc = str(payload.get("bdm_code") or outlet["assigned_bdm_code"] or "").strip()
        action = str(payload.get("action", "")).strip()
        due_date = str(payload.get("due_date", "")).strip()
        if not action:
            raise ValueError("Follow-up action is required.")
        if not parse_flexible_date(due_date):
            raise ValueError("Valid due date (YYYY-MM-DD) is required.")
        priority = str(payload.get("priority", "medium")).lower()
        if priority not in ("high", "medium", "low"):
            priority = "medium"
        resp = str(payload.get("responsible_person") or (self.bdm_by_code[bc]["name"] if bc in self.bdm_by_code else bc)).strip()
        fid = f"FU-{datetime.now().strftime('%Y%m%d%H%M%S')}-{uuid.uuid4().hex[:4].upper()}"
        visit_id = payload.get("visit_id") or None
        with self._connect() as conn:
            conn.execute(
                """INSERT INTO follow_ups (id, outlet_code, visit_id, bdm_code, responsible_person, action, due_date, priority, status, created_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?)""",
                (fid, oc, visit_id, bc, resp, action, parse_flexible_date(due_date), priority, now_iso()),
            )
            if visit_id:
                conn.execute("UPDATE app_visits SET followup_created_id = ? WHERE id = ?", (fid, visit_id))
            row = conn.execute("SELECT * FROM follow_ups WHERE id = ?", (fid,)).fetchone()
        return self._serialize_followup(row)

    def update_follow_up(self, fid: str, payload: Dict[str, Any]) -> Dict[str, Any]:
        with self._connect() as conn:
            row = conn.execute("SELECT * FROM follow_ups WHERE id = ?", (fid,)).fetchone()
            if not row:
                raise KeyError(f"Follow-up not found: {fid}")
            status = payload.get("status", row["status"])
            if status not in ("open", "completed"):
                raise ValueError("Invalid follow-up status.")
            completed_at = now_iso() if status == "completed" and row["status"] != "completed" else (None if status == "open" else row["completed_at"])
            action = str(payload.get("action", row["action"])).strip() or row["action"]
            due_date = parse_flexible_date(str(payload.get("due_date", row["due_date"]))) or row["due_date"]
            priority = str(payload.get("priority", row["priority"])).lower()
            if priority not in ("high", "medium", "low"):
                priority = row["priority"]
            resp = str(payload.get("responsible_person", row["responsible_person"])).strip() or row["responsible_person"]
            conn.execute(
                """UPDATE follow_ups SET action=?, due_date=?, priority=?, responsible_person=?, status=?, completed_at=? WHERE id=?""",
                (action, due_date, priority, resp, status, completed_at, fid),
            )
            updated = conn.execute("SELECT * FROM follow_ups WHERE id = ?", (fid,)).fetchone()
        return self._serialize_followup(updated)

    def delete_follow_up(self, fid: str) -> None:
        with self._connect() as conn:
            conn.execute("DELETE FROM follow_ups WHERE id = ?", (fid,))

    # ---------- Planned Visits CRUD ----------

    def list_planned_visits(self, bdm_code: Optional[str] = None, plan_date: Optional[str] = None) -> List[Dict[str, Any]]:
        clauses = []
        params: List[Any] = []
        if bdm_code:
            clauses.append("bdm_code = ?")
            params.append(bdm_code)
        if plan_date:
            clauses.append("plan_date = ?")
            params.append(plan_date)
        where = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        with self._connect() as conn:
            rows = conn.execute(f"SELECT * FROM planned_visits {where} ORDER BY plan_date ASC, created_at ASC", params).fetchall()
        out = []
        for r in rows:
            d = dict(r)
            outlet = self.outlet_by_code.get(d["outlet_code"])
            d["outlet_name"] = outlet["outlet_name"] if outlet else d["outlet_code"]
            d["outlet_type"] = outlet["outlet_type"] if outlet else "Unspecified"
            d["territory"] = outlet["territory"] if outlet else "Unknown"
            d["activity_status"] = outlet["activity_status"] if outlet else "Unknown"
            d["latest_value"] = outlet["latest_value"] if outlet else None
            d["mom_pct"] = outlet["mom_pct"] if outlet else None
            out.append(d)
        return out

    def create_planned_visit(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        oc = str(payload.get("outlet_code", "")).strip().upper()
        if oc not in self.outlet_by_code:
            raise ValueError(f"Unknown outlet code: {oc}")
        outlet = self.outlet_by_code[oc]
        bc = str(payload.get("bdm_code") or outlet["assigned_bdm_code"] or "").strip()
        pdate = parse_flexible_date(str(payload.get("plan_date") or date.today().isoformat())) or date.today().isoformat()
        purpose = str(payload.get("purpose") or "Routine visit").strip()
        pid = f"PV-{uuid.uuid4().hex[:8].upper()}"
        with self._connect() as conn:
            # Avoid exact duplicate on same date/outlet/bdm
            existing = conn.execute(
                "SELECT id FROM planned_visits WHERE outlet_code=? AND bdm_code=? AND plan_date=?",
                (oc, bc, pdate),
            ).fetchone()
            if existing:
                pid = existing["id"]
            else:
                conn.execute(
                    "INSERT INTO planned_visits (id, outlet_code, bdm_code, plan_date, purpose, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                    (pid, oc, bc, pdate, purpose, now_iso()),
                )
        items = self.list_planned_visits(bdm_code=bc, plan_date=pdate)
        return next(x for x in items if x["id"] == pid)

    def delete_planned_visit(self, pid: str) -> None:
        with self._connect() as conn:
            conn.execute("DELETE FROM planned_visits WHERE id = ?", (pid,))

    # ---------- Queries & Analytics ----------

    def _enrich_outlet_with_app_state(self, o: Dict[str, Any], app_visits_by_outlet: Dict[str, List[Dict[str, Any]]], open_fu_by_outlet: Dict[str, int]) -> Dict[str, Any]:
        copy = dict(o)
        avs = app_visits_by_outlet.get(o["outlet_code"], [])
        completed = [v for v in avs if v["status"] == "completed"]
        drafts = [v for v in avs if v["status"] == "draft"]
        copy["app_visit_count"] = len(completed)
        copy["has_draft_visit"] = len(drafts) > 0
        copy["draft_visit_id"] = drafts[0]["id"] if drafts else None
        copy["last_app_visit_date"] = completed[0]["visit_date"] if completed else None
        last_dates = [d for d in [copy["last_hist_visit_date"], copy["last_app_visit_date"]] if d]
        copy["last_visit_date"] = max(last_dates) if last_dates else None
        copy["last_visit_source"] = (
            "app"
            if copy["last_app_visit_date"] and (not copy["last_hist_visit_date"] or copy["last_app_visit_date"] >= copy["last_hist_visit_date"])
            else ("historical" if copy["last_hist_visit_date"] else None)
        )
        copy["open_follow_ups"] = open_fu_by_outlet.get(o["outlet_code"], 0)
        return copy

    def query_outlets(self, params: Dict[str, str]) -> Dict[str, Any]:
        search = (params.get("search") or "").strip().lower()
        bdm = (params.get("bdm") or "").strip()
        territory = (params.get("territory") or "").strip().lower()
        otype = (params.get("type") or "").strip()
        activity = (params.get("activity") or "").strip()
        crm_status = (params.get("crm_status") or "").strip()
        duplicate = (params.get("duplicate") or "").strip()
        declining_only = params.get("declining") == "true"
        sort_by = (params.get("sort") or "latest_value_desc").strip()
        page = max(1, int(params.get("page") or 1))
        page_size = min(1000, max(10, int(params.get("page_size") or 50)))

        app_visits = self.list_app_visits()
        av_by_outlet: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
        for v in app_visits:
            av_by_outlet[v["outlet_code"]].append(v)

        fu_list = self.list_follow_ups(status="open")
        open_fu: Dict[str, int] = Counter(f["outlet_code"] for f in fu_list)

        filtered = []
        for o in self.outlets:
            if bdm and bdm != "all" and o["assigned_bdm_code"] != bdm:
                continue
            if territory and territory != "all" and o["territory"].lower() != territory:
                continue
            if otype and otype != "all" and o["outlet_type"] != otype:
                continue
            if activity and activity != "all" and o["activity_status"] != activity:
                continue
            if crm_status and crm_status != "all" and o["crm_status"] != crm_status:
                continue
            if duplicate == "only" and not o["suspected_duplicate_codes"]:
                continue
            if declining_only and not o["is_declining"]:
                continue
            if search:
                hay = f"{o['outlet_code']} {o['outlet_name']} {o['owner_name']} {o['territory']}".lower()
                if search not in hay:
                    continue
            filtered.append(self._enrich_outlet_with_app_state(o, av_by_outlet, open_fu))

        # Sorting
        if sort_by == "latest_value_desc":
            filtered.sort(key=lambda x: (x["latest_value"] is not None, x["latest_value"] or -1), reverse=True)
        elif sort_by == "latest_value_asc":
            filtered.sort(key=lambda x: (x["latest_value"] is None, x["latest_value"] if x["latest_value"] is not None else 0))
        elif sort_by == "total_6m_desc":
            filtered.sort(key=lambda x: x["total_6m_value"], reverse=True)
        elif sort_by == "mom_pct_asc":
            filtered.sort(key=lambda x: (x["mom_pct"] is None, x["mom_pct"] if x["mom_pct"] is not None else 999999))
        elif sort_by == "last_visit_desc":
            filtered.sort(key=lambda x: (x["last_visit_date"] is not None, x["last_visit_date"] or ""), reverse=True)
        elif sort_by == "last_visit_asc":
            filtered.sort(key=lambda x: (x["last_visit_date"] is not None, x["last_visit_date"] or "9999-99-99"))
        elif sort_by == "name_asc":
            filtered.sort(key=lambda x: x["outlet_name"].lower())
        elif sort_by == "code_asc":
            filtered.sort(key=lambda x: x["outlet_code"])

        total = len(filtered)
        start = (page - 1) * page_size
        end = start + page_size
        return {
            "total": total,
            "page": page,
            "page_size": page_size,
            "items": filtered[start:end],
            "latest_month": self.latest_month,
            "prev_month": self.prev_month,
        }

    def _build_discussion_points(self, o: Dict[str, Any], hist_visits: List[Dict[str, Any]], open_fus: List[Dict[str, Any]]) -> List[str]:
        points: List[str] = []
        if o["activity_status"] == "Active" and o["is_declining"] and o["mom_pct"] is not None:
            points.append(
                f"Billing declined {abs(o['mom_pct']):.1f}% MoM from {o['prev_month']} to {o['latest_month']} — ask what caused lower purchase volume."
            )
        elif o["activity_status"] == "Stopped":
            last_m = o["last_billed_month"] or "earlier"
            points.append(
                f"Outlet last billed positively in {last_m} and has no positive billing in {o['latest_month']} — explore reasons for pausing orders."
            )
        elif o["activity_status"] == "Never Billed":
            points.append(
                f"Zero billing records exist in the available 6-month history ({self.billing_months[0]} to {self.latest_month}) — confirm whether the outlet is still active and buying from another distributor."
            )
        elif o["activity_status"] == "Active" and o["mom_pct"] is not None and o["mom_pct"] > 0:
            points.append(
                f"Billing grew {o['mom_pct']:.1f}% MoM in {o['latest_month']} — review fast-moving models and confirm replenishment plan."
            )

        if o["status_mismatch"]:
            points.append(
                f"Data discrepancy: outlets.csv Status is '{o['crm_status']}', whereas billing activity in {o['latest_month']} classifies it as '{o['activity_status']}'. Verify current status on-site."
            )

        recent_remarks = [v["remarks"] for v in hist_visits[:3] if v["remarks"]]
        if recent_remarks:
            points.append(f"Recent historical visit remark(s): {', '.join(dict.fromkeys(recent_remarks))}.")

        if open_fus:
            points.append(f"{len(open_fus)} open follow-up commitment(s) exist for this outlet — review status before leaving.")

        if o["suspected_duplicate_codes"]:
            points.append(
                f"Possible duplicate master record sharing name/town/owner with {', '.join(o['suspected_duplicate_codes'])} — confirm the exact Outlet Code at the counter."
            )

        if o["credit_days_label"] != "Not specified":
            points.append(
                f"Agreed credit terms in source file: {o['credit_days_label']} (actual outstanding receivable balance is not supplied in the CSV)."
            )
        return points[:6]

    def get_outlet_profile(self, code: str) -> Optional[Dict[str, Any]]:
        oc = code.strip().upper()
        o = self.outlet_by_code.get(oc)
        if not o:
            return None
        bmap = self.billing_by_outlet.get(oc, {})
        history = []
        prev_val: Optional[float] = None
        for m in self.billing_months:
            rec = bmap.get(m)
            val = rec["value"] if rec else None
            units = rec["units"] if rec else None
            row_exists = rec is not None
            is_zero = bool(rec and rec["value"] == 0)
            mom_pct = None
            if val is not None and prev_val is not None and prev_val > 0:
                mom_pct = round(((val - prev_val) / prev_val) * 100.0, 1)
            history.append({
                "month": m,
                "row_exists": row_exists,
                "is_zero_row": is_zero,
                "units": units,
                "value": val,
                "avg_unit_price": round(val / units) if (val and units and units > 0) else None,
                "mom_pct_vs_prev_billed": mom_pct,
            })
            if val is not None:
                prev_val = val
            else:
                prev_val = None

        hist_visits = self.hist_visits_by_outlet.get(oc, [])
        app_visits = self.list_app_visits(outlet_code=oc)
        follow_ups = self.list_follow_ups(outlet_code=oc)
        open_fus = [f for f in follow_ups if f["status"] == "open"]
        tpl_type, tpl_items = self.get_checklist_for_type(o["outlet_type"])

        # Duplicate details
        dup_refs = []
        for dc in o["suspected_duplicate_codes"]:
            d_o = self.outlet_by_code.get(dc)
            if d_o:
                dup_refs.append({
                    "outlet_code": d_o["outlet_code"],
                    "outlet_name": d_o["outlet_name"],
                    "activity_status": d_o["activity_status"],
                    "latest_value": d_o["latest_value"],
                    "shares_exact_coords": dc in o["shares_exact_coords_with"],
                })

        enriched = self._enrich_outlet_with_app_state(o, {oc: app_visits}, {oc: len(open_fus)})
        bdm = self.bdm_by_code.get(o["assigned_bdm_code"] or "")
        return {
            "outlet": enriched,
            "bdm": bdm,
            "billing_history": history,
            "billing_months": self.billing_months,
            "checklist_template": {"outlet_type": tpl_type, "items": tpl_items},
            "discussion_points": self._build_discussion_points(o, hist_visits, open_fus),
            "historical_visits": hist_visits[:50],
            "historical_visits_total": len(hist_visits),
            "app_visits": app_visits,
            "follow_ups": follow_ups,
            "suspected_duplicates": dup_refs,
            "source_note": {
                "billing_period": f"{self.billing_months[0]} to {self.latest_month}",
                "outstanding_balance_available": False,
                "outstanding_note": "outlets.csv includes Credit Days terms only; actual outstanding invoice balances are not supplied in the assignment CSVs.",
            },
        }

    def get_dashboard(self, bdm_code: str, selected_date: str) -> Dict[str, Any]:
        selected_bdm = self.bdm_by_code.get(bdm_code)
        if bdm_code == "all" or not selected_bdm:
            scoped_outlets = self.outlets
            bdm_filter = None
        else:
            scoped_outlets = [o for o in self.outlets if o["assigned_bdm_code"] == bdm_code]
            bdm_filter = bdm_code

        active_outlets = [o for o in scoped_outlets if o["activity_status"] == "Active"]
        stopped_outlets = [o for o in scoped_outlets if o["activity_status"] == "Stopped"]
        never_billed_outlets = [o for o in scoped_outlets if o["activity_status"] == "Never Billed"]
        declining_outlets = sorted(
            [o for o in scoped_outlets if o["is_declining"]],
            key=lambda x: (x["mom_diff"] if x["mom_diff"] is not None else 0),
        )

        app_visits = self.list_app_visits(bdm_code=bdm_filter)
        drafts = [v for v in app_visits if v["status"] == "draft"]
        completed_all = [v for v in app_visits if v["status"] == "completed"]
        completed_on_date = [v for v in completed_all if v["visit_date"] == selected_date]

        planned = self.list_planned_visits(bdm_code=bdm_filter, plan_date=selected_date)
        completed_codes_today = {v["outlet_code"] for v in completed_on_date}
        draft_codes = {v["outlet_code"] for v in drafts}
        for p in planned:
            if p["outlet_code"] in completed_codes_today:
                p["visit_status"] = "completed"
            elif p["outlet_code"] in draft_codes:
                p["visit_status"] = "in_progress"
            else:
                p["visit_status"] = "pending"
        pending_planned = sum(1 for p in planned if p["visit_status"] != "completed")

        follow_ups = self.list_follow_ups(bdm_code=bdm_filter)
        open_fus = [f for f in follow_ups if f["status"] == "open"]
        overdue_fus = [f for f in open_fus if f["timing"] == "overdue"]
        due_today_fus = [f for f in open_fus if f["timing"] == "today"]
        upcoming_fus = [f for f in open_fus if f["timing"] == "upcoming"]

        # Recent historical visits for this BDM (keep separated from app visits!)
        hist_recent = [
            v for v in self.historical_visits
            if (not bdm_filter or v["bdm_code"] == bdm_filter)
        ][:8]

        # Monthly billing trend for this territory
        scope_codes = {o["outlet_code"] for o in scoped_outlets}
        monthly_trend = []
        for m in self.billing_months:
            val = 0.0
            units = 0
            active_n = 0
            for oc in scope_codes:
                rec = self.billing_by_outlet.get(oc, {}).get(m)
                if rec:
                    val += rec["value"]
                    units += rec["units"]
                    if rec["value"] > 0:
                        active_n += 1
            monthly_trend.append({
                "month": m,
                "value": val,
                "units": units,
                "active_outlets": active_n,
            })

        return {
            "bdm": selected_bdm,
            "bdm_code": bdm_code if selected_bdm else "all",
            "selected_date": selected_date,
            "latest_month": self.latest_month,
            "prev_month": self.prev_month,
            "kpis": {
                "assigned_outlets": len(scoped_outlets),
                "active_billing_outlets": len(active_outlets),
                "inactive_billing_outlets": len(stopped_outlets) + len(never_billed_outlets),
                "stopped_outlets": len(stopped_outlets),
                "never_billed_outlets": len(never_billed_outlets),
                "declining_outlets": len(declining_outlets),
                "planned_visits_today": len(planned),
                "completed_visits_today": len(completed_on_date),
                "completed_app_visits_total": len(completed_all),
                "pending_visits_today": pending_planned,
                "draft_visits": len(drafts),
                "follow_ups_open": len(open_fus),
                "follow_ups_overdue": len(overdue_fus),
                "follow_ups_due_today": len(due_today_fus),
                "follow_ups_upcoming": len(upcoming_fus),
            },
            "planned_visits": planned,
            "draft_visits": drafts,
            "recent_app_visits": app_visits[:8],
            "recent_historical_visits": hist_recent,
            "due_follow_ups": sorted(open_fus, key=lambda x: x["due_date"])[:6],
            "priority_declining": declining_outlets[:6],
            "monthly_trend": monthly_trend,
        }

    def query_visits(self, params: Dict[str, str]) -> Dict[str, Any]:
        source = (params.get("source") or "all").strip()
        bdm = (params.get("bdm") or "").strip()
        outlet = (params.get("outlet") or "").strip().upper()
        status = (params.get("status") or "all").strip()
        month = (params.get("month") or "all").strip()
        search = (params.get("search") or "").strip().lower()
        page = max(1, int(params.get("page") or 1))
        page_size = min(200, max(10, int(params.get("page_size") or 30)))

        rows: List[Dict[str, Any]] = []
        if source in ("all", "app"):
            avs = self.list_app_visits(
                bdm_code=bdm if bdm and bdm != "all" else None,
                outlet_code=outlet or None,
                status=status if status in ("draft", "completed") else None,
            )
            for v in avs:
                if month != "all" and not (v["visit_date"] or "").startswith(month):
                    continue
                if search:
                    hay = f"{v['id']} {v['outlet_code']} {v['outlet_name']} {v['bdm_name']} {v['notes_discussion']} {v['notes_challenges']}".lower()
                    if search not in hay:
                        continue
                rows.append(v)

        if source in ("all", "historical") and status not in ("draft",):
            for v in self.historical_visits:
                if bdm and bdm != "all" and v["bdm_code"] != bdm:
                    continue
                if outlet and v["outlet_code"] != outlet:
                    continue
                if month != "all" and v["visit_month"] != month:
                    continue
                if search:
                    hay = f"{v['id']} {v['outlet_code']} {v['outlet_name']} {v['bdm_name']} {v['purpose']} {v['remarks']}".lower()
                    if search not in hay:
                        continue
                rows.append(v)

        # Keep app visits sorted first if source == 'all', otherwise chronological desc
        if source == "all":
            rows.sort(key=lambda x: (1 if x["source"] == "app" else 0, x.get("visit_date") or "", x.get("id") or ""), reverse=True)

        total = len(rows)
        start = (page - 1) * page_size
        end = start + page_size
        app_total = len(self.list_app_visits())
        return {
            "total": total,
            "page": page,
            "page_size": page_size,
            "app_total": app_total,
            "historical_total": len(self.historical_visits),
            "items": rows[start:end],
        }

    def get_management_summary(self) -> Dict[str, Any]:
        # Monthly billing series
        billing_trend = []
        prev_val: Optional[float] = None
        for m in self.billing_months:
            total_val = 0.0
            total_units = 0
            row_count = 0
            pos_outlets = 0
            zero_rows = 0
            for r in self.billing_rows:
                if r["month"] == m:
                    row_count += 1
                    total_val += r["value"]
                    total_units += r["units"]
                    if r["value"] > 0:
                        pos_outlets += 1
                    else:
                        zero_rows += 1
            mom_val_pct = round(((total_val - prev_val) / prev_val) * 100.0, 1) if (prev_val and prev_val > 0) else None
            billing_trend.append({
                "month": m,
                "active_outlets": pos_outlets,
                "rows_present": row_count,
                "zero_rows": zero_rows,
                "units": total_units,
                "value": total_val,
                "avg_value_per_active": round(total_val / pos_outlets) if pos_outlets else 0,
                "mom_value_pct": mom_val_pct,
            })
            prev_val = total_val

        active_outlets = [o for o in self.outlets if o["activity_status"] == "Active"]
        stopped_outlets = [o for o in self.outlets if o["activity_status"] == "Stopped"]
        never_billed_outlets = [o for o in self.outlets if o["activity_status"] == "Never Billed"]
        declining_outlets = sorted(
            [o for o in self.outlets if o["is_declining"]],
            key=lambda x: (x["mom_diff"] if x["mom_diff"] is not None else 0),
        )

        # Feb -> Jul churn calculation
        feb_m = self.billing_months[0] if self.billing_months else ""
        feb_pos = {oc for oc, bm in self.billing_by_outlet.items() if bm.get(feb_m, {}).get("value", 0) > 0}
        jul_pos = {oc for oc, bm in self.billing_by_outlet.items() if bm.get(self.latest_month, {}).get("value", 0) > 0}

        # Historical visits by month
        visit_trend = []
        for m in self.visit_months:
            mv = [v for v in self.historical_visits if v["visit_month"] == m]
            durs = [v["duration_mins"] for v in mv if v["duration_mins"] is not None]
            visit_trend.append({
                "month": m,
                "historical_visits": len(mv),
                "unique_outlets": len({v["outlet_code"] for v in mv}),
                "avg_duration_mins": round(sum(durs) / len(durs), 1) if durs else 0,
                "short_visits_le_5": sum(1 for d in durs if d <= 5),
                "missing_remarks": sum(1 for v in mv if not v["remarks"]),
            })

        # Visit allocation vs billing activity (key business insight!)
        visit_alloc = {
            "active": {"outlets": len(active_outlets), "visits": 0},
            "stopped": {"outlets": len(stopped_outlets), "visits": 0},
            "never_billed": {"outlets": len(never_billed_outlets), "visits": 0},
        }
        for v in self.historical_visits:
            o = self.outlet_by_code.get(v["outlet_code"])
            if not o:
                continue
            if o["activity_status"] == "Active":
                visit_alloc["active"]["visits"] += 1
            elif o["activity_status"] == "Stopped":
                visit_alloc["stopped"]["visits"] += 1
            else:
                visit_alloc["never_billed"]["visits"] += 1
        for k, d in visit_alloc.items():
            d["avg_visits_per_outlet"] = round(d["visits"] / d["outlets"], 2) if d["outlets"] else 0
            d["pct_of_visits"] = round(d["visits"] / len(self.historical_visits) * 100, 1) if self.historical_visits else 0

        # App visits & follow-ups
        app_visits = self.list_app_visits()
        app_completed = [v for v in app_visits if v["status"] == "completed"]
        app_drafts = [v for v in app_visits if v["status"] == "draft"]
        all_fus = self.list_follow_ups()
        open_fus = [f for f in all_fus if f["status"] == "open"]
        done_fus = [f for f in all_fus if f["status"] == "completed"]
        overdue_fus = [f for f in open_fus if f["timing"] == "overdue"]

        # Territory / BDM coverage table (neutral operational facts — NO ranking scores!)
        coverage = []
        for b in self.bdms:
            bc = b["bdm_code"]
            t_outlets = [o for o in self.outlets if o["assigned_bdm_code"] == bc]
            t_active = sum(1 for o in t_outlets if o["activity_status"] == "Active")
            t_stopped = sum(1 for o in t_outlets if o["activity_status"] == "Stopped")
            t_never = sum(1 for o in t_outlets if o["activity_status"] == "Never Billed")
            t_jul_val = sum((o["latest_value"] or 0.0) for o in t_outlets)
            t_hist_v = sum(1 for v in self.historical_visits if v["bdm_code"] == bc)
            t_hist_cross = sum(1 for v in self.historical_visits if v["bdm_code"] == bc and v["is_cross_territory"])
            t_hist_never = sum(
                1 for v in self.historical_visits
                if v["bdm_code"] == bc and self.outlet_by_code.get(v["outlet_code"], {}).get("activity_status") == "Never Billed"
            )
            t_app_done = sum(1 for v in app_completed if v["bdm_code"] == bc)
            t_fu_open = sum(1 for f in open_fus if f["bdm_code"] == bc)
            coverage.append({
                "bdm_code": bc,
                "bdm_name": b["name"],
                "territory": b["territory"],
                "assigned_outlets": len(t_outlets),
                "active_outlets": t_active,
                "stopped_outlets": t_stopped,
                "never_billed_outlets": t_never,
                "latest_billing_value": t_jul_val,
                "historical_visits": t_hist_v,
                "historical_cross_territory_visits": t_hist_cross,
                "historical_visits_to_never_billed_pct": round((t_hist_never / t_hist_v) * 100, 1) if t_hist_v else 0,
                "app_visits_completed": t_app_done,
                "open_follow_ups": t_fu_open,
            })

        return {
            "latest_month": self.latest_month,
            "prev_month": self.prev_month,
            "first_month": feb_m,
            "kpis": {
                "total_outlets": len(self.outlets),
                "suspected_duplicate_groups": len(self.duplicate_groups),
                "total_bdms": len(self.bdms),
                "active_billing_outlets": len(active_outlets),
                "inactive_outlets_total": len(stopped_outlets) + len(never_billed_outlets),
                "stopped_outlets": len(stopped_outlets),
                "never_billed_outlets": len(never_billed_outlets),
                "declining_outlets": len(declining_outlets),
                "churned_feb_to_jul": len(feb_pos - jul_pos),
                "new_or_restarted_jul": len(jul_pos - feb_pos),
                "feb_active_outlets": len(feb_pos),
                "latest_month_value": billing_trend[-1]["value"] if billing_trend else 0,
                "latest_month_units": billing_trend[-1]["units"] if billing_trend else 0,
                "historical_visits": len(self.historical_visits),
                "app_visits_completed": len(app_completed),
                "app_visits_draft": len(app_drafts),
                "follow_ups_total": len(all_fus),
                "follow_ups_completed": len(done_fus),
                "follow_ups_open": len(open_fus),
                "follow_ups_overdue": len(overdue_fus),
            },
            "billing_trend": billing_trend,
            "visit_trend": visit_trend,
            "visit_allocation": visit_alloc,
            "territory_coverage": coverage,
            "declining_outlets": declining_outlets[:25],
            "duplicate_groups": self.duplicate_groups,
            "data_quality": self.data_quality,
            "limitations": self.limitations,
        }

    def get_bootstrap(self) -> Dict[str, Any]:
        outlet_types = sorted({o["outlet_type"] for o in self.outlets})
        territories = sorted({o["territory"] for o in self.outlets})
        crm_statuses = sorted({o["crm_status"] for o in self.outlets})
        return {
            "bdms": self.bdms,
            "outlet_types": outlet_types,
            "territories": territories,
            "crm_statuses": crm_statuses,
            "billing_months": self.billing_months,
            "latest_month": self.latest_month,
            "prev_month": self.prev_month,
            "visit_months": self.visit_months,
            "checklists": self.get_checklists(),
            "totals": {
                "outlets": len(self.outlets),
                "bdms": len(self.bdms),
                "billing_rows": len(self.billing_rows),
                "historical_visits": len(self.historical_visits),
            },
            "today_iso": date.today().isoformat(),
            "storage_mode": "local_sqlite",
        }
