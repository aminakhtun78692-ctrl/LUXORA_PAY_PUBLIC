import express from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import {
  decryptField,
  encryptField,
  generateTempPassword,
  generateUuid,
  hashPassword,
  isStrongPassword,
  maskAccountNumber,
  verifyPassword,
} from '../crypto.js';
import { getAllSettings, getDb, nowIso, runInTransaction } from '../db.js';
import {
  ensureUserLedgerAccounts,
  getAccountBalancePaise,
  getUserLedgerHistory,
  getUserWalletSummary,
  postTransaction,
  verifyLedgerIntegrity,
} from '../ledger.js';
import {
  createNotification,
  issueSessionToken,
  parseOrRespond,
  requireAdminAuth,
  requireAdminAuthAllowPwChange,
  requireSuperAdmin,
  revokeAllSubjectSessions,
  revokeSessionByToken,
  writeAuditLog,
} from '../middleware.js';

const router = express.Router();

const adminLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'RATE_LIMITED', message: 'Too many admin login attempts. Please wait before retrying.' },
});

// Admin Username + Password ONLY (NO public registration, NO Google, NO email, NO mobile, NO OTP)
router.post('/auth/login', adminLimiter, (req, res) => {
  const data = parseOrRespond(
    z.object({ username: z.string().trim().min(4).max(64), password: z.string().min(1).max(128) }),
    req.body,
    res,
  );
  if (!data) return;

  const db = getDb();
  const staff = db.prepare('SELECT * FROM staff_accounts WHERE username = ?').get(data.username);
  if (!staff || !['ADMIN', 'SUPER_ADMIN'].includes(staff.role) || !staff.is_active) {
    return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid administrator credentials.' });
  }
  if (staff.locked_until && new Date(staff.locked_until).getTime() > Date.now()) {
    return res.status(423).json({ error: 'ACCOUNT_LOCKED', message: 'Administrator account temporarily locked.' });
  }
  if (!verifyPassword(data.password, staff.password_hash)) {
    const fails = Number(staff.failed_login_count || 0) + 1;
    const lockUntil = fails >= 5 ? new Date(Date.now() + 30 * 60 * 1000).toISOString() : null;
    db.prepare('UPDATE staff_accounts SET failed_login_count = ?, locked_until = ?, updated_at = ? WHERE id = ?').run(
      fails,
      lockUntil,
      nowIso(),
      staff.id,
    );
    return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid administrator credentials.' });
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
    appAudience: 'LUXORA_ADMIN',
    deviceLabel: req.headers['user-agent']?.slice(0, 100),
    ipAddress: req.ip,
  });
  writeAuditLog({
    actorId: staff.id,
    actorRole: staff.role,
    appAudience: 'LUXORA_ADMIN',
    action: 'ADMIN_LOGIN',
    targetType: 'STAFF',
    targetId: staff.id,
    ipAddress: req.ip,
  });

  res.json({
    token: session.token,
    expiresAt: session.expiresAt,
    admin: {
      id: staff.id,
      username: staff.username,
      displayName: staff.display_name,
      role: staff.role,
      mustChangePassword: Boolean(staff.must_change_password),
    },
  });
});

router.post('/auth/change-password', requireAdminAuthAllowPwChange, (req, res) => {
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
  getDb()
    .prepare('UPDATE staff_accounts SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?')
    .run(hashPassword(data.newPassword), nowIso(), req.staff.id);
  revokeAllSubjectSessions(req.staff.id, 'STAFF');
  const session = issueSessionToken({
    subjectId: req.staff.id,
    subjectType: 'STAFF',
    role: req.staff.role,
    appAudience: 'LUXORA_ADMIN',
    ipAddress: req.ip,
  });
  writeAuditLog({
    actorId: req.staff.id,
    actorRole: req.staff.role,
    appAudience: 'LUXORA_ADMIN',
    action: 'ADMIN_PASSWORD_CHANGED',
    targetType: 'STAFF',
    targetId: req.staff.id,
    ipAddress: req.ip,
  });
  res.json({ changed: true, token: session.token, expiresAt: session.expiresAt });
});

router.post('/auth/logout', requireAdminAuthAllowPwChange, (req, res) => {
  revokeSessionByToken(req.auth.token, 'LUXORA_ADMIN');
  res.json({ loggedOut: true });
});

