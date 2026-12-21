# Implementation plan

The brief requires a working web planner, a smaller engineer app, a shared typed API, durable data, and public deployment. The following order puts the hardest rule set first.

1. **Rota engine — implemented.** Build local-time coverage slots, exclude public holidays, enforce 11-hour rest and one assignment per local start date, prefer non-night candidates, then balance weighted shifts and weekends. Keep unfilled slots explicit.
2. **API and persistence — implemented.** Bun/Hono hosts tRPC; SQLite is used locally and Postgres is selected by `DATABASE_URL` for hosting. Both store users, sessions, rotas, shifts, swaps, and holiday cache. Lead mutations are role protected. The web uses an HttpOnly cookie through a same-origin proxy; mobile uses a bearer session in SecureStore.
3. **Lead web workflow — implemented.** Sign in to a dashboard, add engineers, select coverage, generate a month, inspect every assignment and the fairness table.
4. **Engineer mobile workflow — implemented in source.** Sign in, inspect own and team shifts in local time, preview a handover, request it, and accept or decline incoming requests.
5. **Verification — partly complete.** Scheduler tests, TypeScript checks, production web build, Android bundle export, live API generation, swap acceptance, browser dashboard check, phone-sized Expo preview with swap acceptance, and SQLite persistence checks pass. Native device testing and Postgres deployment checks remain.
6. **Delivery — pending.** Deploy the Render Blueprint with Postgres, connect Next.js to the hosted API, configure an Expo project/build pointed at it, and provide public URLs and a fresh test account. The required first-15-minute video was not captured at the start of this work and cannot be recreated honestly.

See [ASSUMPTIONS.md](ASSUMPTIONS.md) for the policy choices and unfinished submission items.
