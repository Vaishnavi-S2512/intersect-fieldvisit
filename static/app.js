import {
  esc, formatINR, formatMonth, formatMonthShort, formatDateTime, formatPct,
  activityBadge, priorityBadge, timingBadge, locationBadge, locationStatusText,
  api, showToast, openModal, closeModal,
} from "./utils.js";
import {
  bindChartTooltips, renderDualTrendChart, renderOutletBillingChart,
  renderTerritoryBarChart, renderVisitTrendChart,
} from "./charts.js";

const state = {
  bootstrap: null,
  selectedBdm: localStorage.getItem("intersect_bdm") || "BDM008", // Default: Sathya N (Coimbatore, home to demo outlet OA0016)
  selectedDate: "",
  outletFilters: {
    search: "",
    bdm: "scope", // "scope" follows global BDM selector, or "all", or specific BDM code
    territory: "all",
    type: "all",
    activity: "all",
    crm_status: "all",
    duplicate: "all",
    declining: false,
    sort: "latest_value_desc",
    page: 1,
  },
  historyFilters: {
    source: "all",
    bdm: "all",
    month: "all",
    status: "all",
    search: "",
    page: 1,
  },
  followupFilters: {
    bdm: "scope",
    status: "all",
    priority: "all",
  },
  activeVisit: null,
  activeVisitProfile: null,
  visitSaveTimer: null,
  visitDirty: false,
};

const viewRoot = () => document.getElementById("viewRoot");

function currentBdmObj() {
  if (!state.bootstrap) return null;
  if (state.selectedBdm === "all") return null;
  return state.bootstrap.bdms.find((b) => b.bdm_code === state.selectedBdm) || null;
}

function setHeader(title, subtitle) {
  document.getElementById("topbarTitle").textContent = title;
  document.getElementById("topbarSubtitle").textContent = subtitle;
}

function setActiveNav(key) {
  document.querySelectorAll("[data-nav]").forEach((el) => {
    el.classList.toggle("active", el.getAttribute("data-nav") === key);
  });
}

function closeMobileDrawer() {
  document.getElementById("sidebar").classList.remove("open");
  document.getElementById("sidebarBackdrop").classList.add("hidden");
}

async function refreshNavBadges() {
  try {
    const bdmParam = state.selectedBdm === "all" ? "all" : state.selectedBdm;
    const [fus, drafts] = await Promise.all([
      api(`/api/follow-ups?bdm=${encodeURIComponent(bdmParam)}&status=open`),
      api(`/api/visits?source=app&status=draft&bdm=${encodeURIComponent(bdmParam)}`),
    ]);
    const fuBadge = document.getElementById("navFollowupCount");
    if (fuBadge) {
      if (fus.total > 0) {
        fuBadge.textContent = String(fus.total);
        fuBadge.classList.remove("hidden");
      } else {
        fuBadge.classList.add("hidden");
      }
    }
    const draftBadge = document.getElementById("navDraftBadge");
    if (draftBadge) {
      draftBadge.classList.toggle("hidden", (drafts.total || 0) === 0);
    }
  } catch {
    // non-fatal badge update
  }
}

function populateGlobalBdmSelect() {
  const sel = document.getElementById("globalBdmSelect");
  const bdms = state.bootstrap.bdms;
  sel.innerHTML =
    `<option value="all">All 12 BDMs</option>` +
    bdms
      .map(
        (b) =>
          `<option value="${esc(b.bdm_code)}" ${b.bdm_code === state.selectedBdm ? "selected" : ""}>${esc(b.name)} (${esc(b.territory)})</option>`
      )
      .join("");
  updateTerritoryChip();
}

function updateTerritoryChip() {
  const chip = document.getElementById("globalTerritoryChip");
  const b = currentBdmObj();
  if (b) {
    chip.textContent = `${b.territory} · ${b.bdm_code}`;
  } else {
    chip.textContent = "All Tamil Nadu (12 territories)";
  }
}

function showLoading(msg = "Loading…") {
  viewRoot().innerHTML = `<div class="loading-state"><div class="spinner"></div><div>${esc(msg)}</div></div>`;
}

function showError(err) {
  viewRoot().innerHTML = `
    <div class="alert alert-danger">
      <div><strong>Could not load view:</strong> ${esc(err.message || err)}</div>
    </div>
  `;
}

// ======================= ROUTER =======================

function parseHash() {
  const raw = (location.hash || "#/dashboard").replace(/^#/, "");
  const parts = raw.split("/").filter(Boolean);
  return { route: parts[0] || "dashboard", arg1: parts[1] ? decodeURIComponent(parts[1]) : "", arg2: parts[2] ? decodeURIComponent(parts[2]) : "" };
}

async function router() {
  closeMobileDrawer();
  const { route, arg1, arg2 } = parseHash();
  try {
    if (route === "dashboard") {
      setActiveNav("dashboard");
      await renderDashboard();
    } else if (route === "outlets") {
      setActiveNav("outlets");
      await renderOutlets();
    } else if (route === "outlet" && arg1) {
      setActiveNav("outlets");
      await renderOutletProfile(arg1);
    } else if (route === "visit") {
      setActiveNav("visit");
      if (arg1 === "new" && arg2) {
        await startNewVisitForOutlet(arg2);
      } else if (arg1) {
        await renderVisitWorkflow(arg1);
      } else {
        await renderVisitLauncher();
      }
    } else if (route === "history") {
      setActiveNav("history");
      await renderVisitHistory();
    } else if (route === "follow-ups") {
      setActiveNav("follow-ups");
      await renderFollowUps();
    } else if (route === "management") {
      setActiveNav("management");
      await renderManagement();
    } else if (route === "checklists") {
      setActiveNav("checklists");
      await renderChecklists();
    } else {
      location.hash = "#/dashboard";
    }
  } catch (err) {
    console.error(err);
    showError(err);
  }
}

// ======================= 1. BDM DASHBOARD =======================

async function renderDashboard() {
  const b = currentBdmObj();
  setHeader(
    b ? `${b.name} — Dashboard` : "All Territories — BDM Dashboard",
    b ? `Territory: ${b.territory} (${b.bdm_code}) · Plan date: ${state.selectedDate}` : `Combined view of all 12 BDMs · Plan date: ${state.selectedDate}`
  );
  showLoading("Loading BDM dashboard…");

  const data = await api(
    `/api/dashboard?bdm=${encodeURIComponent(state.selectedBdm)}&date=${encodeURIComponent(state.selectedDate)}`
  );
  const k = data.kpis;
  const lm = formatMonth(data.latest_month);
  const pm = formatMonth(data.prev_month);

  viewRoot().innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:16px">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <span class="badge badge-source-csv">Source billing: ${esc(formatMonth(state.bootstrap.billing_months[0]))} – ${esc(lm)}</span>
        <span class="badge badge-blue">Active definition: ${esc(lm)} value &gt; ₹0</span>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <label class="context-control">
          <span class="control-label">Plan Date</span>
          <input type="date" id="dashDateInput" class="select-compact" value="${esc(state.selectedDate)}" />
        </label>
        <button class="btn btn-secondary btn-sm" id="dashAddPlanBtn">+ Plan Visit</button>
      </div>
    </div>

    ${k.draft_visits > 0 ? `
      <div class="alert alert-warn mb-3">
        <div style="flex:1">
          <strong>${k.draft_visits} visit draft${k.draft_visits > 1 ? "s" : ""} in progress.</strong>
          Resume recording ${esc(data.draft_visits[0].outlet_name)} (${esc(data.draft_visits[0].outlet_code)}).
        </div>
        <a href="#/visit/${esc(data.draft_visits[0].id)}" class="btn btn-navy btn-sm">Resume Visit</a>
      </div>
    ` : ""}

    <div class="kpi-grid">
      <div class="kpi-card kpi-accent-navy">
        <div class="kpi-label"><span>Assigned Outlets</span><span class="badge badge-source-csv">CSV</span></div>
        <div class="kpi-value">${k.assigned_outlets}</div>
        <div class="kpi-meta">${b ? `In ${esc(b.territory)} territory` : "Across 12 territories"}</div>
      </div>
      <div class="kpi-card kpi-accent-green">
        <div class="kpi-label"><span>Active Billing (${esc(formatMonthShort(data.latest_month))})</span><span class="badge badge-source-csv">CSV</span></div>
        <div class="kpi-value text-emerald">${k.active_billing_outlets}</div>
        <div class="kpi-meta">${k.declining_outlets} declining vs ${esc(formatMonthShort(data.prev_month))}</div>
      </div>
      <div class="kpi-card kpi-accent-rose">
        <div class="kpi-label"><span>Inactive Outlets</span><span class="badge badge-source-csv">CSV</span></div>
        <div class="kpi-value text-rose">${k.inactive_billing_outlets}</div>
        <div class="kpi-meta">${k.stopped_outlets} stopped · ${k.never_billed_outlets} never billed</div>
      </div>
      <div class="kpi-card kpi-accent-blue">
        <div class="kpi-label"><span>Visits &amp; Follow-ups</span><span class="badge badge-source-app">APP</span></div>
        <div class="kpi-value">${k.completed_visits_today}<span style="font-size:15px;font-weight:600;color:#64748B"> / ${k.planned_visits_today}</span></div>
        <div class="kpi-meta">${k.pending_visits_today} pending · ${k.follow_ups_open} open tasks (${k.follow_ups_overdue} overdue)</div>
      </div>
    </div>

    <div class="grid-main-side mt-3">
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Today's Planned Visits <span class="badge badge-source-app">APP</span></h2>
            <div class="card-subtitle">Scheduled for ${esc(state.selectedDate)} · ${k.completed_visits_today} completed · ${k.pending_visits_today} pending</div>
          </div>
          <button class="btn btn-primary btn-sm" id="dashPlanBtn2">+ Add Outlet</button>
        </div>
        ${data.planned_visits.length === 0 ? `
          <div class="empty-state">
            <div class="empty-state-title">No visits planned for ${esc(state.selectedDate)}</div>
            <div class="mt-1">Add outlets from the directory or pick a priority declining outlet below to plan your day.</div>
            <div class="mt-2"><a href="#/outlets" class="btn btn-secondary btn-sm">Browse Outlet Directory</a></div>
          </div>
        ` : data.planned_visits.map((p) => `
          <div class="list-row">
            <div class="list-row-main">
              <div class="list-row-title">
                <a href="#/outlet/${esc(p.outlet_code)}">${esc(p.outlet_name)}</a>
                <span class="text-muted" style="font-size:12px;font-weight:500"> · ${esc(p.outlet_code)}</span>
                ${p.visit_status === "completed" ? `<span class="badge badge-active">Visited</span>` : p.visit_status === "in_progress" ? `<span class="badge badge-declining">Draft</span>` : `<span class="badge badge-never">Pending</span>`}
              </div>
              <div class="list-row-meta">${esc(p.outlet_type)} · ${esc(p.purpose)} · ${activityBadge(p.activity_status)} ${p.latest_value ? `· ${esc(formatINR(p.latest_value, true))}` : ""}</div>
            </div>
            <div class="list-row-actions">
              <a href="#/visit/new/${esc(p.outlet_code)}" class="btn btn-primary btn-sm">Start Visit</a>
              <button class="icon-btn" title="Remove from plan" data-remove-plan="${esc(p.id)}">✕</button>
            </div>
          </div>
        `).join("")}
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Follow-ups Due <span class="badge badge-source-app">APP</span></h2>
            <div class="card-subtitle">${k.follow_ups_overdue} overdue · ${k.follow_ups_due_today} today · ${k.follow_ups_upcoming} next 7 days</div>
          </div>
          <a href="#/follow-ups" class="btn btn-ghost btn-sm">View all →</a>
        </div>
        ${data.due_follow_ups.length === 0 ? `
          <div class="empty-state">
            <div class="empty-state-title">No open follow-ups</div>
            <div>Follow-ups created during visits appear here automatically.</div>
          </div>
        ` : data.due_follow_ups.map((f) => `
          <div class="list-row">
            <div class="list-row-main">
              <div class="list-row-title">${esc(f.action)}</div>
              <div class="list-row-meta">
                <a href="#/outlet/${esc(f.outlet_code)}">${esc(f.outlet_name)}</a> · Due ${esc(f.due_date)} · ${timingBadge(f.timing)} ${priorityBadge(f.priority)}
              </div>
            </div>
            <div class="list-row-actions">
              <button class="btn btn-secondary btn-sm" data-complete-fu="${esc(f.id)}">Done</button>
            </div>
          </div>
        `).join("")}
      </section>
    </div>

    <div class="grid-main-side mt-3">
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Priority Outlets: Declining Billing (${esc(pm)} → ${esc(lm)})</h2>
            <div class="card-subtitle">Outlets that billed positively in ${esc(formatMonthShort(data.prev_month))} but declined or stopped in ${esc(formatMonthShort(data.latest_month))}</div>
          </div>
          <button class="btn btn-ghost btn-sm" id="dashViewDeclining">See all →</button>
        </div>
        ${data.priority_declining.length === 0 ? `
          <div class="empty-state">No declining outlets in this scope.</div>
        ` : `
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Outlet</th>
                  <th class="text-right">${esc(formatMonthShort(data.prev_month))}</th>
                  <th class="text-right">${esc(formatMonthShort(data.latest_month))}</th>
                  <th class="text-right">MoM</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                ${data.priority_declining.map((o) => `
                  <tr class="row-clickable" data-open-outlet="${esc(o.outlet_code)}">
                    <td>
                      <div class="outlet-cell-name">${esc(o.outlet_name)}</div>
                      <div class="outlet-cell-sub">${esc(o.outlet_code)} · ${esc(o.outlet_type)} · CRM: ${esc(o.crm_status)}</div>
                    </td>
                    <td class="text-right num">${esc(formatINR(o.prev_value, true))}</td>
                    <td class="text-right num">${o.latest_value === null ? '<span class="text-muted">No row</span>' : esc(formatINR(o.latest_value, true))}</td>
                    <td class="text-right num fw-600 text-rose">${esc(formatPct(o.mom_pct))}</td>
                    <td class="text-right"><a href="#/visit/new/${esc(o.outlet_code)}" class="btn btn-primary btn-sm" onclick="event.stopPropagation()">Visit</a></td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        `}
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Territory Billing Trend <span class="badge badge-source-csv">CSV</span></h2>
            <div class="card-subtitle">6-month billing value and active outlets</div>
          </div>
        </div>
        <div class="card-pad">
          ${renderDualTrendChart(data.monthly_trend, { width: 520, height: 240 })}
        </div>
      </section>
    </div>

    <div class="grid-2 mt-3">
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Recent App Visits <span class="badge badge-source-app">APP</span></h2>
            <div class="card-subtitle">Structured visits recorded in this application (persisted in SQLite)</div>
          </div>
          <a href="#/history" class="btn btn-ghost btn-sm">History →</a>
        </div>
        ${data.recent_app_visits.length === 0 ? `
          <div class="empty-state">
            <div class="empty-state-title">No app visits recorded yet</div>
            <div>Click <strong>Start Visit</strong> on any outlet to complete your first structured visit.</div>
          </div>
        ` : data.recent_app_visits.map((v) => `
          <div class="list-row">
            <div class="list-row-main">
              <div class="list-row-title">
                <a href="#/outlet/${esc(v.outlet_code)}">${esc(v.outlet_name)}</a>
                ${v.status === "completed" ? `<span class="badge badge-active">Completed</span>` : `<span class="badge badge-declining">Draft (Stage ${v.current_stage}/6)</span>`}
              </div>
              <div class="list-row-meta">${esc(formatDateTime(v.completed_at || v.started_at))} · Checklist ${v.checklist_completed}/${v.checklist_total} · ${locationBadge(v.location_status)}</div>
            </div>
            <div class="list-row-actions">
              <a href="#/visit/${esc(v.id)}" class="btn btn-secondary btn-sm">${v.status === "draft" ? "Resume" : "Open"}</a>
            </div>
          </div>
        `).join("")}
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Recent Imported Visit Log <span class="badge badge-source-csv">CSV</span></h2>
            <div class="card-subtitle">Historical unverified records from visit-log.csv (May–Jul 2026)</div>
          </div>
          <a href="#/history" class="btn btn-ghost btn-sm">All 5,904 →</a>
        </div>
        ${data.recent_historical_visits.map((v) => `
          <div class="list-row">
            <div class="list-row-main">
              <div class="list-row-title">
                <a href="#/outlet/${esc(v.outlet_code)}">${esc(v.outlet_name)}</a>
                <span class="text-muted" style="font-size:12px;font-weight:500"> · ${esc(v.id)}</span>
              </div>
              <div class="list-row-meta">${esc(v.visit_date)} ${esc(v.check_in || "")} · ${v.duration_mins !== null ? `${v.duration_mins} min` : "No duration"} · ${esc(v.purpose)}${v.remarks ? ` · “${esc(v.remarks)}”` : ""}</div>
            </div>
          </div>
        `).join("")}
      </section>
    </div>
  `;

  bindChartTooltips(viewRoot());

  document.getElementById("dashDateInput")?.addEventListener("change", (e) => {
    state.selectedDate = e.target.value || state.bootstrap.today_iso;
    renderDashboard();
  });

  const openPlan = () => openPlanVisitModal();
  document.getElementById("dashAddPlanBtn")?.addEventListener("click", openPlan);
  document.getElementById("dashPlanBtn2")?.addEventListener("click", openPlan);

  document.getElementById("dashViewDeclining")?.addEventListener("click", () => {
    state.outletFilters.bdm = "scope";
    state.outletFilters.declining = true;
    state.outletFilters.sort = "mom_pct_asc";
    state.outletFilters.page = 1;
    location.hash = "#/outlets";
  });

  viewRoot().querySelectorAll("[data-open-outlet]").forEach((row) => {
    row.addEventListener("click", () => {
      location.hash = `#/outlet/${encodeURIComponent(row.getAttribute("data-open-outlet"))}`;
    });
  });

  viewRoot().querySelectorAll("[data-remove-plan]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await api(`/api/planned-visits/${encodeURIComponent(btn.getAttribute("data-remove-plan"))}`, { method: "DELETE" });
      showToast("Removed from planned visits");
      renderDashboard();
    });
  });

  viewRoot().querySelectorAll("[data-complete-fu]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await api(`/api/follow-ups/${encodeURIComponent(btn.getAttribute("data-complete-fu"))}`, {
        method: "PUT",
        body: JSON.stringify({ status: "completed" }),
      });
      showToast("Follow-up marked completed", "success");
      await refreshNavBadges();
      renderDashboard();
    });
  });
}

