# LUXORA PAY — Complete Three-Application Android Ecosystem

A full-stack, security-first financial rewards platform consisting of **three completely separate Android applications** connected to **one unified backend** with an **immutable double-entry INR ledger**.

> **Zero OTP Policy:** All OTP mechanisms (SMS, mobile, email, login, registration, 2FA) are **completely absent** by design. Public users authenticate with Email + Password (or Google OAuth) and use cryptographic verification/reset **links**. Staff apps authenticate strictly with **separate Username + Password** accounts.
>
> **Regulatory Notice:** This project runs in **SANDBOX MODE** until all applicable Indian legal, RBI/payment-aggregator, KYC, and security approvals have been obtained. Do not accept live public funds in sandbox mode.

## Repository Layout

```
luxora-pay/
├── android/                     # Multi-module Kotlin + Jetpack Compose project
│   ├── core-shared/             # Water Glass UI theme, Poppins/Inter fonts, RGB cards, EN/HI/BN i18n, REST client, QR generator
│   ├── app-public/              # LUXORA PAY (com.luxorapay.publicapp) -> LUXORA_PAY_PUBLIC.apk
│   ├── app-wallet/              # LUXORA PAY WALLET (com.luxorapay.wallet) -> LUXORA_PAY_WALLET.apk
│   └── app-admin/               # LUXORA PAY ADMIN (com.luxorapay.admin) -> LUXORA_PAY_ADMIN.apk
├── backend/                     # Node.js 22 + Express REST API + double-entry ledger
│   ├── src/
│   │   ├── config.js            # Separate JWT secrets per app audience
│   │   ├── crypto.js            # scrypt hashing, AES-256-GCM encryption, UID/token generators
│   │   ├── db.js                # SQLite local runtime mirroring PostgreSQL schema + triggers
│   │   ├── ledger.js            # Strict balanced immutable double-entry INR ledger engine
│   │   ├── middleware.js        # Per-app JWT auth, session revocation, audit logs
│   │   ├── services/referrals.js# Flat, capped, non-pyramid referral reward evaluator
│   │   ├── routes/public.js     # Public App API
│   │   ├── routes/wallet.js     # Wallet Operator API
│   │   ├── routes/admin.js      # Admin Control API
│   │   └── scripts/setup.js     # First-time installation credential generator
│   └── tests/backend.test.js    # Automated integration, RBAC & ledger integrity tests
├── database/
│   └── schema.sql               # Production PostgreSQL schema with immutability triggers
├── docs/
│   ├── API.md                   # Complete REST API reference
│   ├── SETUP.md                 # Setup, initial credentials, and APK build guide
│   ├── SECURITY.md              # Security architecture & Indian compliance checklist
│   └── TESTING_REPORT.md        # Automated test & APK build verification report
└── releases/
    ├── LUXORA_PAY_PUBLIC.apk
    ├── LUXORA_PAY_WALLET.apk
    └── LUXORA_PAY_ADMIN.apk
```

## Quick Start

```bash
# 1. Backend
cd luxora-pay/backend
npm install
npm test
node src/scripts/setup.js   # Prints initial SUPER_ADMIN & WALLET_OPERATOR passwords ONCE
npm start

# 2. Android APKs
cd luxora-pay/android
gradle :app-public:assembleRelease :app-wallet:assembleRelease :app-admin:assembleRelease
```
