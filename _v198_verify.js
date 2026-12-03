const { chromium } = require("playwright-core");
(async () => {
  const b = await chromium.launch({ channel: "msedge", headless: true });
  const p = await b.newPage();
  await p.goto("http://localhost:8806/index.html");
  for (let i = 0; i < 60; i++) {
    if (await p.evaluate(() => typeof DATA !== "undefined" && DATA && !!DATA.categories)) break;
    await p.waitForTimeout(1000);
  }
  const r = await p.evaluate(() => ({
    guardGone: typeof updWindowLeft === "undefined" && typeof updGuardTick === "undefined",
    manualOk: typeof manualUpdate === "function",
    updFailOk: typeof updFail === "function",
    now: new Date().getHours() + ":" + new Date().getMinutes()
  }));
  // 在自动时段模拟（10:07 正是旧版会被禁的时段）：直接调用 manualUpdate 应走「检查服务」而非弹禁用提示
  // 只验证不再弹「暂不可用」alert —— mock alert 记录文案后调 manualUpdate
  const r2 = await p.evaluate(() => new Promise(res => {
    let alerted = "";
    window.alert = m => { alerted = m; };
    try { manualUpdate(); } catch (e) { alerted = "EXC:" + e.message; }
    setTimeout(() => res({ alerted }), 3000); // 3 秒后看有没有禁用提示（连不上服务会有别的报错属正常）
  }));
  console.log(JSON.stringify({ r, r2 }, null, 1));
  await b.close();
})().catch(e => { console.error("FAIL", e.message); process.exit(1); });
