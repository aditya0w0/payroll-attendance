import http from "node:http";
import crypto from "node:crypto";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const HOST = "127.0.0.1";
const PORT = Number(process.env.LICENSE_CONSOLE_PORT || 4100);
const ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const RELEASE_URL = "https://github.com/aditya0w0/airapay-releases/releases/latest";
const WEB_PORTAL_URL = "https://airapay-app.vercel.app";

function generateCode(prefix = "AIRA") {
  const block = (n) => {
    let s = "";
    for (let i = 0; i < n; i++) s += ALPHABET[crypto.randomInt(ALPHABET.length)];
    return s;
  };
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9]/g, "").toUpperCase().slice(0, 6) || "AIRA";
  return `${cleanPrefix}-${block(4)}-${block(4)}`;
}

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(payload);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 64 * 1024) {
        reject(new Error("Payload too large"));
        req.destroy();
      }
    });
    req.on("end", () => {
      if (!raw.trim()) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

function computeStatus(item) {
  if (!item.isActive) return "REVOKED";
  if (item.expiresAt && new Date(item.expiresAt).getTime() <= Date.now()) return "EXPIRED";
  if (item.usedCount >= item.maxUses) return "EXHAUSTED";
  return "ACTIVE";
}

const HTML_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>AiraPay License Console (Local Only)</title>
<style>
  :root {
    --bg: #f5f5f7;
    --surface: #ffffff;
    --surface-alt: #fafafa;
    --border: rgba(0, 0, 0, 0.09);
    --text: #1d1d1f;
    --text-2: #6e6e73;
    --accent: #0071e3;
    --accent-hover: #0077ed;
    --accent-soft: rgba(0, 113, 227, 0.1);
    --green: #16a34a;
    --green-soft: rgba(22, 163, 74, 0.12);
    --red: #dc2626;
    --red-soft: rgba(220, 38, 38, 0.11);
    --amber: #d97706;
    --amber-soft: rgba(217, 119, 6, 0.12);
    --gray-soft: rgba(110, 110, 115, 0.12);
    --shadow: 0 1px 2px rgba(0, 0, 0, 0.04), 0 8px 24px rgba(0, 0, 0, 0.04);
  }
  @media (prefers-color-scheme: dark) {
    :root {
      --bg: #0b0b0d;
      --surface: #161619;
      --surface-alt: #1d1d21;
      --border: rgba(255, 255, 255, 0.1);
      --text: #f5f5f7;
      --text-2: #a1a1a6;
      --accent: #0a84ff;
      --accent-hover: #409cff;
      --accent-soft: rgba(10, 132, 255, 0.16);
      --green: #30d158;
      --green-soft: rgba(48, 209, 88, 0.16);
      --red: #ff453a;
      --red-soft: rgba(255, 69, 58, 0.16);
      --amber: #ff9f0a;
      --amber-soft: rgba(255, 159, 10, 0.16);
      --gray-soft: rgba(161, 161, 166, 0.16);
      --shadow: 0 1px 2px rgba(0, 0, 0, 0.3), 0 8px 24px rgba(0, 0, 0, 0.28);
    }
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif;
    background: var(--bg);
    color: var(--text);
    -webkit-font-smoothing: antialiased;
  }
  header {
    position: sticky; top: 0; z-index: 20;
    backdrop-filter: blur(18px);
    background: color-mix(in srgb, var(--surface) 84%, transparent);
    border-bottom: 1px solid var(--border);
  }
  .header-inner {
    max-width: 1120px; margin: 0 auto; padding: 14px 24px;
    display: flex; align-items: center; justify-content: space-between; gap: 16px;
  }
  .brand { display: flex; align-items: center; gap: 12px; }
  .logo {
    width: 34px; height: 34px; border-radius: 10px;
    background: linear-gradient(135deg, #06b6d4, #0071e3);
    display: grid; place-items: center; color: #fff; font-weight: 700; font-size: 16px;
    box-shadow: 0 4px 12px rgba(0, 113, 227, 0.3);
  }
  .brand h1 { margin: 0; font-size: 15px; font-weight: 600; letter-spacing: -0.015em; }
  .brand p { margin: 2px 0 0; font-size: 12px; color: var(--text-2); }
  .local-pill {
    display: inline-flex; align-items: center; gap: 7px;
    padding: 5px 11px; border-radius: 999px; font-size: 11.5px; font-weight: 600;
    background: var(--green-soft); color: var(--green);
  }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
  main { max-width: 1120px; margin: 0 auto; padding: 24px; display: grid; gap: 20px; }
  .kpis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 14px; }
  @media (max-width: 780px) { .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  .card {
    background: var(--surface); border: 1px solid var(--border);
    border-radius: 16px; padding: 18px 20px; box-shadow: var(--shadow);
  }
  .kpi-label { font-size: 12px; color: var(--text-2); font-weight: 500; }
  .kpi-value { font-size: 26px; font-weight: 700; letter-spacing: -0.025em; margin-top: 6px; font-variant-numeric: tabular-nums; }
  .grid-2 { display: grid; grid-template-columns: 380px minmax(0, 1fr); gap: 20px; align-items: start; }
  @media (max-width: 960px) { .grid-2 { grid-template-columns: 1fr; } }
  h2 { margin: 0 0 14px; font-size: 15px; font-weight: 600; letter-spacing: -0.01em; }
  label { display: block; font-size: 12px; font-weight: 500; color: var(--text-2); margin-bottom: 6px; }
  input, select {
    width: 100%; height: 38px; padding: 0 12px; border-radius: 10px;
    border: 1px solid var(--border); background: var(--surface-alt); color: var(--text);
    font-size: 13px; outline: none; transition: border-color 0.15s;
  }
  input:focus, select:focus { border-color: var(--accent); }
  .form-stack { display: grid; gap: 13px; }
  .row-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
  .presets { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px; }
  .chip {
    border: 1px solid var(--border); background: var(--surface-alt); color: var(--text-2);
    border-radius: 999px; padding: 4px 10px; font-size: 11.5px; font-weight: 500; cursor: pointer;
  }
  .chip:hover { border-color: var(--accent); color: var(--accent); }
  .btn {
    display: inline-flex; align-items: center; justify-content: center; gap: 7px;
    height: 38px; padding: 0 14px; border-radius: 10px; border: 1px solid transparent;
    font-size: 13px; font-weight: 600; cursor: pointer; transition: all 0.15s;
  }
  .btn-primary { background: var(--accent); color: #fff; width: 100%; }
  .btn-primary:hover { background: var(--accent-hover); }
  .btn-secondary { background: var(--surface-alt); color: var(--text); border-color: var(--border); height: 30px; padding: 0 10px; font-size: 12px; font-weight: 500; }
  .btn-secondary:hover { border-color: var(--accent); color: var(--accent); }
  .btn-danger { background: var(--red-soft); color: var(--red); height: 30px; padding: 0 10px; font-size: 12px; font-weight: 500; }
  .btn-danger:hover { filter: brightness(0.95); }
  .minted-box {
    margin-top: 14px; padding: 14px; border-radius: 12px;
    background: var(--accent-soft); border: 1px solid color-mix(in srgb, var(--accent) 30%, transparent);
    display: none;
  }
  .minted-code {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 18px; font-weight: 700; letter-spacing: 0.08em; color: var(--accent);
    margin: 4px 0 10px;
  }
  .minted-actions { display: flex; gap: 8px; flex-wrap: wrap; }
  .toolbar { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; margin-bottom: 14px; }
  .tabs { display: inline-flex; background: var(--surface-alt); border: 1px solid var(--border); border-radius: 10px; padding: 3px; }
  .tab {
    border: none; background: transparent; color: var(--text-2); padding: 6px 12px;
    border-radius: 7px; font-size: 12.5px; font-weight: 600; cursor: pointer;
  }
  .tab.active { background: var(--surface); color: var(--text); box-shadow: 0 1px 3px rgba(0,0,0,0.08); }
  .filters { display: flex; gap: 8px; align-items: center; }
  .filters input { width: 200px; height: 32px; font-size: 12.5px; }
  .filters select { width: 125px; height: 32px; font-size: 12.5px; }
  .table-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  th {
    text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em;
    color: var(--text-2); padding: 9px 10px; border-bottom: 1px solid var(--border);
  }
  td { padding: 11px 10px; border-bottom: 1px solid var(--border); vertical-align: middle; }
  tr:last-child td { border-bottom: none; }
  .code-cell { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-weight: 700; letter-spacing: 0.04em; }
  .badge {
    display: inline-block; padding: 3px 8px; border-radius: 999px;
    font-size: 10.5px; font-weight: 700; letter-spacing: 0.02em;
  }
  .b-ACTIVE { background: var(--green-soft); color: var(--green); }
  .b-EXHAUSTED { background: var(--accent-soft); color: var(--accent); }
  .b-EXPIRED { background: var(--amber-soft); color: var(--amber); }
  .b-REVOKED { background: var(--red-soft); color: var(--red); }
  .muted { color: var(--text-2); font-size: 11.5px; }
  .actions { display: flex; gap: 6px; flex-wrap: nowrap; }
  .toast {
    position: fixed; bottom: 22px; right: 22px; z-index: 50;
    background: var(--text); color: var(--bg); padding: 10px 16px; border-radius: 12px;
    font-size: 13px; font-weight: 500; box-shadow: 0 10px 28px rgba(0,0,0,0.25);
    opacity: 0; transform: translateY(8px); transition: all 0.18s; pointer-events: none;
  }
  .toast.show { opacity: 1; transform: translateY(0); }
</style>
</head>
<body>
  <header>
    <div class="header-inner">
      <div class="brand">
        <div class="logo">A</div>
        <div>
          <h1>AiraPay License Key Console</h1>
          <p>Vendor-only local portal &middot; Connected directly to Supabase Postgres</p>
        </div>
      </div>
      <div class="local-pill"><span class="dot"></span>Local Only (127.0.0.1:${PORT})</div>
    </div>
  </header>

  <main>
    <section class="kpis">
      <div class="card"><div class="kpi-label">Total License Keys</div><div class="kpi-value" id="kpi-total">—</div></div>
      <div class="card"><div class="kpi-label">Active &amp; Available</div><div class="kpi-value" id="kpi-active" style="color:var(--green)">—</div></div>
      <div class="card"><div class="kpi-label">Redeemed Keys</div><div class="kpi-value" id="kpi-used" style="color:var(--accent)">—</div></div>
      <div class="card"><div class="kpi-label">Active Workspaces</div><div class="kpi-value" id="kpi-orgs">—</div></div>
    </section>

    <section class="grid-2">
      <div class="card">
        <h2>Mint New License Key</h2>
        <form id="create-form" class="form-stack">
          <div>
            <label for="f-label">Client / Business Name</label>
            <input id="f-label" placeholder="e.g. Kopi Senja Kemang" autocomplete="off" />
          </div>
          <div class="row-2">
            <div>
              <label for="f-prefix">Prefix</label>
              <input id="f-prefix" value="AIRA" maxlength="6" />
            </div>
            <div>
              <label for="f-max-uses">Max Activations</label>
              <input id="f-max-uses" type="number" min="1" max="100" value="1" />
            </div>
          </div>
          <div>
            <label for="f-custom">Custom Code (optional)</label>
            <input id="f-custom" placeholder="Leave blank for random AIRA-XXXX-XXXX" autocomplete="off" style="font-family:ui-monospace,Menlo,monospace;text-transform:uppercase" />
          </div>
          <div>
            <label for="f-days">Expiry (Days, 0 = Never Expires)</label>
            <input id="f-days" type="number" min="0" max="3650" value="0" />
            <div class="presets">
              <button type="button" class="chip" data-days="0">Lifetime</button>
              <button type="button" class="chip" data-days="7">7 Days</button>
              <button type="button" class="chip" data-days="30">30 Days</button>
              <button type="button" class="chip" data-days="365">1 Year</button>
            </div>
          </div>
          <button type="submit" class="btn btn-primary" id="btn-create">Generate License Key</button>
        </form>

        <div class="minted-box" id="minted-box">
          <div class="muted" style="font-weight:600">New Activation Key Ready</div>
          <div class="minted-code" id="minted-code"></div>
          <div class="minted-actions">
            <button type="button" class="btn btn-secondary" id="btn-copy-code">Copy Code</button>
            <button type="button" class="btn btn-secondary" id="btn-copy-handoff">Copy Client Handoff</button>
          </div>
        </div>
      </div>

      <div class="card">
        <div class="toolbar">
          <div class="tabs">
            <button type="button" class="tab active" data-tab="keys">License Keys</button>
            <button type="button" class="tab" data-tab="orgs">Workspaces</button>
          </div>
          <div class="filters" id="keys-filters">
            <input id="search-input" placeholder="Search code, client, email..." />
            <select id="status-filter">
              <option value="ALL">All Status</option>
              <option value="ACTIVE">Active</option>
              <option value="EXHAUSTED">Exhausted</option>
              <option value="EXPIRED">Expired</option>
              <option value="REVOKED">Revoked</option>
            </select>
            <button type="button" class="btn btn-secondary" id="btn-refresh">Refresh</button>
          </div>
        </div>

        <div id="tab-keys" class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Code</th>
                <th>Client Label</th>
                <th>Status</th>
                <th>Uses</th>
                <th>Claimed By</th>
                <th>Expires</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody id="keys-tbody">
              <tr><td colspan="7" class="muted" style="text-align:center;padding:24px">Loading keys...</td></tr>
            </tbody>
          </table>
        </div>

        <div id="tab-orgs" class="table-wrap" style="display:none">
          <table>
            <thead>
              <tr>
                <th>Workspace</th>
                <th>Join Code</th>
                <th>Owners</th>
                <th>Staff</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody id="orgs-tbody">
              <tr><td colspan="5" class="muted" style="text-align:center;padding:24px">Loading workspaces...</td></tr>
            </tbody>
          </table>
        </div>
      </div>
    </section>
  </main>

  <div class="toast" id="toast"></div>

<script>
  const RELEASE_URL = ${JSON.stringify(RELEASE_URL)};
  const WEB_PORTAL_URL = ${JSON.stringify(WEB_PORTAL_URL)};
  let allKeys = [];
  let allOrgs = [];
  let lastMinted = null;

  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(window.__toastTimer);
    window.__toastTimer = setTimeout(() => el.classList.remove("show"), 2600);
  }

  function esc(str) {
    return String(str ?? "").replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
  }

  async function copyText(text, label) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(label || "Copied to clipboard");
    } catch {
      window.prompt("Copy text:", text);
    }
  }

  function buildHandoffText(code, label) {
    return [
      "AiraPay Admin Activation" + (label ? " - " + label : ""),
      "",
      "1. Download AiraPay Admin Desktop (macOS / Windows):",
      "   " + RELEASE_URL,
      "2. Sign in with Google, then enter your License Key:",
      "   " + code,
      "3. Employee Mobile Attendance Portal:",
      "   " + WEB_PORTAL_URL,
    ].join("\\n");
  }

  function renderKeys() {
    const q = document.getElementById("search-input").value.trim().toLowerCase();
    const st = document.getElementById("status-filter").value;
    const filtered = allKeys.filter((k) => {
      if (st !== "ALL" && k.computedStatus !== st) return false;
      if (!q) return true;
      return (
        (k.code || "").toLowerCase().includes(q) ||
        (k.label || "").toLowerCase().includes(q) ||
        (k.claimedByEmail || "").toLowerCase().includes(q)
      );
    });
    const tbody = document.getElementById("keys-tbody");
    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="muted" style="text-align:center;padding:24px">No matching license keys.</td></tr>';
      return;
    }
    tbody.innerHTML = filtered.map((k) => {
      const exp = k.expiresAt ? new Date(k.expiresAt).toISOString().slice(0, 10) : "Never";
      const toggleLabel = k.isActive ? "Revoke" : "Restore";
      const toggleClass = k.isActive ? "btn-danger" : "btn-secondary";
      const delBtn = k.usedCount === 0
        ? '<button type="button" class="btn btn-secondary" data-act="delete" data-id="' + esc(k.id) + '">Delete</button>'
        : "";
      return '<tr>'
        + '<td class="code-cell">' + esc(k.code) + '</td>'
        + '<td>' + esc(k.label || "—") + '</td>'
        + '<td><span class="badge b-' + esc(k.computedStatus) + '">' + esc(k.computedStatus) + '</span></td>'
        + '<td style="font-variant-numeric:tabular-nums">' + k.usedCount + ' / ' + k.maxUses + '</td>'
        + '<td class="muted">' + esc(k.claimedByEmail || "—") + '</td>'
        + '<td class="muted" style="font-variant-numeric:tabular-nums">' + esc(exp) + '</td>'
        + '<td><div class="actions">'
        + '<button type="button" class="btn btn-secondary" data-act="copy" data-code="' + esc(k.code) + '">Copy</button>'
        + '<button type="button" class="btn btn-secondary" data-act="handoff" data-code="' + esc(k.code) + '" data-label="' + esc(k.label || "") + '">Handoff</button>'
        + '<button type="button" class="btn ' + toggleClass + '" data-act="toggle" data-id="' + esc(k.id) + '" data-active="' + String(k.isActive) + '">' + toggleLabel + '</button>'
        + delBtn
        + '</div></td>'
        + '</tr>';
    }).join("");
  }

  function renderOrgs() {
    const tbody = document.getElementById("orgs-tbody");
    if (!allOrgs.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="muted" style="text-align:center;padding:24px">No client workspaces yet.</td></tr>';
      return;
    }
    tbody.innerHTML = allOrgs.map((o) => {
      const display = o.locationLabel ? o.name + " — " + o.locationLabel : o.name;
      return '<tr>'
        + '<td><strong>' + esc(display) + '</strong><div class="muted">' + esc(o.timezone || "Asia/Jakarta") + '</div></td>'
        + '<td class="code-cell">' + esc(o.joinCode || "—") + '</td>'
        + '<td class="muted">' + esc((o.ownerEmails || []).join(", ") || "—") + '</td>'
        + '<td style="font-variant-numeric:tabular-nums">' + (o.employeeCount ?? 0) + '</td>'
        + '<td class="muted" style="font-variant-numeric:tabular-nums">' + esc((o.createdAt || "").slice(0, 10)) + '</td>'
        + '</tr>';
    }).join("");
  }

  async function loadData() {
    const res = await fetch("/api/licenses");
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || "Failed to load licenses");
      return;
    }
    allKeys = data.keys || [];
    allOrgs = data.organizations || [];
    document.getElementById("kpi-total").textContent = String(allKeys.length);
    document.getElementById("kpi-active").textContent = String(allKeys.filter((k) => k.computedStatus === "ACTIVE").length);
    document.getElementById("kpi-used").textContent = String(allKeys.filter((k) => k.usedCount > 0).length);
    document.getElementById("kpi-orgs").textContent = String(allOrgs.length);
    renderKeys();
    renderOrgs();
  }

  document.querySelectorAll(".chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById("f-days").value = btn.dataset.days;
    });
  });

  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      const isKeys = tab.dataset.tab === "keys";
      document.getElementById("tab-keys").style.display = isKeys ? "" : "none";
      document.getElementById("keys-filters").style.display = isKeys ? "flex" : "none";
      document.getElementById("tab-orgs").style.display = isKeys ? "none" : "";
    });
  });

  document.getElementById("search-input").addEventListener("input", renderKeys);
  document.getElementById("status-filter").addEventListener("change", renderKeys);
  document.getElementById("btn-refresh").addEventListener("click", loadData);

  document.getElementById("create-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = document.getElementById("btn-create");
    btn.disabled = true;
    try {
      const res = await fetch("/api/licenses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: document.getElementById("f-label").value.trim(),
          prefix: document.getElementById("f-prefix").value.trim(),
          customCode: document.getElementById("f-custom").value.trim(),
          maxUses: Number(document.getElementById("f-max-uses").value) || 1,
          days: Number(document.getElementById("f-days").value) || 0,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create key");
      lastMinted = data.key;
      document.getElementById("minted-code").textContent = data.key.code;
      document.getElementById("minted-box").style.display = "block";
      document.getElementById("f-custom").value = "";
      showToast("License key minted: " + data.key.code);
      await loadData();
    } catch (err) {
      showToast(err.message || "Error creating license key");
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("btn-copy-code").addEventListener("click", () => {
    if (lastMinted) copyText(lastMinted.code, "License code copied");
  });
  document.getElementById("btn-copy-handoff").addEventListener("click", () => {
    if (lastMinted) copyText(buildHandoffText(lastMinted.code, lastMinted.label), "Client handoff message copied");
  });

  document.getElementById("keys-tbody").addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === "copy") {
      copyText(btn.dataset.code, "License code copied");
      return;
    }
    if (act === "handoff") {
      copyText(buildHandoffText(btn.dataset.code, btn.dataset.label), "Client handoff message copied");
      return;
    }
    if (act === "toggle") {
      const nextActive = btn.dataset.active !== "true";
      const res = await fetch("/api/licenses/" + encodeURIComponent(btn.dataset.id), {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: nextActive }),
      });
      if (res.ok) {
        showToast(nextActive ? "License key restored" : "License key revoked");
        await loadData();
      }
      return;
    }
    if (act === "delete") {
      if (!confirm("Delete this unused license key permanently?")) return;
      const res = await fetch("/api/licenses/" + encodeURIComponent(btn.dataset.id), { method: "DELETE" });
      if (res.ok) {
        showToast("Unused license key deleted");
        await loadData();
      } else {
        const d = await res.json().catch(() => ({}));
        showToast(d.error || "Cannot delete key");
      }
    }
  });

  loadData();
