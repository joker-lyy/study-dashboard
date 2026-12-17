const { chromium } = require("playwright-core");
(async () => {
  const b = await chromium.launch({ channel: "msedge", headless: true });
  const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
  await p.goto("http://localhost:8806/index.html");
  for (let i = 0; i < 90; i++) {
    if (await p.evaluate(() => typeof DATA !== "undefined" && DATA && !!DATA.categories)) break;
    await p.waitForTimeout(1000);
  }
  await p.waitForTimeout(2500); // 等 archive 合并
  await p.evaluate(() => { state.tab = "新加盟商培训"; state.planIdx = 0; state.range = "全部"; render(); });
  await p.waitForTimeout(800);
  const r = await p.evaluate(() => {
    const sel = document.querySelector("#main select:not([multiple])") || document.querySelector("#main select");
    const opts = sel ? [...sel.options].map(o => o.textContent.trim()) : [];
    const total = (DATA.plans || []).filter(x => /新加盟商培训|门店无忧/.test(x.planName)).map(x => x.planName + " " + x.startDate);
    return { opts, total };
  });
  // 选 177 期看内容
  const idx177 = await p.evaluate(() => {
    const sel = document.querySelector("#main select");
    const i = [...sel.options].findIndex(o => /177期/.test(o.textContent));
    if (i < 0) return { found: false };
    sel.selectedIndex = i; sel.dispatchEvent(new Event("change"));
    return { found: true, optText: sel.options[i].textContent };
  });
  await p.waitForTimeout(1000);
  const view = await p.evaluate(() => ({
    cards: [...document.querySelectorAll("#main .card")].map(c => c.innerText.replace(/\n/g, " ").slice(0, 30)),
    rows: document.querySelectorAll("#main table tr").length,
    emptyBoxes: [...document.querySelectorAll("#main .empty")].map(e => e.innerText.slice(0, 60))
  }));
  require("fs").writeFileSync("E:/Rain/WB/WorkBuddy/工具制作/study-dashboard/_v199_out.txt", JSON.stringify({ r, idx177, view }, null, 1));
  await b.close();
})().catch(e => { require("fs").writeFileSync("E:/Rain/WB/WorkBuddy/工具制作/study-dashboard/_v199_out.txt", "FAIL " + e.message); });
