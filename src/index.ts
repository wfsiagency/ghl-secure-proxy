import Fastify, { FastifyRequest, FastifyReply, FastifyInstance } from 'fastify';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import { z } from 'zod';
import pino from 'pino';

const PORT = Number(process.env.PORT) || 3000;
const PROXY_API_KEY = process.env.PROXY_API_KEY;
const GHL_TOKEN = process.env.GHL_PRIVATE_INTEGRATION_TOKEN;
const GHL_BASE = 'https://services.leadconnectorhq.com';
const GHL_VERSION = '2021-07-28';

if (!PROXY_API_KEY) {
  console.error('Missing required environment variable: PROXY_API_KEY');
  process.exit(1);
}
if (!GHL_TOKEN) {
  console.error('Missing required environment variable: GHL_PRIVATE_INTEGRATION_TOKEN');
  process.exit(1);
}

const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  redact: {
    paths: ['req.headers.authorization', 'req.headers["x-proxy-api-key"]', '*.token', '*.privateIntegrationToken'],
    censor: '[REDACTED]'
  }
});

const app: FastifyInstance = Fastify({
  logger,
  trustProxy: true
});

// Security headers
app.register(helmet, {
  contentSecurityPolicy: false,
  crossOriginEmbedderPolicy: false
});

// Rate limiting
app.register(rateLimit, {
  max: 100,
  timeWindow: '1 minute',
  allowList: ['127.0.0.1']
});

// Auth hook
app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
  if (request.url === '/health' || request.url.startsWith('/health?')) {
    return;
  }
  const key = request.headers['x-proxy-api-key'];
  if (!key || key !== PROXY_API_KEY) {
    return reply.code(401).send({ error: 'Unauthorized', message: 'Valid X-Proxy-API-Key header required' });
  }
});

// Safe error serializer
function safeError(err: unknown): { message: string; status?: number; details?: unknown } {
  if (err instanceof Error) {
    return { message: err.message };
  }
  return { message: 'Unknown error' };
}

async function ghlFetch(path: string, options: RequestInit = {}): Promise<any> {
  const url = `${GHL_BASE}${path}`;
  const headers: Record<string, string> = {
    'Authorization': `Bearer ${GHL_TOKEN}`,
    'Version': GHL_VERSION,
    'Accept': 'application/json',
    ...(options.headers as Record<string, string> || {})
  };
  if (options.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let data: any;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }

  if (!res.ok) {
    const error = new Error(data?.message || data?.error || `HighLevel API error: ${res.status}`);
    (error as any).status = res.status;
    (error as any).details = data;
    throw error;
  }
  return data;
}

// Schemas
const contactUpsertSchema = z.object({
  locationId: z.string().min(1),
  firstName: z.string().optional(),
  lastName: z.string().optional(),
  name: z.string().optional(),
  email: z.string().email().optional(),
  phone: z.string().optional(),
  tags: z.array(z.string()).optional(),
  customFields: z.array(z.any()).optional(),
  source: z.string().optional()
}).passthrough();

const opportunityCreateSchema = z.object({
  locationId: z.string().min(1),
  pipelineId: z.string().min(1),
  name: z.string().min(1),
  status: z.enum(['open', 'won', 'lost', 'abandoned']).default('open'),
  contactId: z.string().optional(),
  pipelineStageId: z.string().optional(),
  monetaryValue: z.number().optional()
}).passthrough();

const enrollSchema = z.object({
  contactId: z.string().min(1),
  eventStartTime: z.string().optional()
});

const messageSchema = z.object({
  type: z.enum(['SMS', 'Email', 'WhatsApp', 'IG', 'FB', 'Custom', 'Live_Chat', 'InternalComment']),
  contactId: z.string().min(1),
  message: z.string().optional(),
  html: z.string().optional(),
  subject: z.string().optional(),
  emailFrom: z.string().optional()
}).passthrough();

// Health
app.get('/health', async () => ({ status: 'ok', service: 'ghl-secure-proxy', timestamp: new Date().toISOString() }));

// POST /contacts/upsert
app.post('/contacts/upsert', async (request: FastifyRequest, reply: FastifyReply) => {
  const parsed = contactUpsertSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: 'Invalid input', details: parsed.error.flatten() });
  }
  try {
    const result = await ghlFetch('/contacts/upsert', {
      method: 'POST',
      body: JSON.stringify(parsed.data)
    });
    return result;
  } catch (err: any) {
    request.log.error({ err: safeError(err) }, 'contacts/upsert failed');
    return reply.code(err.status || 502).send({ error: 'HighLevel request failed', message: err.message });
  }
});

