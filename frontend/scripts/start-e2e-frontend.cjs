const { spawn } = require('child_process');

const env = {
  ...process.env,
  VITE_PORT: process.env.VITE_PORT || '4174',
  VITE_HMR_CLIENT_PORT: process.env.VITE_HMR_CLIENT_PORT || '4174',
  VITE_API_PROXY_TARGET: process.env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:3300',
  VITE_E2E_TEST_USER_JSON:
    process.env.VITE_E2E_TEST_USER_JSON || JSON.stringify({ id: 111, first_name: 'E2E', username: 'e2e_admin' }),
};

const child = spawn('npx', ['vite', '--host', '127.0.0.1', '--port', env.VITE_PORT, '--strictPort'], {
  stdio: 'inherit',
  env,
  shell: true,
});

child.on('exit', (code) => process.exit(code ?? 0));

