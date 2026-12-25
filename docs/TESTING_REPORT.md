# LUXORA PAY — Testing & Build Verification Report

**Date:** 2026-12-25
**Environment:** Sandbox Mode (`SANDBOX_MODE=true`), Node.js v22.23.5, OpenJDK 21, Gradle 8.8, AGP 8.5.2, Kotlin 2.0.0, Android SDK 35.

## 1. Automated Backend & Security Tests (`npm test`)

Result: **8 / 8 PASSED** (duration: `1255.6 ms`, exit code `0`).

| # | Test Suite Case | Verified Outcome |
|---|----------------|-----------------|
| 1 | Health check | `ledgerBalanced: true`, `otpPolicy: "DISABLED"` |
| 2 | Separate staff credentials & forced password rotation | Wallet operator rejected on Admin login (401); Admin rejected on Wallet login (401); accessing dashboard before password change blocked (403 `PASSWORD_CHANGE_REQUIRED`); strong password rotation issues fresh token |
| 3 | Public registration, UID, verify link & referral reward | No OTP or mobile required; unique 10-digit UID generated; email verification via link token; flat ₹25 referral reward unlocked & claimed into available balance |
| 4 | Cross-app privilege escalation | Public token blocked on Wallet/Admin (401); Wallet token blocked on Admin & `/staff` (401) |
| 5 | Deposit workflow & duplicate UTR guard | Sandbox gateway deposit verified & credited; re-verify blocked (409); duplicate UTR blocked across users (409); Wallet operator reconciliation note recorded; Admin approval credited ledger cleanly |
| 6 | Withdrawal hold, payout ref & overdraft protection | Bank destination masked (`••••••••9012`); overdraft blocked (400 `INSUFFICIENT_BALANCE`); valid withdrawal places immutable hold; Admin completion requires payout ref (`IMPS9988776655`); rejection refunds hold back to available balance |
| 7 | Immutability triggers & ledger balance | SQLite triggers abort `UPDATE ledger_entries`, `DELETE FROM ledger_transactions`, `DELETE FROM audit_logs`; `totalDebitsPaise == totalCreditsPaise` with 0 unbalanced transactions |
| 8 | UID lookup, CSV report, link password reset & block | Wallet UID lookup returns ₹1,025.00; CSV report generated; password reset link revokes prior sessions (401); Admin block succeeds; `payable-snapshot` exports exact ₹1,025.00 liability |

## 2. First-Time Credential Setup (`node src/scripts/setup.js`)
- Executed cleanly: generated distinct random temporary passwords for `luxora_superadmin` (`SUPER_ADMIN`) and `luxora_walletop` (`WALLET_OPERATOR`) with `must_change_password = 1` and seeded default SANDBOX deposit UPI account.

## 3. Android Multi-Module APK Build Verification

Command: `gradle :app-public:assembleRelease :app-wallet:assembleRelease :app-admin:assembleRelease --no-daemon`
Result: **BUILD SUCCESSFUL in 4m 30s** (`179 actionable tasks: 166 executed, 13 from cache`, `lintVitalRelease` passed on all 3 apps & `:core-shared`).

| Deliverable APK | Application ID | Label | Size | SHA-256 |
|-----------------|---------------|-------|------|---------|
| `releases/LUXORA_PAY_PUBLIC.apk` | `com.luxorapay.publicapp` | `LUXORA PAY` | 12 MB | `f881a65f8d3698e872c82f3c8da79820e98631516fe3acee27e4e8efe1610de8` |
| `releases/LUXORA_PAY_WALLET.apk` | `com.luxorapay.wallet` | `LUXORA PAY WALLET` | 12 MB | `9e90fc22f48aeb2659c9a500ec2ed52b4b13c759e5bdb9bc33f99efa0b70c7d2` |
| `releases/LUXORA_PAY_ADMIN.apk` | `com.luxorapay.admin` | `LUXORA PAY ADMIN` | 12 MB | `c9b64680a03c7faccafdec3e23c46916efb688f6acd1ebe0857f4b32e396648d` |

## 4. Zero-OTP Code Audit
- Audited `backend/src`, `database/`, and all three Android app `src/` trees with `rg -in "\botp\b"`.
- Result: **Zero OTP implementation found**; all matches are policy statements/comments confirming OTP is disabled by design.

## 5. Known Notes & Pre-Production Requirements
- **Compiler Warnings (non-blocking):** Material Icons deprecation notices advising `Icons.AutoMirrored.Rounded.*` for `FactCheck`, `Login`, `ArrowBack`, `Logout`, and `ReceiptLong`.
- **Signing:** Release APKs are currently signed with the local debug keystore for sandbox testing. Production distribution requires private upload keystores and disabling `usesCleartextTraffic` (HTTPS only).
- **Not Yet Tested on Live Devices/Emulator:** End-to-end UI rendering on a live Android emulator/device and live Google OAuth/payment-gateway/SMTP integrations were not executed in this sandbox environment.
- **Regulatory Status:** Remains in **SANDBOX MODE** until Indian regulatory, KYC/AML, payment-aggregator, and security audit approvals are completed.
