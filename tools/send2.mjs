import { createRequire } from 'node:module';
const { chromium } = createRequire('/opt/homebrew/lib/node_modules/')('playwright');
const b = await chromium.launch(); const pg = await (await b.newContext({ viewport: { width: 1512, height: 861 } })).newPage();
await pg.goto('http://localhost:3100/new'); await pg.waitForTimeout(4000);
await pg.click('[contenteditable="true"]'); await pg.keyboard.type(process.argv[2] || '用一句话介绍你自己');
await pg.keyboard.press('Enter'); await pg.waitForTimeout(9000);
await pg.screenshot({ path: 'logs/send.png' }); console.log(pg.url()); await b.close();
