import assert from 'node:assert/strict';
import http from 'node:http';
import test, { after, before } from 'node:test';
import { createApp } from '../src/app.js';
import { generateTempPassword, generateUuid, hashPassword } from '../src/crypto.js';
import { getDb, initDatabase, nowIso } from '../src/db.js';
import { verifyLedgerIntegrity } from '../src/ledger.js';

let server;
let baseUrl;
let adminUser = 'test_superadmin';
let adminTempPw;
let walletUser = 'test_walletop';
let walletTempPw;
let adminToken;
let walletToken;
let publicTokenA;
let publicUidA;
let publicUserIdA;
let publicReferralCodeA;
let publicTokenB;
let verifyTokenB;

async function api(method, path, { token, body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, data: json };
}

before(async () => {
  initDatabase(':memory:');
  const db = getDb();
  adminTempPw = generateTempPassword();
  walletTempPw = generateTempPassword();
  const now = nowIso();
  db.prepare(
    `INSERT INTO staff_accounts (id, username, display_name, role, password_hash, must_change_password, is_active, created_at, updated_at)
     VALUES (?, ?, 'Test Super Admin', 'SUPER_ADMIN', ?, 1, 1, ?, ?)`,
  ).run(generateUuid(), adminUser, hashPassword(adminTempPw), now, now);
  db.prepare(
    `INSERT INTO staff_accounts (id, username, display_name, role, password_hash, must_change_password, is_active, created_at, updated_at)
     VALUES (?, ?, 'Test Wallet Op', 'WALLET_OPERATOR', ?, 1, 1, ?, ?)`,
  ).run(generateUuid(), walletUser, hashPassword(walletTempPw), now, now);
  db.prepare(
    `INSERT INTO payment_accounts (id, purpose, account_label, business_upi_id, account_holder_name, bank_name, account_number_last4, ifsc_code, upi_qr_payload, min_amount_paise, max_amount_paise, is_active, is_default, created_at, updated_at)
     VALUES (?, 'DEPOSIT', 'Sandbox UPI', 'luxora.test@okaxis', 'LUXORA TEST', 'Test Bank', '1234', 'TEST0001234', 'upi://pay?pa=luxora.test@okaxis', 10000, 10000000, 1, 1, ?, ?)`,
  ).run(generateUuid(), now, now);

  const app = createApp();
  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
});

test('1. Health check confirms ledger balanced and OTP disabled', async () => {
  const res = await api('GET', '/health');
  assert.equal(res.status, 200);
  assert.equal(res.data.ledgerBalanced, true);
  assert.equal(res.data.otpPolicy, 'DISABLED');
});

test('2. Staff apps enforce separate credentials & forced password change on first login', async () => {
  // Wallet operator cannot log into admin app
  const wrongApp = await api('POST', '/api/v1/admin/auth/login', {
    body: { username: walletUser, password: walletTempPw },
  });
  assert.equal(wrongApp.status, 401);

  // Admin cannot log into wallet app
  const wrongApp2 = await api('POST', '/api/v1/wallet/auth/login', {
    body: { username: adminUser, password: adminTempPw },
  });
  assert.equal(wrongApp2.status, 401);

  // Admin login succeeds with mustChangePassword=true
  const aLogin = await api('POST', '/api/v1/admin/auth/login', {
    body: { username: adminUser, password: adminTempPw },
  });
  assert.equal(aLogin.status, 200);
  assert.equal(aLogin.data.admin.mustChangePassword, true);

  // Accessing dashboard before changing temporary password is blocked!
  const blocked = await api('GET', '/api/v1/admin/dashboard', { token: aLogin.data.token });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.data.error, 'PASSWORD_CHANGE_REQUIRED');

  // Change password to strong password
  const newAdminPw = 'Luxora#Admin2026!';
  const changed = await api('POST', '/api/v1/admin/auth/change-password', {
    token: aLogin.data.token,
    body: { currentPassword: adminTempPw, newPassword: newAdminPw },
  });
  assert.equal(changed.status, 200);
  adminToken = changed.data.token;

  // Wallet login + change password
  const wLogin = await api('POST', '/api/v1/wallet/auth/login', {
    body: { username: walletUser, password: walletTempPw },
  });
  assert.equal(wLogin.status, 200);
  assert.equal(wLogin.data.operator.mustChangePassword, true);
  const wChanged = await api('POST', '/api/v1/wallet/auth/change-password', {
    token: wLogin.data.token,
    body: { currentPassword: walletTempPw, newPassword: 'Luxora#Wallet2026!' },
  });
  assert.equal(wChanged.status, 200);
  walletToken = wChanged.data.token;
});

