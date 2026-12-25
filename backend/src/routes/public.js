import express from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { config } from '../config.js';
import {
  encryptField,
  generateCode,
  generateOpaqueToken,
  generateReferralCode,
  generateUid10,
  generateUuid,
  hashPassword,
  maskAccountNumber,
  maskUpiId,
  sha256Hex,
  verifyPassword,
} from '../crypto.js';
import { getBooleanSetting, getDb, getSetting, nowIso, runInTransaction } from '../db.js';
import {
  ensureUserLedgerAccounts,
  getAccountBalancePaise,
  getUserLedgerHistory,
  getUserWalletSummary,
  postTransaction,
} from '../ledger.js';
import {
  asyncHandler,
  checkMaintenanceMode,
  createNotification,
  issueSessionToken,
  parseOrRespond,
  requirePublicAuth,
  revokeAllSubjectSessions,
  revokeSessionByToken,
  writeAuditLog,
} from '../middleware.js';
import { evaluateReferralEligibility } from '../services/referrals.js';

const router = express.Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'RATE_LIMITED', message: 'Too many authentication attempts. Please try again later.' },
});

function serializePublicUser(user) {
  return {
    id: user.id,
    uid10: user.uid_10,
    email: user.email,
    fullName: user.full_name,
    emailVerified: Boolean(user.email_verified),
    referralCode: user.referral_code,
    referralLink: `${config.publicWebBaseUrl}/register?ref=${user.referral_code}`,
    preferredLanguage: user.preferred_language,
    status: user.status,
    authProviders: [
      user.password_hash ? 'EMAIL' : null,
      user.google_sub ? 'GOOGLE' : null,
    ].filter(Boolean),
    createdAt: user.created_at,
  };
}

