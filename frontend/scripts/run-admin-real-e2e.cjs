const { spawn } = require('child_process');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..', '..');
const backendDir = path.resolve(repoRoot, 'backend');
const frontendDir = path.resolve(repoRoot, 'frontend');

function run(command, args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      stdio: 'inherit',
      shell: true,
    });
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} ${args.join(' ')} failed with code ${code}`));
    });
  });
}

async function main() {
  await run('docker', ['compose', 'up', '-d', 'postgres', 'redis'], repoRoot);
  await run('npm', ['run', 'migrate'], backendDir);
  await run('npm', ['run', 'seed:e2e'], backendDir);
  await run('npx', ['playwright', 'test', '-c', 'playwright.real.config.ts'], frontendDir);
}

main().catch((error) => {
  // eslint-disable-next-line no-console
  console.error(error.message);
  process.exit(1);
});

