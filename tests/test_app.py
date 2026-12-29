"""Automated verification tests for data loading, analytics, API, and persistence."""

import json
import os
import sys
import tempfile
import unittest
from datetime import date, timedelta

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if ROOT not in sys.path:
    sys.path.insert(0, ROOT)

from data_engine import DataStore, DATA_DIR


class TestFieldVisitDataEngine(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.db_path = os.path.join(self.tmpdir.name, "test_app.db")
        self.store = DataStore(data_dir=DATA_DIR, db_path=self.db_path)

    def tearDown(self) -> None:
        self.tmpdir.cleanup()

    def test_source_csv_counts_and_integrity(self) -> None:
        boot = self.store.get_bootstrap()
        self.assertEqual(boot["totals"]["outlets"], 820)
        self.assertEqual(boot["totals"]["bdms"], 12)
        self.assertEqual(boot["totals"]["billing_rows"], 2142)
        self.assertEqual(boot["totals"]["historical_visits"], 5904)
        self.assertEqual(boot["latest_month"], "2026-07")
        self.assertEqual(boot["prev_month"], "2026-06")
        self.assertEqual(len(boot["billing_months"]), 6)
        self.assertEqual(len(boot["visit_months"]), 3)

    def test_duplicate_flagging_and_zero_row_handling(self) -> None:
        self.assertEqual(len(self.store.duplicate_groups), 23)
        o814 = self.store.get_outlet_profile("OA0814")
        self.assertIsNotNone(o814)
        dup_codes = [d["outlet_code"] for d in o814["suspected_duplicates"]]
        self.assertIn("OA0717", dup_codes)

        # OA0038 has an explicit Units=0, Value=0 row in 2026-07
        o038 = self.store.get_outlet_profile("OA0038")
        jul = [m for m in o038["billing_history"] if m["month"] == "2026-07"][0]
        self.assertTrue(jul["row_exists"])
        self.assertTrue(jul["is_zero_row"])
        self.assertEqual(jul["value"], 0.0)

    def test_outlet_oa0016_mom_calculations(self) -> None:
        p = self.store.get_outlet_profile("OA0016")
        self.assertEqual(p["outlet"]["outlet_name"], "Universal Infotech")
        self.assertEqual(p["outlet"]["territory"], "Coimbatore")
        self.assertEqual(p["outlet"]["assigned_bdm_code"], "BDM008")
        self.assertEqual(p["outlet"]["crm_status"], "Dormant")
        self.assertEqual(p["outlet"]["activity_status"], "Active")
        self.assertTrue(p["outlet"]["status_mismatch"])
        self.assertEqual(p["outlet"]["prev_value"], 1564000.0)
        self.assertEqual(p["outlet"]["latest_value"], 790000.0)
        self.assertAlmostEqual(p["outlet"]["mom_pct"], -49.5, places=1)
        self.assertEqual(len(p["billing_history"]), 6)
        self.assertFalse(p["source_note"]["outstanding_balance_available"])

    def test_outlet_search_filters_and_sorting(self) -> None:
        res = self.store.query_outlets({"search": "OA0016"})
        self.assertEqual(res["total"], 1)
        self.assertEqual(res["items"][0]["outlet_code"], "OA0016")

        res_dup = self.store.query_outlets({"duplicate": "only"})
        self.assertEqual(res_dup["total"], 46)

        res_act = self.store.query_outlets({"activity": "Active"})
        self.assertEqual(res_act["total"], 279)

        res_stopped = self.store.query_outlets({"activity": "Stopped"})
        self.assertEqual(res_stopped["total"], 213)

        res_never = self.store.query_outlets({"activity": "Never Billed"})
        self.assertEqual(res_never["total"], 328)

        res_bdm = self.store.query_outlets({"bdm": "BDM008"})
        self.assertEqual(res_bdm["total"], 85)

    def test_checklist_cap_max_5(self) -> None:
        with self.assertRaises(ValueError):
            self.store.update_checklist("General Trade", ["1", "2", "3", "4", "5", "6"])
        tpl = self.store.update_checklist("General Trade", ["A", "B", "C", "D", "E"])
        self.assertEqual(len(tpl["items"]), 5)

    def test_visit_and_followup_persistence_across_reload(self) -> None:
        # 1. Start visit draft
        v = self.store.create_app_visit({"outlet_code": "OA0016", "bdm_code": "BDM008"})
        self.assertEqual(v["status"], "draft")
        self.assertLessEqual(len(v["checklist"]), 5)
        self.assertEqual(len(v["checklist"]), 5)

        # 2. Update checklist, notes, optional commercial outcome, location confirmation
        checklist = v["checklist"]
        checklist[0]["done"] = True
        checklist[1]["done"] = True
        updated = self.store.update_app_visit(
            v["id"],
            {
                "current_stage": 4,
                "checklist": checklist,
                "notes_discussion": "Reviewed 49.5% drop from Jun to Jul.",
                "notes_challenges": "Retailer reported margin pressure.",
                "order_placed": "pending",
                "order_value": 450000,
                "manual_confirmed": True,
                "location_status": "manual_confirmed_no_gps",
            },
        )
        self.assertEqual(updated["checklist_completed"], 2)
        self.assertTrue(updated["manual_confirmed"])

        # 3. Create linked follow-up
        due = (date.today() + timedelta(days=5)).isoformat()
        fu = self.store.create_follow_up(
            {
                "outlet_code": "OA0016",
                "visit_id": v["id"],
                "bdm_code": "BDM008",
                "action": "Share Q3 scheme sheet",
                "due_date": due,
                "priority": "high",
            }
        )
        self.assertEqual(fu["status"], "open")

        # 4. Complete visit
        done_v = self.store.update_app_visit(v["id"], {"status": "completed", "current_stage": 6})
        self.assertEqual(done_v["status"], "completed")
        self.assertIsNotNone(done_v["completed_at"])

        # 5. Re-open a brand new DataStore instance pointing to same SQLite file
        reloaded = DataStore(data_dir=DATA_DIR, db_path=self.db_path)
        re_v = reloaded.get_app_visit(v["id"])
        self.assertIsNotNone(re_v)
        self.assertEqual(re_v["status"], "completed")
        self.assertEqual(re_v["checklist_completed"], 2)
        self.assertEqual(re_v["order_value"], 450000.0)
        self.assertEqual(re_v["notes_discussion"], "Reviewed 49.5% drop from Jun to Jul.")

        # 6. Mark follow-up completed and verify persistence
        reloaded.update_follow_up(fu["id"], {"status": "completed"})
        reloaded2 = DataStore(data_dir=DATA_DIR, db_path=self.db_path)
        fus = reloaded2.list_follow_ups(outlet_code="OA0016")
        self.assertEqual(len(fus), 1)
        self.assertEqual(fus[0]["status"], "completed")

    def test_management_totals_consistency(self) -> None:
        m = self.store.get_management_summary()
        k = m["kpis"]
        self.assertEqual(k["active_billing_outlets"] + k["stopped_outlets"] + k["never_billed_outlets"], 820)
        va = m["visit_allocation"]
        self.assertEqual(va["active"]["visits"] + va["stopped"]["visits"] + va["never_billed"]["visits"], 5904)
        cov_outlets = sum(c["assigned_outlets"] for c in m["territory_coverage"])
        self.assertEqual(cov_outlets, 820)
        cov_visits = sum(c["historical_visits"] for c in m["territory_coverage"])
        self.assertEqual(cov_visits, 5904)


if __name__ == "__main__":
    unittest.main(verbosity=2)