async function openPlanVisitModal(preselectedOutlet = "") {
  const bdmQuery = state.selectedBdm === "all" ? "" : state.selectedBdm;
  const listData = await api(`/api/outlets?bdm=${encodeURIComponent(bdmQuery)}&page_size=200&sort=code_asc`);
  openModal(
    "Plan Outlet Visit",
    `
    <form id="planVisitForm" class="form-grid">
      <div class="form-field form-field-full">
        <label class="form-label">Outlet</label>
        <select name="outlet_code" class="select" required>
          <option value="">Select an outlet…</option>
          ${listData.items.map((o) => `<option value="${esc(o.outlet_code)}" ${o.outlet_code === preselectedOutlet ? "selected" : ""}>${esc(o.outlet_code)} — ${esc(o.outlet_name)} (${esc(o.territory)}, ${esc(o.activity_status)})</option>`).join("")}
        </select>
      </div>
      <div class="form-field">
        <label class="form-label">Planned Date</label>
        <input type="date" name="plan_date" class="input" value="${esc(state.selectedDate)}" required />
      </div>
      <div class="form-field">
        <label class="form-label">Purpose</label>
        <select name="purpose" class="select">
          <option>Routine visit</option>
          <option>Performance review</option>
          <option>Order</option>
          <option>Collection</option>
          <option>Follow up</option>
          <option>Stock check</option>
          <option>Reactivation</option>
        </select>
      </div>
      <div class="form-field form-field-full" style="flex-direction:row;justify-content:flex-end;gap:8px;margin-top:6px">
        <button type="button" class="btn btn-secondary" id="cancelPlanBtn">Cancel</button>
        <button type="submit" class="btn btn-primary">Add to Plan</button>
      </div>
    </form>
    `
  );
  document.getElementById("cancelPlanBtn").addEventListener("click", closeModal);
  document.getElementById("planVisitForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const outletCode = fd.get("outlet_code");
    const planDate = fd.get("plan_date");
    const purpose = fd.get("purpose");
    await api("/api/planned-visits", {
      method: "POST",
      body: JSON.stringify({
        outlet_code: outletCode,
        bdm_code: state.selectedBdm === "all" ? "" : state.selectedBdm,
        plan_date: planDate,
        purpose,
      }),
    });
    closeModal();
    showToast(`Planned visit for ${outletCode} on ${planDate}`, "success");
    if (parseHash().route === "dashboard") renderDashboard();
  });
}

// ======================= 2. OUTLET DIRECTORY =======================

async function renderOutlets() {
  const f = state.outletFilters;
  const effectiveBdm = f.bdm === "scope" ? state.selectedBdm : f.bdm;
  const b = currentBdmObj();
  setHeader(
    "Outlet Directory",
    effectiveBdm === "all" ? "Showing all 820 outlet rows from outlets.csv" : `Filtered to ${b ? `${b.name} (${b.territory})` : effectiveBdm}`
  );

  const params = new URLSearchParams({
    search: f.search,
    bdm: effectiveBdm,
    territory: f.territory,
    type: f.type,
    activity: f.activity,
    crm_status: f.crm_status,
    duplicate: f.duplicate,
    declining: f.declining ? "true" : "",
    sort: f.sort,
    page: String(f.page),
    page_size: "40",
  });

  const data = await api(`/api/outlets?${params.toString()}`);
  const totalPages = Math.max(1, Math.ceil(data.total / data.page_size));

  viewRoot().innerHTML = `
    <div class="card">
      <div class="filter-bar">
        <input type="search" id="outletSearch" class="input input-search" placeholder="Search by outlet name, code (e.g. OA0016), owner or territory…" value="${esc(f.search)}" />
        <select id="fBdm" class="select" aria-label="Filter by BDM">
          <option value="scope" ${f.bdm === "scope" ? "selected" : ""}>Selected BDM (${state.selectedBdm === "all" ? "All" : esc(b ? b.name : state.selectedBdm)})</option>
          <option value="all" ${f.bdm === "all" ? "selected" : ""}>All 12 BDMs</option>
          ${state.bootstrap.bdms.map((x) => `<option value="${esc(x.bdm_code)}" ${f.bdm === x.bdm_code ? "selected" : ""}>${esc(x.name)} (${esc(x.territory)})</option>`).join("")}
        </select>
        <select id="fType" class="select" aria-label="Filter by Outlet Type">
          <option value="all">All Types</option>
          ${state.bootstrap.outlet_types.map((t) => `<option value="${esc(t)}" ${f.type === t ? "selected" : ""}>${esc(t)}</option>`).join("")}
        </select>
        <select id="fActivity" class="select" aria-label="Filter by Billing Activity">
          <option value="all" ${f.activity === "all" ? "selected" : ""}>All Billing Status</option>
          <option value="Active" ${f.activity === "Active" ? "selected" : ""}>Active (${esc(formatMonthShort(data.latest_month))} &gt; ₹0)</option>
          <option value="Stopped" ${f.activity === "Stopped" ? "selected" : ""}>Stopped Billing</option>
          <option value="Never Billed" ${f.activity === "Never Billed" ? "selected" : ""}>Never Billed (6m)</option>
        </select>
        <select id="fDup" class="select" aria-label="Filter duplicates">
          <option value="all" ${f.duplicate === "all" ? "selected" : ""}>All Records</option>
          <option value="only" ${f.duplicate === "only" ? "selected" : ""}>Suspected Duplicates (46)</option>
        </select>
        <select id="fSort" class="select" aria-label="Sort outlets">
          <option value="latest_value_desc" ${f.sort === "latest_value_desc" ? "selected" : ""}>Latest Billing (High → Low)</option>
          <option value="latest_value_asc" ${f.sort === "latest_value_asc" ? "selected" : ""}>Latest Billing (Low → High)</option>
          <option value="total_6m_desc" ${f.sort === "total_6m_desc" ? "selected" : ""}>6-Month Total (High → Low)</option>
          <option value="mom_pct_asc" ${f.sort === "mom_pct_asc" ? "selected" : ""}>Sharpest MoM Decline</option>
          <option value="last_visit_desc" ${f.sort === "last_visit_desc" ? "selected" : ""}>Last Visit (Newest)</option>
          <option value="last_visit_asc" ${f.sort === "last_visit_asc" ? "selected" : ""}>Last Visit (Oldest / None)</option>
          <option value="name_asc" ${f.sort === "name_asc" ? "selected" : ""}>Name (A–Z)</option>
          <option value="code_asc" ${f.sort === "code_asc" ? "selected" : ""}>Outlet ID (A–Z)</option>
        </select>
        <label style="display:inline-flex;align-items:center;gap:6px;font-size:12.5px;font-weight:600;color:#475569;cursor:pointer">
          <input type="checkbox" id="fDeclining" ${f.declining ? "checked" : ""} /> Declining only
        </label>
        <button class="btn btn-ghost btn-sm" id="fResetBtn">Reset</button>
      </div>

      <div style="padding:10px 18px;border-bottom:1px solid var(--border);display:flex;justify-content:space-between;align-items:center;font-size:12.5px;color:var(--text-secondary);flex-wrap:wrap;gap:8px">
        <div>Showing <strong>${data.items.length}</strong> of <strong>${data.total}</strong> outlets <span class="text-muted">(total dataset: 820 rows, none discarded)</span></div>
        <div><span class="badge badge-source-csv">BDM inferred from normalized Town → Territory</span></div>
      </div>

      ${data.items.length === 0 ? `
        <div class="empty-state">
          <div class="empty-state-title">No matching outlets</div>
          <div>Try adjusting your search or resetting filters.</div>
        </div>
      ` : `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Outlet</th>
                <th>BDM / Territory</th>
                <th>Type</th>
                <th class="text-right">Latest (${esc(formatMonthShort(data.latest_month))})</th>
                <th class="text-right">MoM</th>
                <th>Last Visit</th>
                <th>Activity</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              ${data.items.map((o) => `
                <tr class="row-clickable" data-outlet-code="${esc(o.outlet_code)}">
                  <td>
                    <div class="outlet-cell-name">${esc(o.outlet_name)}</div>
                    <div class="outlet-cell-sub">
                      ${esc(o.outlet_code)}
                      ${o.suspected_duplicate_codes.length ? ` · <span class="text-amber fw-600">Possible dup</span>` : ""}
                      ${o.status_mismatch ? ` · <span class="text-rose">CRM: ${esc(o.crm_status)}</span>` : ""}
                    </div>
                  </td>
                  <td>
                    <div class="fw-600">${esc(o.assigned_bdm_name)}</div>
                    <div class="outlet-cell-sub">${esc(o.territory)}</div>
                  </td>
                  <td>${esc(o.outlet_type)}</td>
                  <td class="text-right num">
                    ${o.latest_value === null ? '<span class="text-muted">No row</span>' : o.latest_value === 0 ? '<span class="text-amber fw-600">₹0 row</span>' : `<span class="fw-600">${esc(formatINR(o.latest_value, true))}</span>`}
                    ${o.latest_units ? `<div class="outlet-cell-sub">${o.latest_units} units</div>` : ""}
                  </td>
                  <td class="text-right num ${o.mom_pct > 0 ? "text-emerald" : o.mom_pct < 0 ? "text-rose" : "text-muted"} fw-600">
                    ${esc(formatPct(o.mom_pct))}
                  </td>
                  <td>
                    ${o.last_visit_date ? `<div>${esc(o.last_visit_date)}</div><div class="outlet-cell-sub">${o.last_visit_source === "app" ? '<span class="badge badge-source-app">APP</span>' : '<span class="badge badge-source-csv">CSV</span>'}</div>` : '<span class="text-muted">Never</span>'}
                  </td>
                  <td>
                    ${activityBadge(o.activity_status)}
                    ${o.has_draft_visit ? `<div class="mt-1"><span class="badge badge-declining">Draft</span></div>` : ""}
                  </td>
                  <td class="text-right">
                    <a href="#/visit/new/${esc(o.outlet_code)}" class="btn btn-primary btn-sm" onclick="event.stopPropagation()">Visit</a>
                  </td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
        <div class="pagination">
          <div>Page <strong>${data.page}</strong> of <strong>${totalPages}</strong></div>
          <div class="pagination-btns">
            <button class="btn btn-secondary btn-sm" id="prevPage" ${data.page <= 1 ? "disabled" : ""}>← Prev</button>
            <button class="btn btn-secondary btn-sm" id="nextPage" ${data.page >= totalPages ? "disabled" : ""}>Next →</button>
          </div>
        </div>
      `}
    </div>
  `;

  let searchDebounce = null;
  document.getElementById("outletSearch").addEventListener("input", (e) => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => {
      state.outletFilters.search = e.target.value;
      state.outletFilters.page = 1;
      renderOutlets();
    }, 220);
  });

  const bindFilter = (id, key) => {
    document.getElementById(id).addEventListener("change", (e) => {
      state.outletFilters[key] = e.target.type === "checkbox" ? e.target.checked : e.target.value;
      state.outletFilters.page = 1;
      renderOutlets();
    });
  };
  bindFilter("fBdm", "bdm");
  bindFilter("fType", "type");
  bindFilter("fActivity", "activity");
  bindFilter("fDup", "duplicate");
  bindFilter("fSort", "sort");
  bindFilter("fDeclining", "declining");

  document.getElementById("fResetBtn").addEventListener("click", () => {
    state.outletFilters = { search: "", bdm: "all", territory: "all", type: "all", activity: "all", crm_status: "all", duplicate: "all", declining: false, sort: "latest_value_desc", page: 1 };
    renderOutlets();
  });

  document.getElementById("prevPage")?.addEventListener("click", () => {
    state.outletFilters.page = Math.max(1, data.page - 1);
    renderOutlets();
  });
  document.getElementById("nextPage")?.addEventListener("click", () => {
    state.outletFilters.page = Math.min(totalPages, data.page + 1);
    renderOutlets();
  });

  viewRoot().querySelectorAll("[data-outlet-code]").forEach((row) => {
    row.addEventListener("click", () => {
      location.hash = `#/outlet/${encodeURIComponent(row.getAttribute("data-outlet-code"))}`;
    });
  });
}

