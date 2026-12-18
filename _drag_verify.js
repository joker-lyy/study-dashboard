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
  const getPos = () => page.evaluate(() => { const r = document.getElementById('__mascot').getBoundingClientRect(); return { right: window.innerWidth - r.right, bottom: window.innerHeight - r.bottom }; });
  const p0 = await getPos();
  out.push('default pos: ' + JSON.stringify(p0));
  // drag to middle of screen
  const box = await page.$eval('#__mascot img', el => { const r = el.getBoundingClientRect(); return { x: r.x + 50, y: r.y + 70 }; });
  await page.mouse.move(box.x, box.y);
  await page.mouse.down();
  await page.mouse.move(500, 300, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  const p1 = await getPos();
  out.push('after drag: ' + JSON.stringify(p1) + ' moved: ' + (Math.abs(p1.right - p0.right) > 50));
  // click after drag should NOT show bubble (just-dragged guard)
  const bubble1 = await page.evaluate(() => document.getElementById('__mascot-bubble').classList.contains('show'));
  out.push('bubble right after drag (should be false): ' + bubble1);
  // dblclick to go home immediately
  await page.$eval('#__mascot', el => el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  await page.waitForTimeout(800);
  const p2 = await getPos();
  out.push('after dblclick goHome: ' + JSON.stringify(p2) + ' back: ' + (Math.abs(p2.right - p0.right) < 10 && Math.abs(p2.bottom - p0.bottom) < 10));
  // drag again, verify 10-min timer armed (can't wait 10min; check timer via evaluating none — just confirm no errors)
  await page.screenshot({ path: 'E:/Rain/WB/WorkBuddy/工具制作/study-dashboard/_drag_shot.png' });
  out.push('pageerrors: ' + (errs.join(' | ') || 'none'));
  fs.writeFileSync('E:/Rain/WB/WorkBuddy/工具制作/study-dashboard/_drag_out.txt', out.join('\n'));
  await browser.close();
})();