function issueEmailActionToken(db, userId, tokenType, ttlMs) {
  const rawToken = generateOpaqueToken(32);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs);
  db.prepare(
    `INSERT INTO email_action_tokens (id, user_id, token_type, token_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(generateUuid(), userId, tokenType, sha256Hex(rawToken), expiresAt.toISOString(), now.toISOString());
  return {
    rawToken,
    link:
      tokenType === 'EMAIL_VERIFY'
        ? `${config.publicWebBaseUrl}/verify-email?token=${encodeURIComponent(rawToken)}`
        : `${config.publicWebBaseUrl}/reset-password?token=${encodeURIComponent(rawToken)}`,
    expiresAt: expiresAt.toISOString(),
  };
}

function generateUniqueUid10(db) {
  for (let i = 0; i < 20; i++) {
    const uid = generateUid10();
    if (!db.prepare('SELECT 1 FROM users WHERE uid_10 = ?').get(uid)) return uid;
  }
  throw new Error('Could not generate unique 10-digit UID');
}

function generateUniqueReferralCode(db) {
  for (let i = 0; i < 20; i++) {
    const code = generateReferralCode();
    if (!db.prepare('SELECT 1 FROM users WHERE referral_code = ?').get(code)) return code;
  }
  throw new Error('Could not generate unique referral code');
}

// Public app status / feature flags (no auth required)
router.get('/status', (req, res) => {
  res.json({
    app: 'LUXORA PAY',
    sandboxMode: config.sandboxMode,
    paymentMode: getSetting('payment_mode', 'SANDBOX'),
    registrationEnabled: getBooleanSetting('registration_enabled', true),
    depositsEnabled: getBooleanSetting('deposits_enabled', true),
    withdrawalsEnabled: getBooleanSetting('withdrawals_enabled', true),
    referralsEnabled: getBooleanSetting('referrals_enabled', true),
    maintenanceMode: getBooleanSetting('maintenance_mode', false),
    googleOAuthConfigured: Boolean(config.googleOAuthClientId),
    otpPolicy: 'DISABLED_BY_DESIGN',
    supportedLanguages: ['en', 'hi', 'bn'],
    limits: {
      minDepositPaise: Number(getSetting('min_deposit_paise', '10000')),
      maxDepositPaise: Number(getSetting('max_deposit_paise', '10000000')),
      minWithdrawalPaise: Number(getSetting('min_withdrawal_paise', '10000')),
      maxWithdrawalPaise: Number(getSetting('max_withdrawal_paise', '5000000')),
      dailyWithdrawalLimitPaise: Number(getSetting('daily_withdrawal_limit_paise', '10000000')),
      withdrawalFeePaise: Number(getSetting('withdrawal_fee_paise', '0')),
    },
  });
});

// Email Registration (NO OTP, NO mobile number required)
const registerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(255),
  password: z.string().min(8).max(128),
  referralCode: z.string().trim().max(16).optional(),
  preferredLanguage: z.enum(['en', 'hi', 'bn']).optional(),
});

router.post(
  '/auth/register',
  authLimiter,
  checkMaintenanceMode,
  asyncHandler(async (req, res) => {
    if (!getBooleanSetting('registration_enabled', true)) {
      return res.status(403).json({ error: 'REGISTRATION_DISABLED', message: 'New registrations are currently paused.' });
    }
    const data = parseOrRespond(registerSchema, req.body, res);
    if (!data) return;

    const email = data.email.toLowerCase();
    const db = getDb();
    if (db.prepare('SELECT 1 FROM users WHERE LOWER(email) = ?').get(email)) {
      return res.status(409).json({ error: 'EMAIL_EXISTS', message: 'An account with this email already exists.' });
    }

    let referrer = null;
    if (data.referralCode) {
      referrer = db.prepare('SELECT * FROM users WHERE UPPER(referral_code) = ?').get(data.referralCode.toUpperCase());
    }

    const result = runInTransaction((txDb) => {
      const userId = generateUuid();
      const uid10 = generateUniqueUid10(txDb);
      const refCode = generateUniqueReferralCode(txDb);
      const now = nowIso();
      txDb
        .prepare(
          `INSERT INTO users
             (id, uid_10, email, full_name, password_hash, email_verified, referral_code, referred_by_user_id, preferred_language, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, 'ACTIVE', ?, ?)`,
        )
        .run(
          userId,
          uid10,
          email,
          data.fullName,
          hashPassword(data.password),
          refCode,
          referrer ? referrer.id : null,
          data.preferredLanguage || 'en',
          now,
          now,
        );
      ensureUserLedgerAccounts(txDb, userId);

      if (referrer) {
        txDb
          .prepare(
            `INSERT INTO referral_records (id, referrer_user_id, referred_user_id, reward_paise, status, created_at, updated_at)
             VALUES (?, ?, ?, 0, 'PENDING', ?, ?)`,
          )
          .run(generateUuid(), referrer.id, userId, now, now);
      }

      const verifyLink = issueEmailActionToken(txDb, userId, 'EMAIL_VERIFY', config.emailVerifyTtlMs);
      createNotification(txDb, {
        userId,
        title: 'Welcome to LUXORA PAY',
        body: `Your unique UID is ${uid10}. Please verify your email using the secure link sent to ${email}.`,
        category: 'SECURITY',
      });
      return { userId, verifyLink };
    });

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(result.userId);
    const session = issueSessionToken({
      subjectId: user.id,
      subjectType: 'PUBLIC_USER',
      role: 'PUBLIC_USER',
      appAudience: 'LUXORA_PUBLIC',
      deviceLabel: req.headers['user-agent']?.slice(0, 100),
      ipAddress: req.ip,
    });
    writeAuditLog({
      actorId: user.id,
      actorRole: 'PUBLIC_USER',
      appAudience: 'LUXORA_PUBLIC',
      action: 'USER_REGISTERED',
      targetType: 'USER',
      targetId: user.id,
      details: { uid10: user.uid_10, referred: Boolean(referrer) },
      ipAddress: req.ip,
    });

    res.status(201).json({
      token: session.token,
      expiresAt: session.expiresAt,
      user: serializePublicUser(user),
      // Returned in sandbox/dev mode only for SMTP-free verification testing
      verification: config.isProd ? { sent: true } : { sent: true, devPreviewLink: result.verifyLink.link, devToken: result.verifyLink.rawToken },
    });
  }),
);

// Email + Password Login
const loginSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(128),
});

router.post(
  '/auth/login',
  authLimiter,
  asyncHandler(async (req, res) => {
    const data = parseOrRespond(loginSchema, req.body, res);
    if (!data) return;

    const db = getDb();
    const user = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(data.email.toLowerCase());
    if (!user || !user.password_hash) {
      return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' });
    }
    if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
      return res.status(423).json({ error: 'ACCOUNT_LOCKED', message: 'Account temporarily locked due to failed attempts.' });
    }
    if (!verifyPassword(data.password, user.password_hash)) {
      const fails = Number(user.failed_login_count || 0) + 1;
      const lockUntil = fails >= 5 ? new Date(Date.now() + 15 * 60 * 1000).toISOString() : null;
      db.prepare('UPDATE users SET failed_login_count = ?, locked_until = ?, updated_at = ? WHERE id = ?').run(
        fails,
        lockUntil,
        nowIso(),
        user.id,
      );
      return res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' });
    }
    if (user.status !== 'ACTIVE') {
      return res.status(403).json({ error: 'ACCOUNT_RESTRICTED', message: `Your account is ${user.status.toLowerCase()}.` });
    }

    db.prepare('UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login_at = ?, updated_at = ? WHERE id = ?').run(
      nowIso(),
      nowIso(),
      user.id,
    );
    const session = issueSessionToken({
      subjectId: user.id,
      subjectType: 'PUBLIC_USER',
      role: 'PUBLIC_USER',
      appAudience: 'LUXORA_PUBLIC',
      deviceLabel: req.headers['user-agent']?.slice(0, 100),
      ipAddress: req.ip,
    });
    writeAuditLog({
      actorId: user.id,
      actorRole: 'PUBLIC_USER',
      appAudience: 'LUXORA_PUBLIC',
      action: 'USER_LOGIN',
      targetType: 'USER',
      targetId: user.id,
      ipAddress: req.ip,
    });

    res.json({ token: session.token, expiresAt: session.expiresAt, user: serializePublicUser(user) });
  }),
);

// Google OAuth Sign-In (verifies ID token via Google tokeninfo when configured)
const googleSchema = z.object({
  idToken: z.string().min(20),
  referralCode: z.string().trim().max(16).optional(),
  preferredLanguage: z.enum(['en', 'hi', 'bn']).optional(),
});

router.post(
  '/auth/google',
  authLimiter,
  checkMaintenanceMode,
  asyncHandler(async (req, res) => {
    const data = parseOrRespond(googleSchema, req.body, res);
    if (!data) return;

    if (!config.googleOAuthClientId) {
      return res.status(503).json({
        error: 'GOOGLE_OAUTH_NOT_CONFIGURED',
        message: 'Google OAuth Client ID is not configured on the backend yet. Please configure GOOGLE_OAUTH_CLIENT_ID.',
      });
    }

    const resp = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(data.idToken)}`);
    if (!resp.ok) {
      return res.status(401).json({ error: 'INVALID_GOOGLE_TOKEN', message: 'Google token verification failed.' });
    }
    const profile = await resp.json();
    if (profile.aud !== config.googleOAuthClientId || profile.email_verified !== 'true') {
      return res.status(401).json({ error: 'INVALID_GOOGLE_AUDIENCE', message: 'Google token audience or email verification mismatch.' });
    }

    const db = getDb();
    const email = String(profile.email).toLowerCase();
    let user = db.prepare('SELECT * FROM users WHERE google_sub = ? OR LOWER(email) = ?').get(profile.sub, email);

    if (!user) {
      if (!getBooleanSetting('registration_enabled', true)) {
        return res.status(403).json({ error: 'REGISTRATION_DISABLED', message: 'New registrations are currently paused.' });
      }
      const referrer = data.referralCode
        ? db.prepare('SELECT * FROM users WHERE UPPER(referral_code) = ?').get(data.referralCode.toUpperCase())
        : null;
      const newId = runInTransaction((txDb) => {
        const userId = generateUuid();
        const uid10 = generateUniqueUid10(txDb);
        const refCode = generateUniqueReferralCode(txDb);
        const now = nowIso();
        txDb
          .prepare(
            `INSERT INTO users
               (id, uid_10, email, full_name, google_sub, email_verified, email_verified_at, referral_code, referred_by_user_id, preferred_language, status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, 'ACTIVE', ?, ?)`,
          )
          .run(
            userId,
            uid10,
            email,
            profile.name || email.split('@')[0],
            profile.sub,
            now,
            refCode,
            referrer ? referrer.id : null,
            data.preferredLanguage || 'en',
            now,
            now,
          );
        ensureUserLedgerAccounts(txDb, userId);
        if (referrer) {
          txDb
            .prepare(
              `INSERT INTO referral_records (id, referrer_user_id, referred_user_id, reward_paise, status, created_at, updated_at)
               VALUES (?, ?, ?, 0, 'PENDING', ?, ?)`,
            )
            .run(generateUuid(), referrer.id, userId, now, now);
          evaluateReferralEligibility(txDb, userId);
        }
        return userId;
      });
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(newId);
    } else if (!user.google_sub) {
      db.prepare('UPDATE users SET google_sub = ?, email_verified = 1, email_verified_at = COALESCE(email_verified_at, ?), updated_at = ? WHERE id = ?').run(
        profile.sub,
        nowIso(),
        nowIso(),
        user.id,
      );
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
    }

    if (user.status !== 'ACTIVE') {
      return res.status(403).json({ error: 'ACCOUNT_RESTRICTED', message: `Your account is ${user.status.toLowerCase()}.` });
    }

    const session = issueSessionToken({
      subjectId: user.id,
      subjectType: 'PUBLIC_USER',
      role: 'PUBLIC_USER',
      appAudience: 'LUXORA_PUBLIC',
      deviceLabel: req.headers['user-agent']?.slice(0, 100),
      ipAddress: req.ip,
    });
    res.json({ token: session.token, expiresAt: session.expiresAt, user: serializePublicUser(user) });
  }),
);