// ======================= 3. OUTLET PROFILE & VISIT PREP =======================

async function renderOutletProfile(code) {
  showLoading(`Loading outlet ${code}…`);
  const data = await api(`/api/outlets/${encodeURIComponent(code)}`);
  const o = data.outlet;
  const b = data.bdm;

  setHeader(o.outlet_name, `${o.outlet_code} · ${o.outlet_type} · ${o.territory}`);

  viewRoot().innerHTML = `
    <div style="margin-bottom:12px">
      <a href="#/outlets" class="btn btn-ghost btn-sm">← Back to Outlet Directory</a>
    </div>

    <div class="profile-hero">
      <div style="min-width:0;flex:1">
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <span class="badge badge-navy">${esc(o.outlet_code)}</span>
          ${activityBadge(o.activity_status)}
          <span class="badge badge-blue">${esc(o.outlet_type)}</span>
          <span class="badge badge-source-csv">CRM Status: ${esc(o.crm_status)}</span>
          ${o.status_mismatch ? `<span class="badge badge-stopped">Status ≠ Billing</span>` : ""}
        </div>
        <h2 class="profile-title">${esc(o.outlet_name)}</h2>
        <div class="profile-meta-strip">
          <span><strong>BDM:</strong> ${esc(o.assigned_bdm_name)} (${esc(o.assigned_bdm_code || "—")})</span>
          <span><strong>Territory:</strong> ${esc(o.territory)}${o.raw_town !== o.territory ? ` <span class="text-muted">(CSV: “${esc(o.raw_town)}”)</span>` : ""}</span>
          <span><strong>Owner:</strong> ${esc(o.owner_name || "—")}</span>
          <span><strong>Credit Terms:</strong> ${esc(o.credit_days_label)}</span>
        </div>
      </div>
      <div class="profile-actions">
        <button class="btn btn-secondary" id="profPlanBtn">Plan Visit</button>
        ${o.draft_visit_id ? `<a href="#/visit/${esc(o.draft_visit_id)}" class="btn btn-navy">Resume Draft Visit</a>` : ""}
        <a href="#/visit/new/${esc(o.outlet_code)}" class="btn btn-primary btn-lg">Start Visit</a>
      </div>
    </div>

    ${data.suspected_duplicates.length ? `
      <div class="alert alert-warn mt-2">
        <div>
          <strong>Possible duplicate / branch master record:</strong>
          Matches name, territory &amp; owner with
          ${data.suspected_duplicates.map((d) =>
            `<a href="#/outlet/${esc(d.outlet_code)}" class="fw-700">${esc(d.outlet_code)}</a> (${esc(d.outlet_name)}, ${esc(d.activity_status)}${d.shares_exact_coords ? ", exact same lat/lng" : ""})`
          ).join(", ")}.
          GPS alone cannot separate adjacent/duplicate outlets — confirm the exact Outlet Code on-site.
        </div>
      </div>
    ` : ""}

    <div class="kpi-grid mt-3">
      <div class="kpi-card kpi-accent-navy">
        <div class="kpi-label"><span>Latest Billing (${esc(formatMonthShort(o.latest_month))})</span><span class="badge badge-source-csv">CSV</span></div>
        <div class="kpi-value">${o.latest_value === null ? "No row" : esc(formatINR(o.latest_value, true))}</div>
        <div class="kpi-meta">${o.latest_units !== null ? `${o.latest_units} units` : "No record in billing-monthly.csv"}</div>
      </div>
      <div class="kpi-card kpi-accent-blue">
        <div class="kpi-label"><span>Previous Month (${esc(formatMonthShort(o.prev_month))})</span><span class="badge badge-source-csv">CSV</span></div>
        <div class="kpi-value">${o.prev_value === null ? "No row" : esc(formatINR(o.prev_value, true))}</div>
        <div class="kpi-meta">${o.mom_pct !== null ? `<span class="${o.mom_pct >= 0 ? "text-emerald" : "text-rose"} fw-600">${esc(formatPct(o.mom_pct))} MoM</span>` : "No MoM basis"}</div>
      </div>
      <div class="kpi-card kpi-accent-green">
        <div class="kpi-label"><span>6-Month Total</span><span class="badge badge-source-csv">CSV</span></div>
        <div class="kpi-value">${esc(formatINR(o.total_6m_value, true))}</div>
        <div class="kpi-meta">${o.total_6m_units} units across ${o.billed_months_count}/6 active months</div>
      </div>
      <div class="kpi-card kpi-accent-amber">
        <div class="kpi-label"><span>Last Recorded Visit</span><span class="badge ${o.last_visit_source === "app" ? "badge-source-app" : "badge-source-csv"}">${o.last_visit_source === "app" ? "APP" : "CSV"}</span></div>
        <div class="kpi-value" style="font-size:20px">${esc(o.last_visit_date || "Never")}</div>
        <div class="kpi-meta">${o.hist_visit_count} historical · ${o.app_visit_count} app visits</div>
      </div>
    </div>

    <div class="grid-main-side mt-3">
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">6-Month Billing History <span class="badge badge-source-csv">SOURCE CSV</span></h2>
            <div class="card-subtitle">${esc(data.source_note.billing_period)} · Missing months are NOT silently treated as zero</div>
          </div>
        </div>
        <div class="card-pad">
          ${renderOutletBillingChart(data.billing_history)}
          <div class="table-wrap mt-3">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Month</th>
                  <th>Record Status</th>
                  <th class="text-right">Units</th>
                  <th class="text-right">Billing Value</th>
                  <th class="text-right">Avg / Unit</th>
                  <th class="text-right">MoM</th>
                </tr>
              </thead>
              <tbody>
                ${data.billing_history.map((m) => `
                  <tr>
                    <td class="fw-600">${esc(formatMonth(m.month))}</td>
                    <td>${!m.row_exists ? '<span class="badge badge-never">Missing row</span>' : m.is_zero_row ? '<span class="badge badge-declining">Zero-value row</span>' : '<span class="badge badge-active">Billed</span>'}</td>
                    <td class="text-right num">${m.units === null ? "—" : m.units}</td>
                    <td class="text-right num fw-600">${m.value === null ? "—" : esc(formatINR(m.value))}</td>
                    <td class="text-right num text-muted">${m.avg_unit_price === null ? "—" : esc(formatINR(m.avg_unit_price))}</td>
                    <td class="text-right num ${m.mom_pct_vs_prev_billed > 0 ? "text-emerald" : m.mom_pct_vs_prev_billed < 0 ? "text-rose" : "text-muted"}">${esc(formatPct(m.mom_pct_vs_prev_billed))}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <div style="display:flex;flex-direction:column;gap:16px">
        <section class="card">
          <div class="card-header">
            <div>
              <h2 class="card-title">Visit Preparation Brief</h2>
              <div class="card-subtitle">Data-backed discussion points from verified records</div>
            </div>
          </div>
          <div class="card-pad">
            <ul class="prep-list">
              ${data.discussion_points.map((pt) => `<li>${esc(pt)}</li>`).join("")}
            </ul>
            <div class="alert alert-neutral mt-3" style="font-size:12px">
              <div><strong>Outstanding Balance:</strong> Not supplied in assignment CSVs. ${esc(data.source_note.outstanding_note)}</div>
            </div>
            <div class="mt-3">
              <div class="fw-700" style="font-size:12.5px;color:var(--navy);margin-bottom:6px">Checklist preview (${esc(data.checklist_template.outlet_type)} · ${data.checklist_template.items.length} items max 5)</div>
              <ol style="margin:0;padding-left:18px;font-size:12.5px;color:var(--text-secondary);display:flex;flex-direction:column;gap:4px">
                ${data.checklist_template.items.map((item) => `<li>${esc(item)}</li>`).join("")}
              </ol>
            </div>
          </div>
        </section>

        <section class="card">
          <div class="card-header">
            <h2 class="card-title">Outlet Source Details <span class="badge badge-source-csv">CSV</span></h2>
          </div>
          <div class="card-pad">
            <div class="info-kv-grid">
              <div><div class="kv-label">Outlet Code</div><div class="kv-value">${esc(o.outlet_code)}</div></div>
              <div><div class="kv-label">Onboarded</div><div class="kv-value">${esc(o.onboarded || "—")}</div></div>
              <div><div class="kv-label">Phone</div><div class="kv-value">${o.phone_valid ? esc(o.phone) : `<span class="text-muted">${o.phone ? esc(o.phone) + " (invalid)" : "Missing"}</span>`}</div></div>
              <div><div class="kv-label">Credit Days (Raw)</div><div class="kv-value">${esc(o.credit_days_label)}${o.raw_credit_days && o.raw_credit_days !== o.credit_days_label ? ` <span class="text-muted" style="font-weight:400">(${esc(o.raw_credit_days)})</span>` : ""}</div></div>
              <div><div class="kv-label">Master Coordinates</div><div class="kv-value num">${o.latitude !== null ? `${o.latitude}, ${o.longitude}` : '<span class="text-muted">Not recorded</span>'}</div></div>
              <div><div class="kv-label">BDM Assignment</div><div class="kv-value">${esc(o.assigned_bdm_name)} <span class="text-muted" style="font-weight:400">(inferred)</span></div></div>
            </div>
            ${o.cross_territory_visit_count > 0 ? `<div class="alert alert-warn mt-2" style="font-size:12px"><div><strong>Cross-territory anomaly:</strong> ${o.cross_territory_visit_count} historical visit(s) recorded by a BDM outside ${esc(o.territory)}.</div></div>` : ""}
          </div>
        </section>
      </div>
    </div>

    <div class="grid-2 mt-3">
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">App Visits &amp; Follow-ups <span class="badge badge-source-app">APP</span></h2>
            <div class="card-subtitle">Newly recorded in this system</div>
          </div>
          <button class="btn btn-secondary btn-sm" id="profAddFuBtn">+ Add Follow-up</button>
        </div>
        ${data.app_visits.length === 0 && data.follow_ups.length === 0 ? `
          <div class="empty-state">No app visits or follow-ups recorded yet for this outlet.</div>
        ` : `
          ${data.app_visits.map((v) => `
            <div class="list-row">
              <div class="list-row-main">
                <div class="list-row-title">${esc(v.id)} · ${v.status === "completed" ? '<span class="badge badge-active">Completed</span>' : '<span class="badge badge-declining">Draft</span>'}</div>
                <div class="list-row-meta">${esc(formatDateTime(v.completed_at || v.started_at))} · Checklist ${v.checklist_completed}/${v.checklist_total} · ${locationBadge(v.location_status)}</div>
                ${v.notes_discussion ? `<div class="outlet-cell-sub mt-1">Notes: ${esc(v.notes_discussion)}</div>` : ""}
              </div>
              <a href="#/visit/${esc(v.id)}" class="btn btn-secondary btn-sm">${v.status === "draft" ? "Resume" : "View"}</a>
            </div>
          `).join("")}
          ${data.follow_ups.map((f) => `
            <div class="list-row">
              <div class="list-row-main">
                <div class="list-row-title">Follow-up: ${esc(f.action)}</div>
                <div class="list-row-meta">Due ${esc(f.due_date)} · ${esc(f.responsible_person)} · ${timingBadge(f.timing)} ${priorityBadge(f.priority)}</div>
              </div>
              ${f.status === "open" ? `<button class="btn btn-secondary btn-sm" data-prof-fu-done="${esc(f.id)}">Done</button>` : ""}
            </div>
          `).join("")}
        `}
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Historical Visit Log <span class="badge badge-source-csv">CSV</span></h2>
            <div class="card-subtitle">${data.historical_visits_total} imported record(s) from visit-log.csv (unverified, no GPS)</div>
          </div>
        </div>
        ${data.historical_visits.length === 0 ? `
          <div class="empty-state">No historical visits recorded in visit-log.csv for ${esc(o.outlet_code)}.</div>
        ` : `
          <div class="table-wrap" style="max-height:360px;overflow-y:auto">
            <table class="data-table">
              <thead><tr><th>Date</th><th>BDM</th><th>Duration</th><th>Purpose / Remarks</th></tr></thead>
              <tbody>
                ${data.historical_visits.map((v) => `
                  <tr>
                    <td class="num"><div>${esc(v.visit_date)}</div><div class="outlet-cell-sub">${esc(v.check_in || "—")} · ${esc(v.id)}</div></td>
                    <td>${esc(v.bdm_name)}${v.is_cross_territory ? ' <span class="badge badge-stopped">Cross-terr</span>' : ""}</td>
                    <td class="num">${v.duration_mins !== null ? `${v.duration_mins}m${v.is_short_visit ? ' <span class="text-amber">!</span>' : ""}` : "—"}</td>
                    <td><div>${esc(v.purpose)}</div>${v.remarks ? `<div class="outlet-cell-sub">“${esc(v.remarks)}”</div>` : ""}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
        `}
      </section>
    </div>
  `;

  bindChartTooltips(viewRoot());
  document.getElementById("profPlanBtn").addEventListener("click", () => openPlanVisitModal(o.outlet_code));
  document.getElementById("profAddFuBtn").addEventListener("click", () => openAddFollowUpModal(o.outlet_code));
  viewRoot().querySelectorAll("[data-prof-fu-done]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await api(`/api/follow-ups/${encodeURIComponent(btn.getAttribute("data-prof-fu-done"))}`, {
        method: "PUT",
        body: JSON.stringify({ status: "completed" }),
      });
      showToast("Follow-up completed", "success");
      await refreshNavBadges();
      renderOutletProfile(o.outlet_code);
    });
  });
}

