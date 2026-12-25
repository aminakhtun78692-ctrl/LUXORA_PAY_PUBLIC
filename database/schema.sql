-- ============================================================================
-- LUXORA PAY — Production PostgreSQL Schema
-- Double-Entry Immutable Financial Ledger + 3-App RBAC Ecosystem
-- Currency: INR (stored strictly as integer paise: 1 INR = 100 paise)
-- ZERO OTP POLICY: No OTP tables, columns, or mobile verification requirements.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. PUBLIC USERS (LUXORA PAY Public App)
CREATE TABLE IF NOT EXISTS users (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    uid_10              CHAR(10) NOT NULL UNIQUE CHECK (uid_10 ~ '^[0-9]{10}$'),
    email               VARCHAR(255) NOT NULL UNIQUE,
    full_name           VARCHAR(120) NOT NULL,
    password_hash       TEXT,                        -- NULL if Google-only until password set
    google_sub          VARCHAR(255) UNIQUE,         -- OAuth Google subject ID
    email_verified      BOOLEAN NOT NULL DEFAULT FALSE,
    email_verified_at   TIMESTAMPTZ,
    referral_code       VARCHAR(16) NOT NULL UNIQUE,
    referred_by_user_id UUID REFERENCES users(id),
    preferred_language  VARCHAR(5) NOT NULL DEFAULT 'en' CHECK (preferred_language IN ('en', 'hi', 'bn')),
    status              VARCHAR(20) NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'BLOCKED', 'SUSPENDED', 'CLOSED')),
    status_reason       TEXT,
    failed_login_count  INT NOT NULL DEFAULT 0,
    locked_until        TIMESTAMPTZ,
    last_login_at       TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_uid_10 ON users(uid_10);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(LOWER(email));
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);
CREATE INDEX IF NOT EXISTS idx_users_referred_by ON users(referred_by_user_id);

