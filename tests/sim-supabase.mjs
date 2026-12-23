// Supabase simulado para las pruebas de navegador (sin red real ni datos reales).
// Atiende REST (/rest/v1), Auth (/auth/v1), Storage (/storage/v1) y Functions
// (/functions/v1) del proyecto con una base en memoria y fallos programables.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

export const URL_SB = 'https://qmlweijcckzdtnebhbdj.supabase.co';
export const EMP = { id: '00000000-0000-4000-8000-000000000001', nombre: 'Prueba', email: 'prueba@ejemplo.test', rol: 'jefe', activo: true, user_id: 'u-prueba' };
export const EMP2 = { id: '00000000-0000-4000-8000-000000000002', nombre: 'Peón Dos', email: 'dos@ejemplo.test', rol: 'operario', activo: true, user_id: 'u-dos' };
export const EMPS = [EMP, EMP2,
  ...[3, 4, 5, 6].map((n) => ({ id: '00000000-0000-4000-8000-00000000000' + n, nombre: 'Peón ' + n, email: 'p' + n + '@ejemplo.test', rol: 'operario', activo: true, user_id: 'u-' + n }))];

// Servidor estático de la app (raíz del repo).
export function servirApp(raiz) {
  const tipos = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.jpg': 'image/jpeg', '.webmanifest': 'application/json', '.json': 'application/json' };
  const srv = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (p.endsWith('/')) p += 'index.html';
    const f = path.join(raiz, p);
    if (!f.startsWith(raiz) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': tipos[path.extname(f)] || 'application/octet-stream' });
    fs.createReadStream(f).pipe(res);
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok({ url: 'http://127.0.0.1:' + srv.address().port + '/', cerrar: () => srv.close(), cambiarRaiz: (r) => { raiz = r; } })));
}

export function sesionFalsa(emp = EMP) {
  const ahora = Math.floor(Date.now() / 1000);
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const token = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: emp.user_id, email: emp.email, role: 'authenticated', exp: ahora + 3600 }) + '.firma';
  return { access_token: token, refresh_token: 'refresco', token_type: 'bearer', expires_in: 3600, expires_at: ahora + 3600,
    user: { id: emp.user_id, email: emp.email, aud: 'authenticated', role: 'authenticated' } };
}