// Email verification via secure link token (NO OTP)
router.get('/auth/verify-email', (req, res) => {
  const token = String(req.query.token || '');
  if (!token) return res.status(400).json({ error: 'MISSING_TOKEN', message: 'Verification token is required.' });
  const hash = sha256Hex(token);
  const db = getDb();
  const rec = db
    .prepare('SELECT * FROM email_action_tokens WHERE token_hash = ? AND token_type = ?')
    .get(hash, 'EMAIL_VERIFY');
  if (!rec || rec.used_at || new Date(rec.expires_at).getTime() <= Date.now()) {
    return res.status(400).json({ error: 'INVALID_OR_EXPIRED_LINK', message: 'Verification link is invalid or expired.' });
  }
  runInTransaction((txDb) => {
    const now = nowIso();
    txDb.prepare('UPDATE email_action_tokens SET used_at = ? WHERE id = ?').run(now, rec.id);
    txDb.prepare('UPDATE users SET email_verified = 1, email_verified_at = ?, updated_at = ? WHERE id = ?').run(now, now, rec.user_id);
    evaluateReferralEligibility(txDb, rec.user_id);
    createNotification(txDb, {
      userId: rec.user_id,
      title: 'Email verified',
      body: 'Your email address has been verified successfully.',
      category: 'SECURITY',
    });
  });
  res.json({ verified: true, message: 'Email verified successfully.' });
});

// Resend email verification link
router.post('/auth/resend-verification', requirePublicAuth, (req, res) => {
  if (req.user.email_verified) {
    return res.json({ alreadyVerified: true, message: 'Email is already verified.' });
  }
  const verifyLink = issueEmailActionToken(getDb(), req.user.id, 'EMAIL_VERIFY', config.emailVerifyTtlMs);
  res.json({
    sent: true,
    message: 'A new secure verification link has been issued.',
    ...(config.isProd ? {} : { devPreviewLink: verifyLink.link, devToken: verifyLink.rawToken }),
  });
});

