// Loads the local server in headless Chromium and reports problems.
import { createRequire } from 'node:module';
const require = createRequire('/opt/homebrew/lib/node_modules/');
let chromium;
try { ({ chromium } = require('playwright')); } catch { ({ chromium } = require('@playwright/test')); }
const url = process.argv[2] || 'http://localhost:3100/new';
const wait = Number(process.argv[3] || 6000);
const b = await chromium.launch();
const pg = await (await b.newContext({ viewport: { width: 1512, height: 861 } })).newPage();
const external = new Set(), failed = [], errs = [], local = {};
pg.on('request', r => { const u = new URL(r.url()); if (u.origin !== new URL(url).origin && !r.url().startsWith('data:')) external.add(u.origin + u.pathname); else local[u.pathname.startsWith('/api')?'api':'assets']=(local[u.pathname.startsWith('/api')?'api':'assets']||0)+1; });
pg.on('response', r => { if (r.status() >= 400) failed.push(r.status() + ' ' + r.url()); });
pg.on('pageerror', e => errs.push('PAGEERROR ' + e.message.slice(0, 200)));
pg.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text().slice(0, 200)); });
await pg.goto(url, { waitUntil: 'load' }).catch(e => errs.push('GOTO ' + e.message));
await pg.waitForTimeout(wait);
await pg.screenshot({ path: 'logs/probe.png' });
console.log('final url:', pg.url(), '\ntitle:', await pg.title());
console.log('local requests:', local);
console.log('\nEXTERNAL:', [...external].slice(0, 30));
console.log('\nFAILED:', failed.slice(0, 30));
console.log('\nERRORS:', errs.slice(0, 20));
await b.close();
