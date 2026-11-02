#!/usr/bin/env bun
/**
 * license-page — the mosaic pen's FIRST aesthetic surface: estate licensing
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
const PENS = ["estate", "barn", "ranch", "geode", "olympus", "mosaic", "agentic-moment"];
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
  const dir = join(ROOT, pen, "products", name);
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
    const pdir = join(ROOT, pen, "products");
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
<title>estate / licensing</title>
<style>
  :root { --bg:#0b0a08; --card:rgba(255,255,255,.045); --line:rgba(255,255,255,.09);
    --ok:#8fd18f; --warn:#e0c98f; --bad:#e08f8f; --txt:#e8e4dc; --dim:#8a857c; }
  * { box-sizing:border-box; margin:0; }
  body { background:var(--bg); color:var(--txt); font:15px/1.45 ui-sans-serif,system-ui; padding:20px; }
  h1 { font-size:19px; font-weight:600; letter-spacing:.5px; }
  h1 .accent { background:linear-gradient(90deg,#8fd18f,#8fb8e0); -webkit-background-clip:text; background-clip:text; color:transparent; }
  .sub { color:var(--dim); font-size:12px; margin:4px 0 16px; }
  .chips { display:flex; flex-wrap:wrap; gap:8px; margin-bottom:18px; }
  .chip { font-size:12px; padding:5px 12px; border-radius:99px; background:var(--card); border:1px solid var(--line); }
  .chip b { font-variant-numeric:tabular-nums; }
  .risk { font-size:10px; padding:2px 8px; border-radius:99px; border:1px solid var(--line); }
  .ok { color:var(--ok); border-color:var(--ok); } .warn { color:var(--warn); border-color:var(--warn); } .bad { color:var(--bad); border-color:var(--bad); }
  .card { background:var(--card); border:1px solid var(--line); border-radius:14px; padding:14px; margin-bottom:14px; backdrop-filter:blur(8px); }
  .row { display:flex; gap:10px; padding:7px 0; border-bottom:1px solid var(--line); font-size:13px; align-items:center; }
  .row:last-child { border-bottom:0; }
  .nm { flex:1; } .pen { color:var(--dim); font-size:11px; } .lic { font-size:11px; color:var(--dim); max-width:110px; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  h2 { font-size:12px; text-transform:uppercase; letter-spacing:1.5px; color:var(--dim); margin:16px 0 8px; }
</style></head>
<body>
<h1>estate <span class="accent">/ licensing</span></h1>
<div class="sub" id="when">loading… · mosaic pen</div>
<div class="chips" id="chips"></div>
<h2>risk</h2><div class="card" id="risk"></div>
<h2>all products</h2><div class="card" id="all"></div>
<script>
const RISK = { "token-leak": ["bad","TOKEN LEAK"], "no-license": ["bad","NO LICENSE"], "fork-check": ["warn","FORK"], "ok": ["ok","OK"] };
async function refresh() {
  const st = await (await fetch("/api/state")).json();
  document.getElementById("when").textContent = new Date(st.when).toLocaleString() + " · mosaic pen";
  document.getElementById("chips").innerHTML = Object.entries(st.counts).map(([k,v]) =>
    \`<span class="chip"><b>\${v}</b> \${k}</span>\`).join("");
  const risky = st.products.filter(p => p.risk !== "ok");
  document.getElementById("risk").innerHTML = risky.length ? risky.map(p => {
    const [cls, lbl] = RISK[p.risk];
    return \`<div class="row"><span class="risk \${cls}">\${lbl}</span><span class="nm">\${p.pen}/\${p.name}</span><span class="lic">\${p.detail ?? p.upstream ?? ""}</span></div>\`;
  }).join("") : '<div class="row" style="color:var(--ok)">all clear</div>';
  document.getElementById("all").innerHTML = st.products.map(p => {
    const [cls] = RISK[p.risk];
    return \`<div class="row"><span class="risk \${cls}" style="min-width:44px;text-align:center">·</span><span class="nm">\${p.name} <span class="pen">\${p.pen}</span></span><span class="lic">\${p.license ?? "none"}\${p.isFork ? " · fork" : ""}</span></div>\`;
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