// Forgot password via secure email link (NO OTP)
router.post('/auth/forgot-password', authLimiter, (req, res) => {
  const parsed = z.object({ email: z.string().trim().email() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'INVALID_EMAIL', message: 'Valid email is required.' });
  const db = getDb();
  const user = db.prepare('SELECT * FROM users WHERE LOWER(email) = ?').get(parsed.data.email.toLowerCase());
  let preview = null;
  if (user) {
    const resetLink = issueEmailActionToken(db, user.id, 'PASSWORD_RESET', config.passwordResetTtlMs);
    if (!config.isProd) preview = { devPreviewLink: resetLink.link, devToken: resetLink.rawToken };
    writeAuditLog({
      actorId: user.id,
      actorRole: 'PUBLIC_USER',
      appAudience: 'LUXORA_PUBLIC',
      action: 'PASSWORD_RESET_REQUESTED',
      targetType: 'USER',
      targetId: user.id,
      ipAddress: req.ip,
    });
  }
  // Always return uniform response to prevent email enumeration
  res.json({
    sent: true,
    message: 'If an account matches that email, a secure password reset link has been sent.',
    ...(preview || {}),
  });
});

// Reset password using link token (NO OTP)
router.post('/auth/reset-password', authLimiter, (req, res) => {
  const data = parseOrRespond(
    z.object({ token: z.string().min(16), newPassword: z.string().min(8).max(128) }),
    req.body,
    res,
  );
  if (!data) return;
  const db = getDb();
  const rec = db
    .prepare('SELECT * FROM email_action_tokens WHERE token_hash = ? AND token_type = ?')
    .get(sha256Hex(data.token), 'PASSWORD_RESET');
  if (!rec || rec.used_at || new Date(rec.expires_at).getTime() <= Date.now()) {
    return res.status(400).json({ error: 'INVALID_OR_EXPIRED_LINK', message: 'Reset link is invalid or expired.' });
  }
  runInTransaction((txDb) => {
    const now = nowIso();
    txDb.prepare('UPDATE email_action_tokens SET used_at = ? WHERE id = ?').run(now, rec.id);
    txDb.prepare('UPDATE users SET password_hash = ?, failed_login_count = 0, locked_until = NULL, updated_at = ? WHERE id = ?').run(
      hashPassword(data.newPassword),
      now,
      rec.user_id,
    );
    revokeAllSubjectSessions(rec.user_id, 'PUBLIC_USER');
  });
  res.json({ reset: true, message: 'Password updated successfully. Please log in with your new password.' });
});

router.post('/auth/logout', requirePublicAuth, (req, res) => {
  revokeSessionByToken(req.auth.token, 'LUXORA_PUBLIC');
  res.json({ loggedOut: true });
});

// Profile & preferences
router.get('/me', requirePublicAuth, (req, res) => {
  res.json({
    user: serializePublicUser(req.user),
    wallet: getUserWalletSummary(req.user.id),
  });
});

router.patch('/me/preferences', requirePublicAuth, (req, res) => {
  const data = parseOrRespond(
    z.object({
      fullName: z.string().trim().min(2).max(120).optional(),
      preferredLanguage: z.enum(['en', 'hi', 'bn']).optional(),
    }),
    req.body,
    res,
  );
  if (!data) return;
  const db = getDb();
  db.prepare(
    'UPDATE users SET full_name = COALESCE(?, full_name), preferred_language = COALESCE(?, preferred_language), updated_at = ? WHERE id = ?',
  ).run(data.fullName || null, data.preferredLanguage || null, nowIso(), req.user.id);
  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json({ user: serializePublicUser(updated) });
});

// Wallet & Ledger History
router.get('/wallet', requirePublicAuth, (req, res) => {
  res.json({
    summary: getUserWalletSummary(req.user.id),
    transactions: getUserLedgerHistory(req.user.id, req.query.limit || 50),
  });
});

// Active deposit payment instructions
router.get('/payment-instructions', requirePublicAuth, (req, res) => {
  const accounts = getDb()
    .prepare(
      `SELECT id, account_label AS accountLabel, business_upi_id AS businessUpiId,
              account_holder_name AS accountHolderName, bank_name AS bankName,
              account_number_last4 AS accountNumberLast4, ifsc_code AS ifscCode,
              upi_qr_payload AS upiQrPayload, min_amount_paise AS minAmountPaise,
              max_amount_paise AS maxAmountPaise, is_default AS isDefault
       FROM payment_accounts
       WHERE purpose = 'DEPOSIT' AND is_active = 1
       ORDER BY is_default DESC, updated_at DESC`,
    )
    .all()
    .map((a) => ({ ...a, isDefault: Boolean(a.isDefault) }));
  res.json({
    paymentMode: getSetting('payment_mode', 'SANDBOX'),
    depositsEnabled: getBooleanSetting('deposits_enabled', true),
    accounts,
  });
});

// Deposit requests
router.get('/deposits', requirePublicAuth, (req, res) => {
  const rows = getDb()
    .prepare(
      `SELECT id, request_code AS requestCode, amount_paise AS amountPaise, payment_mode AS paymentMode,
              gateway_order_id AS gatewayOrderId, gateway_payment_id AS gatewayPaymentId,
              utr_reference AS utrReference, status, operator_note AS operatorNote,
              created_at AS createdAt, updated_at AS updatedAt, reviewed_at AS reviewedAt
       FROM deposit_requests WHERE user_id = ? ORDER BY created_at DESC LIMIT 100`,
    )
    .all(req.user.id);
  res.json({ items: rows });
});

