import { createRequire } from 'node:module';
const { chromium } = createRequire('/opt/homebrew/lib/node_modules/')('playwright');
const b = await chromium.launch(); const pg = await (await b.newContext({ viewport: { width: 1512, height: 861 } })).newPage();
pg.on('response', async (r) => {
  const u = r.url();
  if (/chat_conversations\/[0-9a-f-]{36}(\?|\/completion|\/title)/.test(u)) {
    let t = ''; try { t = await r.text(); } catch (e) { t = '<<' + e.message + '>>'; }
    console.log('\n###', r.request().method(), u.replace(/.*chat_conversations\//, '').slice(0, 90), r.status(), '\n', t.slice(0, 1500));
  }
});
await pg.goto('http://localhost:3100/new'); await pg.waitForTimeout(4000);
await pg.click('[contenteditable="true"]'); await pg.keyboard.type('hello'); await pg.keyboard.press('Enter');
await pg.waitForTimeout(6000); await b.close();