</script>
</body>
</html>`;

const server = http.createServer(async (req, res) => {
  try {
    // Reject non-loopback Host headers (DNS rebinding protection)
    const hostHeader = (req.headers.host || "").split(":")[0].toLowerCase();
    if (hostHeader && hostHeader !== "127.0.0.1" && hostHeader !== "localhost") {
      res.writeHead(403, { "Content-Type": "text/plain" });
      res.end("Forbidden: local loopback only");
      return;
    }

    const url = new URL(req.url || "/", `http://${HOST}:${PORT}`);
    const pathname = url.pathname;

    if (req.method === "GET" && pathname === "/") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
      });
      res.end(HTML_PAGE);
      return;
    }

    if (req.method === "GET" && pathname === "/api/licenses") {
      const [keys, orgs] = await Promise.all([
        prisma.ownerInviteCode.findMany({
          orderBy: { createdAt: "desc" },
          take: 200,
        }),
        prisma.organization.findMany({
          orderBy: { createdAt: "desc" },
          include: {
            users: { where: { role: "OWNER" }, select: { email: true } },
            _count: { select: { employees: true } },
          },
          take: 100,
        }),
      ]);

      return sendJson(res, 200, {
        keys: keys.map((k) => ({ ...k, computedStatus: computeStatus(k) })),
        organizations: orgs.map((o) => ({
          id: o.id,
          name: o.name,
          locationLabel: o.locationLabel,
          joinCode: o.joinCode,
          timezone: o.timezone,
          createdAt: o.createdAt,
          ownerEmails: o.users.map((u) => u.email),
          employeeCount: o._count.employees,
        })),
      });
    }

    if (req.method === "POST" && pathname === "/api/licenses") {
      const body = await readJsonBody(req);
      const label = typeof body.label === "string" && body.label.trim() ? body.label.trim().slice(0, 120) : null;
      const prefix = typeof body.prefix === "string" ? body.prefix : "AIRA";
      const customCode =
        typeof body.customCode === "string" ? body.customCode.trim().toUpperCase() : "";
      if (customCode && !/^[A-Z0-9-]{6,32}$/.test(customCode)) {
        return sendJson(res, 400, {
          error: "Custom code must be 6-32 uppercase letters, digits, or hyphens.",
        });
      }
      const maxUses = Math.max(1, Math.min(100, Number.parseInt(String(body.maxUses ?? 1), 10) || 1));
      const days = Math.max(0, Math.min(3650, Number.parseInt(String(body.days ?? 0), 10) || 0));
      const expiresAt = days > 0 ? new Date(Date.now() + days * 24 * 60 * 60 * 1000) : null;
      const code = customCode || generateCode(prefix);

      const created = await prisma.ownerInviteCode.create({
        data: { code, label, maxUses, expiresAt },
      });
      return sendJson(res, 201, {
        key: { ...created, computedStatus: computeStatus(created) },
      });
    }

    const idMatch = pathname.match(/^\/api\/licenses\/([a-zA-Z0-9_-]+)$/);
    if (idMatch && req.method === "PATCH") {
      const id = idMatch[1];
      const body = await readJsonBody(req);
      if (typeof body.isActive !== "boolean") {
        return sendJson(res, 400, { error: "isActive boolean is required" });
      }
      const updated = await prisma.ownerInviteCode.update({
        where: { id },
        data: { isActive: body.isActive },
      });
      return sendJson(res, 200, {
        key: { ...updated, computedStatus: computeStatus(updated) },
      });
    }

    if (idMatch && req.method === "DELETE") {
      const id = idMatch[1];
      const existing = await prisma.ownerInviteCode.findUnique({ where: { id } });
      if (!existing) return sendJson(res, 404, { error: "License key not found" });
      if (existing.usedCount > 0) {
        return sendJson(res, 409, { error: "Cannot delete a redeemed license key; revoke it instead." });
      }
      await prisma.ownerInviteCode.delete({ where: { id } });
      return sendJson(res, 200, { success: true });
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    if (err?.code === "P2002") {
      return sendJson(res, 409, { error: "License code already exists." });
    }
    if (err?.code === "P2025") {
      return sendJson(res, 404, { error: "License key not found." });
    }
    console.error("License console error:", err);
    sendJson(res, 500, { error: err?.message || "Internal server error" });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`\nAiraPay Local License Console running at http://${HOST}:${PORT}`);
  console.log("Bound strictly to 127.0.0.1 (local vendor machine only). Press Ctrl+C to stop.\n");
});

process.on("SIGINT", async () => {
  server.close();
  await prisma.$disconnect();
  process.exit(0);
});