// ======================= 4. VISIT WORKFLOW (MOST IMPORTANT) =======================

async function renderVisitLauncher() {
  setHeader("Start or Resume Visit", "6-stage structured field visit workflow");
  const bdmParam = state.selectedBdm === "all" ? "" : state.selectedBdm;
  const [draftsData, outletsData] = await Promise.all([
    api(`/api/visits?source=app&status=draft&bdm=${encodeURIComponent(state.selectedBdm)}`),
    api(`/api/outlets?bdm=${encodeURIComponent(bdmParam)}&sort=mom_pct_asc&page_size=60`),
  ]);

  viewRoot().innerHTML = `
    <div class="grid-main-side">
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Select Outlet to Start Visit</h2>
            <div class="card-subtitle">Start time and outlet-specific checklist (≤5 items) load automatically</div>
          </div>
        </div>
        <div class="card-pad">
          <div class="form-field">
            <label class="form-label">Search Outlet</label>
            <input type="search" id="launchSearch" class="input" placeholder="Type name or code (e.g., OA0016 Universal Infotech)…" />
          </div>
          <div id="launchResults" class="mt-2" style="border:1px solid var(--border);border-radius:var(--radius-sm);max-height:380px;overflow-y:auto">
            ${outletsData.items.slice(0, 20).map(renderLauncherRow).join("")}
          </div>
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">In-Progress Drafts <span class="badge badge-source-app">APP</span></h2>
            <div class="card-subtitle">Saved automatically to local SQLite</div>
          </div>
        </div>
        ${draftsData.items.length === 0 ? `
          <div class="empty-state">No unfinished visit drafts. Start a new visit from the left.</div>
        ` : draftsData.items.map((d) => `
          <div class="list-row">
            <div class="list-row-main">
              <div class="list-row-title">${esc(d.outlet_name)} <span class="text-muted">(${esc(d.outlet_code)})</span></div>
              <div class="list-row-meta">Stage ${d.current_stage}/6 · Checklist ${d.checklist_completed}/${d.checklist_total} · Started ${esc(formatDateTime(d.started_at))}</div>
            </div>
            <div class="list-row-actions">
              <a href="#/visit/${esc(d.id)}" class="btn btn-primary btn-sm">Resume</a>
              <button class="icon-btn" title="Delete draft" data-del-draft="${esc(d.id)}">✕</button>
            </div>
          </div>
        `).join("")}
      </section>
    </div>
  `;

  function renderLauncherRow(o) {
    return `
      <div class="list-row" style="padding:10px 14px">
        <div class="list-row-main">
          <div class="list-row-title">${esc(o.outlet_name)} <span class="text-muted" style="font-size:12px">· ${esc(o.outlet_code)}</span></div>
          <div class="list-row-meta">${esc(o.territory)} · ${esc(o.outlet_type)} · ${activityBadge(o.activity_status)} ${o.mom_pct !== null ? `<span class="${o.mom_pct < 0 ? "text-rose" : "text-emerald"} fw-600">${esc(formatPct(o.mom_pct))}</span>` : ""}</div>
        </div>
        <button class="btn btn-primary btn-sm" data-start-outlet="${esc(o.outlet_code)}">Start</button>
      </div>
    `;
  }

  function bindStartButtons() {
    viewRoot().querySelectorAll("[data-start-outlet]").forEach((btn) => {
      btn.addEventListener("click", () => {
        location.hash = `#/visit/new/${encodeURIComponent(btn.getAttribute("data-start-outlet"))}`;
      });
    });
  }
  bindStartButtons();

  let timer = null;
  document.getElementById("launchSearch").addEventListener("input", (e) => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const q = e.target.value.trim();
      const res = await api(`/api/outlets?search=${encodeURIComponent(q)}&bdm=${encodeURIComponent(q ? "all" : bdmParam)}&page_size=25`);
      const box = document.getElementById("launchResults");
      box.innerHTML = res.items.length
        ? res.items.map(renderLauncherRow).join("")
        : `<div class="empty-state">No outlets match “${esc(q)}”.</div>`;
      bindStartButtons();
    }, 200);
  });

  viewRoot().querySelectorAll("[data-del-draft]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await api(`/api/visits/app/${encodeURIComponent(btn.getAttribute("data-del-draft"))}`, { method: "DELETE" });
      showToast("Draft discarded");
      await refreshNavBadges();
      renderVisitLauncher();
    });
  });
}

async function startNewVisitForOutlet(outletCode) {
  showLoading(`Starting visit for ${outletCode}…`);
  // If an open draft already exists for this outlet, resume it instead of creating clutter!
  const existing = await api(`/api/visits?source=app&status=draft&outlet=${encodeURIComponent(outletCode)}`);
  if (existing.items && existing.items.length > 0) {
    showToast(`Resumed existing draft for ${outletCode}`);
    location.replace(`#/visit/${encodeURIComponent(existing.items[0].id)}`);
    return;
  }
  const bdmCode = state.selectedBdm === "all" ? "" : state.selectedBdm;
  const created = await api("/api/visits/app", {
    method: "POST",
    body: JSON.stringify({ outlet_code: outletCode, bdm_code: bdmCode }),
  });
  await refreshNavBadges();
  showToast(`Visit started for ${created.outlet_name}`, "success");
  location.replace(`#/visit/${encodeURIComponent(created.id)}`);
}

async function renderVisitWorkflow(visitId) {
  showLoading("Loading visit workflow…");
  const visit = await api(`/api/visits/app/${encodeURIComponent(visitId)}`);
  const profile = await api(`/api/outlets/${encodeURIComponent(visit.outlet_code)}`);
  state.activeVisit = visit;
  state.activeVisitProfile = profile;
  state.visitDirty = false;
  drawVisitWorkflow();
}