test('3. Public registration (no OTP, no mobile), unique 10-digit UID, email verify link & referral reward', async () => {
  const regA = await api('POST', '/api/v1/public/auth/register', {
    body: { fullName: 'Aarav Sen', email: 'aarav@example.com', password: 'Password123!' },
  });
  assert.equal(regA.status, 201);
  assert.match(regA.data.user.uid10, /^[0-9]{10}$/);
  publicTokenA = regA.data.token;
  publicUidA = regA.data.user.uid10;
  publicUserIdA = regA.data.user.id;
  publicReferralCodeA = regA.data.user.referralCode;

  // Verify User A's email via link token
  const verifyA = await api('GET', `/api/v1/public/auth/verify-email?token=${encodeURIComponent(regA.data.verification.devToken)}`);
  assert.equal(verifyA.status, 200);
  assert.equal(verifyA.data.verified, true);

  // Register User B with User A's referral code
  const regB = await api('POST', '/api/v1/public/auth/register', {
    body: {
      fullName: 'Riya Das',
      email: 'riya@example.com',
      password: 'Password123!',
      referralCode: publicReferralCodeA,
      preferredLanguage: 'bn',
    },
  });
  assert.equal(regB.status, 201);
  assert.notEqual(regB.data.user.uid10, publicUidA);
  publicTokenB = regB.data.token;
  verifyTokenB = regB.data.verification.devToken;

  // Verify User B's email -> triggers flat ₹25 referral reward for A
  const verifyB = await api('GET', `/api/v1/public/auth/verify-email?token=${encodeURIComponent(verifyTokenB)}`);
  assert.equal(verifyB.status, 200);

  const refsA = await api('GET', '/api/v1/public/referrals', { token: publicTokenA });
  assert.equal(refsA.status, 200);
  assert.equal(refsA.data.totalReferralCount, 1);
  assert.equal(refsA.data.eligibleRewardsPaise, 2500);

  // Claim reward into available balance
  const claim = await api('POST', '/api/v1/public/referrals/claim', { token: publicTokenA });
  assert.equal(claim.status, 200);
  assert.equal(claim.data.claimedPaise, 2500);
  assert.equal(claim.data.wallet.availablePaise, 2500);
});

test('4. Cross-app authorization strictly blocks privilege escalation', async () => {
  assert.equal((await api('GET', '/api/v1/admin/dashboard', { token: publicTokenA })).status, 401);
  assert.equal((await api('GET', '/api/v1/wallet/dashboard', { token: publicTokenA })).status, 401);
  assert.equal((await api('GET', '/api/v1/admin/dashboard', { token: walletToken })).status, 401);
  assert.equal((await api('GET', '/api/v1/admin/staff', { token: walletToken })).status, 401);
});

test('5. Deposit workflow, duplicate UTR prevention, and admin verification', async () => {
  // User A creates sandbox gateway deposit of ₹1,000 (100000 paise)
  const dep1 = await api('POST', '/api/v1/public/deposits', {
    token: publicTokenA,
    body: { amountPaise: 100000, paymentMode: 'SANDBOX_GATEWAY' },
  });
  assert.equal(dep1.status, 201);

  const sbxVerify = await api('POST', `/api/v1/public/deposits/${dep1.data.deposit.id}/sandbox-verify`, {
    token: publicTokenA,
  });
  assert.equal(sbxVerify.status, 200);
  assert.equal(sbxVerify.data.status, 'APPROVED');
  assert.equal(sbxVerify.data.wallet.availablePaise, 102500); // ₹1000 + ₹25 reward

  // Re-verifying same deposit must fail!
  const dupVerify = await api('POST', `/api/v1/public/deposits/${dep1.data.deposit.id}/sandbox-verify`, {
    token: publicTokenA,
  });
  assert.equal(dupVerify.status, 409);

  // User A submits UPI deposit with UTR, duplicate UTR blocked
  const dep2 = await api('POST', '/api/v1/public/deposits', {
    token: publicTokenA,
    body: { amountPaise: 50000, paymentMode: 'UPI_INTENT' },
  });
  const utr1 = await api('POST', `/api/v1/public/deposits/${dep2.data.deposit.id}/submit-reference`, {
    token: publicTokenA,
    body: { utrReference: 'UTR426123456789' },
  });
  assert.equal(utr1.status, 200);

  const dep3 = await api('POST', '/api/v1/public/deposits', {
    token: publicTokenB,
    body: { amountPaise: 50000, paymentMode: 'UPI_INTENT' },
  });
  const dupUtr = await api('POST', `/api/v1/public/deposits/${dep3.data.deposit.id}/submit-reference`, {
    token: publicTokenB,
    body: { utrReference: 'UTR426123456789' },
  });
  assert.equal(dupUtr.status, 409);

  // Wallet operator adds reconciliation note (read-only financial role)
  const note = await api('POST', `/api/v1/wallet/requests/deposits/${dep2.data.deposit.id}/note`, {
    token: walletToken,
    body: { note: 'Matched UTR in sandbox settlement log' },
  });
  assert.equal(note.status, 200);

  // Admin approves dep2 -> User A now has ₹1,525 (152500 paise)
  const approve = await api('POST', `/api/v1/admin/deposits/${dep2.data.deposit.id}/approve`, {
    token: adminToken,
    body: { confirmed: true, note: 'Verified bank credit' },
  });
  assert.equal(approve.status, 200);

  const walletA = await api('GET', '/api/v1/public/wallet', { token: publicTokenA });
  assert.equal(walletA.data.summary.availablePaise, 152500);
});

