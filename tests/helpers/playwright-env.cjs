/* eslint-disable @typescript-eslint/no-require-imports */
// Keep Playwright's transform cache inside the writable project workspace.
const fs = require('node:fs');
const path = require('node:path');
const localTemp = path.join(process.cwd(), 'tests', '.tmp');
fs.mkdirSync(localTemp, { recursive: true });
process.env.TEMP = localTemp;
process.env.TMP = localTemp;