router.post('/deposits', requirePublicAuth, checkMaintenanceMode, (req, res) => {
  if (!getBooleanSetting('deposits_enabled', true)) {
    return res.status(403).json({ error: 'DEPOSITS_DISABLED', message: 'Deposits are currently paused.' });
  }
  const data = parseOrRespond(
    z.object({
      amountPaise: z.number().int().positive(),
      paymentAccountId: z.string().optional(),
      paymentMode: z.enum(['SANDBOX_GATEWAY', 'UPI_INTENT', 'BANK_TRANSFER']).default('SANDBOX_GATEWAY'),
    }),
    req.body,
    res,
  );
  if (!data) return;

  const db = getDb();
  let paymentAcct = null;
  if (data.paymentAccountId) {
    paymentAcct = db
      .prepare("SELECT * FROM payment_accounts WHERE id = ? AND purpose = 'DEPOSIT' AND is_active = 1")
      .get(data.paymentAccountId);
    if (!paymentAcct) return res.status(404).json({ error: 'PAYMENT_ACCOUNT_NOT_FOUND', message: 'Selected payment account is unavailable.' });
  } else {
    paymentAcct = db
      .prepare("SELECT * FROM payment_accounts WHERE purpose = 'DEPOSIT' AND is_active = 1 ORDER BY is_default DESC, updated_at DESC LIMIT 1")
      .get();
  }

  const minPaise = paymentAcct ? Number(paymentAcct.min_amount_paise) : Number(getSetting('min_deposit_paise', '10000'));
  const maxPaise = paymentAcct ? Number(paymentAcct.max_amount_paise) : Number(getSetting('max_deposit_paise', '10000000'));
  if (data.amountPaise < minPaise || data.amountPaise > maxPaise) {
    return res.status(400).json({
      error: 'AMOUNT_OUT_OF_RANGE',
      message: `Deposit amount must be between ₹${(minPaise / 100).toFixed(2)} and ₹${(maxPaise / 100).toFixed(2)}.`,
    });
  }

  const id = generateUuid();
  const requestCode = generateCode('DEP', 8);
  const gatewayOrderId = data.paymentMode === 'SANDBOX_GATEWAY' ? generateCode('ORD_SBX', 10) : null;
  const now = nowIso();

  db.prepare(
    `INSERT INTO deposit_requests
       (id, request_code, user_id, payment_account_id, amount_paise, payment_mode, gateway_order_id, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?)`,
  ).run(id, requestCode, req.user.id, paymentAcct ? paymentAcct.id : null, data.amountPaise, data.paymentMode, gatewayOrderId, now, now);

  writeAuditLog({
    actorId: req.user.id,
    actorRole: 'PUBLIC_USER',
    appAudience: 'LUXORA_PUBLIC',
    action: 'DEPOSIT_CREATED',
    targetType: 'DEPOSIT',
    targetId: id,
    details: { requestCode, amountPaise: data.amountPaise, paymentMode: data.paymentMode },
    ipAddress: req.ip,
  });

  res.status(201).json({
    deposit: {
      id,
      requestCode,
      amountPaise: data.amountPaise,
      paymentMode: data.paymentMode,
      gatewayOrderId,
      status: 'PENDING',
      createdAt: now,
    },
    instructions: paymentAcct
      ? {
          accountLabel: paymentAcct.account_label,
          businessUpiId: paymentAcct.business_upi_id,
          accountHolderName: paymentAcct.account_holder_name,
          bankName: paymentAcct.bank_name,
          accountNumberLast4: paymentAcct.account_number_last4,
          ifscCode: paymentAcct.ifsc_code,
          upiQrPayload: paymentAcct.upi_qr_payload,
        }
      : null,
  });
});

