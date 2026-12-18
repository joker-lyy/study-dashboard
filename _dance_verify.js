const { chromium } = require('playwright-core');
const fs = require('fs');
(async () => {
  const out = [];
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.goto('http://localhost:8806/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2000);
  // no walkby class/keyframes remaining
  const walkGone = await page.evaluate(() => !document.querySelector('#__mascot.walkby'));
  out.push('walkby absent: ' + walkGone);
  // trigger dance by waiting is too long; simulate: force dance class and check animation
  const danceAnim = await page.evaluate(() => {
    const pet = document.getElementById('__mascot');
    pet.classList.remove('float'); pet.classList.add('dance');
    const img = pet.querySelector('img');
    return getComputedStyle(img).animationName;
  });
  out.push('dance animation: ' + danceAnim);
  // verify pet stays in same place during dance (position fixed at corner)
  const box = await page.$eval('#__mascot', el => { const r = el.getBoundingClientRect(); return Math.round(r.x) + ',' + Math.round(r.y); });
  await page.waitForTimeout(1300);
  const box2 = await page.$eval('#__mascot', el => { const r = el.getBoundingClientRect(); return Math.round(r.x) + ',' + Math.round(r.y); });
  out.push('pos stable during dance: ' + box + ' -> ' + box2);
  await page.screenshot({ path: 'E:/Rain/WB/WorkBuddy/工具制作/study-dashboard/_dance_shot.png' });
  out.push('pageerrors: ' + (errs.join(' | ') || 'none'));
  fs.writeFileSync('E:/Rain/WB/WorkBuddy/工具制作/study-dashboard/_dance_out.txt', out.join('\n'));
  await browser.close();
})();
