// Crisp, zero-dependency inline SVG charts with interactive hover tooltips.

import { esc, formatINR, formatMonthShort } from "./utils.js";

function showTip(evt, html) {
  const tip = document.getElementById("chartTooltip");
  if (!tip) return;
  tip.innerHTML = html;
  tip.classList.remove("hidden");
  const x = Math.min(window.innerWidth - 255, evt.clientX + 14);
  const y = Math.max(10, evt.clientY - 12);
  tip.style.left = `${x}px`;
  tip.style.top = `${y}px`;
}

function hideTip() {
  const tip = document.getElementById("chartTooltip");
  if (tip) tip.classList.add("hidden");
}

export function bindChartTooltips(root) {
  if (!root) return;
  root.querySelectorAll("[data-tip]").forEach((el) => {
    el.addEventListener("mousemove", (e) => showTip(e, el.getAttribute("data-tip")));
    el.addEventListener("mouseleave", hideTip);
  });
}

/**
 * Dual-axis chart: Billing Value (bars) + Active Billing Outlets (line).
 */
export function renderDualTrendChart(series, opts = {}) {
  if (!series || !series.length) {
    return `<div class="empty-state">No billing data available.</div>`;
  }
  const w = opts.width || 680;
  const h = opts.height || 260;
  const padL = 62;
  const padR = 46;
  const padT = 22;
  const padB = 38;
  const cw = w - padL - padR;
  const ch = h - padT - padB;

  const maxVal = Math.max(...series.map((d) => d.value || 0), 1) * 1.15;
  const maxOut = Math.max(...series.map((d) => d.active_outlets || 0), 1) * 1.15;

  const step = cw / series.length;
  const barW = Math.min(54, step * 0.56);

  const yVal = (v) => padT + ch - (v / maxVal) * ch;
  const yOut = (o) => padT + ch - (o / maxOut) * ch;

  // Grid lines
  let grids = "";
  for (let i = 0; i <= 4; i++) {
    const yy = padT + (ch / 4) * i;
    const lv = maxVal * (1 - i / 4);
    const lo = maxOut * (1 - i / 4);
    grids += `
      <line x1="${padL}" y1="${yy}" x2="${w - padR}" y2="${yy}" stroke="#E2E8F0" stroke-dasharray="3,3" />
      <text x="${padL - 8}" y="${yy + 4}" text-anchor="end" font-size="10.5" fill="#64748B">${esc(formatINR(lv, true))}</text>
      <text x="${w - padR + 8}" y="${yy + 4}" text-anchor="start" font-size="10.5" fill="#0F766E">${Math.round(lo)}</text>
    `;
  }

  let bars = "";
  const pts = [];
  let labels = "";
  series.forEach((d, idx) => {
    const cx = padL + idx * step + step / 2;
    const bx = cx - barW / 2;
    const by = yVal(d.value || 0);
    const bh = Math.max(2, padT + ch - by);
    const tip = esc(
      `<strong>${formatMonthShort(d.month)}</strong><br/>` +
      `Billing: ${formatINR(d.value, true)} (${d.units} units)<br/>` +
      `Active Outlets (&gt;₹0): ${d.active_outlets}` +
      (d.mom_value_pct !== null && d.mom_value_pct !== undefined
        ? `<br/>MoM Value: ${d.mom_value_pct > 0 ? "+" : ""}${d.mom_value_pct}%`
        : "")
    );
    bars += `<rect x="${bx}" y="${by}" width="${barW}" height="${bh}" rx="4" fill="#2563EB" opacity="0.86" data-tip="${tip}" style="cursor:pointer"/>`;
    pts.push([cx, yOut(d.active_outlets || 0), d, tip]);
    labels += `<text x="${cx}" y="${h - 14}" text-anchor="middle" font-size="11" font-weight="600" fill="#475569">${esc(formatMonthShort(d.month))}</text>`;
  });

  const linePath = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const dots = pts
    .map(
      ([cx, cy, d, tip]) =>
        `<circle cx="${cx}" cy="${cy}" r="5" fill="#FFFFFF" stroke="#0F766E" stroke-width="2.5" data-tip="${tip}" style="cursor:pointer"/>` +
        `<text x="${cx}" y="${cy - 11}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#0F766E" stroke="#FFFFFF" stroke-width="4" stroke-linejoin="round" paint-order="stroke">${d.active_outlets}</text>`
    )
    .join("");

  return `
    <div class="chart-container">
      <svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Monthly billing value and active outlets trend">
        ${grids}
        ${bars}
        <path d="${linePath}" fill="none" stroke="#0F766E" stroke-width="2.5" stroke-linejoin="round" />
        ${dots}
        ${labels}
      </svg>
    </div>
    <div class="chart-legend">
      <span class="legend-item"><span class="legend-swatch" style="background:#2563EB"></span> Billing Value (left axis)</span>
      <span class="legend-item"><span class="legend-line" style="background:#0F766E"></span> Active Outlets with Value &gt; ₹0 (right axis)</span>
    </div>
  `;
}

