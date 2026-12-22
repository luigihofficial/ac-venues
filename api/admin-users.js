// ============================================================
//  Alta / gestión de usuarios del equipo (Vercel serverless)
//  Solo un ADMINISTRADOR activo (JWT de Supabase + app_users.role='admin')
//  puede llamar a este endpoint. Crea la cuenta de autenticación con el
//  service_role (que NUNCA sale del servidor) y la fila en app_users.
//  El correo para crear contraseña lo dispara el cliente (resetPasswordForEmail),
//  reutilizando el flujo "Crea tu contraseña" ya existente.
//  Variables de entorno: SUPABASE_SERVICE_ROLE_KEY.
// ============================================================

const SUPA_URL  = "https://dwhwbcplgcqvuvnzqmne.supabase.co";
const SUPA_ANON = "sb_publishable_t_vSbY1M8moq_BSNWKl5FA_5uSubgxa";
const { randomUUID } = require("crypto");

function svc(){ return process.env.SUPABASE_SERVICE_ROLE_KEY; }
const validEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(e || "").trim());

function readBody(req){
  return new Promise((resolve) => {
    if (req.body && typeof req.body === "object") return resolve(req.body);
    let d = ""; req.on("data", c => { d += c; if (d.length > 1e6) req.destroy(); });
    req.on("end", () => { try { resolve(d ? JSON.parse(d) : {}); } catch { resolve({}); } });
    req.on("error", () => resolve({}));
  });
}

// REST con service_role (salta RLS). Solo para operaciones de administración.
async function sfetch(path, opts){
  const o = opts || {};
  return fetch(SUPA_URL + path, Object.assign({}, o, {
    headers: Object.assign({ apikey: svc(), Authorization: "Bearer " + svc() }, o.headers || {})
  }));
}

// Verifica el JWT de quien llama y devuelve su usuario (o null).
async function getCaller(token){
  try {
    const r = await fetch(SUPA_URL + "/auth/v1/user", { headers: { apikey: SUPA_ANON, Authorization: "Bearer " + token } });
    if (!r.ok) return null;
    return await r.json();
  } catch (e) { return null; }
}

// ¿el correo pertenece a un administrador activo?
async function isActiveAdmin(email){
  if (!email) return false;
  const r = await sfetch("/rest/v1/app_users?select=role,active&email=eq." + encodeURIComponent(email.toLowerCase()));
  if (!r.ok) return false;
  const rows = await r.json();
  return Array.isArray(rows) && rows.some(u => u.active && u.role === "admin");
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

  if (action === "create") {
    const email = String(body.email || "").trim().toLowerCase();
    const name  = String(body.name  || "").trim();
    const role  = (body.role === "admin") ? "admin" : "collab";
    if (!validEmail(email)) return res.status(400).json({ error: "Correo inválido" });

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

    return res.status(200).json({ ok: true, uid, email, role, existed });
  }

  return res.status(400).json({ error: "Acción no reconocida" });
};