function drawVisitWorkflow() {
  const v = state.activeVisit;
  const p = state.activeVisitProfile;
  const o = p.outlet;
  const stage = v.current_stage || 1;
  const isCompleted = v.status === "completed";

  setHeader(
    isCompleted ? `Visit Summary — ${o.outlet_name}` : `Visit: ${o.outlet_name}`,
    `${v.id} · ${o.outlet_code} · ${o.outlet_type} · ${isCompleted ? "Completed" : "Draft in progress"}`
  );

  const stages = [
    { n: 1, label: "Start & Verify" },
    { n: 2, label: "Checklist (≤5)" },
    { n: 3, label: "Visit Notes" },
    { n: 4, label: "Commercial" },
    { n: 5, label: "Follow-up" },
    { n: 6, label: "Complete" },
  ];

  const doneChecklist = v.checklist.filter((c) => c.done).length;

  viewRoot().innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:12px">
      <a href="#/outlet/${esc(o.outlet_code)}" class="btn btn-ghost btn-sm">← Outlet Profile</a>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <span id="saveStateBadge" class="badge ${isCompleted ? "badge-active" : "badge-blue"}">${isCompleted ? "Saved & Completed" : "Auto-saves draft"}</span>
        ${!isCompleted ? `<button class="btn btn-secondary btn-sm" id="saveExitBtn">Save Draft &amp; Exit</button>` : ""}
      </div>
    </div>

    <div class="stepper" role="tablist" aria-label="Visit stages">
      ${stages.map((s) => `
        <button class="step-btn ${stage === s.n ? "active" : s.n < stage || isCompleted ? "done" : ""}" data-step="${s.n}">
          <span class="step-num">${s.n < stage || isCompleted ? "✓" : s.n}</span>
          <span class="step-label">${esc(s.label)}</span>
        </button>
      `).join("")}
    </div>

    <div class="card">
      <div class="card-header">
        <div>
          <h2 class="card-title">${esc(stages[stage - 1].label)} — ${esc(o.outlet_name)} <span class="badge badge-navy">${esc(o.outlet_code)}</span></h2>
          <div class="card-subtitle">Started ${esc(formatDateTime(v.started_at))} · BDM: ${esc(v.bdm_name)} (${esc(o.territory)})</div>
        </div>
        ${activityBadge(o.activity_status)}
      </div>

      <div class="card-pad">
        ${stage === 1 ? renderStage1(v, p) : ""}
        ${stage === 2 ? renderStage2(v, p, doneChecklist) : ""}
        ${stage === 3 ? renderStage3(v) : ""}
        ${stage === 4 ? renderStage4(v, o) : ""}
        ${stage === 5 ? renderStage5(v, p) : ""}
        ${stage === 6 ? renderStage6(v, p, doneChecklist) : ""}
      </div>

      <div class="visit-footer-bar">
        <button class="btn btn-secondary" id="stepPrevBtn" ${stage <= 1 ? "disabled" : ""}>← Previous</button>
        <div style="display:flex;gap:8px;flex-wrap:wrap">
          ${!isCompleted ? `<button class="btn btn-secondary" id="stepSaveBtn">Save Draft</button>` : ""}
          ${stage < 6 ? `<button class="btn btn-primary" id="stepNextBtn">Next Stage →</button>` : !isCompleted ? `<button class="btn btn-success btn-lg" id="completeVisitBtn">✓ Complete Visit</button>` : `<a href="#/outlet/${esc(o.outlet_code)}" class="btn btn-primary">Return to Outlet Profile</a>`}
        </div>
      </div>
    </div>
  `;

  bindVisitStageEvents();
}

function renderStage1(v, p) {
  const o = p.outlet;
  return `
    <div class="kpi-grid mb-3">
      <div class="kpi-card" style="box-shadow:none;background:var(--surface-alt)">
        <div class="kpi-label">Latest Billing (${esc(formatMonthShort(o.latest_month))})</div>
        <div class="kpi-value" style="font-size:21px">${o.latest_value === null ? "No row" : esc(formatINR(o.latest_value, true))}</div>
      </div>
      <div class="kpi-card" style="box-shadow:none;background:var(--surface-alt)">
        <div class="kpi-label">Previous (${esc(formatMonthShort(o.prev_month))})</div>
        <div class="kpi-value" style="font-size:21px">${o.prev_value === null ? "No row" : esc(formatINR(o.prev_value, true))}</div>
      </div>
      <div class="kpi-card" style="box-shadow:none;background:var(--surface-alt)">
        <div class="kpi-label">MoM Change</div>
        <div class="kpi-value ${o.mom_pct > 0 ? "text-emerald" : o.mom_pct < 0 ? "text-rose" : ""}" style="font-size:21px">${esc(formatPct(o.mom_pct))}</div>
      </div>
      <div class="kpi-card" style="box-shadow:none;background:var(--surface-alt)">
        <div class="kpi-label">Credit Terms</div>
        <div class="kpi-value" style="font-size:19px">${esc(o.credit_days_label)}</div>
      </div>
    </div>

    <div class="location-box">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px;flex-wrap:wrap">
        <div>
          <div class="fw-700" style="color:var(--navy);font-size:14px">Location &amp; Outlet Verification (Supporting Evidence Only)</div>
          <div class="text-muted mt-1" style="font-size:12.5px">
            Adjacent outlets can share a wall, so <strong>GPS alone cannot prove which specific counter you visited</strong>.
            Capture GPS with explicit permission as supporting evidence, and manually confirm the outlet below.
          </div>
        </div>
        ${locationBadge(v.location_status)}
      </div>

      ${p.suspected_duplicates.length ? `
        <div class="alert alert-warn mt-2" style="font-size:12.5px">
          <div><strong>Adjacent/duplicate caution:</strong> Check signage carefully — ${esc(o.outlet_code)} matches ${p.suspected_duplicates.map((d) => esc(d.outlet_code)).join(", ")}.</div>
        </div>
      ` : ""}

      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:12px">
        <button type="button" class="btn btn-secondary btn-sm" id="captureGpsBtn">📍 Capture GPS Evidence</button>
        ${v.gps_lat !== null ? `<span class="num" style="font-size:12.5px;color:var(--navy)"><strong>${v.gps_lat.toFixed(6)}, ${v.gps_lng.toFixed(6)}</strong> (±${Math.round(v.gps_accuracy || 0)}m at ${esc(formatDateTime(v.gps_captured_at))})</span>` : `<span class="text-muted" style="font-size:12.5px">${esc(locationStatusText(v.location_status))}</span>`}
      </div>

      <label style="display:flex;align-items:flex-start;gap:10px;margin-top:14px;padding:11px 12px;background:#fff;border:1px solid var(--border);border-radius:8px;cursor:pointer">
        <input type="checkbox" id="manualConfirmChk" style="width:18px;height:18px;margin-top:1px;accent-color:var(--emerald)" ${v.manual_confirmed ? "checked" : ""} />
        <div>
          <div class="fw-600" style="color:var(--navy)">I manually confirm I am at ${esc(o.outlet_name)} (${esc(o.outlet_code)})</div>
          <div class="form-hint">You may continue even if GPS is unavailable or denied; the visit will be marked unverified for GPS.</div>
        </div>
      </label>

      <div class="form-field mt-2">
        <label class="form-label">Location Note (optional)</label>
        <input type="text" id="locationNoteInput" class="input" placeholder="e.g., Confirmed board signage next to adjacent shop" value="${esc(v.location_note || "")}" />
      </div>
    </div>

    <div class="mt-3">
      <div class="fw-700" style="color:var(--navy);margin-bottom:6px">Key Discussion Points from Source Data</div>
      <ul class="prep-list">
        ${p.discussion_points.map((pt) => `<li>${esc(pt)}</li>`).join("")}
      </ul>
    </div>
  `;
}

function renderStage2(v, p, doneCount) {
  return `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:8px">
      <div>
        <div class="fw-700" style="color:var(--navy)">Outlet-Type Checklist: ${esc(p.checklist_template.outlet_type)}</div>
        <div class="text-muted" style="font-size:12.5px">Maximum 5 items · Tap each item completed during your conversation</div>
      </div>
      <span id="checklistCountBadge" class="badge ${doneCount === v.checklist.length ? "badge-active" : "badge-blue"}">${doneCount} / ${v.checklist.length} completed</span>
    </div>
    <div>
      ${v.checklist.map((item, idx) => `
        <label class="checklist-item ${item.done ? "checked" : ""}" data-chk-row="${idx}">
          <input type="checkbox" data-chk-idx="${idx}" ${item.done ? "checked" : ""} />
          <div class="checklist-item-text">${esc(item.label)}</div>
        </label>
      `).join("")}
    </div>
    <div class="form-hint mt-2">Templates can be configured in the <strong>Checklists</strong> section (strictly capped at 5 items per outlet type).</div>
  `;
}

function renderStage3(v) {
  return `
    <div class="form-grid">
      <div class="form-field form-field-full">
        <label class="form-label">Business Performance Discussion</label>
        <textarea class="textarea" id="notesDiscussion" placeholder="What did you review regarding recent billing vs last month?">${esc(v.notes_discussion)}</textarea>
      </div>
      <div class="form-field">
        <label class="form-label">Challenges Reported by Retailer</label>
        <textarea class="textarea" id="notesChallenges" placeholder="e.g., margin pressure, stockouts, competitor pricing, financing…">${esc(v.notes_challenges)}</textarea>
      </div>
      <div class="form-field">
        <label class="form-label">Support Required from Distributor</label>
        <textarea class="textarea" id="notesSupport" placeholder="e.g., scheme clarification, display fixtures, demo unit, credit review…">${esc(v.notes_support)}</textarea>
      </div>
      <div class="form-field form-field-full">
        <label class="form-label">Agreed Next Steps</label>
        <textarea class="textarea" id="notesNextSteps" placeholder="Summary of commitments made by retailer and BDM…">${esc(v.notes_next_steps)}</textarea>
      </div>
    </div>
    <div class="form-hint mt-2">All fields are optional—capture what is useful for the next visit without delaying your day.</div>
  `;
}

function renderStage4(v, o) {
  return `
    <div class="alert alert-info mb-3" style="font-size:12.5px">
      <div><strong>Optional commercial outcomes:</strong> Only record actual numbers discussed during this visit. Credit terms in source CSV: <strong>${esc(o.credit_days_label)}</strong> (no pre-filled fabricated balance).</div>
    </div>
    <div class="form-grid">
      <div class="form-field">
        <label class="form-label">Order Placed?</label>
        <select class="select" id="orderPlaced">
          <option value="" ${!v.order_placed ? "selected" : ""}>Not recorded / N/A</option>
          <option value="yes" ${v.order_placed === "yes" ? "selected" : ""}>Yes — order placed</option>
          <option value="pending" ${v.order_placed === "pending" ? "selected" : ""}>Promised / pending</option>
          <option value="no" ${v.order_placed === "no" ? "selected" : ""}>No order this visit</option>
        </select>
      </div>
      <div class="form-field">
        <label class="form-label">Order Value (₹, optional)</label>
        <input type="number" min="0" step="1000" class="input num" id="orderValue" placeholder="e.g., 450000" value="${v.order_value ?? ""}" />
      </div>
      <div class="form-field">
        <label class="form-label">Payment Collected?</label>
        <select class="select" id="paymentCollected">
          <option value="" ${!v.payment_collected ? "selected" : ""}>Not recorded / N/A</option>
          <option value="yes" ${v.payment_collected === "yes" ? "selected" : ""}>Yes — payment collected</option>
          <option value="partial" ${v.payment_collected === "partial" ? "selected" : ""}>Partial payment</option>
          <option value="no" ${v.payment_collected === "no" ? "selected" : ""}>No collection</option>
        </select>
      </div>
      <div class="form-field">
        <label class="form-label">Payment Amount Collected (₹, optional)</label>
        <input type="number" min="0" step="1000" class="input num" id="paymentAmount" placeholder="e.g., 200000" value="${v.payment_amount ?? ""}" />
      </div>
      <div class="form-field">
        <label class="form-label">Outstanding Amount Discussed (₹, optional)</label>
        <input type="number" min="0" step="1000" class="input num" id="outstandingDiscussed" placeholder="Enter only if confirmed at outlet" value="${v.outstanding_discussed ?? ""}" />
      </div>
      <div class="form-field">
        <label class="form-label">Reason for Not Ordering (if applicable)</label>
        <input type="text" class="input" id="reasonNoOrder" placeholder="e.g., existing stock unsold, awaiting scheme…" value="${esc(v.reason_no_order)}" />
      </div>
    </div>
  `;
}

function renderStage5(v, p) {
  const existing = p.follow_ups.filter((f) => f.visit_id === v.id || f.id === v.followup_created_id);
  const defaultDue = new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10);
  return `
    ${existing.length ? `
      <div class="alert alert-success mb-3">
        <div>
          <strong>Follow-up linked to this visit:</strong>
          ${existing.map((f) => `<div>${esc(f.action)} — Due ${esc(f.due_date)} (${esc(f.responsible_person)}, ${esc(f.priority)})</div>`).join("")}
        </div>
      </div>
    ` : ""}

    <div class="form-grid" id="visitFollowupBox">
      <div class="form-field form-field-full">
        <label class="form-label">New Follow-up Action (optional)</label>
        <input type="text" class="input" id="fuAction" placeholder="e.g., Share revised Q3 iPhone scheme sheet & confirm 10-unit order" />
      </div>
      <div class="form-field">
        <label class="form-label">Responsible Person</label>
        <input type="text" class="input" id="fuResponsible" value="${esc(v.bdm_name)}" />
      </div>
      <div class="form-field">
        <label class="form-label">Due Date</label>
        <input type="date" class="input" id="fuDueDate" value="${esc(defaultDue)}" />
      </div>
      <div class="form-field">
        <label class="form-label">Priority</label>
        <select class="select" id="fuPriority">
          <option value="high">High</option>
          <option value="medium" selected>Medium</option>
          <option value="low">Low</option>
        </select>
      </div>
      <div class="form-field" style="justify-content:flex-end">
        <button type="button" class="btn btn-navy" id="createVisitFuBtn">+ Save Follow-up</button>
      </div>
    </div>

    ${p.follow_ups.filter((f) => f.status === "open").length ? `
      <div class="mt-3">
        <div class="fw-700" style="font-size:13px;color:var(--navy);margin-bottom:6px">Open Follow-ups for ${esc(p.outlet.outlet_name)}</div>
        ${p.follow_ups.filter((f) => f.status === "open").map((f) => `
          <div class="list-row" style="border:1px solid var(--border);border-radius:8px;margin-bottom:6px">
            <div class="list-row-main">
              <div class="list-row-title">${esc(f.action)}</div>
              <div class="list-row-meta">Due ${esc(f.due_date)} · ${esc(f.responsible_person)} · ${timingBadge(f.timing)} ${priorityBadge(f.priority)}</div>
            </div>
          </div>
        `).join("")}
      </div>
    ` : ""}
  `;
}

function renderStage6(v, p, doneCount) {
  const linkedFus = p.follow_ups.filter((f) => f.visit_id === v.id || f.id === v.followup_created_id);
  return `
    ${v.status === "completed" ? `
      <div class="alert alert-success mb-3">
        <div><strong>Visit Completed!</strong> Saved permanently in local SQLite at ${esc(formatDateTime(v.completed_at))}.</div>
      </div>
    ` : `
      <div class="alert alert-info mb-3">
        <div>Review your visit summary below and click <strong>Complete Visit</strong>. All optional fields can remain blank if not applicable.</div>
      </div>
    `}
    <div class="grid-2">
      <div class="card" style="box-shadow:none;background:var(--surface-alt)">
        <div class="card-pad">
          <div class="fw-700 mb-2" style="color:var(--navy)">Visit &amp; Verification Summary</div>
          <div class="info-kv-grid">
            <div><div class="kv-label">Outlet</div><div class="kv-value">${esc(p.outlet.outlet_name)} (${esc(p.outlet.outlet_code)})</div></div>
            <div><div class="kv-label">BDM</div><div class="kv-value">${esc(v.bdm_name)}</div></div>
            <div><div class="kv-label">Checklist</div><div class="kv-value">${doneCount} / ${v.checklist.length} completed</div></div>
            <div><div class="kv-label">Location Status</div><div class="kv-value">${locationBadge(v.location_status)}</div></div>
            <div><div class="kv-label">Order Placed</div><div class="kv-value">${esc(v.order_placed || "—")}${v.order_value !== null ? ` (${esc(formatINR(v.order_value))})` : ""}</div></div>
            <div><div class="kv-label">Payment Collected</div><div class="kv-value">${esc(v.payment_collected || "—")}${v.payment_amount !== null ? ` (${esc(formatINR(v.payment_amount))})` : ""}</div></div>
          </div>
        </div>
      </div>
      <div class="card" style="box-shadow:none;background:var(--surface-alt)">
        <div class="card-pad">
          <div class="fw-700 mb-2" style="color:var(--navy)">Notes &amp; Follow-up</div>
          <div style="font-size:13px;display:flex;flex-direction:column;gap:6px">
            <div><strong>Discussion:</strong> ${esc(v.notes_discussion || "—")}</div>
            <div><strong>Challenges:</strong> ${esc(v.notes_challenges || "—")}</div>
            <div><strong>Support:</strong> ${esc(v.notes_support || "—")}</div>
            <div><strong>Next steps:</strong> ${esc(v.notes_next_steps || "—")}</div>
            <div><strong>Follow-up(s):</strong> ${linkedFus.length ? linkedFus.map((f) => `${esc(f.action)} (due ${esc(f.due_date)})`).join("; ") : "None created"}</div>
          </div>
        </div>
      </div>
    </div>
  `;
}

function collectCurrentStageInputs() {
  const v = state.activeVisit;
  if (!v) return;
  const s = v.current_stage;
  if (s === 1) {
    const chk = document.getElementById("manualConfirmChk");
    if (chk) v.manual_confirmed = chk.checked;
    const note = document.getElementById("locationNoteInput");
    if (note) v.location_note = note.value;
    v.location_status = deriveLocationStatus(v);
  } else if (s === 3) {
    v.notes_discussion = document.getElementById("notesDiscussion")?.value ?? v.notes_discussion;
    v.notes_challenges = document.getElementById("notesChallenges")?.value ?? v.notes_challenges;
    v.notes_support = document.getElementById("notesSupport")?.value ?? v.notes_support;
    v.notes_next_steps = document.getElementById("notesNextSteps")?.value ?? v.notes_next_steps;
  } else if (s === 4) {
    v.order_placed = document.getElementById("orderPlaced")?.value ?? v.order_placed;
    const ov = document.getElementById("orderValue")?.value;
    v.order_value = ov === "" || ov === undefined ? null : Number(ov);
    v.payment_collected = document.getElementById("paymentCollected")?.value ?? v.payment_collected;
    const pa = document.getElementById("paymentAmount")?.value;
    v.payment_amount = pa === "" || pa === undefined ? null : Number(pa);
    const od = document.getElementById("outstandingDiscussed")?.value;
    v.outstanding_discussed = od === "" || od === undefined ? null : Number(od);
    v.reason_no_order = document.getElementById("reasonNoOrder")?.value ?? v.reason_no_order;
  }
}

function deriveLocationStatus(v) {
  if (v.gps_lat !== null && v.manual_confirmed) return "gps_and_manual_confirmed";
  if (v.gps_lat !== null) return "gps_captured_unconfirmed";
  if (v.manual_confirmed) return "manual_confirmed_no_gps";
  if (v.location_status === "denied_or_unavailable") return "denied_or_unavailable";
  return "not_captured";
}

async function saveVisit(extra = {}) {
  const v = state.activeVisit;
  if (!v) return;
  collectCurrentStageInputs();
  const payload = { ...v, ...extra };
  const badge = document.getElementById("saveStateBadge");
  if (badge) badge.textContent = "Saving…";
  const updated = await api(`/api/visits/app/${encodeURIComponent(v.id)}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
  state.activeVisit = updated;
  state.visitDirty = false;
  if (badge) badge.textContent = updated.status === "completed" ? "Saved & Completed" : "Draft saved";
  await refreshNavBadges();
  return updated;
}

