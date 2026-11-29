# GoHighLevel Secure Proxy

Production-ready Node.js + TypeScript secure proxy that provides controlled, authenticated access to the GoHighLevel (HighLevel) API without ever exposing the Private Integration Token to callers.

## Features
- Fastify server with TypeScript
- API key authentication (`X-Proxy-API-Key`)
- Helmet security headers
- Rate limiting (100 req/min)
- Zod input validation
- Safe logging (tokens redacted)
- Clear error propagation from HighLevel
- All 8 Phase 1 endpoints implemented

## Creating a HighLevel Private Integration Token

1. Log into your HighLevel sub-account (or agency account).
2. Go to **Settings → Private Integrations**.
3. Click **Create New Integration**.
4. Give it a clear name (e.g. "Secure Proxy").
5. Select **only** the scopes you need. Recommended minimum for this proxy:
   - `contacts.readonly`
   - `contacts.write`
   - `opportunities.readonly`
   - `opportunities.write`
   - `conversations/message.write`
   - `workflows.write` (or `contacts.write` if workflow enrollment is covered under contacts)
6. Create the integration and **copy the token immediately** (it is shown only once).
7. Store it securely — never commit it to source control.

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `GHL_PRIVATE_INTEGRATION_TOKEN` | Yes | Your HighLevel Private Integration Token (starts with `pit-`) |
| `PROXY_API_KEY` | Yes | Strong random secret callers must send in `X-Proxy-API-Key` |
| `PORT` | No | Server port (default `3000`) |
| `LOG_LEVEL` | No | `info` (default), `debug`, `warn`, `error` |

## Local Development

```bash
cp .env.example .env
# Edit .env with your real values
npm install
npm run dev
```

## Railway Deployment (Primary)

1. Push this repository to GitHub.
2. In Railway: **New Project → Deploy from GitHub repo**.
3. Select the repo.
4. In the service **Variables** tab, add:
   - `GHL_PRIVATE_INTEGRATION_TOKEN` = your PIT
   - `PROXY_API_KEY` = a strong random string (generate with `openssl rand -base64 32`)
5. Railway automatically detects Node.js and runs `npm install && npm run build && npm start` (or set the start command to `npm start`).
6. Railway assigns a public URL. All endpoints are available at `https://your-app.up.railway.app`.

The same steps work on Render or Fly.io: set the same environment variables and use the Node build/start commands.

## Example curl Commands

Replace `https://your-proxy.example.com` and `YOUR_PROXY_API_KEY`.

```bash
# Health (no auth)
curl https://your-proxy.example.com/health

# Upsert contact
curl -X POST https://your-proxy.example.com/contacts/upsert \
  -H "X-Proxy-API-Key: YOUR_PROXY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"locationId":"YOUR_LOCATION_ID","email":"user@example.com","firstName":"Jane","lastName":"Doe"}'

# Search contacts
curl "https://your-proxy.example.com/contacts/search?locationId=YOUR_LOCATION_ID&query=jane" \
  -H "X-Proxy-API-Key: YOUR_PROXY_API_KEY"

# Get contact by ID
curl https://your-proxy.example.com/contacts/CONTACT_ID \
  -H "X-Proxy-API-Key: YOUR_PROXY_API_KEY"

# Create opportunity
curl -X POST https://your-proxy.example.com/opportunities \
  -H "X-Proxy-API-Key: YOUR_PROXY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"locationId":"YOUR_LOCATION_ID","pipelineId":"PIPELINE_ID","name":"New Deal","status":"open","contactId":"CONTACT_ID"}'

# Search opportunities
curl "https://your-proxy.example.com/opportunities/search?locationId=YOUR_LOCATION_ID" \
  -H "X-Proxy-API-Key: YOUR_PROXY_API_KEY"

# Enroll contact in workflow
curl -X POST https://your-proxy.example.com/workflows/WORKFLOW_ID/enroll \
  -H "X-Proxy-API-Key: YOUR_PROXY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"contactId":"CONTACT_ID"}'

# Send message
curl -X POST https://your-proxy.example.com/messages/send \
  -H "X-Proxy-API-Key: YOUR_PROXY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"type":"SMS","contactId":"CONTACT_ID","message":"Hello from the proxy"}'
```

## Security Notes
- The HighLevel token never leaves the server process and is never logged.
- All non-health endpoints require the `X-Proxy-API-Key` header.
- Input is validated with Zod; invalid requests return 400.
- HighLevel errors are sanitized and returned with appropriate status codes.
- Rate limiting and security headers are enabled by default.

## Testing

```bash
npm test
```

Tests cover health, unauthorized access, input validation, successful proxying, and HighLevel failure handling.
