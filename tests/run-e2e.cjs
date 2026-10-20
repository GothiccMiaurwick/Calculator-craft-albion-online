/* eslint-disable @typescript-eslint/no-require-imports */
const { spawn } = require('node:child_process');
const path = require('node:path');

const root = process.cwd();
const nextBin = path.join(root, 'node_modules', 'next', 'dist', 'bin', 'next');
const playwrightCli = path.join(root, 'node_modules', '@playwright', 'test', 'cli.js');
const baseUrl = 'http://127.0.0.1:3100';
const server = spawn(process.execPath, [nextBin, 'start', '--hostname', '127.0.0.1', '--port', '3100'], {
  cwd: root,
  stdio: 'inherit',
  env: process.env,
});

function waitForServer() {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const check = async () => {
      if (server.exitCode !== null) {
        reject(new Error(`Next.js server exited with code ${server.exitCode}`));
        return;
      }
      try {
        await fetch(baseUrl);
        resolve();
      } catch {
        if (Date.now() - startedAt > 60_000) {
          reject(new Error('Timed out waiting for the local Next.js server'));
          return;
        }
        setTimeout(check, 300);
      }
    };
    check();
  });
}

function runPlaywright() {
  return new Promise((resolve, reject) => {
    const runner = spawn(process.execPath, [playwrightCli, 'test', ...process.argv.slice(2)], {
      cwd: root,
      stdio: 'inherit',
      env: process.env,
    });
    runner.once('error', reject);
    runner.once('exit', (code, signal) => resolve(code ?? (signal ? 1 : 0)));
  });
}

(async () => {
  let exitCode = 1;
  try {
    await waitForServer();
    exitCode = await runPlaywright();
  } catch (error) {
    console.error(error);
  } finally {
    server.kill('SIGTERM');
    process.exitCode = exitCode;
  }
})();
