# Requirement audit

Checked against all four pages of the assignment brief. “Verified” means exercised in this workspace, not a claim that the public deployment is live.

| Brief requirement | Status | Evidence / remaining work |
| --- | --- | --- |
| One monorepo | Verified | npm workspaces for API, web, mobile, shared types; one lockfile. |
| Bun + Hono API with tRPC | Verified | API starts under Bun; live tRPC requests for auth, generation, and swaps passed. |
| Next.js web app | Verified | Production build and browser sign-in/dashboard check passed. |
| React Native mobile app | Partly verified | Expo Android bundle exported; phone-sized Expo web preview tested. No native device runtime was available locally. |
| Shared API and types | Verified | Both clients import the same `AppRouter` type and use tRPC. |
| Rota logic in API | Verified | Slot generation, eligibility, scoring, and swap preview are server code. |
| Secure sign-in on web and mobile | Verified locally | Argon2id password hashes, hashed opaque sessions, HttpOnly web cookie, mobile SecureStore, role checks, and origin checks. A public HTTPS smoke check remains. |
| Dashboard first after web sign-in | Verified | Browser sign-in landed on the planning dashboard. |
| Add and maintain team members and location | Verified | Lead-only web form adds/edits name, email, country, time zone, and manual holidays. Active status is persisted; disabling a member with future work or pending swaps is blocked. |
| Choose month and coverage | Verified | Web form accepts month, coverage time zone, daily hours, and slot length. |
| Generate rota using external holidays | Verified locally | Live 2027 generation fetched/cached Nager.Date and OpenWorkdays data; fresh seed produced 62 slots with none unfilled. |
| Show rota in viewer and member local time | Verified | Web table shows both; mobile renders shifts and team rota in engineer time zone. |
| Show per-person load and assignment reasons | Verified | Web fairness table and each shift's score/reason render. |
| Preview swap effect on fairness and coverage | Verified | Mobile preview showed before/after weighted load and open slots. |
| Swap only after recipient accepts | Intentional exception | Recipient acceptance works on web/mobile and is tested. The user additionally requested a lead override with a required audit reason; this can accept or decline on the recipient's behalf and is a deviation from the brief. |
| Persistence across API restart | Verified for SQLite | Rota and accepted handover survived a Bun process restart. Postgres deployment verification remains. |
| README for all three apps | Verified | `README.md` contains clone, install, environment, run, and build steps. |
| Secrets out of repository | Verified | `.env` files and SQLite data ignored; only examples tracked. |
| Seed at least five across India/Gulf/Europe/US | Verified | Fresh seed has seven engineers in IN, AE, DE, IT, and US. |
| Public GitHub repository | Verified | Normal commit history published to `master` at https://github.com/rohit1121996/Rota-Planner-assignments. |
| Hosted web and API URLs, usable end to end | Pending | Render Blueprint is prepared; deployment and HTTPS checks remain. |
| Public mobile APK or Expo link to hosted API | Pending | `eas.json` is prepared; Expo project/account and hosted API URL needed. |
| Keep services running for 14 days | Pending | Starts after public deployment. Free Render Postgres expires after 30 days. |
| ASSUMPTIONS.md and “Not done” | Verified | Root file includes policy decisions, limitations, and missing deliverables. |
| First 15 minutes continuous full-screen recording | Cannot satisfy retroactively | User confirmed no recording was started before the work. Do not create a substitute claiming it is the first 15 minutes. |
| Submission email with links and credentials | Pending | Assemble after public deploy/mobile build; user supplies the original email thread. |
| Normal commit history | Verified | Six commits are present in the public repository before the current UX corrections. |

The 10-screen prototype comparison, including controls that are only simulated in its HTML, is in [UX_AUDIT.md](UX_AUDIT.md).

## Current limitations

- Holidays are national unless a lead enters regional dates manually. The API fails closed if both external sources lack a calendar.
- The assignment does not specify an optimizer. The deterministic greedy scheduler may leave coverage open when the hard rules make a slot impossible or when a global rearrangement could help.
- Seed accounts share one review password; separately provisioned engineers can have distinct passwords. Add an invite/reset flow for non-demo users.
