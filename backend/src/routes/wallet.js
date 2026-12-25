import express from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { hashPassword, isStrongPassword, verifyPassword } from '../crypto.js';
import { getDb, nowIso } from '../db.js';
import { getUserLedgerHistory, getUserWalletSummary, verifyLedgerIntegrity } from '../ledger.js';
import {
  issueSessionToken,
  parseOrRespond,
  requireWalletAuth,
  requireWalletAuthAllowPwChange,
  revokeAllSubjectSessions,
  revokeSessionByToken,
  writeAuditLog,
} from '../middleware.js';

const router = express.Router();

const staffLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'RATE_LIMITED', message: 'Too many login attempts. Please wait before retrying.' },
});

// Username + Password ONLY (NO email, NO Google, NO mobile, NO registration, NO OTP)
router.post('/auth/login', staffLimiter, (req, res) => {
  const data = parseOrRespond(
    z.object({ username: z.string().trim().min(4).max(64), password: z.string().min(1).max(128) }),
    req.body,
    res,
  );
  if (!data) return;

  const db = getDb();
  const staff = db.prepare('SELECT * FROM staff_accounts WHERE username = ?').get(data.username);
  if (!staff || staff.role !== 'WALLET_OPERATOR' || !staff.is_active) {
    return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid wallet operator credentials.' });
  }
  if (staff.locked_until && new Date(staff.locked_until).getTime() > Date.now()) {
    return res.status(423).json({ error: 'ACCOUNT_LOCKED', message: 'Operator account temporarily locked.' });
  }
  if (!verifyPassword(data.password, staff.password_hash)) {
    const fails = Number(staff.failed_login_count || 0) + 1;
    const lockUntil = fails >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
    db.prepare('UPDATE staff_accounts SET failed_login_count = ?, locked_until = ?, updated_at = ? WHERE id = ?').run(
      fails,
      lockUntil,
      nowIso(),
      staff.id,
    );
    return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid wallet operator credentials.' });
  }

  db.prepare('UPDATE staff_accounts SET failed_login_count = 0, locked_until = NULL, last_login_at = ?, updated_at = ? WHERE id = ?').run(
    nowIso(),
    nowIso(),
    staff.id,
  );
  const session = issueSessionToken({
    subjectId: staff.id,
    subjectType: 'STAFF',
    role: staff.role,
    appAudience: 'LUXORA_WALLET',
    deviceLabel: req.headers['user-agent']?.slice(0, 100),
    ipAddress: req.ip,
  });
  writeAuditLog({
    actorId: staff.id,
    actorRole: staff.role,
    appAudience: 'LUXORA_WALLET',
    action: 'WALLET_OPERATOR_LOGIN',
    targetType: 'STAFF',
    targetId: staff.id,
    ipAddress: req.ip,
  });

  res.json({
    token: session.token,
    expiresAt: session.expiresAt,
    operator: {
      id: staff.id,
      username: staff.username,
      displayName: staff.display_name,
      role: staff.role,
      mustChangePassword: Boolean(staff.must_change_password),
    },
  });
});

router.post('/auth/change-password', requireWalletAuthAllowPwChange, (req, res) => {
  const data = parseOrRespond(
    z.object({ currentPassword: z.string().min(1), newPassword: z.string().min(10).max(128) }),
    req.body,
    res,
  );
  if (!data) return;
  if (!verifyPassword(data.currentPassword, req.staff.password_hash)) {
    return res.status(401).json({ error: 'WRONG_PASSWORD', message: 'Current password is incorrect.' });
  }
  if (!isStrongPassword(data.newPassword)) {
    return res.status(400).json({
      error: 'WEAK_PASSWORD',
      message: 'New password must be 10+ chars with uppercase, lowercase, number, and symbol.',
    });
  }
  const db = getDb();
  db.prepare('UPDATE staff_accounts SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?').run(
    hashPassword(data.newPassword),
    nowIso(),
    req.staff.id,
  );
  revokeAllSubjectSessions(req.staff.id, 'STAFF');
  const session = issueSessionToken({
    subjectId: req.staff.id,
    subjectType: 'STAFF',
    role: req.staff.role,
    appAudience: 'LUXORA_WALLET',
    ipAddress: req.ip,
  });
  writeAuditLog({
    actorId: req.staff.id,
    actorRole: req.staff.role,
    appAudience: 'LUXORA_WALLET',
    action: 'WALLET_OPERATOR_PASSWORD_CHANGED',
    targetType: 'STAFF',
    targetId: req.staff.id,
    ipAddress: req.ip,
  });
  res.json({ changed: true, token: session.token, expiresAt: session.expiresAt });
});