function bindVisitStageEvents() {
  const v = state.activeVisit;
  const p = state.activeVisitProfile;

  // Step tabs
  viewRoot().querySelectorAll("[data-step]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const target = Number(btn.getAttribute("data-step"));
      if (v.status !== "completed") {
        await saveVisit({ current_stage: target });
      } else {
        v.current_stage = target;
      }
      drawVisitWorkflow();
    });
  });

  document.getElementById("stepPrevBtn")?.addEventListener("click", async () => {
    if (v.current_stage <= 1) return;
    if (v.status !== "completed") await saveVisit({ current_stage: v.current_stage - 1 });
    else v.current_stage -= 1;
    drawVisitWorkflow();
  });

  document.getElementById("stepNextBtn")?.addEventListener("click", async () => {
    if (v.current_stage >= 6) return;
    if (v.status !== "completed") await saveVisit({ current_stage: v.current_stage + 1 });
    else v.current_stage += 1;
    drawVisitWorkflow();
  });

  document.getElementById("stepSaveBtn")?.addEventListener("click", async () => {
    await saveVisit();
    showToast("Draft saved to local database", "success");
  });

  document.getElementById("saveExitBtn")?.addEventListener("click", async () => {
    await saveVisit();
    showToast("Draft saved. Resume anytime from Dashboard or Outlet Profile.", "success");
    location.hash = "#/dashboard";
  });

  document.getElementById("completeVisitBtn")?.addEventListener("click", async () => {
    await saveVisit({ status: "completed", current_stage: 6 });
    showToast(`Visit completed for ${p.outlet.outlet_name}!`, "success");
    drawVisitWorkflow();
  });

  // Stage 1: GPS capture with explicit user action & graceful fallback
  document.getElementById("captureGpsBtn")?.addEventListener("click", () => {
    if (!navigator.geolocation) {
      v.location_status = v.manual_confirmed ? "manual_confirmed_no_gps" : "denied_or_unavailable";
      showToast("Geolocation is unavailable on this browser. Continue with manual confirmation.", "error");
      saveVisit().then(() => drawVisitWorkflow());
      return;
    }
    const btn = document.getElementById("captureGpsBtn");
    btn.disabled = true;
    btn.textContent = "Requesting GPS permission…";
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        v.gps_lat = pos.coords.latitude;
        v.gps_lng = pos.coords.longitude;
        v.gps_accuracy = pos.coords.accuracy;
        v.gps_captured_at = new Date().toISOString();
        v.location_status = deriveLocationStatus(v);
        await saveVisit();
        showToast("GPS supporting evidence captured", "success");
        drawVisitWorkflow();
      },
      async () => {
        v.location_status = v.manual_confirmed ? "manual_confirmed_no_gps" : "denied_or_unavailable";
        await saveVisit();
        showToast("GPS permission denied or unavailable — visit continues as unverified location", "info");
        drawVisitWorkflow();
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  });

  document.getElementById("manualConfirmChk")?.addEventListener("change", () => {
    saveVisit().then(() => drawVisitWorkflow());
  });

  // Stage 2: checklist toggles (update row inline for smooth mobile UX without jarring re-render)
  viewRoot().querySelectorAll("[data-chk-idx]").forEach((chk) => {
    chk.addEventListener("change", () => {
      const idx = Number(chk.getAttribute("data-chk-idx"));
      v.checklist[idx].done = chk.checked;
      const row = viewRoot().querySelector(`[data-chk-row="${idx}"]`);
      if (row) row.classList.toggle("checked", chk.checked);
      const countBadge = document.getElementById("checklistCountBadge");
      if (countBadge) {
        const done = v.checklist.filter((c) => c.done).length;
        countBadge.textContent = `${done} / ${v.checklist.length} completed`;
        countBadge.className = `badge ${done === v.checklist.length ? "badge-active" : "badge-blue"}`;
      }
      saveVisit();
    });
  });

  // Stage 5: create follow-up linked to visit
  document.getElementById("createVisitFuBtn")?.addEventListener("click", async () => {
    const action = document.getElementById("fuAction").value.trim();
    const responsible = document.getElementById("fuResponsible").value.trim();
    const dueDate = document.getElementById("fuDueDate").value;
    const priority = document.getElementById("fuPriority").value;
    if (!action) {
      showToast("Please enter a follow-up action.", "error");
      return;
    }
    if (!dueDate) {
      showToast("Please choose a due date.", "error");
      return;
    }
    await api("/api/follow-ups", {
      method: "POST",
      body: JSON.stringify({
        outlet_code: p.outlet.outlet_code,
        visit_id: v.id,
        bdm_code: v.bdm_code,
        responsible_person: responsible || v.bdm_name,
        action,
        due_date: dueDate,
        priority,
      }),
    });
    showToast("Follow-up saved and linked to visit", "success");
    await refreshNavBadges();
    state.activeVisitProfile = await api(`/api/outlets/${encodeURIComponent(p.outlet.outlet_code)}`);
    state.activeVisit = await api(`/api/visits/app/${encodeURIComponent(v.id)}`);
    drawVisitWorkflow();
  });

  // Gentle auto-save on text/number edits
  viewRoot().querySelectorAll("textarea, input[type=number], input[type=text], select").forEach((el) => {
    if (el.id === "fuAction" || el.id === "fuResponsible" || el.id === "fuDueDate" || el.id === "fuPriority") return;
    el.addEventListener("change", () => {
      if (v.status !== "completed") saveVisit();
    });
  });
}

// ======================= 5. VISIT HISTORY =======================

async function renderVisitHistory() {
  const f = state.historyFilters;
  setHeader("Visit History", "App-recorded visits clearly separated from imported visit-log.csv records");
  const params = new URLSearchParams({
    source: f.source,
    bdm: f.bdm,
    month: f.month,
    status: f.status,
    search: f.search,
    page: String(f.page),
    page_size: "30",
  });
  const data = await api(`/api/visits?${params.toString()}`);
  const totalPages = Math.max(1, Math.ceil(data.total / data.page_size));
  const months = [...new Set([...state.bootstrap.visit_months, state.bootstrap.today_iso.slice(0, 7)])].sort().reverse();

  viewRoot().innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px">
      <div class="tabs">
        <button class="tab-btn ${f.source === "all" ? "active" : ""}" data-hsrc="all">All (${data.app_total + data.historical_total})</button>
        <button class="tab-btn ${f.source === "app" ? "active" : ""}" data-hsrc="app">App Visits (${data.app_total})</button>
        <button class="tab-btn ${f.source === "historical" ? "active" : ""}" data-hsrc="historical">Historical CSV (${data.historical_total.toLocaleString("en-IN")})</button>
      </div>
      <a href="/api/export/visits.csv" class="btn btn-secondary btn-sm">Export App Visits CSV</a>
    </div>

    <div class="card">
      <div class="filter-bar">
        <input type="search" id="histSearch" class="input input-search" placeholder="Search outlet, BDM, visit ID, purpose or remarks…" value="${esc(f.search)}" />
        <select id="histBdm" class="select">
          <option value="all">All BDMs</option>
          ${state.bootstrap.bdms.map((b) => `<option value="${esc(b.bdm_code)}" ${f.bdm === b.bdm_code ? "selected" : ""}>${esc(b.name)} (${esc(b.territory)})</option>`).join("")}
        </select>
        <select id="histMonth" class="select">
          <option value="all">All Months</option>
          ${months.map((m) => `<option value="${esc(m)}" ${f.month === m ? "selected" : ""}>${esc(formatMonth(m))}</option>`).join("")}
        </select>
        ${f.source !== "historical" ? `
          <select id="histStatus" class="select">
            <option value="all">All App Statuses</option>
            <option value="completed" ${f.status === "completed" ? "selected" : ""}>Completed</option>
            <option value="draft" ${f.status === "draft" ? "selected" : ""}>Draft</option>
          </select>
        ` : ""}
      </div>

      ${data.items.length === 0 ? `
        <div class="empty-state">
          <div class="empty-state-title">No visits match this filter</div>
          <div>${f.source === "app" ? "Start a visit from any outlet to record structured notes, checklist items and follow-ups." : "Try clearing your search filter."}</div>
        </div>
      ` : `
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>Source</th>
                <th>Date / Time</th>
                <th>Outlet</th>
                <th>BDM</th>
                <th>Status / Checklist</th>
                <th>Summary / Remarks</th>
              </tr>
            </thead>
            <tbody>
              ${data.items.map((v, idx) => `
                <tr class="row-clickable" data-vidx="${idx}">
                  <td>${v.source === "app" ? '<span class="badge badge-source-app">APP</span>' : '<span class="badge badge-source-csv">CSV</span>'}</td>
                  <td class="num">
                    <div>${esc(v.visit_date)}</div>
                    <div class="outlet-cell-sub">${esc(v.source === "app" ? (v.completed_at || v.started_at || "").slice(11, 16) : (v.check_in || "—"))}</div>
                  </td>
                  <td>
                    <div class="outlet-cell-name">${esc(v.outlet_name)}</div>
                    <div class="outlet-cell-sub">${esc(v.outlet_code)} · ${esc(v.territory)}</div>
                  </td>
                  <td>${esc(v.bdm_name)}${v.is_cross_territory ? ' <span class="badge badge-stopped">Cross</span>' : ""}</td>
                  <td>
                    ${v.source === "app"
                      ? `${v.status === "completed" ? '<span class="badge badge-active">Completed</span>' : '<span class="badge badge-declining">Draft</span>'}<div class="outlet-cell-sub">${v.checklist_completed}/${v.checklist_total} items</div>`
                      : `<span class="badge badge-never">Imported Log</span><div class="outlet-cell-sub">${v.duration_mins !== null ? `${v.duration_mins} min` : "No duration"}</div>`
                    }
                  </td>
                  <td style="max-width:260px">
                    ${v.source === "app"
                      ? `<div>${esc(v.notes_discussion || v.notes_next_steps || "—")}</div><div class="outlet-cell-sub">${locationBadge(v.location_status)}</div>`
                      : `<div>${esc(v.purpose)}</div><div class="outlet-cell-sub">${esc(v.remarks || "No remarks")}</div>`
                    }
                  </td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
        <div class="pagination">
          <div>Showing ${data.items.length} of ${data.total.toLocaleString("en-IN")} · Page ${data.page} of ${totalPages}</div>
          <div class="pagination-btns">
            <button class="btn btn-secondary btn-sm" id="hPrev" ${data.page <= 1 ? "disabled" : ""}>← Prev</button>
            <button class="btn btn-secondary btn-sm" id="hNext" ${data.page >= totalPages ? "disabled" : ""}>Next →</button>
          </div>
        </div>
      `}
    </div>
  `;

  viewRoot().querySelectorAll("[data-hsrc]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.historyFilters.source = btn.getAttribute("data-hsrc");
      state.historyFilters.page = 1;
      renderVisitHistory();
    });
  });
  let t = null;
  document.getElementById("histSearch").addEventListener("input", (e) => {
    clearTimeout(t);
    t = setTimeout(() => { state.historyFilters.search = e.target.value; state.historyFilters.page = 1; renderVisitHistory(); }, 220);
  });
  document.getElementById("histBdm").addEventListener("change", (e) => { state.historyFilters.bdm = e.target.value; state.historyFilters.page = 1; renderVisitHistory(); });
  document.getElementById("histMonth").addEventListener("change", (e) => { state.historyFilters.month = e.target.value; state.historyFilters.page = 1; renderVisitHistory(); });
  document.getElementById("histStatus")?.addEventListener("change", (e) => { state.historyFilters.status = e.target.value; state.historyFilters.page = 1; renderVisitHistory(); });
  document.getElementById("hPrev")?.addEventListener("click", () => { state.historyFilters.page = Math.max(1, data.page - 1); renderVisitHistory(); });
  document.getElementById("hNext")?.addEventListener("click", () => { state.historyFilters.page = Math.min(totalPages, data.page + 1); renderVisitHistory(); });

  viewRoot().querySelectorAll("[data-vidx]").forEach((row) => {
    row.addEventListener("click", () => {
      const v = data.items[Number(row.getAttribute("data-vidx"))];
      if (v.source === "app") {
        openModal(
          `App Visit ${v.id}`,
          `
          <div class="info-kv-grid mb-3">
            <div><div class="kv-label">Outlet</div><div class="kv-value"><a href="#/outlet/${esc(v.outlet_code)}" onclick="document.getElementById('modalCloseBtn').click()">${esc(v.outlet_name)} (${esc(v.outlet_code)})</a></div></div>
            <div><div class="kv-label">BDM</div><div class="kv-value">${esc(v.bdm_name)}</div></div>
            <div><div class="kv-label">Started</div><div class="kv-value">${esc(formatDateTime(v.started_at))}</div></div>
            <div><div class="kv-label">Completed</div><div class="kv-value">${esc(formatDateTime(v.completed_at))}</div></div>
            <div><div class="kv-label">Location Evidence</div><div class="kv-value">${locationBadge(v.location_status)}</div></div>
            <div><div class="kv-label">Checklist</div><div class="kv-value">${v.checklist_completed}/${v.checklist_total} done</div></div>
          </div>
          <div class="mb-2"><strong>Notes:</strong> ${esc(v.notes_discussion || "—")}</div>
          <div class="mb-2"><strong>Challenges:</strong> ${esc(v.notes_challenges || "—")}</div>
          <div class="mb-2"><strong>Support:</strong> ${esc(v.notes_support || "—")}</div>
          <div class="mb-2"><strong>Next Steps:</strong> ${esc(v.notes_next_steps || "—")}</div>
          <div class="mb-2"><strong>Order:</strong> ${esc(v.order_placed || "—")}${v.order_value !== null ? ` (${esc(formatINR(v.order_value))})` : ""}</div>
          <div class="mb-3"><strong>Payment:</strong> ${esc(v.payment_collected || "—")}${v.payment_amount !== null ? ` (${esc(formatINR(v.payment_amount))})` : ""}</div>
          <a href="#/visit/${esc(v.id)}" class="btn btn-primary btn-sm" id="modalOpenVisit">Open in Visit Workflow</a>
          `
        );
        document.getElementById("modalOpenVisit").addEventListener("click", closeModal);
      } else {
        openModal(
          `Historical Log ${v.id} (visit-log.csv)`,
          `
          <div class="alert alert-neutral mb-3" style="font-size:12.5px">Imported unverified record from <strong>visit-log.csv</strong>. No GPS coordinates, checklist results, or structured outcomes exist in the source file.</div>
          <div class="info-kv-grid">
            <div><div class="kv-label">Outlet</div><div class="kv-value">${esc(v.outlet_name)} (${esc(v.outlet_code)})</div></div>
            <div><div class="kv-label">BDM</div><div class="kv-value">${esc(v.bdm_name)} (${esc(v.bdm_code)})</div></div>
            <div><div class="kv-label">Visit Date (Raw)</div><div class="kv-value">${esc(v.visit_date)} <span class="text-muted">(${esc(v.raw_visit_date)})</span></div></div>
            <div><div class="kv-label">Check In / Duration</div><div class="kv-value">${esc(v.check_in || "—")} · ${v.duration_mins !== null ? `${v.duration_mins} mins` : "Missing"}</div></div>
            <div><div class="kv-label">Purpose (Raw)</div><div class="kv-value">${esc(v.purpose)} ${v.raw_purpose && v.raw_purpose !== v.purpose ? `<span class="text-muted">(${esc(v.raw_purpose)})</span>` : ""}</div></div>
            <div><div class="kv-label">Remarks</div><div class="kv-value">${esc(v.remarks || "—")}</div></div>
          </div>
          ${v.is_cross_territory ? `<div class="alert alert-warn mt-3" style="font-size:12.5px">Cross-territory record: ${esc(v.bdm_name)} logged a visit outside their assigned territory (${esc(v.territory)}).</div>` : ""}
          ${v.outlet_name_recovered ? `<div class="alert alert-info mt-2" style="font-size:12.5px">Outlet name was blank in visit-log.csv and recovered from outlets.csv using Outlet Code.</div>` : ""}
          `
        );
      }
    });
  });
}