/**
 * Outlet 6-month billing bar chart distinguishing Missing Month vs Zero-Value Row.
 */
export function renderOutletBillingChart(history) {
  if (!history || !history.length) {
    return `<div class="empty-state">No billing months found.</div>`;
  }
  const w = 620;
  const h = 230;
  const padL = 62;
  const padR = 16;
  const padT = 24;
  const padB = 42;
  const cw = w - padL - padR;
  const ch = h - padT - padB;

  const maxVal = Math.max(...history.map((d) => d.value || 0), 100000) * 1.18;
  const step = cw / history.length;
  const barW = Math.min(54, step * 0.56);
  const yVal = (v) => padT + ch - (v / maxVal) * ch;

  let grids = "";
  for (let i = 0; i <= 4; i++) {
    const yy = padT + (ch / 4) * i;
    const lv = maxVal * (1 - i / 4);
    grids += `
      <line x1="${padL}" y1="${yy}" x2="${w - padR}" y2="${yy}" stroke="#E2E8F0" stroke-dasharray="3,3" />
      <text x="${padL - 8}" y="${yy + 4}" text-anchor="end" font-size="10.5" fill="#64748B">${esc(formatINR(lv, true))}</text>
    `;
  }

  let bars = "";
  history.forEach((d, idx) => {
    const cx = padL + idx * step + step / 2;
    const bx = cx - barW / 2;
    if (!d.row_exists) {
      const tip = esc(`<strong>${formatMonthShort(d.month)}</strong><br/>No billing row in CSV (missing month)`);
      bars += `
        <rect x="${bx}" y="${padT + ch - 12}" width="${barW}" height="12" rx="3" fill="#F1F5F9" stroke="#CBD5E1" stroke-dasharray="3,2" data-tip="${tip}" style="cursor:pointer"/>
        <text x="${cx}" y="${padT + ch - 18}" text-anchor="middle" font-size="9.5" fill="#94A3B8">No row</text>
      `;
    } else if (d.is_zero_row) {
      const tip = esc(`<strong>${formatMonthShort(d.month)}</strong><br/>Explicit zero row: 0 units, ₹0`);
      bars += `
        <rect x="${bx}" y="${padT + ch - 6}" width="${barW}" height="6" rx="2" fill="#F59E0B" data-tip="${tip}" style="cursor:pointer"/>
        <text x="${cx}" y="${padT + ch - 12}" text-anchor="middle" font-size="9.5" font-weight="600" fill="#B45309">₹0 row</text>
      `;
    } else {
      const by = yVal(d.value);
      const bh = Math.max(4, padT + ch - by);
      const isLast = idx === history.length - 1;
      const fill = isLast ? "#0F2342" : "#2563EB";
      const tip = esc(
        `<strong>${formatMonthShort(d.month)}</strong><br/>` +
        `Value: ${formatINR(d.value)}<br/>` +
        `Units: ${d.units}<br/>` +
        `Avg/unit: ${formatINR(d.avg_unit_price)}`
      );
      bars += `
        <rect x="${bx}" y="${by}" width="${barW}" height="${bh}" rx="4" fill="${fill}" data-tip="${tip}" style="cursor:pointer"/>
        <text x="${cx}" y="${by - 6}" text-anchor="middle" font-size="10.5" font-weight="700" fill="${fill}">${esc(formatINR(d.value, true))}</text>
      `;
    }
    bars += `<text x="${cx}" y="${h - 20}" text-anchor="middle" font-size="11" font-weight="600" fill="#475569">${esc(formatMonthShort(d.month))}</text>`;
    if (d.units !== null && d.units > 0) {
      bars += `<text x="${cx}" y="${h - 6}" text-anchor="middle" font-size="10" fill="#64748B">${d.units} u</text>`;
    }
  });

  return `
    <div class="chart-container">
      <svg viewBox="0 0 ${w} ${h}" role="img" aria-label="Outlet 6-month billing history">
        ${grids}
        ${bars}
      </svg>
    </div>
    <div class="chart-legend">
      <span class="legend-item"><span class="legend-swatch" style="background:#2563EB"></span> Earlier months</span>
      <span class="legend-item"><span class="legend-swatch" style="background:#0F2342"></span> Latest month</span>
      <span class="legend-item"><span class="legend-swatch" style="background:#F59E0B"></span> Explicit ₹0 row</span>
      <span class="legend-item"><span class="legend-swatch" style="background:#F1F5F9;border:1px dashed #94A3B8"></span> No billing row</span>
    </div>
  `;
}

