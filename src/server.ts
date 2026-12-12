#!/usr/bin/env bun
/**
 * license-page — the mosaic pen's FIRST aesthetic surface: Pens licensing
 * at a glance. Scans every pen/product for LICENSE, detects license type,
 * flags forks whose license may violate their upstream, and serves one
 * beautiful dark-glass page (phone-reachable via the tailscale funnel).
 *
 *   GET /            the page
 *   GET /api/state   JSON: per-product license info + fork risk flags
 */
import { readFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const PORT = Number(process.env.LICENSE_PAGE_PORT ?? 25222);
const PENS = ["Pens", "barn", "ranch", "geode", "olympus", "mosaic", "agentic-moment"];
const ROOT = "/home/toxic/pens";

type ProdLicense = {
  pen: string;
  name: string;
  license: string | null;
  isFork: boolean;
  upstream: string | null;
  risk: "ok" | "no-license" | "fork-check" | "token-leak";
  detail?: string;
};

const licenseType = (text: string): string | null => {
  if (/Apache License/i.test(text)) return "Apache-2.0";
  if (/MIT License/.test(text)) return "MIT";
  if (/GNU GENERAL PUBLIC LICENSE/i.test(text)) return /Affero/i.test(text) ? "AGPL" : "GPL";
  if (/BSD \d-Clause/i.test(text)) return "BSD";
  return "unknown";
};

const scanProduct = (pen: string, name: string): ProdLicense | null => {
  const dir = existsSync(join(ROOT, pen, "product", name)) ? join(ROOT, pen, "product", name) : join(ROOT, pen, "products", name);
  try {
    if (!statSync(join(dir, ".git")).isDirectory()) return null;
  } catch {
    return null;
  }
  let license: string | null = null;
  for (const f of ["LICENSE", "LICENSE.md", "LICENSE.txt"]) {
    if (existsSync(join(dir, f))) {
      license = licenseType(readFileSync(join(dir, f), "utf8").slice(0, 2000));
      break;
    }
  }
  let upstream: string | null = null;
  let tokenLeak = false;
  try {
    const remotes = readFileSync(join(dir, ".git", "config"), "utf8");
    for (const m of remotes.matchAll(/url\s*=\s*(.+)/g)) {
      const url = m[1].trim();
      if (/x-access-token:|ghp_[A-Za-z0-9]+@/.test(url)) tokenLeak = true;
      if (!url.includes("toxicwind")) upstream = url.replace(/^https?:\/\/[^/]+\//, "").replace(/\.git$/, "");
    }
  } catch {}
  const risk: ProdLicense["risk"] = tokenLeak ? "token-leak" : !license ? "no-license" : upstream ? "fork-check" : "ok";
  return { pen, name, license, isFork: Boolean(upstream), upstream, risk, detail: tokenLeak ? "PAT embedded in remote URL" : undefined };
};

function collectState() {
  const products: ProdLicense[] = [];
  for (const pen of PENS) {
    const pdir = existsSync(join(ROOT, pen, "product")) ? join(ROOT, pen, "product") : join(ROOT, pen, "products");
    if (!existsSync(pdir)) continue;
    for (const name of readdirSync(pdir).sort()) {
      const p = scanProduct(pen, name);
      if (p) products.push(p);
    }
  }
  const counts = products.reduce<Record<string, number>>((acc, p) => {
    const k = p.license ?? "NONE";
    acc[k] = (acc[k] ?? 0) + 1;
    return acc;
  }, {});
  return { when: new Date().toISOString(), products, counts };
}

const PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Pens · licensing</title>
<style>
  @font-face { font-family:"sys"; src:local("Inter"), local("Roboto"), local("system-ui"); }
  :root {
    --bg0:#07070a; --bg1:#0d0e14; --card:rgba(255,255,255,.035); --card2:rgba(255,255,255,.06);
    --line:rgba(255,255,255,.07); --line2:rgba(255,255,255,.14);
    --ok:#7ee2a8; --warn:#f0c674; --bad:#f27b7b; --txt:#e9e6df; --dim:#7d7a74; --dimmer:#4d4b47;
    --acc:#9a7bf7; --acc2:#5ad1e6;
  }
  * { box-sizing:border-box; margin:0; }
  html { background:var(--bg0); }
  body {
    background:
      radial-gradient(1200px 700px at 85% -10%, rgba(154,123,247,.09), transparent 60%),
      radial-gradient(900px 600px at -10% 30%, rgba(90,209,230,.06), transparent 55%),
      linear-gradient(var(--bg1), var(--bg0) 240px);
    color:var(--txt); font:14px/1.5 "sys",ui-sans-serif,system-ui; padding:0 0 60px;
    -webkit-font-smoothing:antialiased; min-height:100vh;
  }
  header {
    position:sticky; top:0; z-index:9; padding:18px 22px 14px;
    background:linear-gradient(rgba(7,7,10,.92), rgba(7,7,10,.75) 70%, transparent);
    backdrop-filter:blur(14px); border-bottom:1px solid var(--line);
  }
  h1 { font-size:22px; font-weight:700; letter-spacing:.4px; display:flex; align-items:center; gap:10px; }
  h1 .glyph { width:26px; height:26px; border-radius:8px; flex:none;
    background:linear-gradient(135deg, var(--acc), var(--acc2));
    display:inline-block; box-shadow:0 0 18px rgba(154,123,247,.45); }
  h1 .crumb { color:var(--dim); font-weight:500; font-size:15px; }
  h1 .accent { background:linear-gradient(90deg,var(--acc2),var(--acc)); -webkit-background-clip:text; background-clip:text; color:transparent; font-style:italic; }
  .sub { color:var(--dim); font-size:11.5px; margin-top:3px; font-variant-numeric:tabular-nums; }
  .stats { display:grid; grid-template-columns:repeat(4,1fr); gap:10px; padding:18px 22px 4px; }
  .stat { background:var(--card); border:1px solid var(--line); border-radius:16px; padding:14px 14px 12px;
    position:relative; overflow:hidden; animation:fade .5s ease both; }
  .stat::before { content:""; position:absolute; inset:0; opacity:.5;
    background:radial-gradient(120px 60px at 90% -20%, rgba(255,255,255,.07), transparent); }
  .stat .n { font-size:26px; font-weight:700; letter-spacing:-.5px; font-variant-numeric:tabular-nums; }
  .stat .l { font-size:10.5px; text-transform:uppercase; letter-spacing:1.4px; color:var(--dim); margin-top:2px; }
  .stat.ok .n { color:var(--ok); } .stat.none .n { color:var(--bad); }
  .stat.gpl .n { color:var(--warn); } .stat.other .n { color:var(--acc2); }
  h2 { font-size:11px; text-transform:uppercase; letter-spacing:1.8px; color:var(--dim);
    margin:22px 22px 10px; display:flex; align-items:center; gap:8px; }
  h2::after { content:""; flex:1; height:1px; background:var(--line); }
  .card { margin:0 22px; background:var(--card); border:1px solid var(--line);
    border-radius:18px; padding:6px 16px; backdrop-filter:blur(10px); }
  .row { display:flex; gap:12px; padding:11px 0; border-bottom:1px solid var(--line);
    font-size:13.5px; align-items:center; }
  .row:last-child { border-bottom:0; }
  @keyframes fade { from { opacity:0; transform:translateY(4px); } }
  .badge { font-size:9.5px; font-weight:700; letter-spacing:.8px; padding:3px 9px;
    border-radius:99px; flex:none; min-width:52px; text-align:center; }
  .ok   .badge { color:var(--ok);   background:rgba(126,226,168,.08);  border:1px solid rgba(126,226,168,.25); }
  .warn .badge { color:var(--warn); background:rgba(240,198,116,.08); border:1px solid rgba(240,198,116,.3); }
  .bad  .badge { color:var(--bad);  background:rgba(242,123,123,.1);  border:1px solid rgba(242,123,123,.35);
    animation:pulse 2.2s ease-in-out infinite; }
  @keyframes pulse { 50% { box-shadow:0 0 12px rgba(242,123,123,.35); } }
  .nm { flex:1; min-width:0; }
  .nm b { font-weight:600; }
  .pen { color:var(--dimmer); font-size:11px; margin-left:6px; }
  .lic { font-size:11px; color:var(--dim); max-width:150px; overflow:hidden; text-overflow:ellipsis;
    white-space:nowrap; text-align:right; }
  .lic small { color:var(--dimmer); display:block; font-size:10px; }
  footer { text-align:center; color:var(--dimmer); font-size:10.5px; margin-top:36px; letter-spacing:.6px; }
</style></head>
<body>
<header>
  <h1><span class="glyph"></span> <span class="crumb">Pens</span> <span class="accent">/ licensing</span></h1>
  <div class="sub" id="when">loading… · mosaic pen</div>
</header>
<div class="stats" id="chips"></div>
<h2>risk</h2><div class="card" id="risk"></div>
<h2>all products</h2><div class="card" id="all"></div>
<footer>mosaic pen · presentation plane · refreshed every 20s</footer>
<script>
const RISK = { "token-leak": ["bad","LEAK"], "no-license": ["bad","NONE"], "fork-check": ["warn","FORK"], "ok": ["ok","OK"] };
async function refresh() {
  const st = await (await fetch("/api/state")).json();
  document.getElementById("when").textContent = new Date(st.when).toLocaleTimeString() + " · " + st.products.length + " products · mosaic pen";
  const c = st.counts;
  document.getElementById("chips").innerHTML = [
    ["ok", c["MIT"] ?? 0, "MIT"],
    ["none", c["NONE"] ?? 0, "no license"],
    ["gpl", (c["GPL"] ?? 0) + (c["AGPL"] ?? 0), "copyleft"],
    ["other", (c["Apache-2.0"] ?? 0) + (c["BSD"] ?? 0) + (c["unknown"] ?? 0), "other"],
  ].map(([cls, n, l]) => \`<div class="stat \${cls}"><div class="n">\${n}</div><div class="l">\${l}</div></div>\`).join("");
  const risky = st.products.filter(p => p.risk !== "ok");
  document.getElementById("risk").innerHTML = risky.length ? risky.map((p, i) => {
    const [cls, lbl] = RISK[p.risk];
    return \`<div class="row \${cls}" style="animation-delay:\${i*30}ms"><span class="badge">\${lbl}</span><span class="nm"><b>\${p.name}</b><span class="pen">\${p.pen}</span></span><span class="lic">\${p.detail ?? p.upstream ?? ""}</span></div>\`;
  }).join("") : '<div class="row ok"><span class="badge">OK</span><span class="nm">all clear</span></div>';
  document.getElementById("all").innerHTML = st.products.map((p, i) => {
    const [cls] = RISK[p.risk];
    return \`<div class="row \${cls}" style="animation-delay:\${Math.min(i,20)*20}ms"><span class="badge">·</span><span class="nm"><b>\${p.name}</b><span class="pen">\${p.pen}</span></span><span class="lic">\${p.license ?? "—"}\${p.isFork ? "<small>fork of " + p.upstream + "</small>" : ""}</span></div>\`;
  }).join("");
}
refresh(); setInterval(refresh, 20000);
</script></body></html>`;

const server = Bun.serve({
  port: PORT,
  hostname: "127.0.0.1",
  async fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/api/state") return Response.json(collectState());
    return new Response(PAGE, { headers: { "content-type": "text/html; charset=utf-8" } });
  },
});
console.log(`license-page: http://127.0.0.1:${PORT}`);