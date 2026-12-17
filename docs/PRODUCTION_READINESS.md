# IA-DS production deployment gates

Before production deployment:

1. Confirm the Cloudflare D1 database name and database ID match the intended production database.
2. Confirm the Worker has the D1 binding `DB`, R2 binding `EVIDENCE_BUCKET`, and secrets `JWT_SECRET` (minimum 32 characters), `BOOTSTRAP_ADMIN_EMAIL`, and `BOOTSTRAP_ADMIN_PASSWORD` for initial administrator provisioning.
3. Configure Worker variable `ALLOWED_ORIGINS` as a comma-separated list of exact frontend origins if using a custom domain (for example `https://audit.company.co.id`). The production Pages origin and local development origins are built in; preview/custom domains must be explicitly listed.
4. Confirm the Pages project name and frontend `VITE_API_URL`.
5. Run backend typecheck, frontend production build, and ordered SQL migration validation.
6. Apply D1 migrations only after confirming the target database and taking a backup/export.
7. Deploy the Worker, verify `/health` and authenticated API flows, then deploy Pages.
8. Verify login, role restrictions, finding create/edit/archive, PIC access boundaries, evidence upload/download, comments, monthly cutoff snapshots, and dashboard calculations.

Never paste Cloudflare API tokens or application secrets into chat or commit them to the repository.


## Security & workflow gates (updated)
- Public self-registration creates a `PIC` account with `is_active=0` only after an active Admin exists. Until then, registration is rejected so a pending PIC cannot block first Admin setup. Bootstrap Admin login runs whenever no active Admin exists, including when pending registrations are already stored.
- Login failures are counted per email and IP. An inactive account with the correct password is not counted as a failed login. Registration is limited to 10 attempts per IP per 15-minute window.
- JWTs expire after 8 hours (`HS256`) and include `sv` (session version). Password changes increment `users.session_version` and reject older tokens. Apply migration `0006_session_version.sql` before deploying this build; existing sessions must log in again.
- Evidence upload validates size (documents/images 10MB, video/audio 100MB), MIME allowlist, extension match, and file signature (magic bytes). File names are sanitized and downloads are access-controlled.
- Monthly cut-off cron runs `0 17 * * *` UTC (= 00:00 WIB). The handler snapshots the previous Jakarta month on day 01, retries unfinished snapshots once per invocation, and keeps completed snapshots immutable.
- PIC status `Jalan` is recorded as `PIC_PROGRESS` and does not notify auditors. Only `Selesai` notifies Admin and Auditor that verification is waiting. PIC status changes do not clear the auditor verification note.

## Verification commands
- `cd backend && npm run typecheck`
- `cd backend && npm run test`
- `cd frontend && npm run build`
- SQL migration validation: apply `backend/migrations/*.sql` in order on a clean SQLite DB with `PRAGMA foreign_keys=ON` and run `PRAGMA foreign_key_check`.

## Current operational notes (2026-12-17)
- Migrations are applied through `0013_user_presence.sql` (saved views `0012`, presence heartbeat `0013`).
- Password reset is Admin-issued only: Super Admin creates a one-time reset link in Admin Settings. There is no email delivery and no public forgot-password endpoint.
- Notifications are in-app only (bell + Notification Center). PIC presence is heartbeat-based (30s, online window 90s).
- `main` is maintained as a single consolidated commit. The pre-squash history is preserved on branch `backup/pre-squash-20261217`.
- Deploy order: export D1 backup -> apply migrations -> deploy Worker -> build frontend -> deploy Pages -> smoke `/health` plus authenticated flows (see README.md).
- GitHub Actions may be unavailable while the account billing lock persists; in that case run the same gates locally (`backend`: typecheck+test+dry-run; `frontend`: unused typecheck+build; `scripts/qa-mockup.py` against local wrangler) and deploy manually with a scoped Cloudflare token.
