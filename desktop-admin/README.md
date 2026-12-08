# AiraPay Admin Desktop (Rust + Tauri v2)

Commercial desktop administration client for **AiraPay Payroll & QR Attendance**, built with **Rust (Tauri v2)**, **Apple Human Interface Guidelines**, **Strict Abstraction** (Ports & Adapters), **Auth0 Google OAuth2/PKCE**, and **Bilingual EN / ID** support.

## Architecture Overview

### Rust Backend (`src-tauri/src/`)
- `ports/` — Trait boundaries (`SecretStore`, `ConfigStore`, `OAuthProvider`, `ApiTransport`).
- `adapters/` — Concrete implementations:
  - `KeychainSecretStore` (`keyring` crate) stores the Owner session token in macOS Keychain / Windows Credential Manager.
  - `FileConfigStore` stores server URL & Auth0 tenant config in the OS app config directory.
  - `Auth0GoogleProvider` runs OAuth 2.0 + PKCE (`S256`) with `connection=google-oauth2` and a local loopback listener (`http://127.0.0.1:17845/callback`).
  - `ReqwestApiTransport` proxies all `/api/owner/*`, `/api/qr/active`, and `/api/time` calls over Rustls HTTPS.
- `services/` — `AuthService` and `AdminGatewayService`.
- `commands/` — Thin `#[tauri::command]` handlers wired via `AppContainer`.

### Frontend (`src/`)
- `core/transport.ts` — `ITransport` interface with `TauriTransport` (`invoke`) and `BrowserPreviewTransport` fallback.
- `services/*.ts` — Typed domain services (`authService`, `dashboardService`, `employeeService`, `shiftPolicyService`, `attendanceService`, `payrollService`, `deviceService`, `officeConfigService`, `auditService`, `qrTerminalService`). UI views never call `invoke` or `fetch` directly.
- `i18n/` — Full English (`en.ts`) and Bahasa Indonesia (`id.ts`) dictionaries.

---

## Setup Guide

### 1. Configure Auth0 (Google Social Connection)
1. In the Auth0 Dashboard, create a **Native** application.
2. Enable the **Google** Social Connection for this application.
3. Add the following to **Allowed Callback URLs**:
   ```
   http://127.0.0.1:17845/callback
   ```
4. Copy your **Domain** (e.g. `your-tenant.us.auth0.com`) and **Client ID**.

### 2. Configure the Next.js Server (`.env`)
Set these variables in the root Next.js `.env` file:
```env
AUTH0_DOMAIN="your-tenant.us.auth0.com"
AUTH0_CLIENT_ID="your-auth0-native-app-client-id"
```
Ensure the Owner user's email in PostgreSQL matches their verified Google email and has `role = "OWNER"` and `status = "ACTIVE"`.

### 3. macOS (Intel `x86_64`) Development & Release Build

This workspace is currently pinned to **Intel macOS (`x86_64-apple-darwin`)** via `src-tauri/.cargo/config.toml` and `src-tauri/tauri.conf.json` (`targets: ["app", "dmg"]`, `minimumSystemVersion: "12.0"`).

```bash
# 1. Install Rust via rustup (if not already installed)
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
source "$HOME/.cargo/env"
rustup target add x86_64-apple-darwin

# 2. Run in live development mode on Intel Mac
cd desktop-admin
npm install
npm run dev:mac:intel
```

### 4. Build Intel macOS `.app` & `.dmg`
```bash
cd desktop-admin
npm run build:mac:intel
```

Outputs are generated at:
- `.app` bundle: `src-tauri/target/x86_64-apple-darwin/release/bundle/macos/AiraPay Admin.app`
- `.dmg` installer: `src-tauri/target/x86_64-apple-darwin/release/bundle/dmg/AiraPay Admin_1.0.0_x64.dmg`

### 5. Push Signed OTA Updates (Auto-Install)
AiraPay Admin checks `GET /api/desktop/updates/latest.json` on launch (and every 6 hours) and automatically downloads, verifies (Ed25519), and installs signed updates in the background when **Automatically install updates** is enabled in Preferences.

To publish a new version:
1. Bump `"version"` in `desktop-admin/src-tauri/tauri.conf.json` (and `desktop-admin/package.json`).
2. Run:
   ```bash
   cd desktop-admin
   npm run release:ota:mac:intel -- --notes "Bug fixes and improvements"
   ```
   This signs `AiraPay Admin.app.tar.gz` with `~/.tauri/airapay.key` and writes `public/updates/latest.json` + the `.tar.gz` archive in the Next.js `public/updates/` folder.
3. Deploy the root Next.js app (e.g. `vercel --prod`) so clients receive the new manifest.

#### Optional: Apple Developer Code Signing & Notarization
For commercial distribution outside the App Store, export these environment variables before running `npm run build:mac:intel`:
```bash
export APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (TEAMID)"
export APPLE_ID="apple-id@yourdomain.com"
export APPLE_PASSWORD="app-specific-password"
export APPLE_TEAM_ID="YOUR_TEAM_ID"
```
