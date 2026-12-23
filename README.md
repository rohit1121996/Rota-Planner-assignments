# Rota planner

A Bun/Hono/tRPC API, Next.js lead and engineer portal, and Expo engineer app in one npm workspace. The scheduler and swap rules live in the API. Web and mobile use the same `AppRouter` type from `@rota/shared`.

## Requirements

- Node.js 20+ and npm
- Bun 1.5+ (the repository also installs a local Bun executable with `npm install`)
- Internet access for holiday APIs when generating a new month
- An Android device or emulator for the APK; an iOS Simulator for the simulator build

## Run locally

```sh
git clone https://github.com/rohit1121996/Rota-Planner-assignments.git
cd Rota-Planner-assignments
npm install
cp .env.example .env
cp apps/web/.env.example apps/web/.env.local
cp apps/mobile/.env.example apps/mobile/.env
```

Set `SEED_LEAD_PASSWORD` in `.env` to a password of at least 12 characters. The seed creates a lead and seven engineers across India, the UAE, Germany, Italy, and the US. For this local demo, all seed accounts use that password. New engineers can be given individual passwords in the web app.

In three terminals, from the repo root:

```sh
npm run dev:api
npm run dev:web
npm run dev:mobile
```

Open `http://localhost:3000` and sign in as `lead@example.com` with your configured password. Select a month, set coverage, and generate. The API health route is `http://localhost:3001/health` and tRPC is under `/trpc`.

Engineers can also sign in on the web with their own account to accept or decline incoming requests in Swaps & Audit. A lead can resolve a pending request there with a required override reason; the actor and reason remain in the audit log. This lead exception to the assignment's recipient-only rule was explicitly requested and is documented in [ASSUMPTIONS.md](ASSUMPTIONS.md).

On a physical phone, change `apps/mobile/.env` to `EXPO_PUBLIC_API_URL=http://<your-computer-LAN-IP>:3001` and ensure the phone can reach the API. Sign in as `riya@example.com` (or another seeded engineer) with the same seed password. Expo reads this variable at bundle time; restart Metro after changing it.

## Verify

```sh
npm test
npm run typecheck
npm run build -w @rota/web
cd apps/mobile && npx expo export --platform android
```

The SQLite file defaults to `apps/api/data/rota.sqlite`. It is ignored by Git and survives an API restart. Delete it only when you intentionally want to reset the demo data. Setting `DATABASE_URL` switches the API to Postgres for durable hosted storage.

## Deployment checklist

Current public endpoints and builds:

- Web: https://rota-planner-web.onrender.com
- API health: https://rota-planner-api.onrender.com/health
- Android APK: https://expo.dev/accounts/rohit_11/projects/rota-engineer/builds/8e264cbc-9f6d-4518-a435-a31826ef38ba
- iOS Simulator app: https://expo.dev/accounts/rohit_11/projects/rota-engineer/builds/099d030d-4d64-4d95-9685-6b58deff7255

The iOS archive runs on an iOS Simulator, not a physical iPhone. A shareable iPhone IPA or TestFlight release needs an Apple Developer Program account with signing access. Both EAS profiles bundle the public API URL from `apps/mobile/eas.json`.

1. The root [`render.yaml`](render.yaml) defines free Render web/API services and a free Postgres database. Link this public repository to Render as a Blueprint. At creation, set `SEED_LEAD_PASSWORD` (at least 12 characters), `WEB_ORIGIN` (the exact HTTPS web URL), and `API_URL` (the exact HTTPS API origin). Render's free database expires after 30 days; its free web services can sleep after inactivity.
2. Confirm the API `/health` URL is public and the web app signs in through its `/api/*` proxy. The proxy makes the web session cookie first party. If Render assigned a different service slug from the expected name, update `WEB_ORIGIN` and `API_URL` in the Render dashboard and redeploy.
3. From `apps/mobile`, run `npx eas-cli build --platform android --profile preview` for an APK or `npx eas-cli build --platform ios --profile ios-simulator` for an iOS Simulator archive. [`eas.json`](apps/mobile/eas.json) includes the public API URL. Test sign-in on a device or simulator after installation.
4. Supply public web/API/mobile URLs, public repo, test credentials, and the actual first-15-minute recording link in the submission. Keep services running at least 14 days.

The brief's assumptions and remaining work are tracked in [ASSUMPTIONS.md](ASSUMPTIONS.md). The staged plan is in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md).