// Submit transaction reference / UTR (moves to AWAITING_REVIEW; duplicate UTR strictly rejected!)
router.post('/deposits/:id/submit-reference', requirePublicAuth, (req, res) => {
  const data = parseOrRespond(
    z.object({ utrReference: z.string().trim().min(6).max(64).regex(/^[A-Za-z0-9_-]+$/) }),
    req.body,
    res,
  );
  if (!data) return;
  const db = getDb();
  const dep = db.prepare('SELECT * FROM deposit_requests WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!dep) return res.status(404).json({ error: 'DEPOSIT_NOT_FOUND', message: 'Deposit request not found.' });
  if (dep.status !== 'PENDING') {
    return res.status(409).json({ error: 'INVALID_STATUS', message: `Cannot submit reference in status ${dep.status}.` });
  }
  const dup = db.prepare('SELECT id FROM deposit_requests WHERE UPPER(utr_reference) = ?').get(data.utrReference.toUpperCase());
  if (dup) {
    return res.status(409).json({ error: 'DUPLICATE_REFERENCE', message: 'This transaction reference has already been submitted.' });
  }
  const now = nowIso();
  db.prepare(
    "UPDATE deposit_requests SET utr_reference = ?, status = 'AWAITING_REVIEW', updated_at = ? WHERE id = ?",
  ).run(data.utrReference.toUpperCase(), now, dep.id);

  createNotification(db, {
    userId: req.user.id,
    title: 'Deposit reference submitted',
    body: `Reference ${data.utrReference.toUpperCase()} for ${dep.request_code} is awaiting backend verification. Funds are credited only after verification.`,
    category: 'DEPOSIT',
  });
  res.json({ id: dep.id, status: 'AWAITING_REVIEW', utrReference: data.utrReference.toUpperCase() });
});

// Sandbox gateway verification endpoint (simulates signed gateway webhook — disabled in production!)
router.post('/deposits/:id/sandbox-verify', requirePublicAuth, (req, res) => {
  if (!config.sandboxMode) {
    return res.status(403).json({ error: 'SANDBOX_DISABLED', message: 'Sandbox payment confirmation is disabled in production.' });
  }
  const db = getDb();
  const dep = db.prepare('SELECT * FROM deposit_requests WHERE id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (!dep) return res.status(404).json({ error: 'DEPOSIT_NOT_FOUND', message: 'Deposit request not found.' });
  if (dep.status === 'APPROVED') {
    return res.status(409).json({ error: 'ALREADY_CREDITED', message: 'This deposit has already been verified and credited.' });
  }
  if (dep.status !== 'PENDING' || dep.payment_mode !== 'SANDBOX_GATEWAY') {
    return res.status(400).json({ error: 'INVALID_SANDBOX_DEPOSIT', message: 'Only pending sandbox gateway deposits can be auto-verified.' });
  }

  const gatewayPaymentId = generateCode('PAY_SBX', 10);
  const result = runInTransaction((txDb) => {
    ensureUserLedgerAccounts(txDb, req.user.id);
    const ltx = postTransaction(txDb, {
      txType: 'DEPOSIT_APPROVED',
      description: `Verified sandbox gateway deposit ${dep.request_code}`,
      idempotencyKey: `deposit-approve:${dep.id}`,
      actorId: req.user.id,
      actorRole: 'SANDBOX_GATEWAY',
      metadata: { depositId: dep.id, gatewayPaymentId },
      entries: [
        { accountCode: 'SYSTEM_DEPOSIT_CLEARING', side: 'DEBIT', amountPaise: dep.amount_paise },
        { accountCode: `USER_AVAILABLE:${req.user.id}`, side: 'CREDIT', amountPaise: dep.amount_paise },
      ],
    });
    const now = nowIso();
    txDb
      .prepare(
        `UPDATE deposit_requests
         SET gateway_payment_id = ?, utr_reference = COALESCE(utr_reference, ?), status = 'APPROVED',
             ledger_transaction_id = ?, reviewed_at = ?, operator_note = 'Verified via SANDBOX gateway', updated_at = ?
         WHERE id = ?`,
      )
      .run(gatewayPaymentId, gatewayPaymentId, ltx.id, now, now, dep.id);
    createNotification(txDb, {
      userId: req.user.id,
      title: 'Deposit credited (Sandbox)',
      body: `₹${(dep.amount_paise / 100).toFixed(2)} has been verified and credited to your LUXORA PAY wallet (${dep.request_code}).`,
      category: 'DEPOSIT',
    });
    return ltx;
  });

  res.json({
    id: dep.id,
    status: 'APPROVED',
    gatewayPaymentId,
    ledgerReference: result.reference_code,
    wallet: getUserWalletSummary(req.user.id),
  });
});

// User withdrawal destinations (encrypted at rest, masked in response)
router.get('/withdrawal-destinations', requirePublicAuth, (req, res) => {
  const rows = getDb()
    .prepare(
      `SELECT id, destination_type AS destinationType, account_holder_name AS accountHolderName,
              bank_name AS bankName, account_number_last4 AS accountNumberLast4,
              ifsc_code AS ifscCode, upi_id_masked AS upiIdMasked,
              is_verified AS isVerified, is_active AS isActive, created_at AS createdAt
       FROM user_withdrawal_destinations
       WHERE user_id = ? AND is_active = 1 ORDER BY created_at DESC`,
    )
    .all(req.user.id)
    .map((d) => ({
      ...d,
      maskedAccountNumber: d.accountNumberLast4 ? `••••••${d.accountNumberLast4}` : null,
      isVerified: Boolean(d.isVerified),
      isActive: Boolean(d.isActive),
    }));
  res.json({ items: rows });
});

router.post('/withdrawal-destinations', requirePublicAuth, (req, res) => {
  const data = parseOrRespond(
    z.discriminatedUnion('destinationType', [
      z.object({
        destinationType: z.literal('BANK'),
        accountHolderName: z.string().trim().min(2).max(120),
        bankName: z.string().trim().min(2).max(120),
        accountNumber: z.string().trim().regex(/^[0-9]{8,20}$/),
        ifscCode: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/),
      }),
      z.object({
        destinationType: z.literal('UPI'),
        accountHolderName: z.string().trim().min(2).max(120),
        upiId: z.string().trim().regex(/^[a-zA-Z0-9._-]{2,64}@[a-zA-Z]{2,32}$/),
      }),
    ]),
    req.body,
    res,
  );
  if (!data) return;

  const id = generateUuid();
  const now = nowIso();
  if (data.destinationType === 'BANK') {
    const last4 = data.accountNumber.slice(-4);
    getDb()
      .prepare(
        `INSERT INTO user_withdrawal_destinations
           (id, user_id, destination_type, account_holder_name, bank_name, account_number_enc, account_number_last4, ifsc_code, is_verified, is_active, created_at)
         VALUES (?, ?, 'BANK', ?, ?, ?, ?, ?, 0, 1, ?)`,
      )
      .run(id, req.user.id, data.accountHolderName, data.bankName, encryptField(data.accountNumber), last4, data.ifscCode, now);
    return res.status(201).json({
      destination: {
        id,
        destinationType: 'BANK',
        accountHolderName: data.accountHolderName,
        bankName: data.bankName,
        maskedAccountNumber: maskAccountNumber(data.accountNumber),
        ifscCode: data.ifscCode,
        isVerified: false,
      },
    });
  } else {
    const masked = maskUpiId(data.upiId);
    getDb()
      .prepare(
        `INSERT INTO user_withdrawal_destinations
           (id, user_id, destination_type, account_holder_name, upi_id_enc, upi_id_masked, is_verified, is_active, created_at)
         VALUES (?, ?, 'UPI', ?, ?, ?, 0, 1, ?)`,
      )
      .run(id, req.user.id, data.accountHolderName, encryptField(data.upiId), masked, now);
    return res.status(201).json({
      destination: {
        id,
        destinationType: 'UPI',
        accountHolderName: data.accountHolderName,
        upiIdMasked: masked,
        isVerified: false,
      },
    });
  }
});

// Withdrawals (checks available payable balance & places immutable hold entry!)
router.get('/withdrawals', requirePublicAuth, (req, res) => {
  const rows = getDb()
    .prepare(
      `SELECT wr.id, wr.request_code AS requestCode, wr.gross_amount_paise AS grossAmountPaise,
              wr.fee_paise AS feePaise, wr.net_amount_paise AS netAmountPaise,
              wr.status, wr.payout_reference AS payoutReference, wr.payout_note AS payoutNote,
              wr.created_at AS createdAt, wr.completed_at AS completedAt,
              d.destination_type AS destinationType, d.account_holder_name AS accountHolderName,
              d.account_number_last4 AS accountNumberLast4, d.upi_id_masked AS upiIdMasked
       FROM withdrawal_requests wr
       JOIN user_withdrawal_destinations d ON d.id = wr.destination_id
       WHERE wr.user_id = ?
       ORDER BY wr.created_at DESC LIMIT 100`,
    )
    .all(req.user.id);
  res.json({ items: rows });
});

router.post('/withdrawals', requirePublicAuth, checkMaintenanceMode, (req, res) => {
  if (!getBooleanSetting('withdrawals_enabled', true)) {
    return res.status(403).json({ error: 'WITHDRAWALS_DISABLED', message: 'Withdrawals are currently paused.' });
  }
  const data = parseOrRespond(
    z.object({
      amountPaise: z.number().int().positive(),
      destinationId: z.string().min(1),
    }),
    req.body,
    res,
  );
  if (!data) return;

  const db = getDb();
  const dest = db
    .prepare('SELECT * FROM user_withdrawal_destinations WHERE id = ? AND user_id = ? AND is_active = 1')
    .get(data.destinationId, req.user.id);
  if (!dest) return res.status(404).json({ error: 'DESTINATION_NOT_FOUND', message: 'Withdrawal destination not found.' });

  const minPaise = Number(getSetting('min_withdrawal_paise', '10000'));
  const maxPaise = Number(getSetting('max_withdrawal_paise', '5000000'));
  const dailyLimitPaise = Number(getSetting('daily_withdrawal_limit_paise', '10000000'));
  const feePaise = Math.max(0, Number(getSetting('withdrawal_fee_paise', '0')));

  if (data.amountPaise < minPaise || data.amountPaise > maxPaise) {
    return res.status(400).json({
      error: 'AMOUNT_OUT_OF_RANGE',
      message: `Withdrawal must be between ₹${(minPaise / 100).toFixed(2)} and ₹${(maxPaise / 100).toFixed(2)}.`,
    });
  }
  if (data.amountPaise <= feePaise) {
    return res.status(400).json({ error: 'AMOUNT_BELOW_FEE', message: 'Withdrawal amount must exceed the processing fee.' });
  }

  const todayPrefix = nowIso().slice(0, 10);
  const todayAgg = db
    .prepare(
      `SELECT COALESCE(SUM(gross_amount_paise), 0) AS total FROM withdrawal_requests
       WHERE user_id = ? AND status != 'REJECTED' AND substr(created_at, 1, 10) = ?`,
    )
    .get(req.user.id, todayPrefix);
  if (Number(todayAgg.total) + data.amountPaise > dailyLimitPaise) {
    return res.status(400).json({
      error: 'DAILY_LIMIT_EXCEEDED',
      message: `Daily withdrawal limit of ₹${(dailyLimitPaise / 100).toFixed(2)} would be exceeded.`,
    });
  }

  const netPaise = data.amountPaise - feePaise;
  const wdId = generateUuid();
  const requestCode = generateCode('WDR', 8);

  const created = runInTransaction((txDb) => {
    ensureUserLedgerAccounts(txDb, req.user.id);
    const available = getAccountBalancePaise(txDb, `USER_AVAILABLE:${req.user.id}`);
    if (available < data.amountPaise) {
      const err = new Error('Insufficient available payable balance.');
      err.statusCode = 400;
      err.code = 'INSUFFICIENT_BALANCE';
      throw err;
    }

    const holdTx = postTransaction(txDb, {
      txType: 'WITHDRAWAL_REQUESTED',
      description: `Hold for withdrawal request ${requestCode}`,
      idempotencyKey: `withdrawal-hold:${wdId}`,
      actorId: req.user.id,
      actorRole: 'PUBLIC_USER',
      metadata: { withdrawalId: wdId, requestCode },
      entries: [
        { accountCode: `USER_AVAILABLE:${req.user.id}`, side: 'DEBIT', amountPaise: data.amountPaise },
        { accountCode: `USER_PENDING_WITHDRAWAL:${req.user.id}`, side: 'CREDIT', amountPaise: data.amountPaise },
      ],
    });
    const now = nowIso();
    txDb
      .prepare(
        `INSERT INTO withdrawal_requests
           (id, request_code, user_id, destination_id, gross_amount_paise, fee_paise, net_amount_paise, status, hold_ledger_tx_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', ?, ?, ?)`,
      )
      .run(wdId, requestCode, req.user.id, dest.id, data.amountPaise, feePaise, netPaise, holdTx.id, now, now);

    createNotification(txDb, {
      userId: req.user.id,
      title: 'Withdrawal request submitted',
      body: `Your request ${requestCode} for ₹${(data.amountPaise / 100).toFixed(2)} (net ₹${(netPaise / 100).toFixed(2)}) is awaiting review and bank/UPI payout.`,
      category: 'WITHDRAWAL',
    });
    return { holdRef: holdTx.reference_code, now };
  });

  res.status(201).json({
    withdrawal: {
      id: wdId,
      requestCode,
      grossAmountPaise: data.amountPaise,
      feePaise,
      netAmountPaise: netPaise,
      status: 'PENDING',
      ledgerReference: created.holdRef,
      createdAt: created.now,
    },
    wallet: getUserWalletSummary(req.user.id),
  });
});

// Referrals (transparent, flat, non-pyramid)
router.get('/referrals', requirePublicAuth, (req, res) => {
  const db = getDb();
  const records = db
    .prepare(
      `SELECT r.id, r.reward_paise AS rewardPaise, r.status, r.eligibility_reason AS eligibilityReason,
              r.created_at AS createdAt, r.updated_at AS updatedAt, u.uid_10 AS referredUid10, u.full_name AS referredName
       FROM referral_records r
       JOIN users u ON u.id = r.referred_user_id
       WHERE r.referrer_user_id = ?
       ORDER BY r.created_at DESC`,
    )
    .all(req.user.id);
  const wallet = getUserWalletSummary(req.user.id);
  res.json({
    referralCode: req.user.referral_code,
    referralLink: `${config.publicWebBaseUrl}/register?ref=${req.user.referral_code}`,
    referralsEnabled: getBooleanSetting('referrals_enabled', true),
    rewardPerVerifiedReferralPaise: Number(getSetting('referral_reward_paise', '2500')),
    monthlyCap: Number(getSetting('referral_monthly_cap', '10')),
    totalReferralCount: records.length,
    eligibleRewardsPaise: wallet.eligibleRewardsPaise,
    complianceNotice:
      'LUXORA PAY offers a flat, capped promotional reward only after a referred user verifies their email. No deposit commissions, multi-level rewards, or guaranteed returns exist.',
    history: records,
  });
});

router.post('/referrals/claim', requirePublicAuth, (req, res) => {
  const result = runInTransaction((txDb) => {
    ensureUserLedgerAccounts(txDb, req.user.id);
    const eligible = getAccountBalancePaise(txDb, `USER_REWARDS_PAYABLE:${req.user.id}`);
    if (eligible <= 0) {
      const err = new Error('No eligible referral rewards available to claim.');
      err.statusCode = 400;
      err.code = 'NO_ELIGIBLE_REWARDS';
      throw err;
    }
    const ltx = postTransaction(txDb, {
      txType: 'REFERRAL_REWARD_CLAIMED',
      description: 'Claimed eligible flat referral rewards to available INR balance',
      idempotencyKey: `referral-claim:${req.user.id}:${Date.now()}`,
      actorId: req.user.id,
      actorRole: 'PUBLIC_USER',
      entries: [
        { accountCode: `USER_REWARDS_PAYABLE:${req.user.id}`, side: 'DEBIT', amountPaise: eligible },
        { accountCode: `USER_AVAILABLE:${req.user.id}`, side: 'CREDIT', amountPaise: eligible },
      ],
    });
    txDb
      .prepare("UPDATE referral_records SET status = 'CLAIMED', claim_ledger_tx_id = ?, updated_at = ? WHERE referrer_user_id = ? AND status = 'ELIGIBLE'")
      .run(ltx.id, nowIso(), req.user.id);
    createNotification(txDb, {
      userId: req.user.id,
      title: 'Referral rewards claimed',
      body: `₹${(eligible / 100).toFixed(2)} in eligible rewards has been transferred to your available balance.`,
      category: 'REFERRAL',
    });
    return { claimedPaise: eligible, referenceCode: ltx.reference_code };
  });
  res.json({ ...result, wallet: getUserWalletSummary(req.user.id) });
});

// Notifications
router.get('/notifications', requirePublicAuth, (req, res) => {
  const items = getDb()
    .prepare(
      'SELECT id, title, body, category, is_read AS isRead, created_at AS createdAt FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 100',
    )
    .all(req.user.id)
    .map((n) => ({ ...n, isRead: Boolean(n.isRead) }));
  res.json({ items });
});

router.post('/notifications/:id/read', requirePublicAuth, (req, res) => {
  getDb().prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(req.params.id, req.user.id);
  res.json({ ok: true });
});

// Support tickets
router.get('/support', requirePublicAuth, (req, res) => {
  const items = getDb()
    .prepare(
      'SELECT id, ticket_code AS ticketCode, subject, message, status, admin_reply AS adminReply, created_at AS createdAt, updated_at AS updatedAt FROM support_tickets WHERE user_id = ? ORDER BY created_at DESC',
    )
    .all(req.user.id);
  res.json({ items });
});

router.post('/support', requirePublicAuth, (req, res) => {
  const data = parseOrRespond(
    z.object({ subject: z.string().trim().min(3).max(160), message: z.string().trim().min(5).max(2000) }),
    req.body,
    res,
  );
  if (!data) return;
  const id = generateUuid();
  const ticketCode = generateCode('TKT', 6);
  const now = nowIso();
  getDb()
    .prepare(
      "INSERT INTO support_tickets (id, ticket_code, user_id, subject, message, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 'OPEN', ?, ?)",
    )
    .run(id, ticketCode, req.user.id, data.subject, data.message, now, now);
  res.status(201).json({ ticket: { id, ticketCode, subject: data.subject, status: 'OPEN', createdAt: now } });
});

export default router;