router.post('/auth/logout', requireWalletAuthAllowPwChange, (req, res) => {
  revokeSessionByToken(req.auth.token, 'LUXORA_WALLET');
  res.json({ loggedOut: true });
});

// Dashboard KPIs
router.get('/dashboard', requireWalletAuth, (req, res) => {
  const db = getDb();
  const today = nowIso().slice(0, 10);
  const month = nowIso().slice(0, 7);

  const depAgg = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'APPROVED' THEN amount_paise ELSE 0 END), 0) AS totalApprovedPaise,
         COALESCE(SUM(CASE WHEN status IN ('PENDING','AWAITING_REVIEW') THEN amount_paise ELSE 0 END), 0) AS pendingPaise,
         COALESCE(SUM(CASE WHEN status IN ('PENDING','AWAITING_REVIEW') THEN 1 ELSE 0 END), 0) AS pendingCount,
         COALESCE(SUM(CASE WHEN status = 'APPROVED' AND substr(reviewed_at, 1, 10) = ? THEN amount_paise ELSE 0 END), 0) AS dailyApprovedPaise,
         COALESCE(SUM(CASE WHEN status = 'APPROVED' AND substr(reviewed_at, 1, 7) = ? THEN amount_paise ELSE 0 END), 0) AS monthlyApprovedPaise
       FROM deposit_requests`,
    )
    .get(today, month);

  const wdAgg = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN gross_amount_paise ELSE 0 END), 0) AS completedPaise,
         COALESCE(SUM(CASE WHEN status IN ('PENDING','PROCESSING') THEN gross_amount_paise ELSE 0 END), 0) AS pendingPaise,
         COALESCE(SUM(CASE WHEN status IN ('PENDING','PROCESSING') THEN 1 ELSE 0 END), 0) AS pendingCount,
         COALESCE(SUM(CASE WHEN status = 'COMPLETED' AND substr(completed_at, 1, 10) = ? THEN gross_amount_paise ELSE 0 END), 0) AS dailyCompletedPaise,
         COALESCE(SUM(CASE WHEN status = 'COMPLETED' AND substr(completed_at, 1, 7) = ? THEN gross_amount_paise ELSE 0 END), 0) AS monthlyCompletedPaise
       FROM withdrawal_requests`,
    )
    .get(today, month);

  const userBalances = db
    .prepare(
      `SELECT la.account_type AS type,
              COALESCE(SUM(CASE WHEN le.entry_side = 'CREDIT' THEN le.amount_paise ELSE -le.amount_paise END), 0) AS balance
       FROM ledger_accounts la
       LEFT JOIN ledger_entries le ON le.account_id = la.id
       WHERE la.account_type IN ('USER_AVAILABLE', 'USER_PENDING_WITHDRAWAL', 'USER_REWARDS_PAYABLE')
       GROUP BY la.account_type`,
    )
    .all();

  const balMap = Object.fromEntries(userBalances.map((r) => [r.type, Number(r.balance || 0)]));
  const totalManagedPaise =
    (balMap.USER_AVAILABLE || 0) + (balMap.USER_PENDING_WITHDRAWAL || 0) + (balMap.USER_REWARDS_PAYABLE || 0);

  res.json({
    totalManagedWalletBalancePaise: totalManagedPaise,
    availableBalancesPaise: balMap.USER_AVAILABLE || 0,
    eligibleRewardsPaise: balMap.USER_REWARDS_PAYABLE || 0,
    deposits: {
      totalApprovedPaise: Number(depAgg.totalApprovedPaise),
      pendingPaise: Number(depAgg.pendingPaise),
      pendingCount: Number(depAgg.pendingCount),
      dailyApprovedPaise: Number(depAgg.dailyApprovedPaise),
      monthlyApprovedPaise: Number(depAgg.monthlyApprovedPaise),
    },
    withdrawals: {
      completedPaise: Number(wdAgg.completedPaise),
      pendingPaise: Number(wdAgg.pendingPaise),
      pendingCount: Number(wdAgg.pendingCount),
      dailyCompletedPaise: Number(wdAgg.dailyCompletedPaise),
      monthlyCompletedPaise: Number(wdAgg.monthlyCompletedPaise),
    },
    ledgerIntegrity: verifyLedgerIntegrity(),
  });
});

