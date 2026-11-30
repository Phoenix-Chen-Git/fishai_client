import { createRequire } from 'node:module';
const { chromium } = createRequire('/opt/homebrew/lib/node_modules/')('playwright');
const b = await chromium.launch(); const pg = await (await b.newContext()).newPage();
await pg.goto(process.argv[2] || 'http://localhost:3100/new'); await pg.waitForTimeout(Number(process.argv[3] || 7000));
const t = await pg.evaluate(() => document.body.innerText);
console.log(/ran into a problem/.test(t) ? 'CRASH' : /Couldn’t finish|unavailable/.test(t) ? 'BOOTFAIL' : 'OK', '|', t.replace(/\s+/g, ' ').slice(0, 160));
await pg.screenshot({ path: 'logs/check.png' }); await b.close();
