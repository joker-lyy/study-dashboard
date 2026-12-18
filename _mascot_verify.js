/* verify mascot on study dashboard */
const { chromium } = require('playwright-core');
const fs = require('fs');
(async () => {
  const out = [];
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  await page.goto('http://localhost:8806/index.html', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  const pet = await page.$('#__mascot');
  out.push('pet exists: ' + !!pet);
  if (pet) {
    const vis = await pet.isVisible();
    const box = await pet.boundingBox();
    out.push('visible: ' + vis + ' box: ' + JSON.stringify(box));
    const src = await page.$eval('#__mascot img', el => el.src);
    out.push('img src: ' + src);
    const toggleTxt = await page.$eval('#__mascot-toggle', el => el.textContent);
    out.push('toggle: ' + toggleTxt);
    // click interaction
    await pet.click({ force: true });
    await page.waitForTimeout(500);
    const bubbleShown = await page.$eval('#__mascot-bubble', el => el.classList.contains('show'));
    const bubbleTxt = await page.$eval('#__mascot-bubble', el => el.textContent);
    out.push('bubble shown: ' + bubbleShown + ' text: ' + bubbleTxt);
    // hide/show
    await page.click('#__mascot-toggle');
    const hidden = await page.$eval('#__mascot', el => el.classList.contains('hidden'));
    const toggle2 = await page.$eval('#__mascot-toggle', el => el.textContent);
    out.push('after toggle hidden: ' + hidden + ' toggle: ' + toggle2);
    await page.click('#__mascot-toggle');
    const back = await page.$eval('#__mascot', el => !el.classList.contains('hidden'));
    out.push('recalled: ' + back);
  }
  // screenshot
  await page.screenshot({ path: 'E:/Rain/WB/WorkBuddy/工具制作/study-dashboard/_mascot_shot.png' });
  out.push('pageerrors: ' + (errs.join(' | ') || 'none'));
  fs.writeFileSync('E:/Rain/WB/WorkBuddy/工具制作/study-dashboard/_mascot_out.txt', out.join('\n'));
  await browser.close();
})();
