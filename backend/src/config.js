import crypto from 'node:crypto';
import dotenv from 'dotenv';

dotenv.config();

const isProd = process.env.NODE_ENV === 'production';

function resolveSecret(envName, minBytes = 32) {
  const val = process.env[envName];
  if (val && val.length >= minBytes) return val;
  if (isProd) {
    throw new Error(`Missing or weak required secret in production: ${envName}`);
  }
  return crypto.randomBytes(48).toString('hex');
}

function resolveEncKey() {
  const hex = process.env.FIELD_ENCRYPTION_KEY;
  if (hex && /^[0-9a-fA-F]{64}$/.test(hex)) {
    return Buffer.from(hex, 'hex');
  }
  if (isProd) {
    throw new Error('Missing or invalid 64-hex-char FIELD_ENCRYPTION_KEY in production');
  }
  return crypto.createHash('sha256').update('luxora-dev-ephemeral-key-' + process.pid).digest();
}

export const config = {
  port: Number(process.env.PORT || 8080),
  nodeEnv: process.env.NODE_ENV || 'development',
  isProd,
  dbDriver: (process.env.DB_DRIVER || 'sqlite').toLowerCase(),
  sqlitePath: process.env.SQLITE_PATH || './data/luxora_pay.sqlite',
  databaseUrl: process.env.DATABASE_URL || '',
  jwtSecrets: {
    LUXORA_PUBLIC: resolveSecret('JWT_SECRET_PUBLIC'),
    LUXORA_WALLET: resolveSecret('JWT_SECRET_WALLET'),
    LUXORA_ADMIN: resolveSecret('JWT_SECRET_ADMIN'),
  },
  fieldEncryptionKey: resolveEncKey(),
  publicWebBaseUrl: process.env.PUBLIC_WEB_BASE_URL || 'https://app.luxorapay.in',
  googleOAuthClientId: process.env.GOOGLE_OAUTH_CLIENT_ID || '',
  corsOrigins: (process.env.CORS_ORIGINS || 'http://localhost:3000,http://10.0.2.2:8080')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  sandboxMode: process.env.SANDBOX_MODE !== 'false',
  accessTokenTtlSec: 60 * 60 * 4, // 4 hours
  emailVerifyTtlMs: 24 * 60 * 60 * 1000,
  passwordResetTtlMs: 60 * 60 * 1000,
};
