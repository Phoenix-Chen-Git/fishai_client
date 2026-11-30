// Types a message in the composer and submits it, to see which backend calls the UI makes.
import { createRequire } from 'node:module';
const { chromium } = createRequire('/opt/homebrew/lib/node_modules/')('playwright');
const b = await chromium.launch();
const pg = await (await b.newContext({ viewport: { width: 1512, height: 861 } })).newPage();
const ext = new Set();
pg.on('request', r => { const u = new URL(r.url()); if (u.origin !== 'http://localhost:3100' && !r.url().startsWith('data:')) ext.add(u.origin); });
await pg.goto('http://localhost:3100/new'); await pg.waitForTimeout(5000);
await pg.click('[contenteditable="true"]').catch(e => console.log('click failed', e.message.slice(0,80)));
await pg.keyboard.type('hello');
await pg.keyboard.press('Enter');
await pg.waitForTimeout(5000);
await pg.screenshot({ path: 'logs/send.png' });
console.log('url after send:', pg.url()); console.log('external origins:', [...ext]);
await b.close();
