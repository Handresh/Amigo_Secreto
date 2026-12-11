import { getStore } from '@netlify/blobs';
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';

const ALLOWED_ORIGINS = new Set([
  'https://handresh.github.io',
  'https://amigo-secreto-handresh.netlify.app',
  'http://localhost:8888',
]);

const ID_RE = /^[0-9A-Za-z]{8,16}$|^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const PIN_RE = /^\d{4}$/;
const MAX_PARTICIPANTS = 40;
const MAX_GIFT_SUGGESTIONS = 10;
const MAX_GIFT_LENGTH = 120;
const TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 días

function shortId(length = 10) {
  let out = '';
  for (let i = 0; i < length; i++) {
    out += ALPHABET[randomIndex(ALPHABET.length)];
  }
  return out;
}

function corsHeaders(request) {
  const origin = request.headers.get('Origin') || '';
  const headers = {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    Vary: 'Origin',
  };
  if (ALLOWED_ORIGINS.has(origin)) {
    headers['Access-Control-Allow-Origin'] = origin;
    headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type';
  }
  return headers;
}

function json(request, data, status = 200) {
  return Response.json(data, { status, headers: corsHeaders(request) });
}

function randomIndex(size) {
  const value = new Uint32Array(1);
  const limit = Math.floor(2 ** 32 / size) * size;
  do {
    crypto.getRandomValues(value);
  } while (value[0] >= limit);
  return value[0] % size;
}

function derange(participants) {
  const perm = participants.map((_, i) => i);
  do {
    for (let i = perm.length - 1; i > 0; i--) {
      const j = randomIndex(i + 1);
      [perm[i], perm[j]] = [perm[j], perm[i]];
    }
  } while (perm.some((targetIdx, i) => targetIdx === i));
  return perm;
}

function encryptWithKey(text, keyBuf) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', keyBuf, iv);
  const enc = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString('base64url');
}