// Search user by 10-digit UID (read-only financial inspection)
router.get('/users/by-uid/:uid10', requireWalletAuth, (req, res) => {
  const uid10 = req.params.uid10.trim();
  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE uid_10 = ?').get(uid10);
  if (!user) return res.status(404).json({ error: 'USER_NOT_FOUND', message: 'No user found with that 10-digit UID.' });

  const deposits = db
    .prepare(
      `SELECT id, request_code AS requestCode, amount_paise AS amountPaise, payment_mode AS paymentMode,
              utr_reference AS utrReference, gateway_payment_id AS gatewayPaymentId, status,
              operator_note AS operatorNote, created_at AS createdAt, reviewed_at AS reviewedAt
       FROM deposit_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 50`,
    )
    .all(user.id);

  const withdrawals = db
    .prepare(
      `SELECT wr.id, wr.request_code AS requestCode, wr.gross_amount_paise AS grossAmountPaise,
              wr.fee_paise AS feePaise, wr.net_amount_paise AS netAmountPaise, wr.status,
              wr.payout_reference AS payoutReference, wr.payout_note AS payoutNote,
              d.destination_type AS destinationType, d.account_number_last4 AS accountNumberLast4,
              d.upi_id_masked AS upiIdMasked, wr.created_at AS createdAt, wr.completed_at AS completedAt
       FROM withdrawal_requests wr
       JOIN user_withdrawal_destinations d ON d.id = wr.destination_id
       WHERE wr.user_id = ? ORDER BY wr.created_at DESC LIMIT 50`,
    )
    .all(user.id);

  const referrals = db
    .prepare(
      `SELECT r.id, r.reward_paise AS rewardPaise, r.status, r.created_at AS createdAt, u.uid_10 AS referredUid10
       FROM referral_records r JOIN users u ON u.id = r.referred_user_id
       WHERE r.referrer_user_id = ? ORDER BY r.created_at DESC`,
    )
    .all(user.id);

  res.json({
    user: {
      id: user.id,
      uid10: user.uid_10,
      fullName: user.full_name,
      email: user.email,
      emailVerified: Boolean(user.email_verified),
      referralCode: user.referral_code,
      status: user.status,
      createdAt: user.created_at,
    },
    wallet: getUserWalletSummary(user.id),
    deposits,
    withdrawals,
    referrals,
    ledgerHistory: getUserLedgerHistory(user.id, 30),
  });
});

// Review payment requests (NO arbitrary balance mutation — notes only for reconciliation!)
router.get('/requests/deposits', requireWalletAuth, (req, res) => {
  const status = req.query.status ? String(req.query.status) : null;
  const db = getDb();
  const sql = `
    SELECT d.id, d.request_code AS requestCode, u.uid_10 AS uid10, u.full_name AS userName,
           d.amount_paise AS amountPaise, d.payment_mode AS paymentMode, d.utr_reference AS utrReference,
           d.gateway_payment_id AS gatewayPaymentId, d.status, d.operator_note AS operatorNote,
           d.created_at AS createdAt, d.reviewed_at AS reviewedAt
    FROM deposit_requests d JOIN users u ON u.id = d.user_id
    ${status ? 'WHERE d.status = ?' : ''}
    ORDER BY d.created_at DESC LIMIT 100
  `;
  const items = status ? db.prepare(sql).all(status) : db.prepare(sql).all();
  res.json({ items });
});