// Admin Dashboard KPIs
router.get('/dashboard', requireAdminAuth, (req, res) => {
  const db = getDb();
  const today = nowIso().slice(0, 10);
  const month = nowIso().slice(0, 7);

  const users = db
    .prepare(
      `SELECT
         COUNT(*) AS total,
         SUM(CASE WHEN status = 'ACTIVE' THEN 1 ELSE 0 END) AS active,
         SUM(CASE WHEN status IN ('BLOCKED', 'SUSPENDED') THEN 1 ELSE 0 END) AS blocked
       FROM users`,
    )
    .get();

  const deposits = db
    .prepare(
      `SELECT
         COALESCE(SUM(amount_paise), 0) AS totalPaise,
         COALESCE(SUM(CASE WHEN status IN ('PENDING','AWAITING_REVIEW') THEN amount_paise ELSE 0 END), 0) AS pendingPaise,
         COALESCE(SUM(CASE WHEN status = 'APPROVED' THEN amount_paise ELSE 0 END), 0) AS approvedPaise,
         COALESCE(SUM(CASE WHEN status = 'REJECTED' THEN amount_paise ELSE 0 END), 0) AS rejectedPaise,
         COALESCE(SUM(CASE WHEN status = 'APPROVED' AND substr(reviewed_at, 1, 10) = ? THEN amount_paise ELSE 0 END), 0) AS dailyApprovedPaise,
         COALESCE(SUM(CASE WHEN status = 'APPROVED' AND substr(reviewed_at, 1, 7) = ? THEN amount_paise ELSE 0 END), 0) AS monthlyApprovedPaise
       FROM deposit_requests`,
    )
    .get(today, month);

  const withdrawals = db
    .prepare(
      `SELECT
         COALESCE(SUM(gross_amount_paise), 0) AS totalPaise,
         COALESCE(SUM(CASE WHEN status IN ('PENDING','PROCESSING') THEN gross_amount_paise ELSE 0 END), 0) AS pendingPaise,
         COALESCE(SUM(CASE WHEN status = 'COMPLETED' THEN gross_amount_paise ELSE 0 END), 0) AS completedPaise,
         COALESCE(SUM(CASE WHEN status = 'COMPLETED' AND substr(completed_at, 1, 10) = ? THEN gross_amount_paise ELSE 0 END), 0) AS dailyCompletedPaise,
         COALESCE(SUM(CASE WHEN status = 'COMPLETED' AND substr(completed_at, 1, 7) = ? THEN gross_amount_paise ELSE 0 END), 0) AS monthlyCompletedPaise
       FROM withdrawal_requests`,
    )
    .get(today, month);

  const refAgg = db
    .prepare(
      `SELECT COUNT(*) AS totalCount,
              COALESCE(SUM(CASE WHEN status IN ('ELIGIBLE','CLAIMED') THEN reward_paise ELSE 0 END), 0) AS totalRewardPaise
       FROM referral_records`,
    )
    .get();

  const outstanding = db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN le.entry_side = 'CREDIT' THEN le.amount_paise ELSE -le.amount_paise END), 0) AS payablePaise
       FROM ledger_accounts la LEFT JOIN ledger_entries le ON le.account_id = la.id
       WHERE la.account_type IN ('USER_AVAILABLE', 'USER_PENDING_WITHDRAWAL', 'USER_REWARDS_PAYABLE')`,
    )
    .get();

  res.json({
    users: {
      total: Number(users.total || 0),
      active: Number(users.active || 0),
      blocked: Number(users.blocked || 0),
    },
    deposits: {
      totalPaise: Number(deposits.totalPaise),
      pendingPaise: Number(deposits.pendingPaise),
      approvedPaise: Number(deposits.approvedPaise),
      rejectedPaise: Number(deposits.rejectedPaise),
      dailyApprovedPaise: Number(deposits.dailyApprovedPaise),
      monthlyApprovedPaise: Number(deposits.monthlyApprovedPaise),
    },
    withdrawals: {
      totalPaise: Number(withdrawals.totalPaise),
      pendingPaise: Number(withdrawals.pendingPaise),
      completedPaise: Number(withdrawals.completedPaise),
      dailyCompletedPaise: Number(withdrawals.dailyCompletedPaise),
      monthlyCompletedPaise: Number(withdrawals.monthlyCompletedPaise),
    },
    outstandingPayablePaise: Number(outstanding.payablePaise || 0),
    referrals: {
      totalCount: Number(refAgg.totalCount || 0),
      totalRewardPaise: Number(refAgg.totalRewardPaise || 0),
    },
    settings: getAllSettings().map,
    ledgerIntegrity: verifyLedgerIntegrity(),
  });
});

// User Management
router.get('/users', requireAdminAuth, (req, res) => {
  const q = String(req.query.q || '').trim();
  const db = getDb();
  const like = `%${q}%`;
  const rows = db
    .prepare(
      `SELECT u.id, u.uid_10 AS uid10, u.email, u.full_name AS fullName,
              u.email_verified AS emailVerified, u.status, u.status_reason AS statusReason,
              u.created_at AS createdAt, u.last_login_at AS lastLoginAt,
              (SELECT COUNT(*) FROM referral_records r WHERE r.referrer_user_id = u.id) AS referralCount
       FROM users u
       ${q ? 'WHERE u.uid_10 LIKE ? OR LOWER(u.email) LIKE LOWER(?) OR LOWER(u.full_name) LIKE LOWER(?)' : ''}
       ORDER BY u.created_at DESC LIMIT 200`,
    )
    [q ? 'all' : 'all']( ...(q ? [like, like, like] : []) );

  res.json({
    items: rows.map((u) => ({
      ...u,
      emailVerified: Boolean(u.emailVerified),
      wallet: getUserWalletSummary(u.id),
    })),
  });
});

router.get('/users/:id', requireAdminAuth, (req, res) => {
  const db = getDb();
  const u = db.prepare('SELECT * FROM users WHERE id = ? OR uid_10 = ?').get(req.params.id, req.params.id);
  if (!u) return res.status(404).json({ error: 'USER_NOT_FOUND', message: 'User not found.' });
  const deposits = db.prepare('SELECT * FROM deposit_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 50').all(u.id);
  const withdrawals = db.prepare('SELECT * FROM withdrawal_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 50').all(u.id);
  const activity = db
    .prepare('SELECT action, app_audience AS appAudience, details_json AS detailsJson, created_at AS createdAt FROM audit_logs WHERE target_id = ? OR actor_id = ? ORDER BY created_at DESC LIMIT 50')
    .all(u.id, u.id);
  res.json({
    user: {
      id: u.id,
      uid10: u.uid_10,
      email: u.email,
      fullName: u.full_name,
      emailVerified: Boolean(u.email_verified),
      referralCode: u.referral_code,
      status: u.status,
      statusReason: u.status_reason,
      createdAt: u.created_at,
    },
    wallet: getUserWalletSummary(u.id),
    ledgerHistory: getUserLedgerHistory(u.id, 50),
    deposits,
    withdrawals,
    activity,
  });
});

router.post('/users/:id/status', requireAdminAuth, (req, res) => {
  const data = parseOrRespond(
    z.object({
      status: z.enum(['ACTIVE', 'BLOCKED', 'SUSPENDED']),
      reason: z.string().trim().min(3).max(300),
      confirmed: z.literal(true),
    }),
    req.body,
    res,
  );
  if (!data) return;
  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.params.id);
  if (!user) return res.status(404).json({ error: 'USER_NOT_FOUND', message: 'User not found.' });

  db.prepare('UPDATE users SET status = ?, status_reason = ?, updated_at = ? WHERE id = ?').run(
    data.status,
    data.reason,
    nowIso(),
    user.id,
  );
  if (data.status !== 'ACTIVE') revokeAllSubjectSessions(user.id, 'PUBLIC_USER');

  writeAuditLog({
    actorId: req.staff.id,
    actorRole: req.staff.role,
    appAudience: 'LUXORA_ADMIN',
    action: `USER_STATUS_${data.status}`,
    targetType: 'USER',
    targetId: user.id,
    details: { uid10: user.uid_10, reason: data.reason },
    ipAddress: req.ip,
  });
  res.json({ id: user.id, status: data.status, reason: data.reason });
});

// Deposit verification & approval
router.get('/deposits', requireAdminAuth, (req, res) => {
  const status = req.query.status ? String(req.query.status) : null;
  const db = getDb();
  const sql = `
    SELECT d.id, d.request_code AS requestCode, u.uid_10 AS uid10, u.email, u.full_name AS userName,
           d.amount_paise AS amountPaise, d.payment_mode AS paymentMode, d.utr_reference AS utrReference,
           d.gateway_payment_id AS gatewayPaymentId, d.status, d.operator_note AS operatorNote,
           d.created_at AS createdAt, d.reviewed_at AS reviewedAt
    FROM deposit_requests d JOIN users u ON u.id = d.user_id
    ${status ? 'WHERE d.status = ?' : ''}
    ORDER BY d.created_at DESC LIMIT 200
  `;
  res.json({ items: status ? db.prepare(sql).all(status) : db.prepare(sql).all() });
});

router.post('/deposits/:id/approve', requireAdminAuth, (req, res) => {
  const data = parseOrRespond(
    z.object({ note: z.string().trim().max(300).optional(), confirmed: z.literal(true) }),
    req.body,
    res,
  );
  if (!data) return;
  const db = getDb();
  const dep = db.prepare('SELECT * FROM deposit_requests WHERE id = ?').get(req.params.id);
  if (!dep) return res.status(404).json({ error: 'DEPOSIT_NOT_FOUND', message: 'Deposit not found.' });
  if (dep.status === 'APPROVED') {
    return res.status(409).json({ error: 'ALREADY_APPROVED', message: 'Deposit already approved and credited.' });
  }
  if (!['PENDING', 'AWAITING_REVIEW'].includes(dep.status)) {
    return res.status(409).json({ error: 'INVALID_STATUS', message: `Cannot approve deposit in status ${dep.status}.` });
  }

  const ltx = runInTransaction((txDb) => {
    ensureUserLedgerAccounts(txDb, dep.user_id);
    const tx = postTransaction(txDb, {
      txType: 'DEPOSIT_APPROVED',
      description: `Admin-verified deposit ${dep.request_code}`,
      idempotencyKey: `deposit-approve:${dep.id}`,
      actorId: req.staff.id,
      actorRole: req.staff.role,
      metadata: { depositId: dep.id, utrReference: dep.utr_reference },
      entries: [
        { accountCode: 'SYSTEM_DEPOSIT_CLEARING', side: 'DEBIT', amountPaise: dep.amount_paise },
        { accountCode: `USER_AVAILABLE:${dep.user_id}`, side: 'CREDIT', amountPaise: dep.amount_paise },
      ],
    });
    const now = nowIso();
    txDb
      .prepare(
        `UPDATE deposit_requests
         SET status = 'APPROVED', reviewed_by_staff_id = ?, reviewed_at = ?, ledger_transaction_id = ?,
             operator_note = COALESCE(?, operator_note), updated_at = ?
         WHERE id = ?`,
      )
      .run(req.staff.id, now, tx.id, data.note || null, now, dep.id);
    createNotification(txDb, {
      userId: dep.user_id,
      title: 'Deposit approved',
      body: `Your deposit ${dep.request_code} of ₹${(dep.amount_paise / 100).toFixed(2)} has been verified and credited.`,
      category: 'DEPOSIT',
    });
    return tx;
  });

  writeAuditLog({
    actorId: req.staff.id,
    actorRole: req.staff.role,
    appAudience: 'LUXORA_ADMIN',
    action: 'DEPOSIT_APPROVED',
    targetType: 'DEPOSIT',
    targetId: dep.id,
    details: { requestCode: dep.request_code, amountPaise: dep.amount_paise, ledgerRef: ltx.reference_code },
    ipAddress: req.ip,
  });

  res.json({ id: dep.id, status: 'APPROVED', ledgerReference: ltx.reference_code });
});

router.post('/deposits/:id/reject', requireAdminAuth, (req, res) => {
  const data = parseOrRespond(
    z.object({ reason: z.string().trim().min(3).max(300), confirmed: z.literal(true) }),
    req.body,
    res,
  );
  if (!data) return;
  const db = getDb();
  const dep = db.prepare('SELECT * FROM deposit_requests WHERE id = ?').get(req.params.id);
  if (!dep) return res.status(404).json({ error: 'DEPOSIT_NOT_FOUND', message: 'Deposit not found.' });
  if (!['PENDING', 'AWAITING_REVIEW'].includes(dep.status)) {
    return res.status(409).json({ error: 'INVALID_STATUS', message: `Cannot reject deposit in status ${dep.status}.` });
  }
  const now = nowIso();
  db.prepare(
    "UPDATE deposit_requests SET status = 'REJECTED', reviewed_by_staff_id = ?, reviewed_at = ?, operator_note = ?, updated_at = ? WHERE id = ?",
  ).run(req.staff.id, now, data.reason, now, dep.id);
  createNotification(db, {
    userId: dep.user_id,
    title: 'Deposit rejected',
    body: `Your deposit ${dep.request_code} could not be verified: ${data.reason}`,
    category: 'DEPOSIT',
  });
  writeAuditLog({
    actorId: req.staff.id,
    actorRole: req.staff.role,
    appAudience: 'LUXORA_ADMIN',
    action: 'DEPOSIT_REJECTED',
    targetType: 'DEPOSIT',
    targetId: dep.id,
    details: { reason: data.reason },
    ipAddress: req.ip,
  });
  res.json({ id: dep.id, status: 'REJECTED' });
});

// Withdrawal management (never mark unpaid withdrawals as completed!)
router.get('/withdrawals', requireAdminAuth, (req, res) => {
  const status = req.query.status ? String(req.query.status) : null;
  const db = getDb();
  const sql = `
    SELECT wr.id, wr.request_code AS requestCode, u.uid_10 AS uid10, u.email, u.full_name AS userName,
           wr.gross_amount_paise AS grossAmountPaise, wr.fee_paise AS feePaise, wr.net_amount_paise AS netAmountPaise,
           wr.status, wr.payout_reference AS payoutReference, wr.payout_note AS payoutNote,
           d.id AS destinationId, d.destination_type AS destinationType, d.account_holder_name AS accountHolderName,
           d.bank_name AS bankName, d.account_number_enc AS accountNumberEnc, d.account_number_last4 AS accountNumberLast4,
           d.ifsc_code AS ifscCode, d.upi_id_enc AS upiIdEnc, d.upi_id_masked AS upiIdMasked,
           d.is_verified AS destinationVerified, wr.created_at AS createdAt, wr.completed_at AS completedAt
    FROM withdrawal_requests wr
    JOIN users u ON u.id = wr.user_id
    JOIN user_withdrawal_destinations d ON d.id = wr.destination_id
    ${status ? 'WHERE wr.status = ?' : ''}
    ORDER BY wr.created_at DESC LIMIT 200
  `;
  const rows = status ? db.prepare(sql).all(status) : db.prepare(sql).all();
  res.json({
    items: rows.map((r) => ({
      id: r.id,
      requestCode: r.requestCode,
      uid10: r.uid10,
      email: r.email,
      userName: r.userName,
      grossAmountPaise: r.grossAmountPaise,
      feePaise: r.feePaise,
      netAmountPaise: r.netAmountPaise,
      status: r.status,
      payoutReference: r.payoutReference,
      payoutNote: r.payoutNote,
      destination: {
        id: r.destinationId,
        type: r.destinationType,
        accountHolderName: r.accountHolderName,
        bankName: r.bankName,
        accountNumberMasked: r.accountNumberLast4 ? `••••••${r.accountNumberLast4}` : null,
        accountNumberFull: r.accountNumberEnc ? decryptField(r.accountNumberEnc) : null,
        ifscCode: r.ifscCode,
        upiIdMasked: r.upiIdMasked,
        upiIdFull: r.upiIdEnc ? decryptField(r.upiIdEnc) : null,
        isVerified: Boolean(r.destinationVerified),
      },
      createdAt: r.createdAt,
      completedAt: r.completedAt,
    })),
  });
});

router.post('/withdrawal-destinations/:id/verify', requireAdminAuth, (req, res) => {
  const db = getDb();
  const dest = db.prepare('SELECT id FROM user_withdrawal_destinations WHERE id = ?').get(req.params.id);
  if (!dest) return res.status(404).json({ error: 'NOT_FOUND', message: 'Destination not found.' });
  db.prepare('UPDATE user_withdrawal_destinations SET is_verified = 1, verified_by_staff_id = ?, verified_at = ? WHERE id = ?').run(
    req.staff.id,
    nowIso(),
    dest.id,
  );
  writeAuditLog({
    actorId: req.staff.id,
    actorRole: req.staff.role,
    appAudience: 'LUXORA_ADMIN',
    action: 'WITHDRAWAL_DESTINATION_VERIFIED',
    targetType: 'DESTINATION',
    targetId: dest.id,
    ipAddress: req.ip,
  });
  res.json({ id: dest.id, isVerified: true });
});

router.post('/withdrawals/:id/complete', requireAdminAuth, (req, res) => {
  const data = parseOrRespond(
    z.object({
      payoutReference: z.string().trim().min(6).max(80).regex(/^[A-Za-z0-9_-]+$/),
      note: z.string().trim().max(300).optional(),
      confirmed: z.literal(true),
    }),
    req.body,
    res,
  );
  if (!data) return;
  const db = getDb();
  const wd = db.prepare('SELECT * FROM withdrawal_requests WHERE id = ?').get(req.params.id);
  if (!wd) return res.status(404).json({ error: 'WITHDRAWAL_NOT_FOUND', message: 'Withdrawal not found.' });
  if (!['PENDING', 'PROCESSING'].includes(wd.status)) {
    return res.status(409).json({ error: 'INVALID_STATUS', message: `Cannot complete withdrawal in status ${wd.status}.` });
  }
  const dup = db.prepare('SELECT id FROM withdrawal_requests WHERE UPPER(payout_reference) = ?').get(data.payoutReference.toUpperCase());
  if (dup) {
    return res.status(409).json({ error: 'DUPLICATE_PAYOUT_REF', message: 'This payout reference is already recorded.' });
  }

  const ltx = runInTransaction((txDb) => {
    const entries = [
      { accountCode: `USER_PENDING_WITHDRAWAL:${wd.user_id}`, side: 'DEBIT', amountPaise: wd.gross_amount_paise },
      { accountCode: 'SYSTEM_WITHDRAWAL_CLEARING', side: 'CREDIT', amountPaise: wd.net_amount_paise },
    ];
    if (Number(wd.fee_paise) > 0) {
      entries.push({ accountCode: 'SYSTEM_FEE_REVENUE', side: 'CREDIT', amountPaise: wd.fee_paise });
    }
    const tx = postTransaction(txDb, {
      txType: 'WITHDRAWAL_COMPLETED',
      description: `Payout completed for ${wd.request_code} (Ref: ${data.payoutReference.toUpperCase()})`,
      idempotencyKey: `withdrawal-complete:${wd.id}`,
      actorId: req.staff.id,
      actorRole: req.staff.role,
      metadata: { withdrawalId: wd.id, payoutReference: data.payoutReference.toUpperCase() },
      entries,
    });
    const now = nowIso();
    txDb
      .prepare(
        `UPDATE withdrawal_requests
         SET status = 'COMPLETED', payout_reference = ?, payout_note = ?, settle_ledger_tx_id = ?,
             reviewed_by_staff_id = ?, completed_at = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(data.payoutReference.toUpperCase(), data.note || null, tx.id, req.staff.id, now, now, wd.id);
    createNotification(txDb, {
      userId: wd.user_id,
      title: 'Withdrawal completed',
      body: `₹${(wd.net_amount_paise / 100).toFixed(2)} has been paid out for ${wd.request_code}. Ref: ${data.payoutReference.toUpperCase()}.`,
      category: 'WITHDRAWAL',
    });
    return tx;
  });

  writeAuditLog({
    actorId: req.staff.id,
    actorRole: req.staff.role,
    appAudience: 'LUXORA_ADMIN',
    action: 'WITHDRAWAL_COMPLETED',
    targetType: 'WITHDRAWAL',
    targetId: wd.id,
    details: { requestCode: wd.request_code, payoutReference: data.payoutReference.toUpperCase(), ledgerRef: ltx.reference_code },
    ipAddress: req.ip,
  });
  res.json({ id: wd.id, status: 'COMPLETED', payoutReference: data.payoutReference.toUpperCase(), ledgerReference: ltx.reference_code });
});