test('6. Withdrawal hold, completion with payout ref, rejection refund, and overdraft protection', async () => {
  // Add masked bank destination
  const dest = await api('POST', '/api/v1/public/withdrawal-destinations', {
    token: publicTokenA,
    body: {
      destinationType: 'BANK',
      accountHolderName: 'Aarav Sen',
      bankName: 'HDFC Bank',
      accountNumber: '123456789012',
      ifscCode: 'HDFC0001234',
    },
  });
  assert.equal(dest.status, 201);
  assert.equal(dest.data.destination.maskedAccountNumber, '••••••••9012');

  // Cannot withdraw more than available
  const overdraft = await api('POST', '/api/v1/public/withdrawals', {
    token: publicTokenA,
    body: { amountPaise: 999900, destinationId: dest.data.destination.id },
  });
  assert.equal(overdraft.status, 400);
  assert.equal(overdraft.data.error, 'INSUFFICIENT_BALANCE');

  // Valid withdrawal 1: ₹500 -> available becomes ₹1,025, pending hold ₹500
  const wd1 = await api('POST', '/api/v1/public/withdrawals', {
    token: publicTokenA,
    body: { amountPaise: 50000, destinationId: dest.data.destination.id },
  });
  assert.equal(wd1.status, 201);
  assert.equal(wd1.data.wallet.availablePaise, 102500);
  assert.equal(wd1.data.wallet.pendingWithdrawalHoldPaise, 50000);

  // Admin completes withdrawal 1 with mandatory payout reference
  const done1 = await api('POST', `/api/v1/admin/withdrawals/${wd1.data.withdrawal.id}/complete`, {
    token: adminToken,
    body: { payoutReference: 'IMPS9988776655', confirmed: true },
  });
  assert.equal(done1.status, 200);

  // Withdrawal 2: ₹200 -> rejected -> refunded cleanly back to available!
  const wd2 = await api('POST', '/api/v1/public/withdrawals', {
    token: publicTokenA,
    body: { amountPaise: 20000, destinationId: dest.data.destination.id },
  });
  assert.equal(wd2.data.wallet.availablePaise, 82500);
  const rej2 = await api('POST', `/api/v1/admin/withdrawals/${wd2.data.withdrawal.id}/reject`, {
    token: adminToken,
    body: { reason: 'IFSC verification pending', confirmed: true },
  });
  assert.equal(rej2.status, 200);

  const finalWalletA = await api('GET', '/api/v1/public/wallet', { token: publicTokenA });
  assert.equal(finalWalletA.data.summary.availablePaise, 102500);
  assert.equal(finalWalletA.data.summary.pendingWithdrawalHoldPaise, 0);
});

test('7. Immutability triggers block UPDATE/DELETE on ledger and double-entry sums balance perfectly', async () => {
  const db = getDb();
  assert.throws(() => db.exec("UPDATE ledger_entries SET amount_paise = 999999"));
  assert.throws(() => db.exec("DELETE FROM ledger_transactions"));
  assert.throws(() => db.exec("DELETE FROM audit_logs"));

  const integrity = verifyLedgerIntegrity();
  assert.equal(integrity.balanced, true);
  assert.equal(integrity.unbalancedTransactions.length, 0);
  assert.equal(integrity.totalDebitsPaise, integrity.totalCreditsPaise);
});

test('8. Wallet operator UID search, CSV report, Admin master controls & user block', async () => {
  const lookup = await api('GET', `/api/v1/wallet/users/by-uid/${publicUidA}`, { token: walletToken });
  assert.equal(lookup.status, 200);
  assert.equal(lookup.data.wallet.availablePaise, 102500);

  const csv = await api('GET', '/api/v1/wallet/reports/summary?format=csv', { token: walletToken });
  assert.equal(csv.status, 200);
  assert.match(csv.data, /type,day,status,count,amount_inr/);

  // Password reset via secure link token (NO OTP)
  const forgot = await api('POST', '/api/v1/public/auth/forgot-password', {
    body: { email: 'aarav@example.com' },
  });
  assert.equal(forgot.status, 200);
  const reset = await api('POST', '/api/v1/public/auth/reset-password', {
    body: { token: forgot.data.devToken, newPassword: 'NewPassword456!' },
  });
  assert.equal(reset.status, 200);

  // Old token revoked after password reset!
  const revokedCheck = await api('GET', '/api/v1/public/me', { token: publicTokenA });
  assert.equal(revokedCheck.status, 401);

  // Admin blocks user & exports payable snapshot
  const block = await api('POST', `/api/v1/admin/users/${publicUserIdA}/status`, {
    token: adminToken,
    body: { status: 'BLOCKED', reason: 'Security review test', confirmed: true },
  });
  assert.equal(block.status, 200);

  const snap = await api('GET', '/api/v1/admin/reports/payable-snapshot', { token: adminToken });
  assert.equal(snap.status, 200);
  assert.equal(snap.data.totalOutstandingPaise, 102500);
});