function decryptWithKey(packed, keyBuf) {
  const buf = Buffer.from(packed, 'base64url');
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const enc = buf.subarray(28);
  const decipher = createDecipheriv('aes-256-gcm', keyBuf, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
}

function derivePinKeys(pin, saltHex) {
  const derived = scryptSync(pin, Buffer.from(saltHex, 'hex'), 64);
  return {
    encKey: derived.subarray(0, 32),
    verifyHash: derived.subarray(32, 64),
  };
}

function getEnvelopeStore() {
  return getStore({ name: 'sobres-amigo-secreto', consistency: 'strong' });
}

async function revealedEnvelope(store, record, assignment) {
  if (record.assignmentVersion !== 1) {
    return { giver: record.giver, receiver: assignment, claimed: true };
  }

  const { name, envelopeId } = JSON.parse(assignment);
  const recipient = await store.getWithMetadata(envelopeId, { type: 'json' });
  const recipientSuggestions = recipient?.data?.expiresAt > Date.now()
    ? recipient.data.giftSuggestions ?? []
    : [];

  return {
    giver: record.giver,
    receiver: name,
    claimed: true,
    ownSuggestions: record.giftSuggestions ?? [],
    recipientSuggestions,
  };
}

export default async (request, context) => {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  }

  const origin = request.headers.get('Origin');
  if (origin && !ALLOWED_ORIGINS.has(origin)) {
    return json(request, { error: 'Origen no autorizado.' }, 403);
  }

  const store = getEnvelopeStore();
  const id = context.params?.id || '';

  // 1. Crear sobres de un sorteo: POST /api/envelopes
  if (!id && request.method === 'POST') {
    let body;
    try {
      body = await request.json();
    } catch {
      return json(request, { error: 'Solicitud inválida.' }, 400);
    }

    const rawNames = Array.isArray(body?.names) ? body.names : [];
    if (rawNames.length < 2 || rawNames.length > MAX_PARTICIPANTS) {
      return json(request, { error: 'Debes ingresar entre 2 y 40 participantes.' }, 400);
    }

    const names = rawNames.map((n) => (typeof n === 'string' ? n.trim().slice(0, 80) : ''));
    if (names.some((n) => !n || /[\x00-\x1f\x7f]/.test(n))) {
      return json(request, { error: 'Todos los participantes deben tener un nombre válido.' }, 400);
    }

    const assigned = derange(names);
    // Cada asignación apunta al sobre del destinatario, incluso si los nombres coinciden.
    const ids = new Set();
    while (ids.size < names.length) ids.add(shortId());
    const envelopeIds = [...ids];
    const expiresAt = Date.now() + TTL_MS;

    const created = await Promise.all(
      names.map(async (giver, index) => {
        const envelopeId = envelopeIds[index];
        const target = assigned[index];
        const assignment = JSON.stringify({ name: names[target], envelopeId: envelopeIds[target] });
        // Antes de que el participante cree su PIN, se guarda con una clave efímera que se destruye al reclamar.
        const tempKey = randomBytes(32);
        const record = {
          giver,
          claimed: false,
          assignmentVersion: 1,
          tempKey: tempKey.toString('base64url'),
          cipher: encryptWithKey(assignment, tempKey),
          expiresAt,
        };
        const write = await store.setJSON(envelopeId, record, {
          onlyIfNew: true,
          metadata: { expiresAt },
        });
        if (write?.modified === false) throw new Error('No se pudo reservar el identificador del sobre.');
        return { index, giver, id: envelopeId };
      })
    );

    return json(request, { envelopes: created }, 201);
  }

  // Operaciones sobre un sobre específico: /api/envelopes/:id
  if (!ID_RE.test(id)) {
    return json(request, { error: 'Enlace de sobre inválido.' }, 400);
  }

  const entry = await store.getWithMetadata(id, { type: 'json' });
  if (entry === null || !entry.data) {
    return json(request, { error: 'Este sobre no existe o ya fue eliminado.' }, 404);
  }

  const record = entry.data;
  if (record.expiresAt && record.expiresAt < Date.now()) {
    await store.delete(id);
    return json(request, { error: 'Este sobre ya expiró.' }, 404);
  }

  // 2. Consultar estado del sobre: GET /api/envelopes/:id
  if (request.method === 'GET') {
    return json(request, {
      giver: record.giver,
      claimed: Boolean(record.claimed),
    });
  }

  // 3. Reclamar, desbloquear, guardar sugerencias o eliminar: POST /api/envelopes/:id
  if (request.method === 'POST') {
    let body;
    try {
      body = await request.json();
    } catch {
      return json(request, { error: 'Solicitud inválida.' }, 400);
    }

    const action = body?.action;
    const pin = typeof body?.pin === 'string' ? body.pin.trim() : '';
    if (!PIN_RE.test(pin)) {
      return json(request, { error: 'El PIN debe tener exactamente 4 dígitos numéricos.' }, 400);
    }

    if (action === 'claim') {
      if (record.claimed) {
        return json(
          request,
          { error: 'Este sobre ya tiene un PIN configurado. Ingrésalo para verlo.' },
          409
        );
      }
      const assignment = decryptWithKey(record.cipher, Buffer.from(record.tempKey, 'base64url'));
      const revealed = await revealedEnvelope(store, record, assignment);
      const salt = randomBytes(16).toString('hex');
      const { encKey, verifyHash } = derivePinKeys(pin, salt);

      // Re-ciframos el amigo secreto con el PIN del participante y borramos la clave temporal.
      const updated = {
        giver: record.giver,
        claimed: true,
        assignmentVersion: record.assignmentVersion,
        salt,
        pinHash: verifyHash.toString('base64url'),
        cipher: encryptWithKey(assignment, encKey),
        expiresAt: record.expiresAt,
      };

      const writeRes = await store.setJSON(id, updated, {
        onlyIfMatch: entry.etag,
        metadata: { expiresAt: record.expiresAt },
      });

      if (writeRes && writeRes.modified === false) {
        return json(
          request,
          { error: 'Este sobre acaba de ser protegido con un PIN. Recarga e ingresa el PIN.' },
          409
        );
      }

      return json(request, revealed);
    }

    if (action === 'unlock' || action === 'saveSuggestions' || action === 'delete') {
      if (!record.claimed) {
        return json(request, { error: 'Primero debes crear un PIN para este sobre.' }, 400);
      }

      const { encKey, verifyHash } = derivePinKeys(pin, record.salt);
      const expected = Buffer.from(record.pinHash, 'base64url');
      if (expected.length !== verifyHash.length || !timingSafeEqual(expected, verifyHash)) {
        return json(request, { error: 'PIN incorrecto.' }, 401);
      }

      if (action === 'delete') {
        await store.delete(id);
        return json(request, { deleted: true });
      }

      if (action === 'saveSuggestions') {
        if (record.assignmentVersion !== 1) {
          return json(request, { error: 'Las sugerencias están disponibles en los sorteos nuevos.' }, 409);
        }
        if (!Array.isArray(body.suggestions) || body.suggestions.length > MAX_GIFT_SUGGESTIONS ||
            body.suggestions.some((item) => typeof item !== 'string' || !item.trim() ||
              item.trim().length > MAX_GIFT_LENGTH || /[\x00-\x1f\x7f]/.test(item))) {
          return json(request, { error: 'Escribe hasta 10 ideas de máximo 120 caracteres cada una.' }, 400);
        }

        const giftSuggestions = body.suggestions.map((item) => item.trim());
        const write = await store.setJSON(id, { ...record, giftSuggestions }, {
          onlyIfMatch: entry.etag,
          metadata: { expiresAt: record.expiresAt },
        });
        if (write?.modified === false) {
          return json(request, { error: 'El sobre cambió mientras guardabas. Vuelve a intentarlo.' }, 409);
        }
        return json(request, { ownSuggestions: giftSuggestions });
      }

      const assignment = decryptWithKey(record.cipher, encKey);
      return json(request, await revealedEnvelope(store, record, assignment));
    }

    return json(request, { error: 'Acción no válida.' }, 400);
  }

  return json(request, { error: 'Método no permitido.' }, 405);
};

export const config = {
  path: ['/api/envelopes', '/api/envelopes/:id'],
  method: ['GET', 'POST', 'OPTIONS'],
  rateLimit: {
    action: 'rate_limit',
    aggregateBy: 'ip',
    windowSize: 60,
    windowLimit: 30,
  },
};
