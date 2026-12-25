import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';
import { generateUuid } from './crypto.js';

let dbInstance = null;

export function nowIso() {
  return new Date().toISOString();
}

export function initDatabase(customPath = null) {
  const targetPath = customPath || config.sqlitePath;
  if (targetPath !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(targetPath)), { recursive: true });
  }
  const db = new DatabaseSync(targetPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA busy_timeout = 5000;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      uid_10 TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      password_hash TEXT,
      google_sub TEXT UNIQUE,
      email_verified INTEGER NOT NULL DEFAULT 0,
      email_verified_at TEXT,
      referral_code TEXT NOT NULL UNIQUE,
      referred_by_user_id TEXT REFERENCES users(id),
      preferred_language TEXT NOT NULL DEFAULT 'en' CHECK (preferred_language IN ('en', 'hi', 'bn')),
      status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'BLOCKED', 'SUSPENDED', 'CLOSED')),
      status_reason TEXT,
      failed_login_count INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      last_login_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_users_uid_10 ON users(uid_10);
    CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);

    CREATE TABLE IF NOT EXISTS email_action_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_type TEXT NOT NULL CHECK (token_type IN ('EMAIL_VERIFY', 'PASSWORD_RESET')),
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS staff_accounts (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('WALLET_OPERATOR', 'ADMIN', 'SUPER_ADMIN')),
      password_hash TEXT NOT NULL,
      must_change_password INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      failed_login_count INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      last_login_at TEXT,
      created_by_staff_id TEXT REFERENCES staff_accounts(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY,
      subject_id TEXT NOT NULL,
      subject_type TEXT NOT NULL CHECK (subject_type IN ('PUBLIC_USER', 'STAFF')),
      role TEXT NOT NULL,
      app_audience TEXT NOT NULL CHECK (app_audience IN ('LUXORA_PUBLIC', 'LUXORA_WALLET', 'LUXORA_ADMIN')),
      token_jti_hash TEXT NOT NULL UNIQUE,
      device_label TEXT,
      ip_address TEXT,
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ledger_accounts (
      id TEXT PRIMARY KEY,
      account_code TEXT NOT NULL UNIQUE,
      owner_user_id TEXT REFERENCES users(id),
      account_type TEXT NOT NULL CHECK (account_type IN (
        'SYSTEM_DEPOSIT_CLEARING',
        'SYSTEM_WITHDRAWAL_CLEARING',
        'SYSTEM_REWARDS_EXPENSE',
        'SYSTEM_FEE_REVENUE',
        'USER_AVAILABLE',
        'USER_PENDING_WITHDRAWAL',
        'USER_REWARDS_PAYABLE'
      )),
      normal_side TEXT NOT NULL CHECK (normal_side IN ('DEBIT', 'CREDIT')),
      currency TEXT NOT NULL DEFAULT 'INR',
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_ledger_accounts_owner ON ledger_accounts(owner_user_id);

    CREATE TABLE IF NOT EXISTS ledger_transactions (
      id TEXT PRIMARY KEY,
      reference_code TEXT NOT NULL UNIQUE,
      tx_type TEXT NOT NULL CHECK (tx_type IN (
        'DEPOSIT_APPROVED',
        'WITHDRAWAL_REQUESTED',
        'WITHDRAWAL_COMPLETED',
        'WITHDRAWAL_REJECTED',
        'REFERRAL_REWARD_ELIGIBLE',
        'REFERRAL_REWARD_CLAIMED',
        'REVERSAL'
      )),
      description TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      actor_id TEXT,
      actor_role TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ledger_entries (
      id TEXT PRIMARY KEY,
      transaction_id TEXT NOT NULL REFERENCES ledger_transactions(id),
      account_id TEXT NOT NULL REFERENCES ledger_accounts(id),
      entry_side TEXT NOT NULL CHECK (entry_side IN ('DEBIT', 'CREDIT')),
      amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_ledger_entries_tx ON ledger_entries(transaction_id);
    CREATE INDEX IF NOT EXISTS idx_ledger_entries_account ON ledger_entries(account_id);

    CREATE TRIGGER IF NOT EXISTS trg_no_update_ledger_tx
    BEFORE UPDATE ON ledger_transactions
    BEGIN SELECT RAISE(ABORT, 'Immutable ledger_transactions cannot be updated'); END;

    CREATE TRIGGER IF NOT EXISTS trg_no_delete_ledger_tx
    BEFORE DELETE ON ledger_transactions
    BEGIN SELECT RAISE(ABORT, 'Immutable ledger_transactions cannot be deleted'); END;

    CREATE TRIGGER IF NOT EXISTS trg_no_update_ledger_entries
    BEFORE UPDATE ON ledger_entries
    BEGIN SELECT RAISE(ABORT, 'Immutable ledger_entries cannot be updated'); END;

    CREATE TRIGGER IF NOT EXISTS trg_no_delete_ledger_entries
    BEFORE DELETE ON ledger_entries
    BEGIN SELECT RAISE(ABORT, 'Immutable ledger_entries cannot be deleted'); END;

    CREATE TABLE IF NOT EXISTS payment_accounts (
      id TEXT PRIMARY KEY,
      purpose TEXT NOT NULL CHECK (purpose IN ('DEPOSIT', 'PAYOUT')),
      account_label TEXT NOT NULL,
      business_upi_id TEXT,
      account_holder_name TEXT NOT NULL,
      bank_name TEXT,
      account_number_enc TEXT,
      account_number_last4 TEXT,
      ifsc_code TEXT,
      upi_qr_payload TEXT,
      min_amount_paise INTEGER NOT NULL DEFAULT 10000 CHECK (min_amount_paise > 0),
      max_amount_paise INTEGER NOT NULL DEFAULT 10000000 CHECK (max_amount_paise >= min_amount_paise),
      daily_limit_paise INTEGER,
      processing_fee_paise INTEGER NOT NULL DEFAULT 0 CHECK (processing_fee_paise >= 0),
      is_active INTEGER NOT NULL DEFAULT 1,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_by_staff_id TEXT REFERENCES staff_accounts(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS payment_account_history (
      id TEXT PRIMARY KEY,
      payment_account_id TEXT NOT NULL,
      action TEXT NOT NULL,
      snapshot_json TEXT NOT NULL,
      actor_staff_id TEXT REFERENCES staff_accounts(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_withdrawal_destinations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      destination_type TEXT NOT NULL CHECK (destination_type IN ('BANK', 'UPI')),
      account_holder_name TEXT NOT NULL,
      bank_name TEXT,
      account_number_enc TEXT,
      account_number_last4 TEXT,
      ifsc_code TEXT,
      upi_id_enc TEXT,
      upi_id_masked TEXT,
      is_verified INTEGER NOT NULL DEFAULT 0,
      verified_by_staff_id TEXT REFERENCES staff_accounts(id),
      verified_at TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS deposit_requests (
      id TEXT PRIMARY KEY,
      request_code TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL REFERENCES users(id),
      payment_account_id TEXT REFERENCES payment_accounts(id),
      amount_paise INTEGER NOT NULL CHECK (amount_paise > 0),
      payment_mode TEXT NOT NULL CHECK (payment_mode IN ('SANDBOX_GATEWAY', 'UPI_INTENT', 'BANK_TRANSFER')),
      gateway_order_id TEXT UNIQUE,
      gateway_payment_id TEXT UNIQUE,
      utr_reference TEXT UNIQUE,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'AWAITING_REVIEW', 'APPROVED', 'REJECTED', 'FAILED')),
      operator_note TEXT,
      reviewed_by_staff_id TEXT REFERENCES staff_accounts(id),
      reviewed_at TEXT,
      ledger_transaction_id TEXT REFERENCES ledger_transactions(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS withdrawal_requests (
      id TEXT PRIMARY KEY,
      request_code TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL REFERENCES users(id),
      destination_id TEXT NOT NULL REFERENCES user_withdrawal_destinations(id),
      gross_amount_paise INTEGER NOT NULL CHECK (gross_amount_paise > 0),
      fee_paise INTEGER NOT NULL DEFAULT 0 CHECK (fee_paise >= 0),
      net_amount_paise INTEGER NOT NULL CHECK (net_amount_paise > 0),
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'PROCESSING', 'COMPLETED', 'REJECTED')),
      payout_reference TEXT UNIQUE,
      payout_note TEXT,
      hold_ledger_tx_id TEXT REFERENCES ledger_transactions(id),
      settle_ledger_tx_id TEXT REFERENCES ledger_transactions(id),
      reviewed_by_staff_id TEXT REFERENCES staff_accounts(id),
      completed_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS referral_records (
      id TEXT PRIMARY KEY,
      referrer_user_id TEXT NOT NULL REFERENCES users(id),
      referred_user_id TEXT NOT NULL UNIQUE REFERENCES users(id),
      reward_paise INTEGER NOT NULL DEFAULT 0 CHECK (reward_paise >= 0),
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'ELIGIBLE', 'CLAIMED', 'INELIGIBLE')),
      eligibility_reason TEXT,
      grant_ledger_tx_id TEXT REFERENCES ledger_transactions(id),
      claim_ledger_tx_id TEXT REFERENCES ledger_transactions(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      category TEXT NOT NULL CHECK (category IN ('SYSTEM', 'DEPOSIT', 'WITHDRAWAL', 'REFERRAL', 'SECURITY')),
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS support_tickets (
      id TEXT PRIMARY KEY,
      ticket_code TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL REFERENCES users(id),
      subject TEXT NOT NULL,
      message TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED')),
      admin_reply TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      setting_key TEXT PRIMARY KEY,
      setting_value TEXT NOT NULL,
      description TEXT,
      updated_by_staff TEXT REFERENCES staff_accounts(id),
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_id TEXT,
      actor_role TEXT NOT NULL,
      app_audience TEXT NOT NULL,
      action TEXT NOT NULL,
      target_type TEXT,
      target_id TEXT,
      details_json TEXT NOT NULL DEFAULT '{}',
      ip_address TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TRIGGER IF NOT EXISTS trg_no_update_audit_logs
    BEFORE UPDATE ON audit_logs
    BEGIN SELECT RAISE(ABORT, 'Immutable audit_logs cannot be updated'); END;

    CREATE TRIGGER IF NOT EXISTS trg_no_delete_audit_logs
    BEFORE DELETE ON audit_logs
    BEGIN SELECT RAISE(ABORT, 'Immutable audit_logs cannot be deleted'); END;
  `);

  const now = nowIso();
  const sysStmt = db.prepare(
    `INSERT OR IGNORE INTO ledger_accounts (id, account_code, owner_user_id, account_type, normal_side, currency, created_at)
     VALUES (?, ?, NULL, ?, ?, 'INR', ?)`,
  );
  sysStmt.run(generateUuid(), 'SYSTEM_DEPOSIT_CLEARING', 'SYSTEM_DEPOSIT_CLEARING', 'DEBIT', now);
  sysStmt.run(generateUuid(), 'SYSTEM_WITHDRAWAL_CLEARING', 'SYSTEM_WITHDRAWAL_CLEARING', 'CREDIT', now);
  sysStmt.run(generateUuid(), 'SYSTEM_REWARDS_EXPENSE', 'SYSTEM_REWARDS_EXPENSE', 'DEBIT', now);
  sysStmt.run(generateUuid(), 'SYSTEM_FEE_REVENUE', 'SYSTEM_FEE_REVENUE', 'CREDIT', now);

  const settingStmt = db.prepare(
    `INSERT OR IGNORE INTO system_settings (setting_key, setting_value, description, updated_at)
     VALUES (?, ?, ?, ?)`,
  );
  const defaults = [
    ['registration_enabled', 'true', 'Allow new public user email/Google registrations'],
    ['deposits_enabled', 'true', 'Allow deposit requests'],
    ['withdrawals_enabled', 'true', 'Allow withdrawal requests'],
    ['referrals_enabled', 'true', 'Allow referral reward campaign'],
    ['maintenance_mode', 'false', 'Put public app in maintenance mode'],
    ['payment_mode', 'SANDBOX', 'SANDBOX until live Indian regulatory & gateway approvals'],
    ['referral_reward_paise', '2500', 'Flat ₹25 reward after verified email & compliance check'],
    ['referral_monthly_cap', '10', 'Max rewarded referrals per user per calendar month'],
    ['min_deposit_paise', '10000', 'Default minimum deposit (₹100)'],
    ['max_deposit_paise', '10000000', 'Default maximum deposit (₹1,00,000)'],
    ['min_withdrawal_paise', '10000', 'Default minimum withdrawal (₹100)'],
    ['max_withdrawal_paise', '5000000', 'Default maximum withdrawal (₹50,000)'],
    ['daily_withdrawal_limit_paise', '10000000', 'Default daily withdrawal cap per user (₹1,00,000)'],
    ['withdrawal_fee_paise', '0', 'Default withdrawal processing fee in paise'],
  ];
  for (const [k, v, d] of defaults) settingStmt.run(k, v, d, now);

  dbInstance = db;
  return db;
}

export function getDb() {
  if (!dbInstance) return initDatabase();
  return dbInstance;
}

export function runInTransaction(fn) {
  const db = getDb();
  db.exec('BEGIN IMMEDIATE;');
  try {
    const result = fn(db);
    db.exec('COMMIT;');
    return result;
  } catch (err) {
    try { db.exec('ROLLBACK;'); } catch {}
    throw err;
  }
}

export function getSetting(key, fallback = null) {
  const row = getDb().prepare('SELECT setting_value FROM system_settings WHERE setting_key = ?').get(key);
  return row ? row.setting_value : fallback;
}

export function getBooleanSetting(key, fallback = false) {
  const val = getSetting(key, String(fallback));
  return val === 'true' || val === '1';
}

export function getAllSettings() {
  const rows = getDb().prepare('SELECT setting_key, setting_value, description, updated_at FROM system_settings ORDER BY setting_key').all();
  const map = {};
  for (const r of rows) map[r.setting_key] = r.setting_value;
  return { map, items: rows };
}
