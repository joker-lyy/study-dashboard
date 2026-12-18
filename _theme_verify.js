const { chromium } = require('playwright-core');
const fs = require('fs');
(async () => {
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const out = [];
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.goto('http://localhost:8808/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(12000);
  // theme.css loaded & applied
  const st = await page.evaluate(() => {
    const h = getComputedStyle(document.querySelector('header'));
    const tabs = document.querySelectorAll('nav.tabs button');
    const tab0 = tabs[0] ? getComputedStyle(tabs[0]) : null;
    const act = document.querySelector('nav.tabs button.active');
    const card = document.querySelector('.card, .sec');
    return {
      headerBg: h.backgroundColor, headerBorder: h.borderBottomWidth + ' ' + h.borderBottomColor,
      tabBorder: tab0 ? tab0.borderTopWidth + ' ' + tab0.borderTopColor : 'none',
      tabShadow: tab0 ? tab0.boxShadow.slice(0, 40) : '',
      activeBg: act ? getComputedStyle(act).backgroundColor : 'none',
      cardBorder: card ? getComputedStyle(card).borderTopWidth + ' ' + getComputedStyle(card).borderTopColor : 'none',
      cardShadow: card ? getComputedStyle(card).boxShadow.slice(0, 40) : '',
      tabsN: tabs.length
    };
  });
  out.push(JSON.stringify(st, null, 1));
  // screenshot for visual check
  await page.screenshot({ path: 'E:/Rain/WB/WorkBuddy/工具制作/study-dashboard/_theme_shot.png' });
  // switch a tab & open a modal to be safe
  const tabBtns = await page.locator('nav.tabs button');
  if (await tabBtns.count() > 1) { await tabBtns.nth(1).click(); await page.waitForTimeout(3000); }
  out.push('js errors: ' + (errs.length ? errs.join(' ; ') : 'none'));
  fs.writeFileSync('E:/Rain/WB/WorkBuddy/工具制作/study-dashboard/_theme_out.txt', out.join('\n'));
  await browser.close();
})().catch(e => { fs.writeFileSync('E:/Rain/WB/WorkBuddy/工具制作/study-dashboard/_theme_out.txt', 'ERR ' + e.message); });