-- 2. EMAIL ACTION TOKENS (Link-based verification & password reset — NEVER OTP)
CREATE TABLE IF NOT EXISTS email_action_tokens (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_type  VARCHAR(24) NOT NULL CHECK (token_type IN ('EMAIL_VERIFY', 'PASSWORD_RESET')),
    token_hash  CHAR(64) NOT NULL UNIQUE,            -- SHA-256 hex of opaque link token
    expires_at  TIMESTAMPTZ NOT NULL,
    used_at     TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_email_tokens_user ON email_action_tokens(user_id, token_type);

-- 3. STAFF ACCOUNTS (Separate Wallet Operator & Admin Apps — Username + Password ONLY)
CREATE TABLE IF NOT EXISTS staff_accounts (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    username             VARCHAR(64) NOT NULL UNIQUE CHECK (username ~ '^[a-zA-Z0-9_.-]{4,64}$'),
    display_name         VARCHAR(120) NOT NULL,
    role                 VARCHAR(24) NOT NULL CHECK (role IN ('WALLET_OPERATOR', 'ADMIN', 'SUPER_ADMIN')),
    password_hash        TEXT NOT NULL,
    must_change_password BOOLEAN NOT NULL DEFAULT TRUE,
    is_active            BOOLEAN NOT NULL DEFAULT TRUE,
    failed_login_count   INT NOT NULL DEFAULT 0,
    locked_until         TIMESTAMPTZ,
    last_login_at        TIMESTAMPTZ,
    created_by_staff_id  UUID REFERENCES staff_accounts(id),
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. AUTH SESSIONS (Server-side revocable refresh/access tracking per app audience)
CREATE TABLE IF NOT EXISTS auth_sessions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    subject_id      UUID NOT NULL,
    subject_type    VARCHAR(12) NOT NULL CHECK (subject_type IN ('PUBLIC_USER', 'STAFF')),
    role            VARCHAR(24) NOT NULL,
    app_audience    VARCHAR(24) NOT NULL CHECK (app_audience IN ('LUXORA_PUBLIC', 'LUXORA_WALLET', 'LUXORA_ADMIN')),
    token_jti_hash  CHAR(64) NOT NULL UNIQUE,
    device_label    VARCHAR(120),
    ip_address      VARCHAR(64),
    expires_at      TIMESTAMPTZ NOT NULL,
    revoked_at      TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_sessions_subject ON auth_sessions(subject_id, subject_type);

-- 5. IMMUTABLE DOUBLE-ENTRY LEDGER
CREATE TABLE IF NOT EXISTS ledger_accounts (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    account_code  VARCHAR(80) NOT NULL UNIQUE,
    owner_user_id UUID REFERENCES users(id),
    account_type  VARCHAR(32) NOT NULL CHECK (account_type IN (
        'SYSTEM_DEPOSIT_CLEARING',
        'SYSTEM_WITHDRAWAL_CLEARING',
        'SYSTEM_REWARDS_EXPENSE',
        'SYSTEM_FEE_REVENUE',
        'USER_AVAILABLE',
        'USER_PENDING_WITHDRAWAL',
        'USER_REWARDS_PAYABLE'
    )),
    normal_side   VARCHAR(6) NOT NULL CHECK (normal_side IN ('DEBIT', 'CREDIT')),
    currency      CHAR(3) NOT NULL DEFAULT 'INR',
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ledger_accounts_owner ON ledger_accounts(owner_user_id);

CREATE TABLE IF NOT EXISTS ledger_transactions (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reference_code  VARCHAR(40) NOT NULL UNIQUE,
    tx_type         VARCHAR(32) NOT NULL CHECK (tx_type IN (
        'DEPOSIT_APPROVED',
        'WITHDRAWAL_REQUESTED',
        'WITHDRAWAL_COMPLETED',
        'WITHDRAWAL_REJECTED',
        'REFERRAL_REWARD_ELIGIBLE',
        'REFERRAL_REWARD_CLAIMED',
        'REVERSAL'
    )),
    description     TEXT NOT NULL,
    idempotency_key VARCHAR(120) NOT NULL UNIQUE,
    actor_id        UUID,
    actor_role      VARCHAR(24) NOT NULL,
    metadata_json   JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS ledger_entries (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    transaction_id UUID NOT NULL REFERENCES ledger_transactions(id),
    account_id     UUID NOT NULL REFERENCES ledger_accounts(id),
    entry_side     VARCHAR(6) NOT NULL CHECK (entry_side IN ('DEBIT', 'CREDIT')),
    amount_paise   BIGINT NOT NULL CHECK (amount_paise > 0),
    created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_ledger_entries_tx ON ledger_entries(transaction_id);
CREATE INDEX IF NOT EXISTS idx_ledger_entries_account ON ledger_entries(account_id);

-- Immutability guards: forbid UPDATE/DELETE on ledger & audit tables
CREATE OR REPLACE FUNCTION forbid_mutation() RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'Immutable record: % on % is prohibited', TG_OP, TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_no_mutate_ledger_tx ON ledger_transactions;
CREATE TRIGGER trg_no_mutate_ledger_tx
    BEFORE UPDATE OR DELETE ON ledger_transactions
    FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

DROP TRIGGER IF EXISTS trg_no_mutate_ledger_entries ON ledger_entries;
CREATE TRIGGER trg_no_mutate_ledger_entries
    BEFORE UPDATE OR DELETE ON ledger_entries
    FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- 6. PAYMENT ACCOUNTS (Admin-configured Deposit & Payout accounts)
CREATE TABLE IF NOT EXISTS payment_accounts (
    id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    purpose                VARCHAR(16) NOT NULL CHECK (purpose IN ('DEPOSIT', 'PAYOUT')),
    account_label          VARCHAR(120) NOT NULL,
    business_upi_id        VARCHAR(120),
    account_holder_name    VARCHAR(120) NOT NULL,
    bank_name              VARCHAR(120),
    account_number_enc     TEXT,                     -- AES-256-GCM encrypted
    account_number_last4   VARCHAR(4),
    ifsc_code              VARCHAR(16),
    upi_qr_payload         TEXT,
    min_amount_paise       BIGINT NOT NULL DEFAULT 10000 CHECK (min_amount_paise > 0),
    max_amount_paise       BIGINT NOT NULL DEFAULT 10000000 CHECK (max_amount_paise >= min_amount_paise),
    daily_limit_paise      BIGINT,
    processing_fee_paise   BIGINT NOT NULL DEFAULT 0 CHECK (processing_fee_paise >= 0),
    is_active              BOOLEAN NOT NULL DEFAULT TRUE,
    is_default             BOOLEAN NOT NULL DEFAULT FALSE,
    created_by_staff_id    UUID REFERENCES staff_accounts(id),
    created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payment_account_history (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_account_id UUID NOT NULL,
    action             VARCHAR(24) NOT NULL,
    snapshot_json      JSONB NOT NULL,
    actor_staff_id     UUID REFERENCES staff_accounts(id),
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. USER WITHDRAWAL DESTINATIONS (Bank / UPI, encrypted account number)
CREATE TABLE IF NOT EXISTS user_withdrawal_destinations (
    id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id              UUID NOT NULL REFERENCES users(id),
    destination_type     VARCHAR(10) NOT NULL CHECK (destination_type IN ('BANK', 'UPI')),
    account_holder_name  VARCHAR(120) NOT NULL,
    bank_name            VARCHAR(120),
    account_number_enc   TEXT,                       -- AES-256-GCM encrypted
    account_number_last4 VARCHAR(4),
    ifsc_code            VARCHAR(16),
    upi_id_enc           TEXT,                       -- AES-256-GCM encrypted
    upi_id_masked        VARCHAR(120),
    is_verified          BOOLEAN NOT NULL DEFAULT FALSE,
    verified_by_staff_id UUID REFERENCES staff_accounts(id),
    verified_at          TIMESTAMPTZ,
    is_active            BOOLEAN NOT NULL DEFAULT TRUE,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 8. DEPOSIT REQUESTS
CREATE TABLE IF NOT EXISTS deposit_requests (
    id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    request_code           VARCHAR(32) NOT NULL UNIQUE,
    user_id                UUID NOT NULL REFERENCES users(id),
    payment_account_id     UUID REFERENCES payment_accounts(id),
    amount_paise           BIGINT NOT NULL CHECK (amount_paise > 0),
    payment_mode           VARCHAR(24) NOT NULL CHECK (payment_mode IN ('SANDBOX_GATEWAY', 'UPI_INTENT', 'BANK_TRANSFER')),
    gateway_order_id       VARCHAR(120) UNIQUE,
    gateway_payment_id     VARCHAR(120) UNIQUE,
    utr_reference          VARCHAR(80) UNIQUE,       -- Prevents duplicate transactions!
    status                 VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (status IN (
        'PENDING', 'AWAITING_REVIEW', 'APPROVED', 'REJECTED', 'FAILED'
    )),
    operator_note          TEXT,
    reviewed_by_staff_id   UUID REFERENCES staff_accounts(id),
    reviewed_at            TIMESTAMPTZ,
    ledger_transaction_id  UUID REFERENCES ledger_transactions(id),
    created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_deposits_user ON deposit_requests(user_id);
CREATE INDEX IF NOT EXISTS idx_deposits_status ON deposit_requests(status);

-- 9. WITHDRAWAL REQUESTS
CREATE TABLE IF NOT EXISTS withdrawal_requests (
    id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    request_code           VARCHAR(32) NOT NULL UNIQUE,
    user_id                UUID NOT NULL REFERENCES users(id),
    destination_id         UUID NOT NULL REFERENCES user_withdrawal_destinations(id),
    gross_amount_paise     BIGINT NOT NULL CHECK (gross_amount_paise > 0),
    fee_paise              BIGINT NOT NULL DEFAULT 0 CHECK (fee_paise >= 0),
    net_amount_paise       BIGINT NOT NULL CHECK (net_amount_paise > 0),
    status                 VARCHAR(24) NOT NULL DEFAULT 'PENDING' CHECK (status IN (
        'PENDING', 'PROCESSING', 'COMPLETED', 'REJECTED'
    )),
    payout_reference       VARCHAR(80) UNIQUE,       -- Required before marking COMPLETED
    payout_note            TEXT,
    hold_ledger_tx_id      UUID REFERENCES ledger_transactions(id),
    settle_ledger_tx_id    UUID REFERENCES ledger_transactions(id),
    reviewed_by_staff_id   UUID REFERENCES staff_accounts(id),
    completed_at           TIMESTAMPTZ,
    created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_withdrawals_user ON withdrawal_requests(user_id);
CREATE INDEX IF NOT EXISTS idx_withdrawals_status ON withdrawal_requests(status);

-- 10. REFERRAL REWARDS (Flat, transparent, non-pyramid, capped)
CREATE TABLE IF NOT EXISTS referral_records (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    referrer_user_id      UUID NOT NULL REFERENCES users(id),
    referred_user_id      UUID NOT NULL UNIQUE REFERENCES users(id),
    reward_paise          BIGINT NOT NULL DEFAULT 0 CHECK (reward_paise >= 0),
    status                VARCHAR(20) NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ELIGIBLE', 'CLAIMED', 'INELIGIBLE')),
    eligibility_reason    TEXT,
    grant_ledger_tx_id    UUID REFERENCES ledger_transactions(id),
    claim_ledger_tx_id    UUID REFERENCES ledger_transactions(id),
    created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 11. NOTIFICATIONS
CREATE TABLE IF NOT EXISTS notifications (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title       VARCHAR(160) NOT NULL,
    body        TEXT NOT NULL,
    category    VARCHAR(24) NOT NULL CHECK (category IN ('SYSTEM', 'DEPOSIT', 'WITHDRAWAL', 'REFERRAL', 'SECURITY')),
    is_read     BOOLEAN NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 12. SUPPORT TICKETS
CREATE TABLE IF NOT EXISTS support_tickets (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    ticket_code VARCHAR(24) NOT NULL UNIQUE,
    user_id     UUID NOT NULL REFERENCES users(id),
    subject     VARCHAR(160) NOT NULL,
    message     TEXT NOT NULL,
    status      VARCHAR(20) NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED')),
    admin_reply TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 13. SYSTEM SETTINGS (Master Admin Controls)
CREATE TABLE IF NOT EXISTS system_settings (
    setting_key        VARCHAR(80) PRIMARY KEY,
    setting_value      TEXT NOT NULL,
    description        TEXT,
    updated_by_staff   UUID REFERENCES staff_accounts(id),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 14. IMMUTABLE AUDIT LOGS
CREATE TABLE IF NOT EXISTS audit_logs (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_id      UUID,
    actor_role    VARCHAR(24) NOT NULL,
    app_audience  VARCHAR(24) NOT NULL,
    action        VARCHAR(80) NOT NULL,
    target_type   VARCHAR(40),
    target_id     VARCHAR(80),
    details_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
    ip_address    VARCHAR(64),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_no_mutate_audit ON audit_logs;
CREATE TRIGGER trg_no_mutate_audit
    BEFORE UPDATE OR DELETE ON audit_logs
    FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- Seed system ledger accounts (idempotent)
INSERT INTO ledger_accounts (account_code, account_type, normal_side) VALUES
    ('SYSTEM_DEPOSIT_CLEARING', 'SYSTEM_DEPOSIT_CLEARING', 'DEBIT'),
    ('SYSTEM_WITHDRAWAL_CLEARING', 'SYSTEM_WITHDRAWAL_CLEARING', 'CREDIT'),
    ('SYSTEM_REWARDS_EXPENSE', 'SYSTEM_REWARDS_EXPENSE', 'DEBIT'),
    ('SYSTEM_FEE_REVENUE', 'SYSTEM_FEE_REVENUE', 'CREDIT')
ON CONFLICT (account_code) DO NOTHING;

-- Seed default system settings (idempotent)
INSERT INTO system_settings (setting_key, setting_value, description) VALUES
    ('registration_enabled', 'true', 'Allow new public user email/Google registrations'),
    ('deposits_enabled', 'true', 'Allow deposit requests'),
    ('withdrawals_enabled', 'true', 'Allow withdrawal requests'),
    ('referrals_enabled', 'true', 'Allow referral reward campaign'),
    ('maintenance_mode', 'false', 'Put public app in maintenance mode'),
    ('payment_mode', 'SANDBOX', 'SANDBOX until live Indian regulatory & gateway approvals'),
    ('referral_reward_paise', '2500', 'Flat ₹25 reward after verified email & compliance check'),
    ('referral_monthly_cap', '10', 'Max rewarded referrals per user per calendar month'),
    ('min_deposit_paise', '10000', 'Default minimum deposit (₹100)'),
    ('max_deposit_paise', '10000000', 'Default maximum deposit (₹1,00,000)'),
    ('min_withdrawal_paise', '10000', 'Default minimum withdrawal (₹100)'),
    ('max_withdrawal_paise', '5000000', 'Default maximum withdrawal (₹50,000)'),
    ('daily_withdrawal_limit_paise', '10000000', 'Default daily withdrawal cap per user (₹1,00,000)'),
    ('withdrawal_fee_paise', '0', 'Default withdrawal processing fee in paise')
ON CONFLICT (setting_key) DO NOTHING;
