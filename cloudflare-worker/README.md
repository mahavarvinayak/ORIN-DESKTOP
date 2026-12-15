# ORIN Cloud Broker (Cloudflare Worker)

Free-tier Cloudflare Worker that handles:
1. **Remote License Verification & Revocation** (`ORIN1...` Ed25519 signature + Cloudflare KV revocation list).
2. **Managed Composio Email OAuth Broker** (holds your `COMPOSIO_API_KEY` server-side so it never ships inside the client `.exe`, restricted strictly to Composio email toolkits).

## 3-Step Free Deployment

```powershell
cd cloudflare-worker
npm install

# 1. Create the free KV namespace and paste its `id` into wrangler.toml
npx wrangler kv namespace create ORIN_LICENSES

# 2. Store your secrets securely on Cloudflare (never committed to git)
npx wrangler secret put COMPOSIO_API_KEY
npx wrangler secret put ORIN_LICENSE_PUBLIC_KEY
npx wrangler secret put ORIN_ADMIN_TOKEN

# 3. Deploy to Cloudflare Workers free tier
npx wrangler deploy
```

## Revoking a Client License Remotely

```powershell
curl.exe -X POST https://orin-cloud-broker.<your-subdomain>.workers.dev/admin/revoke `
  -H "Authorization: Bearer <YOUR_ORIN_ADMIN_TOKEN>" `
  -H "Content-Type: application/json" `
  -d '{"id":"<license-fingerprint-or-jti>","reason":"refunded"}'
```