// ======================= 6. FOLLOW-UPS =======================

async function renderFollowUps() {
  const f = state.followupFilters;
  const effectiveBdm = f.bdm === "scope" ? state.selectedBdm : f.bdm;
  setHeader("Follow-up Management", "Track commitments created during visits and mark completed tasks");

  const data = await api(
    `/api/follow-ups?bdm=${encodeURIComponent(effectiveBdm)}&status=${encodeURIComponent(f.status)}&priority=${encodeURIComponent(f.priority)}`
  );
  const overdueN = data.items.filter((x) => x.timing === "overdue").length;
  const upcomingN = data.items.filter((x) => x.timing === "today" || x.timing === "upcoming").length;
  const openN = data.items.filter((x) => x.status === "open").length;
  const doneN = data.items.filter((x) => x.status === "completed").length;

  viewRoot().innerHTML = `
    <div class="kpi-grid mb-3">
      <div class="kpi-card kpi-accent-rose"><div class="kpi-label">Overdue</div><div class="kpi-value text-rose">${overdueN}</div></div>
      <div class="kpi-card kpi-accent-amber"><div class="kpi-label">Due Today / Next 7d</div><div class="kpi-value text-amber">${upcomingN}</div></div>
      <div class="kpi-card kpi-accent-blue"><div class="kpi-label">Open Tasks</div><div class="kpi-value">${openN}</div></div>
      <div class="kpi-card kpi-accent-green"><div class="kpi-label">Completed</div><div class="kpi-value text-emerald">${doneN}</div></div>
    </div>

    <div class="card">
      <div class="filter-bar">
        <select id="fuBdm" class="select">
          <option value="scope" ${f.bdm === "scope" ? "selected" : ""}>Selected BDM (${state.selectedBdm === "all" ? "All" : esc(currentBdmObj()?.name || state.selectedBdm)})</option>
          <option value="all" ${f.bdm === "all" ? "selected" : ""}>All 12 BDMs</option>
          ${state.bootstrap.bdms.map((b) => `<option value="${esc(b.bdm_code)}" ${f.bdm === b.bdm_code ? "selected" : ""}>${esc(b.name)}</option>`).join("")}
        </select>
        <select id="fuStatus" class="select">
          <option value="all" ${f.status === "all" ? "selected" : ""}>All Statuses</option>
          <option value="open" ${f.status === "open" ? "selected" : ""}>Open</option>
          <option value="overdue" ${f.status === "overdue" ? "selected" : ""}>Overdue</option>
          <option value="completed" ${f.status === "completed" ? "selected" : ""}>Completed</option>
        </select>
        <select id="fuPriority" class="select">
          <option value="all" ${f.priority === "all" ? "selected" : ""}>All Priorities</option>
          <option value="high" ${f.priority === "high" ? "selected" : ""}>High</option>
          <option value="medium" ${f.priority === "medium" ? "selected" : ""}>Medium</option>
          <option value="low" ${f.priority === "low" ? "selected" : ""}>Low</option>
        </select>
        <button class="btn btn-primary btn-sm" id="addFuManualBtn" style="margin-left:auto">+ New Follow-up</button>
      </div>

      ${data.items.length === 0 ? `
        <div class="empty-state">
          <div class="empty-state-title">No follow-ups yet</div>
          <div>Create one during Stage 5 of a visit or click <strong>+ New Follow-up</strong>.</div>
        </div>
      ` : data.items.map((item) => `
        <div class="list-row">
          <div class="list-row-main">
            <div class="list-row-title" style="${item.status === "completed" ? "text-decoration:line-through;color:var(--text-muted)" : ""}">${esc(item.action)}</div>
            <div class="list-row-meta">
              <a href="#/outlet/${esc(item.outlet_code)}">${esc(item.outlet_name)}</a> (${esc(item.outlet_code)}) · ${esc(item.responsible_person)} · Due <strong>${esc(item.due_date)}</strong> · ${timingBadge(item.timing)} ${priorityBadge(item.priority)}
            </div>
          </div>
          <div class="list-row-actions">
            ${item.status === "open"
              ? `<button class="btn btn-success btn-sm" data-fu-toggle="${esc(item.id)}" data-fu-next="completed">Mark Done</button>`
              : `<button class="btn btn-secondary btn-sm" data-fu-toggle="${esc(item.id)}" data-fu-next="open">Reopen</button>`
            }
            <button class="icon-btn" title="Delete follow-up" data-fu-del="${esc(item.id)}">✕</button>
          </div>
        </div>
      `).join("")}
    </div>
  `;

  document.getElementById("fuBdm").addEventListener("change", (e) => { f.bdm = e.target.value; renderFollowUps(); });
  document.getElementById("fuStatus").addEventListener("change", (e) => { f.status = e.target.value; renderFollowUps(); });
  document.getElementById("fuPriority").addEventListener("change", (e) => { f.priority = e.target.value; renderFollowUps(); });
  document.getElementById("addFuManualBtn").addEventListener("click", () => openAddFollowUpModal());

  viewRoot().querySelectorAll("[data-fu-toggle]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await api(`/api/follow-ups/${encodeURIComponent(btn.getAttribute("data-fu-toggle"))}`, {
        method: "PUT",
        body: JSON.stringify({ status: btn.getAttribute("data-fu-next") }),
      });
      showToast("Follow-up updated", "success");
      await refreshNavBadges();
      renderFollowUps();
    });
  });

  viewRoot().querySelectorAll("[data-fu-del]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await api(`/api/follow-ups/${encodeURIComponent(btn.getAttribute("data-fu-del"))}`, { method: "DELETE" });
      showToast("Follow-up deleted");
      await refreshNavBadges();
      renderFollowUps();
    });
  });
}

async function openAddFollowUpModal(preOutlet = "") {
  const bdmParam = state.selectedBdm === "all" ? "" : state.selectedBdm;
  const outlets = await api(`/api/outlets?bdm=${encodeURIComponent(bdmParam)}&sort=code_asc&page_size=200`);
  const defaultDue = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  openModal(
    "Add Follow-up",
    `
    <form id="manualFuForm" class="form-grid">
      <div class="form-field form-field-full">
        <label class="form-label">Outlet</label>
        <select name="outlet_code" class="select" required>
          <option value="">Select outlet…</option>
          ${outlets.items.map((o) => `<option value="${esc(o.outlet_code)}" ${o.outlet_code === preOutlet ? "selected" : ""}>${esc(o.outlet_code)} — ${esc(o.outlet_name)} (${esc(o.territory)})</option>`).join("")}
        </select>
      </div>
      <div class="form-field form-field-full">
        <label class="form-label">Follow-up Action</label>
        <input type="text" name="action" class="input" required placeholder="e.g., Call owner to confirm payment schedule" />
      </div>
      <div class="form-field">
        <label class="form-label">Responsible Person</label>
        <input type="text" name="responsible_person" class="input" value="${esc(currentBdmObj()?.name || "")}" />
      </div>
      <div class="form-field">
        <label class="form-label">Due Date</label>
        <input type="date" name="due_date" class="input" value="${esc(defaultDue)}" required />
      </div>
      <div class="form-field">
        <label class="form-label">Priority</label>
        <select name="priority" class="select">
          <option value="high">High</option>
          <option value="medium" selected>Medium</option>
          <option value="low">Low</option>
        </select>
      </div>
      <div class="form-field" style="flex-direction:row;align-items:flex-end;justify-content:flex-end;gap:8px">
        <button type="button" class="btn btn-secondary" id="cancelFuBtn">Cancel</button>
        <button type="submit" class="btn btn-primary">Save Follow-up</button>
      </div>
    </form>
    `
  );
  document.getElementById("cancelFuBtn").addEventListener("click", closeModal);
  document.getElementById("manualFuForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    await api("/api/follow-ups", {
      method: "POST",
      body: JSON.stringify({
        outlet_code: fd.get("outlet_code"),
        action: fd.get("action"),
        responsible_person: fd.get("responsible_person"),
        due_date: fd.get("due_date"),
        priority: fd.get("priority"),
      }),
    });
    closeModal();
    showToast("Follow-up created", "success");
    await refreshNavBadges();
    const { route, arg1 } = parseHash();
    if (route === "follow-ups") renderFollowUps();
    else if (route === "outlet" && arg1) renderOutletProfile(arg1);
    else if (route === "dashboard") renderDashboard();
  });
}

// ======================= 7. MANAGEMENT DASHBOARD =======================

