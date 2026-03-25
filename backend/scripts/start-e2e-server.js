const { spawn } = require('child_process');

const env = {
  ...process.env,
  NODE_ENV: process.env.NODE_ENV || 'test',
  E2E_TEST_MODE: 'true',
  BACKEND_PORT: process.env.BACKEND_PORT || '3300',
  DB_HOST: process.env.DB_HOST || '127.0.0.1',
  DB_PORT: process.env.DB_PORT || '5432',
  REDIS_HOST: process.env.REDIS_HOST || '127.0.0.1',
  REDIS_PORT: process.env.REDIS_PORT || '6379',
  DB_USER: process.env.DB_USER || 'beriohabky',
  DB_PASSWORD: process.env.DB_PASSWORD || 'chvetyk_password',
  DB_NAME: process.env.DB_NAME || 'beriohabky_db',
  TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN || 'e2e_dummy_token',
  TELEGRAM_WEBHOOK_SECRET: process.env.TELEGRAM_WEBHOOK_SECRET || 'e2e_dummy_secret',
  API_URL: process.env.API_URL || 'http://127.0.0.1:3300',
  WEBAPP_URL: process.env.WEBAPP_URL || 'http://127.0.0.1:4174',
  CORS_ORIGIN: process.env.CORS_ORIGIN || 'http://127.0.0.1:4174',
  ADMIN_DASH: process.env.ADMIN_DASH || 'true',
  ADMIN_TELEGRAM_IDS: process.env.ADMIN_TELEGRAM_IDS || '111',
  PII_ENCRYPTION_KEY:
    process.env.PII_ENCRYPTION_KEY || '3dZOVbYTKeSjv9/j84hgq4IW3/cIoPhOELUk2u9iGMs=',
  PII_HASH_SALT: process.env.PII_HASH_SALT || 'e2e_salt_value_123',
};

const child = spawn('npx', ['tsx', 'src/index.ts'], {
  stdio: 'inherit',
  env,
  shell: true,
});

child.on('exit', (code) => process.exit(code ?? 0));

