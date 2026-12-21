# Rota planner

A Bun/Hono/tRPC API, Next.js lead dashboard, and Expo engineer app in one npm workspace. The scheduler and swap rules live in the API. Web and mobile use the same `AppRouter` type from `@rota/shared`.

## Requirements

- Node.js 20+ and npm
- Bun 1.5+ (the repository also installs a local Bun executable with `npm install`)
- Internet access for holiday APIs when generating a new month
- Expo Go or an Android emulator for the mobile app

## Run locally

```sh
git clone <repo-url>
cd <repo-directory>
npm install
cp .env.example .env
cp apps/web/.env.example apps/web/.env.local
cp apps/mobile/.env.example apps/mobile/.env
```

Set `SEED_LEAD_PASSWORD` in `.env` to a password of at least 12 characters. The seed creates a lead and six engineers across India, the UAE, Germany, Italy, and the US. For this local demo, all seed accounts use that password. New engineers can be given individual passwords in the web app.

In three terminals, from the repo root:

```sh
npm run dev:api
npm run dev:web
npm run dev:mobile
```

Open `http://localhost:3000` and sign in as `lead@example.com` with your configured password. Select a month, set coverage, and generate. The API health route is `http://localhost:3001/health` and tRPC is under `/trpc`.

On a physical phone, change `apps/mobile/.env` to `EXPO_PUBLIC_API_URL=http://<your-computer-LAN-IP>:3001` and ensure the phone can reach the API. Sign in as `riya@example.com` (or another seeded engineer) with the same seed password. Expo reads this variable at bundle time; restart Metro after changing it.

## Verify

```sh
npm test
npm run typecheck
npm run build -w @rota/web
cd apps/mobile && npx expo export --platform android
```

The SQLite file defaults to `apps/api/data/rota.sqlite`. It is ignored by Git and survives an API restart. Delete it only when you intentionally want to reset the demo data.

## Deployment checklist

1. Put the API on a Bun-capable HTTPS host with a persistent disk mounted for `DATABASE_PATH`. Set `NODE_ENV=production`, `SEED_LEAD_PASSWORD`, `SEED_LEAD_EMAIL`, `WEB_ORIGIN`, and `PORT` as the host requires. Confirm `/health` is public.
2. Deploy `apps/web` as the Next.js project. Set `API_URL` to the public API origin; the web app proxies `/api/*` so its session cookie is first party. Set API `WEB_ORIGIN` to the web URL exactly.
3. Set `EXPO_PUBLIC_API_URL` to the same public API origin, make an Expo/EAS Android build or publish a shareable Expo link, and test sign-in on a device.
4. Supply public web/API/mobile URLs, public repo, test credentials, and the actual first-15-minute recording link in the submission. Keep services running at least 14 days.

The brief's assumptions and remaining work are tracked in [ASSUMPTIONS.md](ASSUMPTIONS.md). The staged plan is in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md).