router.post('/withdrawals/:id/reject', requireAdminAuth, (req, res) => {
  const data = parseOrRespond(
    z.object({ reason: z.string().trim().min(3).max(300), confirmed: z.literal(true) }),
    req.body,
    res,
  );
  if (!data) return;
  const db = getDb();
  const wd = db.prepare('SELECT * FROM withdrawal_requests WHERE id = ?').get(req.params.id);
  if (!wd) return res.status(404).json({ error: 'WITHDRAWAL_NOT_FOUND', message: 'Withdrawal not found.' });
  if (!['PENDING', 'PROCESSING'].includes(wd.status)) {
    return res.status(409).json({ error: 'INVALID_STATUS', message: `Cannot reject withdrawal in status ${wd.status}.` });
  }

  const ltx = runInTransaction((txDb) => {
    const tx = postTransaction(txDb, {
      txType: 'WITHDRAWAL_REJECTED',
      description: `Refunded hold for rejected withdrawal ${wd.request_code}`,
      idempotencyKey: `withdrawal-reject:${wd.id}`,
      actorId: req.staff.id,
      actorRole: req.staff.role,
      metadata: { withdrawalId: wd.id, reason: data.reason },
      entries: [
        { accountCode: `USER_PENDING_WITHDRAWAL:${wd.user_id}`, side: 'DEBIT', amountPaise: wd.gross_amount_paise },
        { accountCode: `USER_AVAILABLE:${wd.user_id}`, side: 'CREDIT', amountPaise: wd.gross_amount_paise },
      ],
    });
    const now = nowIso();
    txDb
      .prepare(
        `UPDATE withdrawal_requests
         SET status = 'REJECTED', payout_note = ?, settle_ledger_tx_id = ?, reviewed_by_staff_id = ?, updated_at = ?
         WHERE id = ?`,
      )
      .run(data.reason, tx.id, req.staff.id, now, wd.id);
    createNotification(txDb, {
      userId: wd.user_id,
      title: 'Withdrawal rejected & refunded',
      body: `Your withdrawal ${wd.request_code} was rejected (${data.reason}). ₹${(wd.gross_amount_paise / 100).toFixed(2)} has been returned to your available balance.`,
      category: 'WITHDRAWAL',
    });
    return tx;
  });

  writeAuditLog({
    actorId: req.staff.id,
    actorRole: req.staff.role,
    appAudience: 'LUXORA_ADMIN',
    action: 'WITHDRAWAL_REJECTED',
    targetType: 'WITHDRAWAL',
    targetId: wd.id,
    details: { reason: data.reason, refundRef: ltx.reference_code },
    ipAddress: req.ip,
  });
  res.json({ id: wd.id, status: 'REJECTED', refundLedgerReference: ltx.reference_code });
});

