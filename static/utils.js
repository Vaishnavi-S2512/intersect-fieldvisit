// Formatting, escaping, API client, and shared badge helpers.

export function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatINR(val, compact = false) {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return "—";
  const n = Number(val);
  if (compact) {
    const abs = Math.abs(n);
    const sign = n < 0 ? "-" : "";
    if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`;
    if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)} L`;
    if (abs >= 1e3) return `${sign}₹${(abs / 1e3).toFixed(1)}K`;
    return `${sign}₹${Math.round(abs).toLocaleString("en-IN")}`;
  }
  return `₹${Math.round(n).toLocaleString("en-IN")}`;
}

export function formatMonth(ym) {
  if (!ym || ym.length < 7) return ym || "—";
  const [y, m] = ym.split("-");
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const idx = parseInt(m, 10) - 1;
  return `${names[idx] || m} ${y}`;
}

export function formatMonthShort(ym) {
  if (!ym || ym.length < 7) return ym || "—";
  const [y, m] = ym.split("-");
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const idx = parseInt(m, 10) - 1;
  return `${names[idx] || m} '${y.slice(2)}`;
}

export function formatDateTime(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatPct(pct) {
  if (pct === null || pct === undefined || Number.isNaN(Number(pct))) return "—";
  const n = Number(pct);
  const arrow = n > 0 ? "▲" : n < 0 ? "▼" : "•";
  return `${arrow} ${n > 0 ? "+" : ""}${n.toFixed(1)}%`;
}

export function activityBadge(status) {
  if (status === "Active") return `<span class="badge badge-active">Active</span>`;
  if (status === "Stopped") return `<span class="badge badge-stopped">Stopped</span>`;
  return `<span class="badge badge-never">Never Billed</span>`;
}

export function priorityBadge(priority) {
  const p = String(priority || "medium").toLowerCase();
  if (p === "high") return `<span class="badge badge-stopped">High</span>`;
  if (p === "low") return `<span class="badge badge-never">Low</span>`;
  return `<span class="badge badge-declining">Medium</span>`;
}

export function timingBadge(timing) {
  if (timing === "overdue") return `<span class="badge badge-stopped">Overdue</span>`;
  if (timing === "today") return `<span class="badge badge-declining">Due Today</span>`;
  if (timing === "upcoming") return `<span class="badge badge-blue">Upcoming</span>`;
  if (timing === "completed") return `<span class="badge badge-active">Completed</span>`;
  return `<span class="badge badge-never">Scheduled</span>`;
}

export function locationBadge(status) {
  const map = {
    gps_and_manual_confirmed: `<span class="badge badge-active">GPS + Manual Confirmed</span>`,
    gps_captured_unconfirmed: `<span class="badge badge-blue">GPS Captured (Unconfirmed)</span>`,
    manual_confirmed_no_gps: `<span class="badge badge-declining">Manual Confirmed (No GPS)</span>`,
    denied_or_unavailable: `<span class="badge badge-stopped">Unverified (GPS Denied/Unavailable)</span>`,
    not_captured: `<span class="badge badge-never">Unverified Location</span>`,
    unverified_historical: `<span class="badge badge-source-csv">Historical (No GPS)</span>`,
  };
  return map[status] || `<span class="badge badge-never">${esc(status || "Unverified")}</span>`;
}

export function locationStatusText(status) {
  const map = {
    gps_and_manual_confirmed: "GPS supporting evidence recorded & outlet manually confirmed by BDM",
    gps_captured_unconfirmed: "GPS coordinates captured as supporting evidence; manual outlet confirmation pending",
    manual_confirmed_no_gps: "Outlet manually confirmed by BDM without GPS coordinates",
    denied_or_unavailable: "Location permission denied or unavailable — visit continued with unverified location",
    not_captured: "Location not captured yet",
    unverified_historical: "Imported from historical visit-log.csv (no GPS or verification data in source)",
  };
  return map[status] || "Unverified location";
}

export async function api(url, options = {}) {
  const opts = {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  };
  const res = await fetch(url, opts);
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`Invalid response from server (${res.status})`);
  }
  if (!res.ok) {
    throw new Error((data && data.error) || `Request failed (${res.status})`);
  }
  return data;
}

export function showToast(message, type = "info") {
  const container = document.getElementById("toastContainer");
  if (!container) return;
  const el = document.createElement("div");
  el.className = `toast ${type === "success" ? "toast-success" : type === "error" ? "toast-error" : ""}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

export function openModal(title, bodyHtml) {
  document.getElementById("modalTitle").textContent = title;
  document.getElementById("modalBody").innerHTML = bodyHtml;
  document.getElementById("modalOverlay").classList.remove("hidden");
}

export function closeModal() {
  document.getElementById("modalOverlay").classList.add("hidden");
}
