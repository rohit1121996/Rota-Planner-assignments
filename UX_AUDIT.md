# UX prototype and assignment audit

Reviewed the full local `rota_interactive_ux_prototype_portal_simulator.html` source (10 linked frames), the four-page assignment brief, and the running web and Expo web preview on 22 December 2026. The HTML is a visual simulator: its data lives in a JavaScript `state` object and several buttons only show a toast. A feature below is marked **working** only where the application uses the API or produces a real file.

| Prototype screen | Application result | Difference or limit |
| --- | --- | --- |
| Web 01 · Sign-in | **Working.** Lead and engineer password sign-in, session cookie, dashboard landing, sign-out. | Prototype's “Continue with SSO” skips authentication; SSO is not in the assignment or application. Team management remains lead-only. |
| Web 02 · Dashboard | **Working.** Monthly matrix/list, local/UTC/coverage display, real coverage/load/holiday/night KPIs, engineer filter, Why This Shift detail, generation and CSV/JSON download. | Prototype's three solver-objective buttons and “overwrite draft” checkbox are simulated. The API uses one documented deterministic policy; there are no draft locks. |
| Web 03 · Team & Coverage | **Working.** Region/search filters, member add/edit, country/time zone/manual-holiday fields, active status, coverage month/time zone/hours/slot size. Changes persist. Disable is blocked if a member has future shifts or a pending swap. | Prototype's editable max-consecutive, rest, weekend cap, handover overlap, and fallback toggle only update its in-memory state. Application eligibility has a fixed 11-hour rest and one local shift per day; external holiday fallback is automatic. These extra policies are not specified by the brief. |
| Web 04 · Swaps & Audit | **Working.** Real peer requests, recipient accept/decline on web and mobile, lead accept/decline override with a required reason, status filters, detail drawer, decision actor/mode/reason/time, CSV export, persistent history. A month with swap history cannot be regenerated, preserving its audit trail. | The user explicitly requested lead override. It is an intentional exception to the brief's recipient-only acceptance rule. Acceptance still rechecks holidays and rest. No separate generation-event audit table is provided. |
| Web 05 · Analytics | **Working.** Three-month actual fairness spread, coverage and night percentages, month drilldown, regional and per-engineer load. Months without a rota say so. | Prototype's trend figures are hard-coded sample values. |
| Web 06 · Settings | **Working.** Real country/year holiday cache status and lead-only refresh from external services; auth/transport diagnostics. Existing rotas do not silently change on refresh. | Prototype's refresh only changes a displayed timestamp. |
| Mobile 01 · Sign-in | **Working.** Engineer-only password sign-in; native token storage uses Expo SecureStore. | Prototype's sign-in only navigates. Native device verification is still outstanding. |
| Mobile 02 · My Shifts | **Working.** Upcoming local and UTC shifts, assignment reasons, real peer-swap preview with before/after load and coverage, request submission. | Prototype uses sample shifts and calculated-looking static preview text. |
| Mobile 03 · Team Rota | **Working.** Complete month list, selectable calendar grid with weekday alignment, day shift details, local times, All/Mine/Unfilled filters. Phone-size view inspected. | Prototype shows only 28 grid dates and has simulated My Region/Holidays/Active filters. Those three exact filters and holiday banners are not present. The assignment requires local rota viewing, which is complete. |
| Mobile 04 · Swaps | **Working.** Incoming accept/decline, outgoing pending, resolved history with decision actor/mode/reason. Acceptance rechecks eligibility and updates ownership. | Lead overrides are available in the web portal and are recorded separately from peer decisions. |

The prototype's Portal/Flow switch, clickable flow canvas, cold-start toggle, wire inspector, time-zone simulator, and reset button are presentation tools for reviewing the mock-up. They are not product requirements or application screens.

## Assignment status

The functional brief is implemented locally: one monorepo, Bun/Hono/tRPC API, Next lead portal, Expo engineer app, shared typed API, durable rota storage, external holiday sync, load and assignment reasons, peer acceptance, seven cross-region seeded engineers, and setup/assumptions documentation. See [REQUIREMENTS.md](REQUIREMENTS.md) for the item-by-item brief checklist.

The delivery requirements are **not yet complete**: hosted web/API URLs and managed database verification, a public Android APK or Expo link against that API, 14 days of availability, and the final submission. The first-15-minutes continuous recording was not started and cannot be recreated retroactively. A native Android device run has not been observed; an Android bundle export and phone-sized Expo web preview have passed.

The second Google Sites edit URL supplied by the user opened a Google sign-in screen and was not available through the connected Drive source. Its contents are therefore **not reviewed**. A published view URL or export is needed to include it in this audit.

## Verification performed

- API: five passing tests, including DST slots, holidays, load, swap preview, recipient decisions, role checks, and reasoned lead overrides.
- API member add/edit/status and role checks, holiday cache, and analytics exercised against a disposable database.
- Audit guard exercised against a disposable database: attempted regeneration preserved both the rota and accepted swap record.
- Web production build and all app type checks passed; Android JavaScript bundle exported.
- Running lead portal: team, analytics, settings, live external cache refresh, the lead override form, and engineer web sign-in checked in the browser. The agent did not submit a live swap decision. A subsequent live lead decision was visible in database and mobile history with actor and reason.
- Running engineer preview at 390 × 844: My Shifts, team list/grid, selected day (including an unfilled slot), filter, swap preview and swap history checked. The preview request was not sent during this review.

The source HTML could be read from disk but the controlled browser blocked `file://` navigation to it. The prototype inspection above is a source-level audit; the browser interactions were performed on the actual running applications.
