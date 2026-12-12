# HACKER 47 — Anime Galaxy WhatsApp Pairing

A redesigned HACKER 47 pairing portal using the existing Baileys bot engine. The supplied wallpapers are bundled locally in `assets/`, so they do not depend on image-hosting links.

## Run locally

1. Install Node.js 18 or newer.
2. Run `npm install`.
3. Set optional secrets as environment variables (never commit them).
4. Run `npm start`.
5. Open the port printed by the server.

## Railway deployment

1. Push this folder to a private GitHub repository.
2. Create a Railway project and deploy the repository.
3. Set `NODE_ENV=production`. Add `OPENAI_API_KEY`, `AI_BASE_URL`, `AI_MODEL`, and `TELEGRAM_BOT_TOKEN` only if you use those features.
4. Add a persistent Railway Volume mounted at `/app/sessions` and another at `/app/data` (or mount one volume at `/app` if appropriate for your service layout). Baileys credentials and bot data must persist across redeployments.
5. Railway uses the injected `PORT`; the server already reads `process.env.PORT`.

## Pairing

Choose a bot profile name, select a country using the flag/dial-code selector, and enter a WhatsApp number you own or are authorised to link. In WhatsApp, open **Linked devices → Link with phone number** and enter the generated code.

## Security notes

- The pairing page is public by default. Add an owner/admin gate and rate limiting before sharing it publicly.
- The uploaded archive contained an API credential in `.env`; it has been removed from this package. Rotate that credential in its provider dashboard before reuse.
- Configure `TELEGRAM_BOT_TOKEN` in Railway Variables if Telegram control is required. It is intentionally not embedded in source.
- Do not expose session files or the `data/` directory as public static files.

## Storage

WhatsApp session credentials are stored under `sessions/`; bot data is stored under `data/`. Keep both persistent on Railway.
