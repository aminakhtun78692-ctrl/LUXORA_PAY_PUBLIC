import jwt from 'jsonwebtoken';
import { config } from './config.js';
import { generateOpaqueToken, generateUuid, sha256Hex } from './crypto.js';
import { getBooleanSetting, getDb, nowIso } from './db.js';

export function issueSessionToken({ subjectId, subjectType, role, appAudience, deviceLabel, ipAddress }) {
  const secret = config.jwtSecrets[appAudience];
  if (!secret) throw new Error(`Unknown app audience: ${appAudience}`);
  const jti = generateOpaqueToken(24);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + config.accessTokenTtlSec * 1000);

  getDb()
    .prepare(
      `INSERT INTO auth_sessions
         (id, subject_id, subject_type, role, app_audience, token_jti_hash, device_label, ip_address, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      generateUuid(),
      subjectId,
      subjectType,
      role,
      appAudience,
      sha256Hex(jti),
      deviceLabel || null,
      ipAddress || null,
      expiresAt.toISOString(),
      now.toISOString(),
    );

  const token = jwt.sign(
    { sub: subjectId, typ: subjectType, role, jti },
    secret,
    {
      audience: appAudience,
      issuer: 'luxora-pay-api',
      expiresIn: config.accessTokenTtlSec,
    },
  );
  return { token, expiresAt: expiresAt.toISOString() };
}

export function revokeSessionByToken(token, appAudience) {
  try {
    const secret = config.jwtSecrets[appAudience];
    const payload = jwt.verify(token, secret, { audience: appAudience, issuer: 'luxora-pay-api' });
    getDb()
      .prepare('UPDATE auth_sessions SET revoked_at = ? WHERE token_jti_hash = ? AND revoked_at IS NULL')
      .run(nowIso(), sha256Hex(payload.jti));
  } catch {
    // Ignore invalid/expired tokens on logout
  }
}

export function revokeAllSubjectSessions(subjectId, subjectType) {
  getDb()
    .prepare('UPDATE auth_sessions SET revoked_at = ? WHERE subject_id = ? AND subject_type = ? AND revoked_at IS NULL')
    .run(nowIso(), subjectId, subjectType);
}

function authenticateAudience(appAudience, allowedRoles, { allowMustChangePassword = false } = {}) {
  return (req, res, next) => {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'AUTH_REQUIRED', message: 'Missing bearer token' });
    }
    const token = header.slice(7).trim();
    try {
      const payload = jwt.verify(token, config.jwtSecrets[appAudience], {
        audience: appAudience,
        issuer: 'luxora-pay-api',
      });
      if (!allowedRoles.includes(payload.role)) {
        return res.status(403).json({ error: 'FORBIDDEN_ROLE', message: 'Insufficient permissions for this application' });
      }
      const db = getDb();
      const session = db
        .prepare('SELECT * FROM auth_sessions WHERE token_jti_hash = ? AND app_audience = ?')
        .get(sha256Hex(payload.jti), appAudience);
      if (!session || session.revoked_at || new Date(session.expires_at).getTime() <= Date.now()) {
        return res.status(401).json({ error: 'SESSION_EXPIRED', message: 'Session has been revoked or expired' });
      }

      if (appAudience === 'LUXORA_PUBLIC') {
        const user = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.sub);
        if (!user) return res.status(401).json({ error: 'ACCOUNT_NOT_FOUND', message: 'User account not found' });
        if (user.status === 'BLOCKED' || user.status === 'SUSPENDED' || user.status === 'CLOSED') {
          return res.status(403).json({ error: 'ACCOUNT_RESTRICTED', message: `Account is ${user.status.toLowerCase()}` });
        }
        req.user = user;
        req.auth = { id: user.id, role: 'PUBLIC_USER', appAudience, token };
      } else {
        const staff = db.prepare('SELECT * FROM staff_accounts WHERE id = ?').get(payload.sub);
        if (!staff || !staff.is_active) {
          return res.status(403).json({ error: 'STAFF_DISABLED', message: 'Staff account is disabled or missing' });
        }
        if (staff.must_change_password && !allowMustChangePassword) {
          return res.status(403).json({
            error: 'PASSWORD_CHANGE_REQUIRED',
            message: 'You must change your temporary password before accessing this resource',
          });
        }
        req.staff = staff;
        req.auth = { id: staff.id, role: staff.role, appAudience, token };
      }
      next();
    } catch {
      return res.status(401).json({ error: 'INVALID_TOKEN', message: 'Invalid or expired authentication token' });
    }
  };
}

export const requirePublicAuth = authenticateAudience('LUXORA_PUBLIC', ['PUBLIC_USER']);
export const requireWalletAuth = authenticateAudience('LUXORA_WALLET', ['WALLET_OPERATOR']);
export const requireWalletAuthAllowPwChange = authenticateAudience('LUXORA_WALLET', ['WALLET_OPERATOR'], {
  allowMustChangePassword: true,
});
export const requireAdminAuth = authenticateAudience('LUXORA_ADMIN', ['ADMIN', 'SUPER_ADMIN']);
export const requireAdminAuthAllowPwChange = authenticateAudience('LUXORA_ADMIN', ['ADMIN', 'SUPER_ADMIN'], {
  allowMustChangePassword: true,
});
export const requireSuperAdmin = authenticateAudience('LUXORA_ADMIN', ['SUPER_ADMIN']);

export function checkMaintenanceMode(req, res, next) {
  if (getBooleanSetting('maintenance_mode', false)) {
    return res.status(503).json({
      error: 'MAINTENANCE_MODE',
      message: 'LUXORA PAY is temporarily undergoing scheduled maintenance. Please try again later.',
    });
  }
  next();
}

export function writeAuditLog({ actorId, actorRole, appAudience, action, targetType, targetId, details = {}, ipAddress }) {
  getDb()
    .prepare(
      `INSERT INTO audit_logs
         (id, actor_id, actor_role, app_audience, action, target_type, target_id, details_json, ip_address, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      generateUuid(),
      actorId || null,
      actorRole,
      appAudience,
      action,
      targetType || null,
      targetId || null,
      JSON.stringify(details),
      ipAddress || null,
      nowIso(),
    );
}

export function createNotification(db, { userId, title, body, category }) {
  db.prepare(
    `INSERT INTO notifications (id, user_id, title, body, category, is_read, created_at)
     VALUES (?, ?, ?, ?, ?, 0, ?)`,
  ).run(generateUuid(), userId, title, body, category, nowIso());
}

export function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

export function parseOrRespond(schema, payload, res) {
  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    res.status(400).json({
      error: 'VALIDATION_ERROR',
      message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      issues: parsed.error.issues,
    });
    return null;
  }
  return parsed.data;
}
