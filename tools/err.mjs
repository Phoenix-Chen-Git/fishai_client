// Prints every console message / page error that looks like a real failure.
import { createRequire } from 'node:module';
const { chromium } = createRequire('/opt/homebrew/lib/node_modules/')('playwright');
const b = await chromium.launch();
const pg = await (await b.newContext()).newPage();
pg.on('pageerror', (e) => console.log('PAGEERROR', e.message, '\n', (e.stack || '').split('\n').slice(0, 6).join('\n')));
pg.on('console', (m) => {
  const t = m.text();
  if (/Failed to load resource|Download the React/.test(t)) return;
  if (/rror|undefined|null|Cannot|not a function|invalid/i.test(t)) console.log(m.type().toUpperCase(), t.slice(0, 700));
});
await pg.goto(process.argv[2] || 'http://localhost:3100/new');
await pg.waitForTimeout(Number(process.argv[3] || 6000));
await b.close();
