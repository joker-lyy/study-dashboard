const { chromium } = require("playwright-core");
(async () => {
  const b = await chromium.launch({ channel: "msedge", headless: true });
  const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
  await p.goto("http://localhost:8806/index.html");
  for (let i = 0; i < 90; i++) {
    if (await p.evaluate(() => typeof DATA !== "undefined" && DATA && !!DATA.categories)) break;
    await p.waitForTimeout(1000);
  }
  await p.evaluate(() => { state.tab = "离职管理档案"; render(); });
  await p.waitForTimeout(800);
  const before = await p.evaluate(() => ({
    total: (document.body.innerText.match(/离职员工（(\d+[\d/]* 人)/) || [])[1] || "",
    rows: [...document.querySelectorAll("#main table tr")].filter(r => r.querySelector("td")).length,
    hasSearch: !!document.querySelector("#main input[placeholder*='姓名']")
  }));
  // 输入搜索词（模拟真实输入触发 oninput）
  await p.fill("#main input[placeholder*='姓名']", "陈");
  await p.waitForTimeout(600);
  const after = await p.evaluate(() => ({
    count: (document.body.innerText.match(/离职员工（(\d+\/\d+ 人)/) || [])[1] || "",
    names: [...document.querySelectorAll("#main table td b")].map(x => x.innerText)
  }));
  // 清空恢复
  await p.fill("#main input[placeholder*='姓名']", "");
  await p.waitForTimeout(600);
  const cleared = await p.evaluate(() =>
    [...document.querySelectorAll("#main table tr")].filter(r => r.querySelector("td")).length);
  console.log(JSON.stringify({ before, after, cleared }, null, 1));
  await b.close();
})().catch(e => { console.error("FAIL", e.message); process.exit(1); });