async function renderManagement() {
  setHeader("Management Visibility", "Trustworthy operational view derived from source CSVs and structured app visits");
  showLoading("Computing management summary…");
  const m = await api("/api/management");
  const k = m.kpis;
  const dq = m.data_quality;
  const va = m.visit_allocation;

  viewRoot().innerHTML = `
    <div class="alert alert-info mb-3">
      <div>
        <strong>Neutral visibility notice:</strong> This view reports factual outlet activity, billing trends, and visit allocation without misleading BDM productivity rankings based solely on visit count.
        Active billing is defined as <strong>Value &gt; ₹0 in ${esc(formatMonth(m.latest_month))}</strong>.
      </div>
    </div>

    <div class="kpi-grid-5">
      <div class="kpi-card kpi-accent-navy">
        <div class="kpi-label">Registered Outlets</div>
        <div class="kpi-value">${k.total_outlets}</div>
        <div class="kpi-meta">${k.suspected_duplicate_groups} suspected duplicate groups</div>
      </div>
      <div class="kpi-card kpi-accent-green">
        <div class="kpi-label">Active (${esc(formatMonthShort(m.latest_month))})</div>
        <div class="kpi-value text-emerald">${k.active_billing_outlets}</div>
        <div class="kpi-meta">Down from ${k.feb_active_outlets} in ${esc(formatMonthShort(m.first_month))}</div>
      </div>
      <div class="kpi-card kpi-accent-rose">
        <div class="kpi-label">Inactive Total</div>
        <div class="kpi-value text-rose">${k.inactive_outlets_total}</div>
        <div class="kpi-meta">${k.stopped_outlets} stopped · ${k.never_billed_outlets} never billed</div>
      </div>
      <div class="kpi-card kpi-accent-blue">
        <div class="kpi-label">${esc(formatMonthShort(m.latest_month))} Billing</div>
        <div class="kpi-value" style="font-size:22px">${esc(formatINR(k.latest_month_value, true))}</div>
        <div class="kpi-meta">${k.latest_month_units.toLocaleString("en-IN")} units · ${k.declining_outlets} declining MoM</div>
      </div>
      <div class="kpi-card kpi-accent-amber">
        <div class="kpi-label">App Visits / Tasks</div>
        <div class="kpi-value">${k.app_visits_completed}</div>
        <div class="kpi-meta">${k.app_visits_draft} drafts · ${k.follow_ups_completed}/${k.follow_ups_total} tasks done</div>
      </div>
    </div>

    <div class="grid-main-side mt-3">
      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">6-Month Billing Trend vs Active Outlets <span class="badge badge-source-csv">CSV</span></h2>
            <div class="card-subtitle">Active billing outlets fell ${k.feb_active_outlets} → ${k.active_billing_outlets} (-${((k.feb_active_outlets - k.active_billing_outlets) / k.feb_active_outlets * 100).toFixed(1)}%), while avg order value per active outlet rose.</div>
          </div>
        </div>
        <div class="card-pad">
          ${renderDualTrendChart(m.billing_trend)}
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Visit Effort Allocation <span class="badge badge-source-csv">CSV</span></h2>
            <div class="card-subtitle">5,904 historical visits grouped by outlet billing activity</div>
          </div>
        </div>
        <div class="card-pad">
          <div class="stacked-bar" style="height:26px">
            <div class="stacked-seg" style="width:${va.active.pct_of_visits}%;background:#059669" title="Active: ${va.active.pct_of_visits}%"></div>
            <div class="stacked-seg" style="width:${va.stopped.pct_of_visits}%;background:#E11D48" title="Stopped: ${va.stopped.pct_of_visits}%"></div>
            <div class="stacked-seg" style="width:${va.never_billed.pct_of_visits}%;background:#94A3B8" title="Never billed: ${va.never_billed.pct_of_visits}%"></div>
          </div>
          <div style="display:flex;flex-direction:column;gap:10px;margin-top:14px;font-size:13px">
            <div style="display:flex;justify-content:space-between"><span><span class="legend-swatch" style="background:#059669;margin-right:6px"></span>Active (${va.active.outlets} outlets)</span><strong class="num">${va.active.visits.toLocaleString("en-IN")} (${va.active.pct_of_visits}%) · ${va.active.avg_visits_per_outlet}/outlet</strong></div>
            <div style="display:flex;justify-content:space-between"><span><span class="legend-swatch" style="background:#E11D48;margin-right:6px"></span>Stopped (${va.stopped.outlets} outlets)</span><strong class="num">${va.stopped.visits.toLocaleString("en-IN")} (${va.stopped.pct_of_visits}%) · ${va.stopped.avg_visits_per_outlet}/outlet</strong></div>
            <div style="display:flex;justify-content:space-between"><span><span class="legend-swatch" style="background:#94A3B8;margin-right:6px"></span>Never Billed (${va.never_billed.outlets} outlets)</span><strong class="num">${va.never_billed.visits.toLocaleString("en-IN")} (${va.never_billed.pct_of_visits}%) · ${va.never_billed.avg_visits_per_outlet}/outlet</strong></div>
          </div>
          <div class="alert alert-warn mt-3" style="font-size:12.5px">
            <div><strong>Key finding:</strong> Never-billed outlets actually received <strong>more average visits (${va.never_billed.avg_visits_per_outlet})</strong> than active billing outlets (${va.active.avg_visits_per_outlet}). Over 41% of historical visits went to outlets with zero 6-month billing.</div>
          </div>
        </div>
      </section>
    </div>

    <div class="grid-2 mt-3">
      <section class="card">
        <div class="card-header">
          <h2 class="card-title">Territory Outlet Status Breakdown</h2>
        </div>
        <div class="card-pad">
          ${renderTerritoryBarChart(m.territory_coverage)}
        </div>
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <h2 class="card-title">Historical Visit Log Trend (May–Jul 2026)</h2>
            <div class="card-subtitle">Volume &amp; average recorded duration (unverified logs)</div>
          </div>
        </div>
        <div class="card-pad">
          ${renderVisitTrendChart(m.visit_trend)}
        </div>
      </section>
    </div>

    <section class="card mt-3">
      <div class="card-header">
        <div>
          <h2 class="card-title">BDM-wise Outlet Coverage (Operational Summary)</h2>
          <div class="card-subtitle">Factual territory counts — no composite ranking or productivity score</div>
        </div>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Territory / BDM</th>
              <th class="text-right">Outlets</th>
              <th class="text-right">Active (${esc(formatMonthShort(m.latest_month))})</th>
              <th class="text-right">Stopped</th>
              <th class="text-right">Never Billed</th>
              <th class="text-right">${esc(formatMonthShort(m.latest_month))} Value</th>
              <th class="text-right">Hist. Visits</th>
              <th class="text-right">Cross-Terr.</th>
              <th class="text-right">App Visits</th>
              <th class="text-right">Open Tasks</th>
            </tr>
          </thead>
          <tbody>
            ${m.territory_coverage.map((c) => `
              <tr>
                <td><div class="fw-600">${esc(c.territory)}</div><div class="outlet-cell-sub">${esc(c.bdm_name)} (${esc(c.bdm_code)})</div></td>
                <td class="text-right num">${c.assigned_outlets}</td>
                <td class="text-right num text-emerald fw-600">${c.active_outlets}</td>
                <td class="text-right num text-rose">${c.stopped_outlets}</td>
                <td class="text-right num text-muted">${c.never_billed_outlets}</td>
                <td class="text-right num fw-600">${esc(formatINR(c.latest_billing_value, true))}</td>
                <td class="text-right num">${c.historical_visits}</td>
                <td class="text-right num ${c.historical_cross_territory_visits > 0 ? "text-amber fw-600" : "text-muted"}">${c.historical_cross_territory_visits}</td>
                <td class="text-right num">${c.app_visits_completed}</td>
                <td class="text-right num">${c.open_follow_ups}</td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    </section>

    <section class="card mt-3">
      <div class="card-header">
        <div>
          <h2 class="card-title">Top Declining Outlets (${esc(formatMonthShort(m.prev_month))} → ${esc(formatMonthShort(m.latest_month))})</h2>
          <div class="card-subtitle">Outlets with the largest absolute month-on-month billing drop</div>
        </div>
      </div>
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Outlet</th>
              <th>Territory / BDM</th>
              <th class="text-right">${esc(formatMonthShort(m.prev_month))}</th>
              <th class="text-right">${esc(formatMonthShort(m.latest_month))}</th>
              <th class="text-right">MoM Change</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            ${m.declining_outlets.slice(0, 10).map((o) => `
              <tr class="row-clickable" data-m-outlet="${esc(o.outlet_code)}">
                <td><div class="outlet-cell-name">${esc(o.outlet_name)}</div><div class="outlet-cell-sub">${esc(o.outlet_code)} · ${esc(o.outlet_type)}</div></td>
                <td>${esc(o.territory)} · ${esc(o.assigned_bdm_name)}</td>
                <td class="text-right num">${esc(formatINR(o.prev_value, true))}</td>
                <td class="text-right num">${o.latest_value === null ? '<span class="text-muted">No row</span>' : esc(formatINR(o.latest_value, true))}</td>
                <td class="text-right num fw-600 text-rose">${esc(formatINR(o.mom_diff, true))} (${esc(formatPct(o.mom_pct))})</td>
                <td class="text-right"><a href="#/outlet/${esc(o.outlet_code)}" class="btn btn-secondary btn-sm" onclick="event.stopPropagation()">Profile</a></td>
              </tr>
            `).join("")}
          </tbody>
        </table>
      </div>
    </section>

    <div class="grid-2 mt-3">
      <section class="card">
        <div class="card-header"><h2 class="card-title">Data Quality Audit</h2></div>
        <div class="card-pad" style="font-size:13px;display:flex;flex-direction:column;gap:8px">
          <div>• <strong>Outlets (820 rows):</strong> ${dq.outlets.suspected_duplicate_groups} suspected duplicate/branch groups (${dq.outlets.suspected_duplicate_outlets} rows), ${dq.outlets.blank_outlet_names} blank names, ${dq.outlets.missing_coordinates} missing coordinates, ${dq.outlets.missing_credit_days} missing Credit Days, ${dq.outlets.missing_status} blank Status, ${dq.outlets.crm_status_vs_billing_mismatches} CRM Status vs billing mismatches, ${dq.outlets.never_visited_outlets.length} never visited (${esc(dq.outlets.never_visited_outlets.join(", "))}).</div>
          <div>• <strong>Billing (2,142 rows):</strong> 0 duplicate (Outlet, Month) keys, 0 orphan outlets, ${dq.billing.zero_value_rows} explicit zero-value rows (Units=0, Value=0), ${dq.billing.outlets_never_billed} outlets with zero billing history.</div>
          <div>• <strong>Visit Log (5,904 rows):</strong> 0 duplicate Visit IDs, ${dq.visits.missing_outlet_name} blank Outlet Names (${dq.visits.recovered_outlet_name_from_master} recovered from master), ${dq.visits.missing_duration} missing durations, ${dq.visits.missing_purpose} missing purposes, ${dq.visits.missing_remarks} blank remarks, ${dq.visits.short_visits_le_5_mins} visits ≤5 min.</div>
          <div>• <strong>Anomalies:</strong> ${dq.visits.cross_territory_visits} cross-territory visits (${dq.visits.repeating_cross_territory_pairs} pairs of 13+ repeating weekly logs) &amp; ${dq.visits.same_day_repeat_groups} same-day multi-check-in groups (${dq.visits.same_day_extra_rows} extra rows).</div>
        </div>
      </section>

      <section class="card">
        <div class="card-header"><h2 class="card-title">Known Data Limitations</h2></div>
        <div class="card-pad">
          <ul class="prep-list" style="font-size:12.5px">
            ${m.limitations.map((lim) => `<li>${esc(lim)}</li>`).join("")}
          </ul>
        </div>
      </section>
    </div>
  `;

  bindChartTooltips(viewRoot());
  viewRoot().querySelectorAll("[data-m-outlet]").forEach((row) => {
    row.addEventListener("click", () => {
      location.hash = `#/outlet/${encodeURIComponent(row.getAttribute("data-m-outlet"))}`;
    });
  });
}

// ======================= 8. CHECKLIST TEMPLATES =======================

async function renderChecklists() {
  setHeader("Checklist Templates", "Outlet-type-specific visit checklists (strictly maximum 5 items each)");
  const templates = await api("/api/checklists");
  const types = Object.keys(templates);

  viewRoot().innerHTML = `
    <div class="alert alert-info mb-3">
      <div>Each outlet type has up to <strong>5 concise checklist items</strong> shown in Stage 2 of the Visit Workflow. The <strong>Fallback</strong> template is used automatically if an outlet has an unrecognized or missing type.</div>
    </div>
    <div class="grid-2">
      ${types.map((t) => `
        <section class="card">
          <div class="card-header">
            <h2 class="card-title">${esc(t)}</h2>
            <span class="badge badge-blue">${templates[t].length} / 5 items</span>
          </div>
          <div class="card-pad">
            <form data-tpl-form="${esc(t)}">
              ${[0, 1, 2, 3, 4].map((i) => `
                <div class="form-field mb-2">
                  <label class="form-label" style="font-size:11.5px;color:var(--text-muted)">Item ${i + 1}</label>
                  <input type="text" class="input" name="item_${i}" value="${esc(templates[t][i] || "")}" placeholder="Optional (leave blank to omit)" />
                </div>
              `).join("")}
              <button type="submit" class="btn btn-primary btn-sm mt-1">Save ${esc(t)} Template</button>
            </form>
          </div>
        </section>
      `).join("")}
    </div>
  `;

  viewRoot().querySelectorAll("[data-tpl-form]").forEach((form) => {
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const otype = form.getAttribute("data-tpl-form");
      const fd = new FormData(form);
      const items = [0, 1, 2, 3, 4].map((i) => String(fd.get(`item_${i}`) || "").trim()).filter(Boolean);
      if (!items.length) {
        showToast("Keep at least 1 checklist item.", "error");
        return;
      }
      await api(`/api/checklists/${encodeURIComponent(otype)}`, {
        method: "PUT",
        body: JSON.stringify({ items }),
      });
      showToast(`Saved ${otype} checklist (${items.length}/5 items)`, "success");
      renderChecklists();
    });
  });
}

// ======================= INIT =======================

async function init() {
  document.getElementById("modalCloseBtn").addEventListener("click", closeModal);
  document.getElementById("modalOverlay").addEventListener("click", (e) => {
    if (e.target.id === "modalOverlay") closeModal();
  });

  document.getElementById("mobileMenuBtn").addEventListener("click", () => {
    document.getElementById("sidebar").classList.add("open");
    document.getElementById("sidebarBackdrop").classList.remove("hidden");
  });
  document.getElementById("sidebarBackdrop").addEventListener("click", closeMobileDrawer);

  document.getElementById("globalBdmSelect").addEventListener("change", (e) => {
    state.selectedBdm = e.target.value;
    localStorage.setItem("intersect_bdm", state.selectedBdm);
    updateTerritoryChip();
    refreshNavBadges();
    router();
  });

  window.addEventListener("hashchange", router);

  try {
    state.bootstrap = await api("/api/bootstrap");
    state.selectedDate = state.bootstrap.today_iso;
    document.getElementById("navOutletCount").textContent = String(state.bootstrap.totals.outlets);
    if (state.selectedBdm !== "all" && !state.bootstrap.bdms.some((b) => b.bdm_code === state.selectedBdm)) {
      state.selectedBdm = state.bootstrap.bdms[0]?.bdm_code || "all";
    }
    populateGlobalBdmSelect();
    await refreshNavBadges();
    if (!location.hash) location.hash = "#/dashboard";
    await router();
  } catch (err) {
    showError(err);
  }
}

init();
