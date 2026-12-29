"""Lightweight local HTTP server for the Retail Outlet Visit Management System.

Uses only Python standard library modules (http.server, json, sqlite3, csv).
Run with: python server.py
Then open: http://127.0.0.1:8000
"""

from __future__ import annotations

import csv
import io
import json
import mimetypes
import os
import sys
import traceback
from datetime import date
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any, Dict
from urllib.parse import parse_qs, unquote, urlparse

from data_engine import DataStore

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")

# Ensure clean MIME types on Windows
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/svg+xml", ".svg")

STORE = DataStore()


class AppHandler(BaseHTTPRequestHandler):
    def log_message(self, format: str, *args: Any) -> None:
        # Concise request logging
        if "/api/" in (args[0] if args else ""):
            sys.stderr.write(f"[API] {format % args}\n")

    def _send_json(self, data: Any, status: int = HTTPStatus.OK) -> None:
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _send_error_json(self, message: str, status: int = HTTPStatus.BAD_REQUEST) -> None:
        self._send_json({"error": message}, status=status)

    def _read_json_body(self) -> Dict[str, Any]:
        length = int(self.headers.get("Content-Length") or 0)
        if length == 0:
            return {}
        raw = self.rfile.read(length)
        return json.loads(raw.decode("utf-8"))

    def _serve_static(self, rel_path: str) -> None:
        clean = os.path.normpath(unquote(rel_path)).lstrip("\\/")
        target = os.path.join(STATIC_DIR, clean)
        if not os.path.abspath(target).startswith(os.path.abspath(STATIC_DIR)):
            self._send_error_json("Forbidden", HTTPStatus.FORBIDDEN)
            return
        if os.path.isdir(target) or not os.path.exists(target):
            target = os.path.join(STATIC_DIR, "index.html")
        mime, _ = mimetypes.guess_type(target)
        mime = mime or "application/octet-stream"
        with open(target, "rb") as f:
            content = f.read()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", f"{mime}; charset=utf-8" if mime.startswith("text/") or mime.endswith("javascript") or mime.endswith("svg+xml") else mime)
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(content)

    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/") or "/"
        qs = {k: v[0] for k, v in parse_qs(parsed.query).items()}

        try:
            if path == "/api/bootstrap":
                self._send_json(STORE.get_bootstrap())
            elif path == "/api/dashboard":
                bdm = qs.get("bdm", "BDM008")
                sel_date = qs.get("date", date.today().isoformat())
                self._send_json(STORE.get_dashboard(bdm, sel_date))
            elif path == "/api/outlets":
                self._send_json(STORE.query_outlets(qs))
            elif path.startswith("/api/outlets/"):
                code = unquote(path[len("/api/outlets/"):])
                prof = STORE.get_outlet_profile(code)
                if not prof:
                    self._send_error_json("Outlet not found", HTTPStatus.NOT_FOUND)
                else:
                    self._send_json(prof)
            elif path == "/api/visits":
                self._send_json(STORE.query_visits(qs))
            elif path.startswith("/api/visits/app/"):
                vid = unquote(path[len("/api/visits/app/"):])
                v = STORE.get_app_visit(vid)
                if not v:
                    self._send_error_json("Visit not found", HTTPStatus.NOT_FOUND)
                else:
                    self._send_json(v)
            elif path == "/api/follow-ups":
                items = STORE.list_follow_ups(
                    bdm_code=None if qs.get("bdm") in (None, "", "all") else qs.get("bdm"),
                    outlet_code=qs.get("outlet") or None,
                    status=qs.get("status", "all"),
                    priority=qs.get("priority", "all"),
                )
                self._send_json({"items": items, "total": len(items)})
            elif path == "/api/planned-visits":
                items = STORE.list_planned_visits(
                    bdm_code=None if qs.get("bdm") in (None, "", "all") else qs.get("bdm"),
                    plan_date=qs.get("date") or None,
                )
                self._send_json({"items": items, "total": len(items)})
            elif path == "/api/management":
                self._send_json(STORE.get_management_summary())
            elif path == "/api/checklists":
                self._send_json(STORE.get_checklists())
            elif path == "/api/export/visits.csv":
                self._export_app_visits_csv()
            elif path.startswith("/api/"):
                self._send_error_json("API route not found", HTTPStatus.NOT_FOUND)
            else:
                self._serve_static("index.html" if path == "/" else path)
        except ValueError as e:
            self._send_error_json(str(e), HTTPStatus.BAD_REQUEST)
        except Exception as e:
            traceback.print_exc()
            self._send_error_json(f"Internal server error: {e}", HTTPStatus.INTERNAL_SERVER_ERROR)

    def _export_app_visits_csv(self) -> None:
        visits = STORE.list_app_visits()
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow([
            "Visit ID", "Status", "Outlet Code", "Outlet Name", "Outlet Type", "Territory",
            "BDM Code", "BDM Name", "Started At", "Completed At",
            "Checklist Completed", "Checklist Total",
            "Discussion", "Challenges", "Support Required", "Next Steps",
            "Order Placed", "Order Value (INR)", "Payment Collected", "Payment Amount (INR)",
            "Outstanding Discussed (INR)", "Reason No Order",
            "Location Status", "GPS Lat", "GPS Lng", "GPS Accuracy (m)", "Manual Confirmed",
        ])
        for v in visits:
            writer.writerow([
                v["id"], v["status"], v["outlet_code"], v["outlet_name"], v["outlet_type"], v["territory"],
                v["bdm_code"], v["bdm_name"], v["started_at"], v["completed_at"] or "",
                v["checklist_completed"], v["checklist_total"],
                v["notes_discussion"], v["notes_challenges"], v["notes_support"], v["notes_next_steps"],
                v["order_placed"], v["order_value"] if v["order_value"] is not None else "",
                v["payment_collected"], v["payment_amount"] if v["payment_amount"] is not None else "",
                v["outstanding_discussed"] if v["outstanding_discussed"] is not None else "",
                v["reason_no_order"],
                v["location_status"], v["gps_lat"] or "", v["gps_lng"] or "", v["gps_accuracy"] or "",
                "Yes" if v["manual_confirmed"] else "No",
            ])
        data = buf.getvalue().encode("utf-8-sig")
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", "text/csv; charset=utf-8")
        self.send_header("Content-Disposition", 'attachment; filename="app-recorded-visits.csv"')
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/")
        try:
            body = self._read_json_body()
            if path == "/api/visits/app":
                created = STORE.create_app_visit(body)
                self._send_json(created, HTTPStatus.CREATED)
            elif path == "/api/follow-ups":
                created = STORE.create_follow_up(body)
                self._send_json(created, HTTPStatus.CREATED)
            elif path == "/api/planned-visits":
                created = STORE.create_planned_visit(body)
                self._send_json(created, HTTPStatus.CREATED)
            else:
                self._send_error_json("API route not found", HTTPStatus.NOT_FOUND)
        except ValueError as e:
            self._send_error_json(str(e), HTTPStatus.BAD_REQUEST)
        except Exception as e:
            traceback.print_exc()
            self._send_error_json(f"Internal server error: {e}", HTTPStatus.INTERNAL_SERVER_ERROR)

    def do_PUT(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/")
        try:
            body = self._read_json_body()
            if path.startswith("/api/visits/app/"):
                vid = unquote(path[len("/api/visits/app/"):])
                updated = STORE.update_app_visit(vid, body)
                self._send_json(updated)
            elif path.startswith("/api/follow-ups/"):
                fid = unquote(path[len("/api/follow-ups/"):])
                updated = STORE.update_follow_up(fid, body)
                self._send_json(updated)
            elif path.startswith("/api/checklists/"):
                otype = unquote(path[len("/api/checklists/"):])
                updated = STORE.update_checklist(otype, body.get("items", []))
                self._send_json(updated)
            else:
                self._send_error_json("API route not found", HTTPStatus.NOT_FOUND)
        except KeyError as e:
            self._send_error_json(str(e), HTTPStatus.NOT_FOUND)
        except ValueError as e:
            self._send_error_json(str(e), HTTPStatus.BAD_REQUEST)
        except Exception as e:
            traceback.print_exc()
            self._send_error_json(f"Internal server error: {e}", HTTPStatus.INTERNAL_SERVER_ERROR)

    def do_DELETE(self) -> None:
        parsed = urlparse(self.path)
        path = parsed.path.rstrip("/")
        try:
            if path.startswith("/api/visits/app/"):
                vid = unquote(path[len("/api/visits/app/"):])
                STORE.delete_app_visit(vid)
                self._send_json({"deleted": True, "id": vid})
            elif path.startswith("/api/follow-ups/"):
                fid = unquote(path[len("/api/follow-ups/"):])
                STORE.delete_follow_up(fid)
                self._send_json({"deleted": True, "id": fid})
            elif path.startswith("/api/planned-visits/"):
                pid = unquote(path[len("/api/planned-visits/"):])
                STORE.delete_planned_visit(pid)
                self._send_json({"deleted": True, "id": pid})
            else:
                self._send_error_json("API route not found", HTTPStatus.NOT_FOUND)
        except Exception as e:
            traceback.print_exc()
            self._send_error_json(f"Internal server error: {e}", HTTPStatus.INTERNAL_SERVER_ERROR)


def run() -> None:
    port = int(os.environ.get("PORT", "8000"))
    host = os.environ.get("HOST", "127.0.0.1")
    server = ThreadingHTTPServer((host, port), AppHandler)
    print("==========================================================")
    print("  Intersect Retail Outlet Visit Management System")
    print(f"  Loaded: {len(STORE.outlets)} outlets | {len(STORE.bdms)} BDMs | "
          f"{len(STORE.billing_rows)} billing rows | {len(STORE.historical_visits)} visits")
    print(f"  Local URL: http://{host}:{port}")
    print("  Press Ctrl+C to stop.")
    print("==========================================================")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server...")
        server.server_close()


if __name__ == "__main__":
    run()
