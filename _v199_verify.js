const { chromium } = require('playwright-core');
const fs = require('fs');
const OUT = 'E:/Rain/WB/WorkBuddy/工具制作/study-dashboard/_v199_out.txt';
(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  const errs = [];
  page.on('pageerror', e => errs.push('JSERR: ' + e.message));
  await page.goto('http://localhost:8806/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const res = await page.evaluate(() => {
    const html = document.getElementById('main').innerHTML;
    return { oldHits: (html.match(/南宁兴宁朝阳店/g) || []).length, nameHits: (html.match(/南宁朝阳店/g) || []).length };
  });
  await page.evaluate(() => { const b = [...document.querySelectorAll('button')].find(x => /裂变加盟商培训/.test(x.textContent)); if (b) b.click(); });
  await page.waitForTimeout(1500);
  const res2 = await page.evaluate(() => {
    const html = document.getElementById('main').innerHTML;
    return { oldHits: (html.match(/南宁兴宁朝阳店/g) || []).length, nameHits: (html.match(/南宁朝阳店/g) || []).length };
  });
  fs.writeFileSync(OUT, JSON.stringify({ overview: res, fission: res2, errs }, null, 1));
  await browser.close();
})().catch(e => { fs.writeFileSync(OUT, 'FATAL ' + e.message); process.exit(1); });
