# AiraPay

Multi-tenant QR attendance and daily IDR payroll system.

This monorepo holds three apps:

- `src/`: Next.js 15 REST API backend, plus minimal web pages for downloads (`/`), store join codes (`/join`), and license redemption (`/activate-license`).
- `desktop-admin/`: Tauri v2 + React desktop app for owners and managers (macOS and Windows).
- `mobile-flutter/`: Flutter app for employees (Android).

Prebuilt desktop installers (`.dmg`, `.exe`) and Android APKs are published in [aditya0w0/airapay-releases](https://github.com/aditya0w0/airapay-releases/releases).

## Repo layout

| Path | What lives here |
| :--- | :--- |
| `src/app/api/` | All REST route handlers (`auth`, `owner`, `employee`, `qr`, `geo`, `join`, `desktop`, `mobile`, `cron`) |
| `src/lib/` | Core server logic: RBAC (`rbac.ts`), licensing (`licensing.ts`), QR scan handler (`attendance-scan-handler.ts`), payroll math (`payroll.ts`), timezone handling (`timezone.ts`), audit log signing (`audit.ts`, `audit-crypto.ts`) |
| `prisma/` | PostgreSQL schema (`schema.prisma`), incremental SQL migrations (`migrations/`), immutability triggers (`migrations_pg/`), and dev seed (`seed.ts`) |
| `desktop-admin/` | Tauri v2 + Vite + React admin client (`src/` for UI, `src-tauri/` for Rust shell and updater) |
| `mobile-flutter/` | Flutter employee app (`lib/` for app code, `test/` for Dart unit tests) |
| `scripts/` | Utility scripts for audit key generation, Postgres triggers, audit verification, DB reset, and license management |
| `tests/unit/` | Vitest unit and regression test suite for backend routes and libraries |
| `docs/` | Multi-tenant, RBAC, and franchise architecture notes |

## Prerequisites

- Node.js 20+ and npm 10+
- PostgreSQL database (Supabase or local Postgres)
- Rust toolchain (only if building `desktop-admin/` with Tauri)
- Flutter SDK / Dart 3.13+ (only if building `mobile-flutter/`)

## Running locally

### 1. Backend API

```bash
npm install
cp .env.example .env
```

Fill in `.env` (run `node scripts/generate-audit-keys.js` to create the Ed25519 audit keys), then initialize the database:

```bash
npx prisma db push
npm run db:triggers
npm run seed
npm run dev
```

Also run the SQL files in `prisma/migrations/` against your Postgres database if you are upgrading an existing database instead of using `prisma db push` on a fresh one.

Default seed accounts from `prisma/seed.ts`:
- Owner: `owner@company.com` / `admin123`
- Employees: `budi@company.com`, `siti@company.com`, `ahmad@company.com` / `employee123`

### 2. Desktop Admin

```bash
cd desktop-admin
npm install
npm run dev          # Vite web preview
npm run tauri dev    # Native Tauri window (requires Rust)
```

### 3. Mobile Employee App

```bash
cd mobile-flutter
flutter pub get
flutter run
```

## Environment variables

Copy `.env.example` to `.env`. Required variables for the Next.js backend:

| Variable | Purpose |
| :--- | :--- |
| `DATABASE_URL` | Pooled Postgres connection string used at runtime (e.g. Supabase transaction pooler on port 6543) |
| `DIRECT_URL` | Direct Postgres connection string used by Prisma CLI and trigger scripts (port 5432) |
| `SESSION_SECRET` | Random 32+ byte secret for session and activation token signing |
| `AUDIT_SIGNING_PRIVATE_KEY` | Base64-encoded Ed25519 private key from `node scripts/generate-audit-keys.js` |
| `AUDIT_SIGNING_PUBLIC_KEY` | Matching base64-encoded Ed25519 public key |
| `CRON_SECRET` | Bearer secret protecting `/api/cron/audit-flush` |
| `AUTH0_DOMAIN` | Auth0 tenant domain for Desktop Admin Google sign-in |
| `AUTH0_CLIENT_ID` | Auth0 native app client ID |
| `PLATFORM_OWNER_EMAILS` | Optional comma-separated Google emails that get `PLATFORM_OWNER` access on sign-in |
| `NEXT_PUBLIC_TIMEZONE` | Default fallback timezone (`Asia/Jakarta`) |

## Useful commands

```bash
# Backend
npm run typecheck         # TypeScript check
npm test                  # Run Vitest unit tests
npm run build             # Generate Prisma client and build Next.js
npm run audit:verify      # Verify Ed25519 audit log hash chain
npm run db:triggers       # Apply Postgres append-only audit triggers
npm run license:web       # Localhost license management console (127.0.0.1 only)

# Desktop Admin
cd desktop-admin
npm run typecheck
npm test

# Mobile Flutter
cd mobile-flutter
flutter analyze
flutter test
```

## How the system works

- Owners and managers sign in through Desktop Admin using Google (Auth0). On a brand-new database with zero owners, the first Google sign-in becomes `PLATFORM_OWNER` automatically; subsequent workspaces need a license key (`AIRA-XXXX-XXXX-XXXX`) or an email listed in `PLATFORM_OWNER_EMAILS`.
- Employees sign in on Android without passwords by scanning either a single-use pairing code from Admin or the store's Join QR code, then optionally bind a FIDO2/WebAuthn passkey for device recovery.
- Attendance scans verify a 15-second single-use QR token, the shift's check-in window (`earlyCheckInMinutes` before start until shift end), single-device binding, GPS geofence (with mock-location checks), and optional office WAN IP or Wi-Fi BSSID matching.
- Payroll calculates daily wages and late/early-checkout deductions in integer IDR (no floating-point currency math). Finalizing a monthly period snapshots every employee's earnings and locks attendance edits for that month.
- Security-sensitive actions write to an append-only `AuditLog` table protected by Postgres triggers and an Ed25519-signed SHA-256 hash chain.

## Things that will save you time

- New workspaces start with office coordinates `(0, 0)` and `enforceGeofence: true`. Scans intentionally return `403 OFFICE_LOCATION_NOT_CONFIGURED` until the owner sets a real map pin in Onboarding or Office Settings.
- Employees cannot check in earlier than `startTime - earlyCheckInMinutes` (default 60 minutes) or after `endTime`. If a test scan fails with `EARLY_CHECKIN_RESTRICTED` or `SHIFT_WINDOW_CLOSED`, check the shift's hours against the current clock.
- Never hard-delete a `User` row that already appears in `AuditLog`. Postgres triggers block `UPDATE` on `AuditLog`, which causes `ON DELETE SET NULL` to fail; detach and anonymize the user instead (see `src/app/api/owner/employees/[id]/route.ts`).
- Production defaults currently point to `https://airapay-app.vercel.app` (in `desktop-admin/src/core/transport.ts`, `desktop-admin/src/state/AuthContext.tsx`, and `mobile-flutter/lib/core/config.dart`) and OTA updates point to `aditya0w0/airapay-releases` (in `desktop-admin/src-tauri/tauri.conf.json`, `mobile-flutter/lib/services/update_service.dart`, and `.github/workflows/mirror-release.yml`, which needs the `RELEASES_PAT` secret). Update those if moving hosting or GitHub ownership.

## Further reading

- Deployment guide (Bahasa Indonesia): [PANDUAN_DEPLOYMENT.md](PANDUAN_DEPLOYMENT.md)
- Multi-tenant, RBAC, and franchise architecture: [docs/ARCHITECTURE_MULTI_TENANT_FRANCHISE.md](docs/ARCHITECTURE_MULTI_TENANT_FRANCHISE.md)

## License

Licensed under the [AiraPay Source-Available License](LICENSE). Copyright (c) 2026 Aditya Galang (AiraPay). Viewing, cloning, auditing, and local non-production evaluation are permitted; commercial production use, resale, or hosted service offerings require a separate written license.