// GET /contacts/search
app.get('/contacts/search', async (request: FastifyRequest, reply: FastifyReply) => {
  const query = request.query as Record<string, string>;
  const locationId = query.locationId;
  if (!locationId) {
    return reply.code(400).send({ error: 'Invalid input', message: 'locationId query parameter is required' });
  }
  const params = new URLSearchParams();
  Object.entries(query).forEach(([k, v]) => params.append(k, v));
  try {
    const result = await ghlFetch(`/contacts/?${params.toString()}`);
    return result;
  } catch (err: any) {
    request.log.error({ err: safeError(err) }, 'contacts/search failed');
    return reply.code(err.status || 502).send({ error: 'HighLevel request failed', message: err.message });
  }
});

// GET /contacts/:id
app.get('/contacts/:id', async (request: FastifyRequest, reply: FastifyReply) => {
  const { id } = request.params as { id: string };
  if (!id || id.length < 5) {
    return reply.code(400).send({ error: 'Invalid input', message: 'Valid contact id required' });
  }
  try {
    const result = await ghlFetch(`/contacts/${encodeURIComponent(id)}`);
    return result;
  } catch (err: any) {
    request.log.error({ err: safeError(err) }, 'contacts/:id failed');
    return reply.code(err.status || 502).send({ error: 'HighLevel request failed', message: err.message });
  }
});

// POST /opportunities
app.post('/opportunities', async (request: FastifyRequest, reply: FastifyReply) => {
  const parsed = opportunityCreateSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: 'Invalid input', details: parsed.error.flatten() });
  }
  try {
    const result = await ghlFetch('/opportunities/', {
      method: 'POST',
      body: JSON.stringify(parsed.data)
    });
    return result;
  } catch (err: any) {
    request.log.error({ err: safeError(err) }, 'opportunities create failed');
    return reply.code(err.status || 502).send({ error: 'HighLevel request failed', message: err.message });
  }
});

// GET /opportunities/search
app.get('/opportunities/search', async (request: FastifyRequest, reply: FastifyReply) => {
  const query = request.query as Record<string, string>;
  const locationId = query.locationId;
  if (!locationId) {
    return reply.code(400).send({ error: 'Invalid input', message: 'locationId query parameter is required' });
  }
  const params = new URLSearchParams();
  Object.entries(query).forEach(([k, v]) => params.append(k, v));
  try {
    const result = await ghlFetch(`/opportunities/search?${params.toString()}`);
    return result;
  } catch (err: any) {
    request.log.error({ err: safeError(err) }, 'opportunities/search failed');
    return reply.code(err.status || 502).send({ error: 'HighLevel request failed', message: err.message });
  }
});

// POST /workflows/:workflowId/enroll
app.post('/workflows/:workflowId/enroll', async (request: FastifyRequest, reply: FastifyReply) => {
  const { workflowId } = request.params as { workflowId: string };
  const parsed = enrollSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: 'Invalid input', details: parsed.error.flatten() });
  }
  if (!workflowId) {
    return reply.code(400).send({ error: 'Invalid input', message: 'workflowId required' });
  }
  try {
    const body: Record<string, string> = {};
    if (parsed.data.eventStartTime) body.eventStartTime = parsed.data.eventStartTime;
    const result = await ghlFetch(`/contacts/${encodeURIComponent(parsed.data.contactId)}/workflow/${encodeURIComponent(workflowId)}`, {
      method: 'POST',
      body: JSON.stringify(body)
    });
    return result;
  } catch (err: any) {
    request.log.error({ err: safeError(err) }, 'workflow enroll failed');
    return reply.code(err.status || 502).send({ error: 'HighLevel request failed', message: err.message });
  }
});

// POST /messages/send
app.post('/messages/send', async (request: FastifyRequest, reply: FastifyReply) => {
  const parsed = messageSchema.safeParse(request.body);
  if (!parsed.success) {
    return reply.code(400).send({ error: 'Invalid input', details: parsed.error.flatten() });
  }
  try {
    const result = await ghlFetch('/conversations/messages', {
      method: 'POST',
      body: JSON.stringify(parsed.data)
    });
    return result;
  } catch (err: any) {
    request.log.error({ err: safeError(err) }, 'messages/send failed');
    return reply.code(err.status || 502).send({ error: 'HighLevel request failed', message: err.message });
  }
});

// Start
const start = async () => {
  try {
    await app.listen({ port: PORT, host: '0.0.0.0' });
    logger.info(`GHL Secure Proxy listening on port ${PORT}`);
  } catch (err) {
    logger.error(err);
    process.exit(1);
  }
};

start();

export { app };
