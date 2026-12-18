const { chromium } = require("playwright-core");
(async () => {
  const b = await chromium.launch({ channel: "msedge", headless: true });
  const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
  const errs = [];
  p.on("pageerror", e => errs.push(e.message));
  await p.goto("http://localhost:8806/index.html");
  for (let i = 0; i < 60; i++) {
    if (await p.evaluate(() => typeof DATA !== "undefined" && DATA && !!DATA.categories)) break;
    await p.waitForTimeout(1000);
  }
  const r = await p.evaluate(() => new Promise(res => {
    // mock 8767 探测成功（不真跑更新）
    const orig = window.fetch;
    window.fetch = (url, o) => String(url).includes("8767/ping") && !String(url).includes("hb=")
      ? Promise.resolve(new Response(JSON.stringify({ ok: true, running: false }), { headers: { "Content-Type": "application/json" } }))
      : orig(url, o).catch(() => new Response("{}", { headers: { "Content-Type": "application/json" } }));
    revealUpdIfLocal(() => {
      const btn = document.getElementById("updateBtn");
      res({ shown: btn.style.display !== "none", text: btn.textContent, errs: window.__errs || [] });
    });
    setTimeout(() => res({ shown: false, timeout: true }), 8000);
  }));
  require("fs").writeFileSync("E:/Rain/WB/WorkBuddy/工具制作/study-dashboard/_v199c_out.txt",
    JSON.stringify({ r, pageErrors: errs }, null, 1));
  await b.close();
})().catch(e => { require("fs").writeFileSync("E:/Rain/WB/WorkBuddy/工具制作/study-dashboard/_v199c_out.txt", "FAIL " + e.message); });
