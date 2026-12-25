# LUXORA PAY — REST API Documentation

Base URL (local emulator): `http://10.0.2.2:8080`
Health Check: `GET /health`

All monetary values in API payloads use **integer paise** (`1 INR = 100 paise`) to prevent floating-point rounding errors. All routes enforce **per-application JWT audience isolation** (`LUXORA_PUBLIC`, `LUXORA_WALLET`, `LUXORA_ADMIN`).

---

## 1. Public User App (`/api/v1/public`) — Role: `PUBLIC_USER`

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `GET` | `/status` | None | App status, feature flags, payment mode, limits, OTP policy (`DISABLED_BY_DESIGN`) |
| `POST` | `/auth/register` | None | Email + password registration (NO mobile, NO OTP). Assigns unique 10-digit UID & sends verification link |
| `POST` | `/auth/login` | None | Email + password login (rate-limited, lockout after 5 failures) |
| `POST` | `/auth/google` | None | Google OAuth ID-token sign-in (requires `GOOGLE_OAUTH_CLIENT_ID`) |
| `GET` | `/auth/verify-email?token=...` | None | Verifies email using cryptographic link token & triggers referral eligibility |
| `POST` | `/auth/resend-verification` | Public JWT | Re-issues email verification link |
| `POST` | `/auth/forgot-password` | None | Sends secure password reset link (uniform response prevents enumeration) |
| `POST` | `/auth/reset-password` | None | Resets password via link token & revokes all prior sessions |
| `POST` | `/auth/logout` | Public JWT | Revokes current session |
| `GET` | `/me` | Public JWT | Profile + wallet summary |
| `PATCH` | `/me/preferences` | Public JWT | Update fullName / `preferredLanguage` (`en`, `hi`, `bn`) |
| `GET` | `/wallet` | Public JWT | Ledger-calculated INR summary + immutable entry history |
| `GET` | `/payment-instructions` | Public JWT | Active admin-configured deposit accounts & UPI QR payloads |
| `GET` | `/deposits` | Public JWT | User deposit request history |
| `POST` | `/deposits` | Public JWT | Create deposit request (`SANDBOX_GATEWAY`, `UPI_INTENT`, `BANK_TRANSFER`) |
| `POST` | `/deposits/:id/submit-reference` | Public JWT | Submit unique UTR (duplicate UTR blocked with HTTP 409) |
| `POST` | `/deposits/:id/sandbox-verify` | Public JWT | Sandbox-only simulated gateway confirmation (disabled in production) |
| `GET` | `/withdrawal-destinations` | Public JWT | List masked bank/UPI destinations |
| `POST` | `/withdrawal-destinations` | Public JWT | Add encrypted bank account or UPI ID |
| `GET` | `/withdrawals` | Public JWT | User withdrawal history & payout references |
| `POST` | `/withdrawals` | Public JWT | Request withdrawal (checks balance, daily cap, creates ledger hold) |
| `GET` | `/referrals` | Public JWT | Referral code, link, count, eligible rewards, compliance notice, history |
| `POST` | `/referrals/claim` | Public JWT | Moves eligible flat rewards into available INR balance |
| `GET` | `/notifications` | Public JWT | User notifications |
| `POST` | `/notifications/:id/read` | Public JWT | Mark notification read |
| `GET` | `/support` | Public JWT | User support tickets |
| `POST` | `/support` | Public JWT | Create support ticket |

---

## 2. Wallet Operator App (`/api/v1/wallet`) — Role: `WALLET_OPERATOR`

> **NO arbitrary balance modification endpoints exist.**

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `POST` | `/auth/login` | None | Username + password ONLY (no email/Google/registration/OTP) |
| `POST` | `/auth/change-password` | Wallet JWT | Required on first login; enforces strong password policy |
| `POST` | `/auth/logout` | Wallet JWT | Revokes session |
| `GET` | `/dashboard` | Wallet JWT | Total managed balances, deposits, withdrawals, daily/monthly stats, ledger integrity |
| `GET` | `/users/by-uid/:uid10` | Wallet JWT | Lookup user profile, wallet, deposits, withdrawals, referrals, ledger |
| `GET` | `/requests/deposits` | Wallet JWT | Review deposit queue |
| `POST` | `/requests/deposits/:id/note` | Wallet JWT | Append timestamped reconciliation note (audited) |
| `GET` | `/requests/withdrawals` | Wallet JWT | Review withdrawal queue |
| `GET` | `/reports/summary?format=json\|csv` | Wallet JWT | Daily deposit/withdrawal reconciliation report |

---

## 3. Admin App (`/api/v1/admin`) — Roles: `ADMIN`, `SUPER_ADMIN`

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| `POST` | `/auth/login` | None | Admin username + password ONLY (rate-limited, separate credentials) |
| `POST` | `/auth/change-password` | Admin JWT | Required on first login; enforces strong password policy |
| `POST` | `/auth/logout` | Admin JWT | Revokes session |
| `GET` | `/dashboard` | Admin JWT | Full KPIs, outstanding payable balances, referrals, daily/monthly stats |
| `GET` | `/users?q=...` | Admin JWT | List & search users by UID, email, or name |
| `GET` | `/users/:id` | Admin JWT | Detailed user account, ledger, deposits, withdrawals, audit activity |
| `POST` | `/users/:id/status` | Admin JWT | Block / Unblock / Suspend (`confirmed: true` required) |
| `GET` | `/deposits` | Admin JWT | Full deposit queue |
| `POST` | `/deposits/:id/approve` | Admin JWT | Verifies & credits via double-entry ledger (`confirmed: true`) |
| `POST` | `/deposits/:id/reject` | Admin JWT | Rejects without crediting (`confirmed: true`) |
| `GET` | `/withdrawals` | Admin JWT | Full withdrawal queue with decrypted payout destination for payout execution |
| `POST` | `/withdrawal-destinations/:id/verify` | Admin JWT | Marks user bank/UPI destination verified |
| `POST` | `/withdrawals/:id/complete` | Admin JWT | Marks PAID **only** with mandatory unique `payoutReference` (`confirmed: true`) |
| `POST` | `/withdrawals/:id/reject` | Admin JWT | Rejects & refunds ledger hold back to user available balance |
| `GET/POST/PATCH/DELETE` | `/payment-accounts` | Admin JWT | Full Deposit/Payout account management + history |
| `GET/PATCH` | `/settings` | Admin JWT | Master controls (registration, deposits, withdrawals, referrals, maintenance mode, limits, fees) |
| `GET/POST` | `/staff` | `SUPER_ADMIN` | View & provision `WALLET_OPERATOR` / `ADMIN` accounts with one-time temp password |
| `GET` | `/audit-logs` | Admin JWT | Immutable audit log feed |
| `GET/PATCH` | `/support` | Admin JWT | Manage support tickets |
| `GET` | `/reports/payable-snapshot` | `SUPER_ADMIN` | Lawful business-closure outstanding payable balance export |
