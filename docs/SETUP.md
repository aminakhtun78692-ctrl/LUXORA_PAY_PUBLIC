# LUXORA PAY — Setup & Build Instructions

## 1. Backend Setup

### Prerequisites
- Node.js 22+
- PostgreSQL 15+ (for production) — or built-in SQLite (`node:sqlite`) for local zero-config testing.

### Installation
```bash
cd luxora-pay/backend
cp .env.example .env
# Populate JWT_SECRET_PUBLIC, JWT_SECRET_WALLET, JWT_SECRET_ADMIN, and 64-hex FIELD_ENCRYPTION_KEY in .env
npm install
```

### Production PostgreSQL Schema
```bash
psql "$DATABASE_URL" -f ../database/schema.sql
```

### First-Time Staff Account Provisioning
```bash
node src/scripts/setup.js
```
This script creates **two completely separate accounts** with cryptographically random temporary passwords printed **once** to stdout:
- `luxora_superadmin` (`SUPER_ADMIN`) — for `LUXORA PAY ADMIN`
- `luxora_walletop` (`WALLET_OPERATOR`) — for `LUXORA PAY WALLET`

Both accounts **must change their password at first login**. Passwords are never hardcoded or saved in plaintext.

### Running & Testing Backend
```bash
npm test      # Executes 8 end-to-end integration, RBAC & ledger tests
npm start     # Starts server on PORT (default 8080)
```

---

## 2. Google OAuth & Email Links (Production)
1. Create an OAuth 2.0 Client ID in Google Cloud Console and set `GOOGLE_OAUTH_CLIENT_ID` in `.env`.
2. Configure your transactional email provider (AWS SES / Postmark / SendGrid / SMTP) to send `PUBLIC_WEB_BASE_URL/verify-email?token=...` and `/reset-password?token=...`.
3. Never enable OTP verification — LUXORA PAY uses link-based email verification and password reset exclusively.

---

## 3. Building the Three Separate Android APKs

Open `/home/antigravity/luxora-pay/android` in Android Studio Ladybug+ (JDK 17/21, Android SDK 35), or run via CLI:

```bash
cd luxora-pay/android
gradle :app-public:assembleRelease :app-wallet:assembleRelease :app-admin:assembleRelease
```

Outputs:
- `app-public/build/outputs/apk/release/app-public-release.apk` → `releases/LUXORA_PAY_PUBLIC.apk`
- `app-wallet/build/outputs/apk/release/app-wallet-release.apk` → `releases/LUXORA_PAY_WALLET.apk`
- `app-admin/build/outputs/apk/release/app-admin-release.apk` → `releases/LUXORA_PAY_ADMIN.apk`

For Google Play / production release signing, configure your own secure upload keystore in each app module's `signingConfigs` block (never commit `.jks` files or keystore passwords).

### Connecting Android Apps to Backend
- **Android Emulator:** Default URL is preconfigured to `http://10.0.2.2:8080`.
- **Physical Device:** Tap **Backend Server URL** on the login screen (or Settings tab) and enter your HTTPS backend URL (e.g., `https://api.luxorapay.in`).
