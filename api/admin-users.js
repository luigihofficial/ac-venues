// ============================================================
//  Alta / gestión de usuarios del equipo (Vercel serverless)
//  Solo un ADMINISTRADOR activo (JWT de Supabase + app_users.role='admin')
//  puede llamar a este endpoint. Crea la cuenta de autenticación con el
//  service_role (que NUNCA sale del servidor), la fila en app_users, y envía
//  un correo de bienvenida (Resend) con: enlace para crear contraseña, link a
//  la app y enlaces directos para instalarla como PWA en cada plataforma.
//  Variables de entorno: SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY,
//    ADMIN_FROM (opcional), ADMIN_REPLYTO (opcional), APP_BASE_URL (opcional).
// ============================================================

const SUPA_URL  = "https://dwhwbcplgcqvuvnzqmne.supabase.co";
const SUPA_ANON = "sb_publishable_t_vSbY1M8moq_BSNWKl5FA_5uSubgxa";
const { randomUUID } = require("crypto");

const BASE    = process.env.APP_BASE_URL || "https://ac-venues.luigihernandez.com";
const FROM    = process.env.ADMIN_FROM   || "Amor Consciente — Venues <venues@luigihernandez.com>";
const REPLYTO = process.env.ADMIN_REPLYTO || "global@amorconsciente.com";

function svc(){ return process.env.SUPABASE_SERVICE_ROLE_KEY; }
const validEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || "").trim());
const sleep = ms => new Promise(r => setTimeout(r, ms));

function readBody(req){
  return new Promise((resolve) => {
    if (req.body && typeof req.body === "object") return resolve(req.body);
    let d = ""; req.on("data", c => { d += c; if (d.length > 1e6) req.destroy(); });
    req.on("end", () => { try { resolve(d ? JSON.parse(d) : {}); } catch { resolve({}); } });
    req.on("error", () => resolve({}));
  });
}

// REST con service_role (salta RLS). Solo para administración.
async function sfetch(path, opts){
  const o = opts || {};
  return fetch(SUPA_URL + path, Object.assign({}, o, {
    headers: Object.assign({ apikey: svc(), Authorization: "Bearer " + svc() }, o.headers || {})
  }));
}

async function getCaller(token){
  try {
    const r = await fetch(SUPA_URL + "/auth/v1/user", { headers: { apikey: SUPA_ANON, Authorization: "Bearer " + token } });
    if (!r.ok) return null;
    return await r.json();
  } catch (e) { return null; }
}

async function isActiveAdmin(email){
  if (!email) return false;
  const r = await sfetch("/rest/v1/app_users?select=role,active&email=eq." + encodeURIComponent(email.toLowerCase()));
  if (!r.ok) return false;
  const rows = await r.json();
  return Array.isArray(rows) && rows.some(u => u.active && u.role === "admin");
}

// Genera el enlace para crear/restablecer contraseña (sin depender del correo de Supabase).
async function recoveryLink(email){
  const r = await sfetch("/auth/v1/admin/generate_link", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ type: "recovery", email, redirect_to: BASE + "/" })
  });
  if (!r.ok) return null;
  const j = await r.json().catch(() => ({}));
  return j.action_link || (j.properties && j.properties.action_link) || (j.data && j.data.action_link) || null;
}

