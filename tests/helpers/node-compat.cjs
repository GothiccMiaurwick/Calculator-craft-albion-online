/* eslint-disable @typescript-eslint/no-require-imports */
// Node 24's os.userInfo() fails inside the restricted Windows Codex runtime.
// tsx only needs a stable temporary-directory suffix on Windows.
if (process.platform === 'win32' && typeof process.geteuid !== 'function') {
  process.geteuid = () => 0;
  require('node:os').userInfo = () => ({ username: 'codex' });
  const fs = require('node:fs');
  const path = require('node:path');
  const localTemp = path.join(process.cwd(), 'tests', '.tmp');
  fs.mkdirSync(localTemp, { recursive: true });
  process.env.TEMP = localTemp;
  process.env.TMP = localTemp;
  const preload = require('node:path').resolve(__filename);
  if (!(process.env.NODE_OPTIONS || '').includes(preload)) {
    process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS || ''} --require=${preload}`.trim();
  }
}