router.post('/requests/deposits/:id/note', requireWalletAuth, (req, res) => {
  const data = parseOrRespond(z.object({ note: z.string().trim().min(2).max(500) }), req.body, res);
  if (!data) return;
  const db = getDb();
  const dep = db.prepare('SELECT id FROM deposit_requests WHERE id = ?').get(req.params.id);
  if (!dep) return res.status(404).json({ error: 'NOT_FOUND', message: 'Deposit request not found.' });
  const stamped = `[${req.staff.username} @ ${nowIso()}] ${data.note}`;
  db.prepare('UPDATE deposit_requests SET operator_note = ?, updated_at = ? WHERE id = ?').run(stamped, nowIso(), dep.id);
  writeAuditLog({
    actorId: req.staff.id,
    actorRole: req.staff.role,
    appAudience: 'LUXORA_WALLET',
    action: 'DEPOSIT_RECONCILIATION_NOTE',
    targetType: 'DEPOSIT',
    targetId: dep.id,
    details: { note: data.note },
    ipAddress: req.ip,
  });
  res.json({ ok: true, operatorNote: stamped });
});

router.get('/requests/withdrawals', requireWalletAuth, (req, res) => {
  const status = req.query.status ? String(req.query.status) : null;
  const db = getDb();
  const sql = `
    SELECT wr.id, wr.request_code AS requestCode, u.uid_10 AS uid10, u.full_name AS userName,
           wr.gross_amount_paise AS grossAmountPaise, wr.fee_paise AS feePaise, wr.net_amount_paise AS netAmountPaise,
           wr.status, wr.payout_reference AS payoutReference, wr.payout_note AS payoutNote,
           d.destination_type AS destinationType, d.account_number_last4 AS accountNumberLast4, d.upi_id_masked AS upiIdMasked,
           wr.created_at AS createdAt, wr.completed_at AS completedAt
    FROM withdrawal_requests wr
    JOIN users u ON u.id = wr.user_id
    JOIN user_withdrawal_destinations d ON d.id = wr.destination_id
    ${status ? 'WHERE wr.status = ?' : ''}
    ORDER BY wr.created_at DESC LIMIT 100
  `;
  const items = status ? db.prepare(sql).all(status) : db.prepare(sql).all();
  res.json({ items });
});

// Reconciliation reports (JSON or CSV)
router.get('/reports/summary', requireWalletAuth, (req, res) => {
  const format = String(req.query.format || 'json').toLowerCase();
  const db = getDb();
  const dailyDeposits = db
    .prepare(
      `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS count, SUM(amount_paise) AS totalPaise, status
       FROM deposit_requests GROUP BY day, status ORDER BY day DESC LIMIT 60`,
    )
    .all();
  const dailyWithdrawals = db
    .prepare(
      `SELECT substr(created_at, 1, 10) AS day, COUNT(*) AS count, SUM(gross_amount_paise) AS totalPaise, status
       FROM withdrawal_requests GROUP BY day, status ORDER BY day DESC LIMIT 60`,
    )
    .all();

  if (format === 'csv') {
    const lines = ['type,day,status,count,amount_inr'];
    for (const r of dailyDeposits) lines.push(`DEPOSIT,${r.day},${r.status},${r.count},${(r.totalPaise / 100).toFixed(2)}`);
    for (const r of dailyWithdrawals) lines.push(`WITHDRAWAL,${r.day},${r.status},${r.count},${(r.totalPaise / 100).toFixed(2)}`);
    res.type('text/csv').send(lines.join('\n'));
    return;
  }
  res.json({ generatedAt: nowIso(), dailyDeposits, dailyWithdrawals, ledgerIntegrity: verifyLedgerIntegrity() });
});

export default router;