// Base en memoria + reglas de fallo. `fallos` es una lista de funciones
// (req) => respuesta|null que se consultan antes de atender: la primera que
// devuelva algo manda (y se puede quitar sola si es de un solo uso).
export function crearSim() {
  const db = { fichajes: [], empleados: EMPS.map((e) => ({ ...e })), parte_adjuntos: [], partes: [], storage: [], obras: [] };
  const sim = { db, rpc: {}, fallos: [], retardo: {}, log: [], refrescos: 0 };
  sim.falloUnaVez = (pred, resp) => { const f = (r) => (pred(r) ? (sim.fallos.splice(sim.fallos.indexOf(f), 1), resp) : null); sim.fallos.push(f); };
  sim.instalar = async (ctx) => {
    await ctx.route(URL_SB + '/**', async (route) => {
      const req = route.request();
      const u = new URL(req.url());
      const r = { metodo: req.method(), ruta: u.pathname, q: u.searchParams, cuerpo: req.postData(), cab: req.headers(), buf: req.postDataBuffer() };
      sim.log.push(r.metodo + ' ' + r.ruta + (u.search || ''));
      if (r.metodo === 'OPTIONS') return route.fulfill({ status: 204, headers: cors() });
      for (const f of [...sim.fallos]) {
        const x = f(r);
        if (x) {
          if (x.esperar) await new Promise((ok) => setTimeout(ok, x.esperar));
          if (x.abortar) return route.abort('failed').catch(() => {});
          if (x.procesar) atender(sim, r);   // el servidor lo hace, pero la respuesta se pierde
          if (x.colgar) return;   // la respuesta no llega nunca (la app se cierra antes)
          return route.fulfill({ status: x.status, headers: { ...cors(), 'content-type': x.tipo || 'application/json' }, body: x.body ?? JSON.stringify({ message: 'error ' + x.status, code: String(x.status) }) }).catch(() => {});
        }
      }
      const ret = Object.entries(sim.retardo).find(([k]) => (r.metodo + ' ' + r.ruta).includes(k));
      if (ret) await new Promise((ok) => setTimeout(ok, ret[1]));
      const out = atender(sim, r);
      return route.fulfill({ status: out.status || 200, headers: { ...cors(), 'content-type': 'application/json', ...(out.cab || {}) }, body: out.body === undefined ? '' : JSON.stringify(out.body) }).catch(() => {});
    });
  };
  return sim;
}
const cors = () => ({ 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': '*' });

// Filtros PostgREST mínimos: eq, is, gte, in.
function filtrar(filas, q) {
  return filas.filter((f) => {
    for (const [k, v] of q.entries()) {
      if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(k)) continue;
      const [op, ...resto] = v.split('.'); const val = resto.join('.');
      if (op === 'eq' && String(f[k]) !== val) return false;
      if (op === 'is' && val === 'null' && f[k] != null) return false;
      if (op === 'gte' && !(String(f[k]) >= val)) return false;
      if (op === 'in' && !val.replace(/[()]/g, '').split(',').includes(String(f[k]))) return false;
    }
    return true;
  });
}
function unaOVarias(r, filas) {
  const una = /vnd\.pgrst\.object/.test(r.cab['accept'] || '');
  if (!una) return { body: filas };
  if (filas.length !== 1) {
    if (!filas.length && /maybe/i.test(r.cab['accept'] || '')) return { body: null };
    return filas.length ? { status: 406, body: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' } } : { status: 406, body: { code: 'PGRST116', message: 'JSON object requested, multiple (or no) rows returned' } };
  }
  return { body: filas[0] };
}

function atender(sim, r) {
  const { db } = sim;
  if (r.ruta === '/auth/v1/user') { return { body: sesionFalsa(sim.emp || EMP).user }; }
  if (r.ruta === '/auth/v1/token') { sim.refrescos++; return { body: sesionFalsa(sim.emp || EMP) }; }
  if (r.ruta.startsWith('/auth/v1/')) return { body: {} };
  if (r.ruta.startsWith('/storage/v1/object/')) {
    if (r.metodo === 'POST' || r.metodo === 'PUT') {
      const ruta = r.ruta.replace(/^\/storage\/v1\/object\/[^/]+\//, '');
      if (db.storage.includes(ruta)) return { status: 400, body: { statusCode: '409', error: 'Duplicate', message: 'The resource already exists' } };
      db.storage.push(ruta); return { body: { Key: ruta, Id: ruta } };
    }
    if (r.metodo === 'DELETE') return { body: [] };
    return { body: {} };
  }
  if (r.ruta.startsWith('/functions/v1/')) return { body: {} };
  if (r.ruta.startsWith('/rest/v1/rpc/')) {
    const fn = r.ruta.slice('/rest/v1/rpc/'.length);
    if (sim.rpc[fn]) return unaOVarias(r, filtrar(sim.rpc[fn], r.q));   // filas fijas por función (panel)
    if (fn === 'cuadrilla_hoy') return { body: sim.cuadrilla || [] };
    if (fn === 'crear_parte') {
      const p = JSON.parse(r.cuerpo || '{}').p || {};
      if (!db.partes.some((x) => x.id === p.id)) db.partes.push({ id: p.id, fecha: p.fecha, empleado_id: EMP.id, obra_id: p.obra_id || null });
      return { body: { parte: db.partes.find((x) => x.id === p.id) } };
    }
    if (fn === 'actualizar_parte') {
      const c = JSON.parse(r.cuerpo || '{}').p || {}, p = db.partes.find((x) => x.id === c.id);
      if (!p) return { status: 400, body: { code: 'P0001', message: 'parte no encontrado' } };
      Object.assign(p, { descripcion: c.descripcion, nivel_incidencia: c.nivel_incidencia, actualizado_en: new Date().toISOString() });
      return { body: { parte: p } };
    }
    return { body: null };
  }
  const tabla = r.ruta.replace('/rest/v1/', '');
  const filas = db[tabla];
  if (!filas) return r.metodo === 'GET' ? unaOVarias(r, []) : { body: [] };
  if (r.metodo === 'GET') {
    if (tabla === 'empleados' && r.q.get('user_id')) return unaOVarias(r, filas.filter((e) => 'eq.' + e.user_id === r.q.get('user_id')));
    return unaOVarias(r, filtrar(filas, r.q));
  }
  if (r.metodo === 'HEAD') { const k = filtrar(filas, r.q).length; return { cab: { 'content-range': (k ? '0-' + (k - 1) : '*') + '/' + k } }; }   // count: 'exact', head: true
  if (r.metodo === 'POST') {
    const cuerpo = JSON.parse(r.cuerpo || '{}');
    const nuevas = [];
    for (const c of [].concat(cuerpo)) {
      const fila = { id: crypto.randomUUID(), creado_en: new Date().toISOString(), ...c };
      if (tabla === 'parte_adjuntos' && filas.some((f) => f.ruta === fila.ruta)) return { status: 409, body: { code: '23505', message: 'duplicate key value violates unique constraint "parte_adjuntos_ruta_key"' } };
      if (tabla === 'fichajes') {
        if (filas.some((f) => f.id === fila.id)) return { status: 409, body: { code: '23505', message: 'duplicate key value violates unique constraint "fichajes_pkey"' } };
        if (filas.some((f) => f.empleado_id === fila.empleado_id && !f.salida)) return { status: 409, body: { code: '23505', message: 'duplicate key value violates unique constraint "fichajes_un_abierto_por_empleado"' } };
        if (!fila.diferido || !fila.entrada) fila.entrada = new Date().toISOString();
        fila.salida = null;
      }
      filas.push(fila); nuevas.push(fila);
    }
    return { status: 201, ...unaOVarias(r, nuevas) };
  }
  if (r.metodo === 'PATCH') {
    const cambios = JSON.parse(r.cuerpo || '{}');
    const afect = filtrar(filas, r.q);
    for (const f of afect) {
      if (tabla === 'fichajes' && 'salida' in cambios) {
        if (f.salida) { const c = { ...cambios }; delete c.salida; delete c.salida_cliente_id; Object.assign(f, c); continue; }
        // Como fichajes_hora_servidor: Administración, la hora que mande; diferida, si es posterior a la entrada y de las últimas 72 h; si no, la del servidor.
        const ahora = sim.ahora ? sim.ahora() : Date.now(), t = Date.parse(cambios.salida);
        const vale = cambios.salida_diferida ? t > Date.parse(f.entrada) && t >= ahora - 72 * 36e5 && t <= ahora + 120000 : (sim.emp || EMP).rol === 'admin';
        if (!vale) cambios.salida = new Date(ahora).toISOString();
      }
      Object.assign(f, cambios);
    }
    return unaOVarias(r, afect);
  }
  if (r.metodo === 'DELETE') { const afect = filtrar(filas, r.q); afect.forEach((f) => filas.splice(filas.indexOf(f), 1)); return unaOVarias(r, afect); }
  return { body: [] };
}