/**
 * Simple horizontal bar chart for Territory active vs inactive counts.
 */
export function renderTerritoryBarChart(coverage) {
  if (!coverage || !coverage.length) return "";
  const maxOut = Math.max(...coverage.map((c) => c.assigned_outlets), 1);
  return `
    <div style="display:flex;flex-direction:column;gap:10px">
      ${coverage
        .map((c) => {
          const wActive = (c.active_outlets / maxOut) * 100;
          const wStopped = (c.stopped_outlets / maxOut) * 100;
          const wNever = (c.never_billed_outlets / maxOut) * 100;
          const tip = esc(
            `<strong>${c.territory} (${c.bdm_name})</strong><br/>` +
            `Active Jul: ${c.active_outlets}<br/>Stopped: ${c.stopped_outlets}<br/>Never Billed: ${c.never_billed_outlets}`
          );
          return `
            <div style="display:grid;grid-template-columns:108px 1fr 48px;gap:10px;align-items:center;font-size:12.5px" data-tip="${tip}">
              <div style="font-weight:600;color:#0F2342;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(c.territory)}</div>
              <div class="stacked-bar" style="height:14px">
                <div class="stacked-seg" style="width:${wActive}%;background:#059669"></div>
                <div class="stacked-seg" style="width:${wStopped}%;background:#E11D48"></div>
                <div class="stacked-seg" style="width:${wNever}%;background:#CBD5E1"></div>
              </div>
              <div class="num text-right text-muted fw-600">${c.assigned_outlets}</div>
            </div>
          `;
        })
        .join("")}
      <div class="chart-legend">
        <span class="legend-item"><span class="legend-swatch" style="background:#059669"></span> Active (Jul &gt; ₹0)</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#E11D48"></span> Stopped</span>
        <span class="legend-item"><span class="legend-swatch" style="background:#CBD5E1"></span> Never Billed</span>
      </div>
    </div>
  `;
}

/**
 * Simple monthly visit bar chart.
 */
export function renderVisitTrendChart(visitTrend) {
  if (!visitTrend || !visitTrend.length) return "";
  const maxV = Math.max(...visitTrend.map((d) => d.historical_visits), 1) * 1.15;
  return `
    <div style="display:flex;align-items:flex-end;gap:18px;height:150px;padding:10px 8px 0">
      ${visitTrend
        .map((d) => {
          const pct = Math.max(8, (d.historical_visits / maxV) * 100);
          const tip = esc(
            `<strong>${formatMonthShort(d.month)}</strong><br/>` +
            `Visits: ${d.historical_visits.toLocaleString("en-IN")}<br/>` +
            `Unique outlets: ${d.unique_outlets}<br/>` +
            `Avg duration: ${d.avg_duration_mins} min<br/>` +
            `≤5 min logs: ${d.short_visits_le_5}`
          );
          return `
            <div style="flex:1;display:flex;flex-direction:column;align-items:center;gap:6px;height:100%;justify-content:flex-end" data-tip="${tip}">
              <div class="num" style="font-size:12px;font-weight:700;color:#0F2342">${d.historical_visits.toLocaleString("en-IN")}</div>
              <div style="width:100%;max-width:74px;height:${pct * 0.72}%;background:#1D4ED8;border-radius:6px 6px 2px 2px"></div>
              <div style="font-size:11.5px;font-weight:600;color:#475569">${esc(formatMonthShort(d.month))}</div>
              <div style="font-size:10.5px;color:#64748B">${d.avg_duration_mins}m avg</div>
            </div>
          `;
        })
        .join("")}
    </div>
  `;
}
