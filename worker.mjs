const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PHONE = /^\+[1-9]\d{7,14}$/;
const COOKIE = '__Host-amigo-meta';
const SESSION_SECONDS = 8 * 60 * 60;
const DRAW_LIFETIME = 7 * 24 * 60 * 60 * 1000;
const MAX_PARTICIPANTS = 30;

const json = (data, status = 200, extra = {}) => Response.json(data, {
  status, headers: { 'Cache-Control': 'no-store', ...extra }
});

function encode(bytes) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decode(value) {
  return Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
}

function encryptionKey(env) {
  return crypto.subtle.importKey('raw', decode(env.SESSION_KEY), { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function seal(config, owner, env) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encoder = new TextEncoder();
  const cipher = await crypto.subtle.encrypt({name:'AES-GCM', iv, additionalData:encoder.encode(owner)},
    await encryptionKey(env), encoder.encode(JSON.stringify(config)));
  return `${encode(iv)}.${encode(new Uint8Array(cipher))}`;
}

async function session(request, owner, env) {
  const value = request.headers.get('Cookie')?.split(/;\s*/).find(item => item.startsWith(`${COOKIE}=`));
  if (!value || !env.SESSION_KEY) return null;
  try {
    const [iv, payload] = value.slice(COOKIE.length + 1).split('.').map(decode);
    const plain = await crypto.subtle.decrypt({name:'AES-GCM', iv, additionalData:new TextEncoder().encode(owner)},
      await encryptionKey(env), payload);
    const config = JSON.parse(new TextDecoder().decode(plain));
    return config.expires > Date.now() ? config : null;
  } catch {
    return null;
  }
}

function cookie(value, lifetime) {
  return `${COOKIE}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${lifetime}`;
}

function validConfig(body) {
  if (typeof body.token !== 'string' || !/^[a-zA-Z0-9_\-]{20,1000}$/.test(body.token)) return false;
  if (typeof body.senderId !== 'string' || !/^\d{5,25}$/.test(body.senderId)) return false;
  if (body.mode === 'text') return true;
  return body.mode === 'template' && typeof body.template === 'string' && /^[a-z0-9_]{1,100}$/.test(body.template)
    && typeof body.language === 'string' && /^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(body.language);
}

async function callMeta(config, to, message) {
  const version = 'v25.0';
  const payload = { messaging_product: 'whatsapp', to: to.slice(1), ...message };
  try {
    const response = await fetch(`https://graph.facebook.com/${version}/${config.senderId}/messages`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: {'Authorization': `Bearer ${config.token}`, 'Content-Type':'application/json'},
      body: JSON.stringify(payload)
    });
    const result = await response.json();
    if (response.ok && result.messages?.[0]?.id) return { status:'accepted', code:null };
    if (response.status >= 400 && response.status < 500 && Number.isInteger(result.error?.code)) {
      return { status:'failed', code:result.error.code };
    }
  } catch {
    // A timeout or transport error leaves acceptance by Meta uncertain.
  }
  return { status:'unknown', code:null };
}

function notificationMessage(row) {
  if (row.mode === 'template') {
    return { type:'template', template:{ name:row.template, language:{code:row.language},
      components:[{type:'body', parameters:[{type:'text', text:row.name}, {type:'text', text:row.assignment}]}] } };
  }
  return { type:'text', text:{ body:`¡Hola, ${row.name}! En Amigo Secreto te tocó regalarle a ${row.assignment}. ¡Guarda el secreto!` } };
}

function validParticipants(people) {
  return Array.isArray(people) && people.length >= 2 && people.length <= MAX_PARTICIPANTS
    && people.every(person => person && typeof person.name === 'string' && person.name.trim().length > 0
      && person.name.length <= 80 && !/[\x00-\x1f\x7f]/.test(person.name)
      && typeof person.phone === 'string' && PHONE.test(person.phone))
    && new Set(people.map(person => person.phone)).size === people.length;
}

function randomIndex(size) {
  const value = new Uint32Array(1);
  const limit = Math.floor(2 ** 32 / size) * size;
  do { crypto.getRandomValues(value); } while (value[0] >= limit);
  return value[0] % size;
}

function draw(people) {
  const shuffled = [...people];
  do {
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = randomIndex(i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
  } while (shuffled.some((person, i) => person.phone === people[i].phone));
  return shuffled;
}

async function createDraw(db, owner, id, config, people) {
  const assignments = draw(people);
  const now = Date.now();
  const rows = people.map((person, i) => ({name:person.name.trim(), phone:person.phone, assigned:assignments[i].name.trim()}));
  await db.prepare(`INSERT INTO notifications
    (owner, draw_id, position, sender_id, mode, template, language, name, phone, assignment, updated_at, created_at)
    SELECT ?, ?, key, ?, ?, ?, ?, value->>'name', value->>'phone', value->>'assigned', ?, ? FROM json_each(?)
    WHERE NOT EXISTS (SELECT 1 FROM notifications WHERE owner=? AND draw_id=?)`).bind(owner, id, config.senderId,
    config.mode, config.template, config.language, now, now, JSON.stringify(rows), owner, id).run();
}

async function sendOne(db, owner, id, index, config, retry) {
  const row = await db.prepare(`UPDATE notifications SET status='sending', updated_at=?
    WHERE owner=? AND draw_id=? AND position=? AND sender_id=? AND status=?
    RETURNING mode, template, language, phone, name, assignment`).bind(Date.now(), owner, id, index,
    config.senderId, retry ? 'failed' : 'pending').first();
  if (!row) return;
  const outcome = await callMeta(config, row.phone, notificationMessage(row));
  await db.prepare(`UPDATE notifications SET status=?, error_code=?, updated_at=?,
    assignment=CASE WHEN ? IN ('accepted','unknown') THEN '' ELSE assignment END,
    phone=CASE WHEN ? IN ('accepted','unknown') THEN '' ELSE phone END
    WHERE owner=? AND draw_id=? AND position=? AND status='sending'`).bind(outcome.status, outcome.code,
    Date.now(), outcome.status, outcome.status, owner, id, index).run();
}

async function summary(db, owner, id) {
  const {results} = await db.prepare(`SELECT position, name, status, error_code, updated_at FROM notifications
    WHERE owner=? AND draw_id=? ORDER BY position`).bind(owner, id).all();
  if (!results.length) return json({error:'Sorteo no encontrado.'}, 404);
  return json({notifications:results.map(({position, name, status, error_code, updated_at}) => ({
    position, name, status:status === 'sending' && Date.now() - updated_at > 30000 ? 'unknown' : status, code:error_code
  }))});
}

async function dispatch(request, env) {
  const {pathname, origin} = new URL(request.url);
  if (request.method === 'GET' && pathname === '/') {
    return new Response(HTML, {headers:{'Content-Type':'text/html; charset=utf-8', 'Cache-Control':'no-store',
      'Referrer-Policy':'no-referrer', 'X-Content-Type-Options':'nosniff'}});
  }
  if (!pathname.startsWith('/api/')) return json({error:'Página no encontrada.'}, 404);
  const owner = request.headers.get('oai-authenticated-user-id');
  if (!owner) return json({error:'Inicia sesión para enviar mensajes.'}, 401);
  if (!env.DB || !env.SESSION_KEY) return json({error:'La integración todavía se está configurando.'}, 503);
  const config = await session(request, owner, env);
  if (request.method === 'GET') {
    if (pathname === '/api/session') return json({connected:!!config, mode:config?.mode ?? null});
    const id = pathname.match(/^\/api\/draws\/([^/]+)$/)?.[1];
    if (id && UUID.test(id)) return summary(env.DB, owner, id);
  }
  if (request.method !== 'POST') return json({error:'Ruta no disponible.'}, 404);
  if (request.headers.get('Origin') !== (env.APP_ORIGIN || origin)
    || !request.headers.get('Content-Type')?.startsWith('application/json')) return json({error:'Solicitud no autorizada.'}, 403);
  const raw = await request.text();
  if (raw.length > 16000) return json({error:'Solicitud demasiado grande.'}, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return json({error:'Solicitud inválida.'}, 400); }
  if (!body || typeof body !== 'object') return json({error:'Solicitud inválida.'}, 400);

  if (pathname === '/api/session') {
    if (!validConfig(body)) return json({error:'Revisa el token, el ID del remitente y los datos de la plantilla.'}, 400);
    const {token, senderId, mode} = body;
    const value = await seal({token, senderId, mode, template:mode === 'template' ? body.template : '',
      language:mode === 'template' ? body.language : '', expires:Date.now() + SESSION_SECONDS * 1000}, owner, env);
    return json({connected:true, mode}, 200, {'Set-Cookie':cookie(value, SESSION_SECONDS)});
  }
  if (pathname === '/api/disconnect') return json({connected:false}, 200, {'Set-Cookie':cookie('', 0)});
  if (!config) return json({error:'Configura WhatsApp antes de enviar.'}, 401);
  if (pathname === '/api/test') {
    if (typeof body.phone !== 'string' || !PHONE.test(body.phone) || body.consent !== true) return json({error:'Revisa el número de prueba.'}, 400);
    return json(await callMeta(config, body.phone, {type:'template', template:{name:'hello_world', language:{code:'en_US'}}}));
  }
  if (typeof body.id !== 'string' || !UUID.test(body.id)) return json({error:'Identificador de sorteo inválido.'}, 400);
  if (pathname === '/api/draws') {
    if (body.consent !== true || !validParticipants(body.people)) return json({error:'Confirma el consentimiento y revisa la lista de 2 a 30 participantes.'}, 400);
    if (!(await env.DB.prepare('SELECT 1 AS existing FROM notifications WHERE owner=? AND draw_id=? LIMIT 1').bind(owner, body.id).first())) {
      await createDraw(env.DB, owner, body.id, config, body.people);
    }
    return summary(env.DB, owner, body.id);
  }
  if (pathname === '/api/send') {
    if (!Number.isInteger(body.position) || body.position < 0 || body.position >= MAX_PARTICIPANTS) return json({error:'Participante inválido.'}, 400);
    await sendOne(env.DB, owner, body.id, body.position, config, body.retry === true);
    return summary(env.DB, owner, body.id);
  }
  return json({error:'Ruta no disponible.'}, 404);
}

export default {
  async fetch(request, env, ctx) {
    try {
      const response = await dispatch(request, env);
      if (request.method === 'POST' && response.ok && env.DB && request.headers.get('oai-authenticated-user-id')) {
        ctx.waitUntil(env.DB.prepare('DELETE FROM notifications WHERE owner=? AND created_at<?')
          .bind(request.headers.get('oai-authenticated-user-id'), Date.now() - DRAW_LIFETIME).run().catch(() => {}));
      }
      return response;
    } catch {
      return json({error:'No se pudo completar la operación. Revisa el estado antes de volver a enviar.'}, 503);
    }
  }
};
