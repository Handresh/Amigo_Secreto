import { timingSafeEqual } from 'node:crypto';

const PHONE = /^\+[1-9]\d{7,14}$/;
const MAX_PARTICIPANTS = 30;
const BATCH_SIZE = 5;

const json = (data, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });

function getEnv(name) {
  const value = globalThis.Netlify?.env?.get(name) ?? process.env[name];
  return typeof value === 'string' ? value.trim() : '';
}

function getWhatsAppConfig() {
  const token = getEnv('WHATSAPP_TOKEN');
  const senderId = getEnv('WHATSAPP_PHONE_NUMBER_ID');
  const mode = getEnv('WHATSAPP_MODE') === 'template' ? 'template' : 'text';
  const template = getEnv('WHATSAPP_TEMPLATE_NAME');
  const language = getEnv('WHATSAPP_TEMPLATE_LANGUAGE') || 'es';
  const apiVersion = getEnv('WHATSAPP_API_VERSION') || 'v25.0';
  const pin = getEnv('APP_PIN');

  const hasCredentials =
    /^[a-zA-Z0-9_\-]{20,1000}$/.test(token) &&
    /^\d{5,25}$/.test(senderId);

  const hasValidTemplate =
    mode !== 'template' ||
    (/^[a-z0-9_]{1,100}$/.test(template) &&
      /^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(language));

  return {
    configured: hasCredentials && hasValidTemplate,
    token,
    senderId,
    mode,
    template,
    language,
    apiVersion,
    pin,
  };
}

function verifyPin(expected, provided) {
  if (!expected) return true;
  if (typeof provided !== 'string' || !provided) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided.trim(), 'utf8');
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

function validParticipants(people) {
  return (
    Array.isArray(people) &&
    people.length >= 2 &&
    people.length <= MAX_PARTICIPANTS &&
    people.every(
      (person) =>
        person &&
        typeof person.name === 'string' &&
        person.name.trim().length > 0 &&
        person.name.length <= 80 &&
        !/[\x00-\x1f\x7f]/.test(person.name) &&
        typeof person.phone === 'string' &&
        PHONE.test(person.phone)
    ) &&
    new Set(people.map((person) => person.phone)).size === people.length
  );
}

function randomIndex(size) {
  const value = new Uint32Array(1);
  const limit = Math.floor(2 ** 32 / size) * size;
  do {
    crypto.getRandomValues(value);
  } while (value[0] >= limit);
  return value[0] % size;
}

export function draw(people) {
  const shuffled = [...people];
  do {
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = randomIndex(i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
  } while (shuffled.some((person, i) => person.phone === people[i].phone));
  return shuffled;
}

function buildMessage(cfg, recipientName, assignedName) {
  if (cfg.mode === 'template') {
    return {
      type: 'template',
      template: {
        name: cfg.template,
        language: { code: cfg.language },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: recipientName },
              { type: 'text', text: assignedName },
            ],
          },
        ],
      },
    };
  }
  return {
    type: 'text',
    text: {
      body: `¡Hola, ${recipientName}! En Amigo Secreto te tocó regalarle a ${assignedName}. ¡Guarda el secreto!`,
    },
  };
}

async function callMeta(cfg, to, message) {
  const payload = {
    messaging_product: 'whatsapp',
    to: to.slice(1),
    ...message,
  };
  try {
    const response = await fetch(
      `https://graph.facebook.com/${cfg.apiVersion}/${cfg.senderId}/messages`,
      {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(10000),
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      }
    );
    const result = await response.json();
    if (response.ok && result.messages?.[0]?.id) {
      return { status: 'accepted', code: null };
    }
    if (
      response.status >= 400 &&
      response.status < 500 &&
      Number.isInteger(result.error?.code)
    ) {
      return { status: 'failed', code: result.error.code };
    }
  } catch {
    // Un timeout o error de red deja incierto si Meta aceptó el envío.
  }
  return { status: 'unknown', code: null };
}

export default async (request) => {
  const { pathname, origin } = new URL(request.url);
  const cfg = getWhatsAppConfig();

  if (request.method === 'GET' && pathname === '/api/status') {
    return json({
      configured: cfg.configured,
      mode: cfg.mode,
      pinRequired: Boolean(cfg.pin),
    });
  }

  if (request.method !== 'POST') {
    return json({ error: 'Método no permitido.' }, 405);
  }

  const reqOrigin = request.headers.get('Origin');
  if (
    (reqOrigin && reqOrigin !== origin) ||
    !request.headers.get('Content-Type')?.startsWith('application/json')
  ) {
    return json({ error: 'Solicitud no autorizada.' }, 403);
  }

  if (!cfg.configured) {
    return json(
      {
        error:
          'WhatsApp aún no está configurado en el servidor. Revisa las variables de entorno en Netlify.',
      },
      503
    );
  }

  const raw = await request.text();
  if (raw.length > 16000) {
    return json({ error: 'Solicitud demasiado grande.' }, 413);
  }

  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: 'Solicitud inválida.' }, 400);
  }
  if (!body || typeof body !== 'object') {
    return json({ error: 'Solicitud inválida.' }, 400);
  }

  if (!verifyPin(cfg.pin, body.pin)) {
    return json({ error: 'PIN incorrecto.' }, 401);
  }

  if (pathname === '/api/test') {
    if (
      typeof body.phone !== 'string' ||
      !PHONE.test(body.phone) ||
      body.consent !== true
    ) {
      return json({ error: 'Revisa el número de prueba.' }, 400);
    }
    const outcome = await callMeta(cfg, body.phone, {
      type: 'template',
      template: { name: 'hello_world', language: { code: 'en_US' } },
    });
    return json(outcome);
  }

  if (pathname === '/api/draw') {
    if (body.consent !== true || !validParticipants(body.people)) {
      return json(
        {
          error:
            'Confirma el consentimiento y revisa la lista de 2 a 30 participantes sin teléfonos repetidos.',
        },
        400
      );
    }

    const participants = body.people.map((person) => ({
      name: person.name.trim(),
      phone: person.phone,
    }));

    // El sorteo ocurre exclusivamente en memoria y jamás se persiste ni se devuelve al cliente.
    const assigned = draw(participants);
    const jobs = participants.map((person, index) => ({
      name: person.name,
      phone: person.phone,
      message: buildMessage(cfg, person.name, assigned[index].name),
    }));

    const results = new Array(jobs.length);
    for (let i = 0; i < jobs.length; i += BATCH_SIZE) {
      const slice = jobs.slice(i, i + BATCH_SIZE);
      const outcomes = await Promise.all(
        slice.map(async (job) => {
          const outcome = await callMeta(cfg, job.phone, job.message);
          return {
            name: job.name,
            status: outcome.status,
            code: outcome.code,
          };
        })
      );
      for (let j = 0; j < outcomes.length; j++) {
        results[i + j] = outcomes[j];
      }
    }

    return json({ results });
  }

  return json({ error: 'Ruta no disponible.' }, 404);
};

export const config = {
  path: ['/api/status', '/api/draw', '/api/test'],
  method: ['GET', 'POST'],
};