// Payment Account Settings (Deposit & Payout accounts + history)
function recordAccountHistory(db, paymentAccountId, action, snapshot, staffId) {
  db.prepare(
    'INSERT INTO payment_account_history (id, payment_account_id, action, snapshot_json, actor_staff_id, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(generateUuid(), paymentAccountId, action, JSON.stringify(snapshot), staffId, nowIso());
}

const paymentAcctSchema = z.object({
  purpose: z.enum(['DEPOSIT', 'PAYOUT']),
  accountLabel: z.string().trim().min(2).max(120),
  businessUpiId: z.string().trim().max(120).optional().nullable(),
  accountHolderName: z.string().trim().min(2).max(120),
  bankName: z.string().trim().max(120).optional().nullable(),
  accountNumber: z.string().trim().regex(/^[0-9]{8,20}$/).optional().nullable(),
  ifscCode: z.string().trim().toUpperCase().max(16).optional().nullable(),
  upiQrPayload: z.string().trim().max(500).optional().nullable(),
  minAmountPaise: z.number().int().positive().default(10000),
  maxAmountPaise: z.number().int().positive().default(10000000),
  dailyLimitPaise: z.number().int().positive().optional().nullable(),
  processingFeePaise: z.number().int().min(0).default(0),
  isDefault: z.boolean().optional(),
});

router.get('/payment-accounts', requireAdminAuth, (req, res) => {
  const rows = getDb()
    .prepare('SELECT * FROM payment_accounts ORDER BY purpose, is_default DESC, updated_at DESC')
    .all()
    .map((a) => ({
      id: a.id,
      purpose: a.purpose,
      accountLabel: a.account_label,
      businessUpiId: a.business_upi_id,
      accountHolderName: a.account_holder_name,
      bankName: a.bank_name,
      accountNumberMasked: a.account_number_last4 ? `••••••${a.account_number_last4}` : null,
      ifscCode: a.ifsc_code,
      upiQrPayload: a.upi_qr_payload,
      minAmountPaise: a.min_amount_paise,
      maxAmountPaise: a.max_amount_paise,
      dailyLimitPaise: a.daily_limit_paise,
      processingFeePaise: a.processing_fee_paise,
      isActive: Boolean(a.is_active),
      isDefault: Boolean(a.is_default),
      updatedAt: a.updated_at,
    }));
  const history = getDb()
    .prepare('SELECT id, payment_account_id AS paymentAccountId, action, snapshot_json AS snapshotJson, created_at AS createdAt FROM payment_account_history ORDER BY created_at DESC LIMIT 50')
    .all();
  res.json({ items: rows, history });
});

router.post('/payment-accounts', requireAdminAuth, (req, res) => {
  const data = parseOrRespond(paymentAcctSchema, req.body, res);
  if (!data) return;
  if (data.maxAmountPaise < data.minAmountPaise) {
    return res.status(400).json({ error: 'INVALID_RANGE', message: 'maxAmountPaise must be >= minAmountPaise.' });
  }
  const id = generateUuid();
  const now = nowIso();
  runInTransaction((txDb) => {
    if (data.isDefault) {
      txDb.prepare('UPDATE payment_accounts SET is_default = 0 WHERE purpose = ?').run(data.purpose);
    }
    const last4 = data.accountNumber ? data.accountNumber.slice(-4) : null;
    txDb
      .prepare(
        `INSERT INTO payment_accounts
           (id, purpose, account_label, business_upi_id, account_holder_name, bank_name, account_number_enc, account_number_last4,
            ifsc_code, upi_qr_payload, min_amount_paise, max_amount_paise, daily_limit_paise, processing_fee_paise,
            is_active, is_default, created_by_staff_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`,
      )
      .run(
        id,
        data.purpose,
        data.accountLabel,
        data.businessUpiId || null,
        data.accountHolderName,
        data.bankName || null,
        data.accountNumber ? encryptField(data.accountNumber) : null,
        last4,
        data.ifscCode || null,
        data.upiQrPayload || (data.businessUpiId ? `upi://pay?pa=${encodeURIComponent(data.businessUpiId)}&pn=${encodeURIComponent(data.accountHolderName)}&cu=INR` : null),
        data.minAmountPaise,
        data.maxAmountPaise,
        data.dailyLimitPaise || null,
        data.processingFeePaise || 0,
        data.isDefault ? 1 : 0,
        req.staff.id,
        now,
        now,
      );
    recordAccountHistory(txDb, id, 'CREATED', { ...data, accountNumber: data.accountNumber ? maskAccountNumber(data.accountNumber) : null }, req.staff.id);
  });
  res.status(201).json({ id, created: true });
});

router.patch('/payment-accounts/:id', requireAdminAuth, (req, res) => {
  const data = parseOrRespond(
    z.object({
      accountLabel: z.string().trim().min(2).max(120).optional(),
      businessUpiId: z.string().trim().max(120).optional().nullable(),
      accountHolderName: z.string().trim().min(2).max(120).optional(),
      bankName: z.string().trim().max(120).optional().nullable(),
      accountNumber: z.string().trim().regex(/^[0-9]{8,20}$/).optional(),
      ifscCode: z.string().trim().toUpperCase().max(16).optional().nullable(),
      upiQrPayload: z.string().trim().max(500).optional().nullable(),
      minAmountPaise: z.number().int().positive().optional(),
      maxAmountPaise: z.number().int().positive().optional(),
      dailyLimitPaise: z.number().int().positive().optional().nullable(),
      processingFeePaise: z.number().int().min(0).optional(),
      isActive: z.boolean().optional(),
      isDefault: z.boolean().optional(),
    }),
    req.body,
    res,
  );
  if (!data) return;
  const db = getDb();
  const existing = db.prepare('SELECT * FROM payment_accounts WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'NOT_FOUND', message: 'Payment account not found.' });

  runInTransaction((txDb) => {
    if (data.isDefault) {
      txDb.prepare('UPDATE payment_accounts SET is_default = 0 WHERE purpose = ?').run(existing.purpose);
    }
    txDb
      .prepare(
        `UPDATE payment_accounts SET
           account_label = COALESCE(?, account_label),
           business_upi_id = COALESCE(?, business_upi_id),
           account_holder_name = COALESCE(?, account_holder_name),
           bank_name = COALESCE(?, bank_name),
           account_number_enc = COALESCE(?, account_number_enc),
           account_number_last4 = COALESCE(?, account_number_last4),
           ifsc_code = COALESCE(?, ifsc_code),
           upi_qr_payload = COALESCE(?, upi_qr_payload),
           min_amount_paise = COALESCE(?, min_amount_paise),
           max_amount_paise = COALESCE(?, max_amount_paise),
           daily_limit_paise = COALESCE(?, daily_limit_paise),
           processing_fee_paise = COALESCE(?, processing_fee_paise),
           is_active = COALESCE(?, is_active),
           is_default = COALESCE(?, is_default),
           updated_at = ?
         WHERE id = ?`,
      )
      .run(
        data.accountLabel ?? null,
        data.businessUpiId ?? null,
        data.accountHolderName ?? null,
        data.bankName ?? null,
        data.accountNumber ? encryptField(data.accountNumber) : null,
        data.accountNumber ? data.accountNumber.slice(-4) : null,
        data.ifscCode ?? null,
        data.upiQrPayload ?? null,
        data.minAmountPaise ?? null,
        data.maxAmountPaise ?? null,
        data.dailyLimitPaise ?? null,
        data.processingFeePaise ?? null,
        data.isActive === undefined ? null : data.isActive ? 1 : 0,
        data.isDefault === undefined ? null : data.isDefault ? 1 : 0,
        nowIso(),
        existing.id,
      );
    recordAccountHistory(txDb, existing.id, 'UPDATED', data, req.staff.id);
  });
  res.json({ id: existing.id, updated: true });
});

router.delete('/payment-accounts/:id', requireAdminAuth, (req, res) => {
  const db = getDb();
  const existing = db.prepare('SELECT * FROM payment_accounts WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'NOT_FOUND', message: 'Payment account not found.' });
  runInTransaction((txDb) => {
    txDb.prepare('UPDATE payment_accounts SET is_active = 0, is_default = 0, updated_at = ? WHERE id = ?').run(nowIso(), existing.id);
    recordAccountHistory(txDb, existing.id, 'DEACTIVATED_DELETED', { label: existing.account_label }, req.staff.id);
  });
  res.json({ id: existing.id, deleted: true });
});

// Master Admin Settings
router.get('/settings', requireAdminAuth, (req, res) => {
  res.json(getAllSettings());
});

router.patch('/settings', requireAdminAuth, (req, res) => {
  const allowed = [
    'registration_enabled',
    'deposits_enabled',
    'withdrawals_enabled',
    'referrals_enabled',
    'maintenance_mode',
    'referral_reward_paise',
    'referral_monthly_cap',
    'min_deposit_paise',
    'max_deposit_paise',
    'min_withdrawal_paise',
    'max_withdrawal_paise',
    'daily_withdrawal_limit_paise',
    'withdrawal_fee_paise',
  ];
  const db = getDb();
  const now = nowIso();
  const updated = [];
  for (const [key, val] of Object.entries(req.body || {})) {
    if (!allowed.includes(key)) continue;
    db.prepare('UPDATE system_settings SET setting_value = ?, updated_by_staff = ?, updated_at = ? WHERE setting_key = ?').run(
      String(val),
      req.staff.id,
      now,
      key,
    );
    updated.push({ key, value: String(val) });
  }
  writeAuditLog({
    actorId: req.staff.id,
    actorRole: req.staff.role,
    appAudience: 'LUXORA_ADMIN',
    action: 'SETTINGS_UPDATED',
    targetType: 'SYSTEM_SETTINGS',
    details: { updated },
    ipAddress: req.ip,
  });
  res.json({ updated, settings: getAllSettings().map });
});

// Staff management (SUPER_ADMIN only)
router.get('/staff', requireSuperAdmin, (req, res) => {
  const items = getDb()
    .prepare(
      'SELECT id, username, display_name AS displayName, role, is_active AS isActive, must_change_password AS mustChangePassword, last_login_at AS lastLoginAt, created_at AS createdAt FROM staff_accounts ORDER BY created_at',
    )
    .all()
    .map((s) => ({ ...s, isActive: Boolean(s.isActive), mustChangePassword: Boolean(s.mustChangePassword) }));
  res.json({ items });
});

router.post('/staff', requireSuperAdmin, (req, res) => {
  const data = parseOrRespond(
    z.object({
      username: z.string().trim().regex(/^[a-zA-Z0-9_.-]{4,64}$/),
      displayName: z.string().trim().min(2).max(120),
      role: z.enum(['WALLET_OPERATOR', 'ADMIN']),
    }),
    req.body,
    res,
  );
  if (!data) return;
  const db = getDb();
  if (db.prepare('SELECT 1 FROM staff_accounts WHERE username = ?').get(data.username)) {
    return res.status(409).json({ error: 'USERNAME_EXISTS', message: 'Staff username already exists.' });
  }
  const tempPassword = generateTempPassword();
  const id = generateUuid();
  const now = nowIso();
  db.prepare(
    `INSERT INTO staff_accounts (id, username, display_name, role, password_hash, must_change_password, is_active, created_by_staff_id, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?, ?)`,
  ).run(id, data.username, data.displayName, data.role, hashPassword(tempPassword), req.staff.id, now, now);

  writeAuditLog({
    actorId: req.staff.id,
    actorRole: req.staff.role,
    appAudience: 'LUXORA_ADMIN',
    action: 'STAFF_CREATED',
    targetType: 'STAFF',
    targetId: id,
    details: { username: data.username, role: data.role },
    ipAddress: req.ip,
  });
  res.status(201).json({
    staff: { id, username: data.username, displayName: data.displayName, role: data.role, mustChangePassword: true },
    temporaryPasswordShownOnce: tempPassword,
  });
});

// Audit logs
router.get('/audit-logs', requireAdminAuth, (req, res) => {
  const items = getDb()
    .prepare(
      'SELECT id, actor_id AS actorId, actor_role AS actorRole, app_audience AS appAudience, action, target_type AS targetType, target_id AS targetId, details_json AS detailsJson, ip_address AS ipAddress, created_at AS createdAt FROM audit_logs ORDER BY created_at DESC LIMIT 200',
    )
    .all();
  res.json({ items });
});

// Support tickets
router.get('/support', requireAdminAuth, (req, res) => {
  const items = getDb()
    .prepare(
      `SELECT t.id, t.ticket_code AS ticketCode, u.uid_10 AS uid10, u.email, t.subject, t.message,
              t.status, t.admin_reply AS adminReply, t.created_at AS createdAt, t.updated_at AS updatedAt
       FROM support_tickets t JOIN users u ON u.id = t.user_id ORDER BY t.created_at DESC LIMIT 100`,
    )
    .all();
  res.json({ items });
});

router.patch('/support/:id', requireAdminAuth, (req, res) => {
  const data = parseOrRespond(
    z.object({ status: z.enum(['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED']), adminReply: z.string().trim().max(2000).optional() }),
    req.body,
    res,
  );
  if (!data) return;
  getDb()
    .prepare('UPDATE support_tickets SET status = ?, admin_reply = COALESCE(?, admin_reply), updated_at = ? WHERE id = ?')
    .run(data.status, data.adminReply || null, nowIso(), req.params.id);
  res.json({ ok: true });
});

// Lawful Business-Closure Outstanding Payable Balances Snapshot
router.get('/reports/payable-snapshot', requireSuperAdmin, (req, res) => {
  const db = getDb();
  const users = db.prepare('SELECT id, uid_10 AS uid10, email, full_name AS fullName, status FROM users ORDER BY created_at').all();
  const payables = users
    .map((u) => {
      const w = getUserWalletSummary(u.id);
      return { ...u, availablePaise: w.availablePaise, pendingHoldPaise: w.pendingWithdrawalHoldPaise, eligibleRewardsPaise: w.eligibleRewardsPaise };
    })
    .filter((u) => u.availablePaise > 0 || u.pendingHoldPaise > 0 || u.eligibleRewardsPaise > 0);
  res.json({
    exportedAt: nowIso(),
    ledgerIntegrity: verifyLedgerIntegrity(),
    outstandingUsersCount: payables.length,
    totalOutstandingPaise: payables.reduce((acc, u) => acc + u.availablePaise + u.pendingHoldPaise + u.eligibleRewardsPaise, 0),
    accounts: payables,
  });
});

export default router;
