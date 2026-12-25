import { generateTempPassword, generateUuid, hashPassword } from '../crypto.js';
import { getDb, initDatabase, nowIso } from '../db.js';

/**
 * First-time installation script.
 * Creates separate SUPER_ADMIN and WALLET_OPERATOR accounts with unique random
 * temporary passwords printed ONCE to stdout. Passwords are NEVER hardcoded or
 * stored in plaintext. Both accounts are forced to change password on first login.
 */
initDatabase();
const db = getDb();

function ensureStaffAccount(username, displayName, role) {
  const existing = db.prepare('SELECT id, username, role FROM staff_accounts WHERE username = ?').get(username);
  if (existing) {
    console.log(`[SKIP] ${role} account '${username}' already exists.`);
    return null;
  }
  const tempPassword = generateTempPassword();
  const now = nowIso();
  db.prepare(
    `INSERT INTO staff_accounts
       (id, username, display_name, role, password_hash, must_change_password, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?)`,
  ).run(generateUuid(), username, displayName, role, hashPassword(tempPassword), now, now);
  return { username, role, tempPassword };
}

const adminResult = ensureStaffAccount(
  process.env.INIT_ADMIN_USERNAME || 'luxora_superadmin',
  'LUXORA Super Administrator',
  'SUPER_ADMIN',
);

const walletResult = ensureStaffAccount(
  process.env.INIT_WALLET_USERNAME || 'luxora_walletop',
  'LUXORA Wallet Operator',
  'WALLET_OPERATOR',
);

// Seed a sandbox deposit payment account only if none exists yet
const acctCount = db.prepare('SELECT COUNT(*) AS cnt FROM payment_accounts').get();
if (Number(acctCount.cnt) === 0) {
  const now = nowIso();
  db.prepare(
    `INSERT INTO payment_accounts
       (id, purpose, account_label, business_upi_id, account_holder_name, bank_name, account_number_last4,
        ifsc_code, upi_qr_payload, min_amount_paise, max_amount_paise, is_active, is_default, created_at, updated_at)
     VALUES (?, 'DEPOSIT', 'LUXORA Sandbox UPI', 'luxorapay.sandbox@okaxis', 'LUXORA PAY TECHNOLOGIES (SANDBOX)',
             'Sandbox Settlement Bank', '0000', 'SBOX0000001',
             'upi://pay?pa=luxorapay.sandbox@okaxis&pn=LUXORA%20PAY%20SANDBOX&cu=INR',
             10000, 10000000, 1, 1, ?, ?)`,
  ).run(generateUuid(), now, now);
  console.log('[OK] Seeded default SANDBOX deposit account.');
}

console.log('\n============================================================');
console.log('LUXORA PAY INITIAL CREDENTIALS (DISPLAYED ONCE — SAVE NOW)');
console.log('Both accounts MUST change password at first login.');
console.log('============================================================');
if (adminResult) {
  console.log(`ADMIN APP  | Role: ${adminResult.role}`);
  console.log(`  Username : ${adminResult.username}`);
  console.log(`  Temp Pass: ${adminResult.tempPassword}`);
}
if (walletResult) {
  console.log(`WALLET APP | Role: ${walletResult.role}`);
  console.log(`  Username : ${walletResult.username}`);
  console.log(`  Temp Pass: ${walletResult.tempPassword}`);
}
console.log('============================================================\n');
