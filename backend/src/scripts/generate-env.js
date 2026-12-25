import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const target = path.resolve(process.cwd(), '.env');
if (fs.existsSync(target) && !process.argv.includes('--force')) {
  console.error('.env already exists. Pass --force to overwrite.');
  process.exit(1);
}

const secret = () => crypto.randomBytes(48).toString('hex');
const encKey = () => crypto.randomBytes(32).toString('hex');
const pgPass = () => crypto.randomBytes(24).toString('base64url');

const content = `PORT=8080
NODE_ENV=production
DB_DRIVER=sqlite
SQLITE_PATH=./data/luxora_pay.sqlite
POSTGRES_PASSWORD=${pgPass()}
DATABASE_URL=postgresql://luxora:REPLACE_WITH_POSTGRES_PASSWORD@postgres:5432/luxora_pay
API_DOMAIN=api.luxorapay.in

JWT_SECRET_PUBLIC=${secret()}
JWT_SECRET_WALLET=${secret()}
JWT_SECRET_ADMIN=${secret()}
FIELD_ENCRYPTION_KEY=${encKey()}

PUBLIC_WEB_BASE_URL=https://app.luxorapay.in
GOOGLE_OAUTH_CLIENT_ID=
CORS_ORIGINS=https://app.luxorapay.in,https://admin.luxorapay.in
SANDBOX_MODE=true
`;

fs.writeFileSync(target, content, { mode: 0o600 });
console.log('Generated secure backend/.env (chmod 600).');
console.log('IMPORTANT: Keep SANDBOX_MODE=true until payment aggregator webhooks, SMTP links, Google OAuth, and legal approvals are live.');
