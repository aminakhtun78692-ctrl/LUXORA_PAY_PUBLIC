# LUXORA PAY — Security & Compliance Architecture

## 1. Authentication & Zero-OTP Policy
- **Zero OTP Anywhere:** No SMS OTP, Mobile OTP, Email OTP, Login OTP, Registration OTP, or 2FA OTP exists in code, database schema, or UI.
- **Public App (`LUXORA_PUBLIC`):** Email + Password (`scrypt`, per-user 16-byte random salt, `timingSafeEqual`) OR Google OAuth ID-token verification. Email verification and password reset use opaque 32-byte cryptographic **links** stored only as SHA-256 hashes with strict expiry (24h verify / 1h reset) and single-use marking.
- **Wallet Operator App (`LUXORA_WALLET`):** Separate username + password ONLY. Forced password change on first login.
- **Admin App (`LUXORA_ADMIN`):** Separate username + password ONLY. Forced password change on first login.
- **Audience Isolation:** Three distinct JWT signing secrets (`JWT_SECRET_PUBLIC`, `JWT_SECRET_WALLET`, `JWT_SECRET_ADMIN`) + strict `aud` / `iss` / `role` claims + server-side `auth_sessions` revocation table. Cross-app tokens always fail with HTTP 401/403.
- **Brute-Force Protection:** Per-app Express rate limiting + automatic account lockout after 5 failed attempts.

## 2. Financial Integrity (Immutable Double-Entry Ledger)
- All balances stored strictly as **integer paise (`BIGINT`)** — no floating-point math.
- Every financial event posts a balanced double-entry journal (`SUM(debit) == SUM(credit) > 0`) with a unique `idempotency_key`.
- Clients cannot directly update wallet balances. Balances are always computed server-side from `ledger_entries`.
- Database triggers in **both** PostgreSQL (`database/schema.sql`) and SQLite (`backend/src/db.js`) reject `UPDATE` and `DELETE` on `ledger_transactions`, `ledger_entries`, and `audit_logs`.
- Duplicate deposit UTR references and duplicate withdrawal payout references are blocked by `UNIQUE` database constraints and explicit checks.
- Withdrawals verify eligibility server-side and move funds into `USER_PENDING_WITHDRAWAL` hold before payout. Rejected withdrawals refund cleanly back to `USER_AVAILABLE`. Completed withdrawals require a unique bank/UPI payout reference.

## 3. Data Protection
- Sensitive user bank account numbers, UPI IDs, and business payout account numbers are encrypted at rest using **AES-256-GCM** with `FIELD_ENCRYPTION_KEY`.
- Responses mask sensitive values (`••••••••9012`, `aa••••@okaxis`). Decryption occurs strictly inside authorized Admin payout fulfillment endpoints.
- `android:allowBackup="false"` is set on all three APKs to prevent unauthorized backup extraction.
- Uniform responses on `/auth/forgot-password` prevent email enumeration.
- Confirmation dialogs (`ConfirmActionDialog`) and `confirmed: true` backend assertions guard sensitive Admin mutations.

## 4. Indian Regulatory & Production Readiness Checklist
Before switching `SANDBOX_MODE=false` and accepting real INR payments:
- [ ] Incorporate legal entity and complete RBI / Payment Aggregator (e.g., Razorpay / Cashfree / PayU) merchant onboarding.
- [ ] Replace `/sandbox-verify` with HMAC-signed payment-gateway webhook verification.
- [ ] Complete KYC/AML/PMLA legal review and IT Act / DPDP Act 2023 privacy policy.
- [ ] Verify referral reward program remains flat, capped, and free of multi-level deposit commissions or guaranteed returns.
- [ ] Configure TLS 1.3 (HTTPS), disable `usesCleartextTraffic` in release manifests, and enable ProGuard/R8 signing keystores.
- [ ] Set up automated encrypted PostgreSQL backups, SIEM alerting, and external penetration testing.
- [ ] Preserve `SUPER_ADMIN` `/reports/payable-snapshot` procedure for lawful settlement of outstanding user balances in the event of business closure.
