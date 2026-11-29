import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import { app } from '../src/index';

// Mock fetch globally
const mockFetch = vi.fn();
global.fetch = mockFetch;

describe('GHL Secure Proxy', () => {
  beforeAll(async () => {
    process.env.PROXY_API_KEY = 'test-proxy-key';
    process.env.GHL_PRIVATE_INTEGRATION_TOKEN = 'pit-test-token';
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /health returns ok without auth', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe('ok');
  });

  it('rejects requests without X-Proxy-API-Key', async () => {
    const res = await app.inject({ method: 'GET', url: '/contacts/search?locationId=loc1' });
    expect(res.statusCode).toBe(401);
  });

  it('rejects requests with wrong API key', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/contacts/search?locationId=loc1',
      headers: { 'x-proxy-api-key': 'wrong' }
    });
    expect(res.statusCode).toBe(401);
  });

  it('POST /contacts/upsert validates input', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/contacts/upsert',
      headers: { 'x-proxy-api-key': 'test-proxy-key', 'content-type': 'application/json' },
      payload: { email: 'not-an-email' }
    });
    expect(res.statusCode).toBe(400);
  });

  it('POST /contacts/upsert succeeds with valid input', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ contact: { id: 'c123' } })
    });
    const res = await app.inject({
      method: 'POST',
      url: '/contacts/upsert',
      headers: { 'x-proxy-api-key': 'test-proxy-key', 'content-type': 'application/json' },
      payload: { locationId: 'loc1', email: 'test@example.com', firstName: 'Test' }
    });
    expect(res.statusCode).toBe(200);
    expect(mockFetch).toHaveBeenCalled();
  });

  it('handles HighLevel API failure', async () => {
    mockFetch.mockResolvedValueOnce({
      ok: false,
      status: 403,
      text: async () => JSON.stringify({ message: 'Insufficient scopes' })
    });
    const res = await app.inject({
      method: 'GET',
      url: '/contacts/abc123',
      headers: { 'x-proxy-api-key': 'test-proxy-key' }
    });
    expect(res.statusCode).toBe(403);
    const body = res.json();
    expect(body.error).toBe('HighLevel request failed');
  });
});
