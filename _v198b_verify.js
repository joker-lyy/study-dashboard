const { chromium } = require("playwright-core");
(async () => {
  const b = await chromium.launch({ channel: "msedge", headless: true });
  const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
  await p.goto("http://localhost:8806/index.html");
  for (let i = 0; i < 90; i++) {
    if (await p.evaluate(() => typeof DATA !== "undefined" && DATA && !!DATA.categories)) break;
    await p.waitForTimeout(1000);
  }
  await p.waitForTimeout(2500);
  await p.evaluate(() => { state.tab = "新加盟商培训"; state.planIdx = 0; state.range = "全部"; render(); });
  await p.waitForTimeout(800);
  const opts = await p.evaluate(() => [...document.querySelectorAll("#main select option")].map(o => o.textContent.trim()));
  // 逐期验证 176~180 都有数据
  const checks = await p.evaluate(() => {
    const sel = document.querySelector("#main select");
    const out = [];
    for (let n = 176; n <= 180; n++) {
      const i = [...sel.options].findIndex(o => o.textContent.includes(n + "期"));
      if (i < 0) { out.push(n + "期:不在列表"); continue; }
    }
    return out;
  });
  const datas = [];
  for (let n = 176; n <= 180; n++) {
    const d = await p.evaluate(nn => {
      const sel = document.querySelector("#main select");
      const i = [...sel.options].findIndex(o => o.textContent.includes(nn + "期"));
      if (i < 0) return null;
      sel.selectedIndex = i; sel.dispatchEvent(new Event("change"));
      return true;
    }, n);
    await p.waitForTimeout(700);
    const v = await p.evaluate(() => ({
      rows: document.querySelectorAll("#main table tr").length,
      cards: (document.querySelector("#main .card .v") || { innerText: "?" }).innerText
    }));
    datas.push(n + "期: rows=" + v.rows + " 首卡=" + v.cards);
  }
  require("fs").writeFileSync("E:/Rain/WB/WorkBuddy/工具制作/study-dashboard/_v198b_out.txt",
    "选项顺序:\n" + opts.join("\n") + "\n\n逐期数据:\n" + datas.join("\n"));
  await b.close();
})().catch(e => { require("fs").writeFileSync("E:/Rain/WB/WorkBuddy/工具制作/study-dashboard/_v198b_out.txt", "FAIL " + e.message); });