function htmlToText(html){
  let t = String(html || "");
  t = t.replace(/<style[\s\S]*?<\/style>/gi, "");
  t = t.replace(/<a\s[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (m, href, txt) => {
    const inner = txt.replace(/<[^>]+>/g, "").trim();
    return inner && !/^https?:/i.test(inner) ? (inner + " ( " + href + " )") : href;
  });
  t = t.replace(/<li[^>]*>/gi, "\n• ").replace(/<(br|\/p|\/div|\/h[1-6])\s*\/?>/gi, "\n");
  t = t.replace(/<[^>]+>/g, "").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&").replace(/&mdash;/gi, "—");
  return t.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function welcomeHtml(name, link){
  const hi = name ? ("Hola " + name + ",") : "¡Hola!";
  const linkRow = link
    ? `<a href="${link}" style="display:inline-block;background:#b8860b;color:#fff;text-decoration:none;font-weight:700;padding:13px 22px;border-radius:12px;font-size:15px">Crear tu contraseña y entrar</a>`
    : `<a href="${BASE}/" style="display:inline-block;background:#b8860b;color:#fff;text-decoration:none;font-weight:700;padding:13px 22px;border-radius:12px;font-size:15px">Abrir la app</a>`;
  const li = (href, label) => `<li style="margin:7px 0"><a href="${href}" style="color:#1e3a5f;font-weight:600">${label}</a></li>`;
  return `<div style="font-family:-apple-system,Segoe UI,Roboto,Arial,sans-serif;max-width:560px;margin:0 auto;color:#1b2a3f">
    <div style="background:linear-gradient(135deg,#14263f,#1e3a5f);color:#fff;padding:22px;text-align:center;border-radius:14px 14px 0 0">
      <img src="${BASE}/logo.png" alt="Amor Consciente" width="54" height="54" style="display:block;margin:0 auto 6px">
      <div style="color:#e3b23c;font-weight:600;letter-spacing:.12em;text-transform:uppercase;font-size:11px">Amor Consciente · Venues</div>
      <div style="font-size:20px;font-weight:700;margin-top:4px">Bienvenido al panel del equipo</div>
    </div>
    <div style="background:#fff;border:1px solid #e6ddca;border-top:none;border-radius:0 0 14px 14px;padding:22px">
      <p style="margin:0 0 14px;font-size:15px">${hi} se creó tu acceso al panel de Venues de Amor Consciente.</p>
      <p style="margin:0 0 14px">${linkRow}</p>
      <p style="margin:0 0 16px;font-size:14px">O abre la app aquí: <a href="${BASE}/" style="color:#1e3a5f;font-weight:600">${BASE.replace(/^https?:\/\//,'')}</a></p>
      <p style="margin:0 0 6px;font-weight:700;font-size:14px">Instálala como app (ícono en tu pantalla de inicio):</p>
      <ul style="margin:0 0 4px;padding-left:20px;font-size:14px">
        ${li(BASE + "/instalar.html#iphone", "iPhone / iPad (Safari)")}
        ${li(BASE + "/instalar.html#android", "Android (Chrome)")}
        ${li(BASE + "/instalar.html#chrome", "Windows o Mac · Chrome")}
        ${li(BASE + "/instalar.html#edge", "Windows o Mac · Edge")}
        ${li(BASE + "/instalar.html#safari", "Mac · Safari")}
      </ul>
      <p style="margin:16px 0 0;color:#64748b;font-size:12px">Si no esperabas este acceso, puedes ignorar este correo.</p>
    </div>
  </div>`;
}

async function sendWelcome(to, name, link){
  if (!process.env.RESEND_API_KEY) return { ok:false, err:"RESEND no configurado" };
  const html = welcomeHtml(name, link);
  const payload = { from: FROM, to: [to], reply_to: REPLYTO, subject: "Tu acceso · Amor Consciente — Venues",
    html, text: htmlToText(html), headers: { "X-Entity-Ref-ID": "ac-venues-welcome" } };
  for (let attempt = 0; attempt < 4; attempt++){
    let r;
    try { r = await fetch("https://api.resend.com/emails", { method:"POST",
      headers:{ Authorization:"Bearer "+process.env.RESEND_API_KEY, "Content-Type":"application/json" },
      body: JSON.stringify(payload) }); }
    catch(e){ await sleep(700*(attempt+1)); continue; }
    if (r.status === 429 || r.status >= 500){ await sleep(1200 + attempt*400); continue; }
    const j = await r.json().catch(()=>({}));
    if (!r.ok) return { ok:false, err:(j && (j.message||JSON.stringify(j))) || ("HTTP "+r.status) };
    return { ok:true, id:j.id };
  }
  return { ok:false, err:"límite de envío" };
}

module.exports = async function handler(req, res){
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (req.method !== "POST") { res.setHeader("Allow", "POST"); return res.status(405).json({ error: "Method not allowed" }); }
  if (!svc()) return res.status(503).json({ error: "Servicio de administración no configurado" });

  const token = (req.headers.authorization || "").replace(/^Bearer\s+/i, "");
  const me = token ? await getCaller(token) : null;
  const myEmail = me && me.email ? String(me.email).toLowerCase() : "";
  if (!me || !myEmail) return res.status(401).json({ error: "No autorizado" });
  if (!(await isActiveAdmin(myEmail))) return res.status(403).json({ error: "Solo un administrador puede gestionar usuarios" });

  const body = await readBody(req);
  const action = String(body.action || "create");
  const email  = String(body.email || "").trim().toLowerCase();
  if (!validEmail(email)) return res.status(400).json({ error: "Correo inválido" });

  if (action === "create") {
    const name = String(body.name || "").trim();
    const role = (body.role === "admin") ? "admin" : "collab";

    // 1) Crear la cuenta de autenticación (si ya existe, la reutilizamos).
    let uid = null, existed = false;
    const strongPw = randomUUID() + "Aa1!" + randomUUID().slice(0, 8);
    const cr = await sfetch("/auth/v1/admin/users", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, email_confirm: true, password: strongPw })
    });
    if (cr.ok) {
      const u = await cr.json();
      uid = (u && (u.id || (u.user && u.user.id))) || null;
    } else {
      const txt = await cr.text();
      if (/already|registered|exists|duplicate/i.test(txt)) {
        existed = true;
        const lu = await sfetch("/rest/v1/rpc/admin_lookup_uid", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ p_email: email })
        });
        if (lu.ok) { uid = await lu.json(); }
      } else {
        return res.status(502).json({ error: "No se pudo crear la cuenta", detail: txt.slice(0, 200) });
      }
    }
    if (!uid) return res.status(502).json({ error: "No se pudo determinar la cuenta del usuario" });

    // 2) Upsert en app_users (clave = user_id).
    const up = await sfetch("/rest/v1/app_users?on_conflict=user_id", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Prefer": "resolution=merge-duplicates,return=representation" },
      body: JSON.stringify({ user_id: uid, email, name, role, active: true, created_by: myEmail })
    });
    if (!up.ok) { const t = await up.text(); return res.status(502).json({ error: "No se pudo guardar el usuario", detail: t.slice(0, 200) }); }

    // 3) Correo de bienvenida con enlace de contraseña + app + instalación.
    const link = await recoveryLink(email);
    const mail = await sendWelcome(email, name, link);

    return res.status(200).json({ ok: true, uid, email, role, existed, emailed: mail.ok, mailError: mail.ok ? undefined : mail.err });
  }

  if (action === "resend") {
    // Reenvía el correo de bienvenida/contraseña a un usuario existente.
    let name = "";
    try {
      const r = await sfetch("/rest/v1/app_users?select=name&email=eq." + encodeURIComponent(email) + "&limit=1");
      if (r.ok) { const rows = await r.json(); name = (rows[0] && rows[0].name) || ""; }
    } catch (e) {}
    const link = await recoveryLink(email);
    const mail = await sendWelcome(email, name, link);
    if (!mail.ok) return res.status(502).json({ error: "No se pudo enviar el correo", detail: mail.err });
    return res.status(200).json({ ok: true, email, emailed: true });
  }

  return res.status(400).json({ error: "Acción no reconocida" });
};
