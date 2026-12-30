/* 学习看板 app.js v9
数据源 data/data.json（fetch_study.py 生成）
一级菜单：概述 / 新加盟商培训 / 裂变加盟商培训 / 线上线下培训 / 员工培训/晋升 / 公开课学习 / 评价管理 / 离职管理档案
评价管理目录：新加盟商培训讲师评价 / 课程满意度调研（含慧运营问卷数据 + H5链接/二维码生成）
任务状态：W=已完成 S=未完成；taskType 3=课程 4=考试 5=作业 7=表单 8=实操
离职员工（empStatus != zc）不参与任何统计，统一归入「离职管理档案」
*/
let DATA = null;
let state = { tab: "概述", cat: null, planIdx: 0, sub: "全部", empFilter: "全部", stageKey: null, range: "本月", rFrom: null, rTo: null, gFilter: "全部",
  promoSub: "学习地图", promoMapIdx: 0, promoSince: "2026-09-01", evalSub: "新加盟商培训讲师评价",
  pRegion: "全部", pGroup: "全部", pStore: "全部", dStatus: "全部", dGroups: {}, dRegions: {} };
const PLAN_EXCLUDE = ["测试", "XX", "xx", "课前准备", "174期", "煲饭"];
const SURVEY_RE = /问卷|调查/; // 调查问卷类计划 → 归入 评价管理·课程满意度调研
const TYPE_NAME = { 3: "必修课", 4: "考试", 5: "作业", 7: "表单", 8: "实操" };

const STATUS_MAP = { 0: ["未开始", "b-gray"], 1: ["进行中", "b-orange"], 2: ["已完成", "b-green"] };
const CORE_CATS = ["新加盟商培训", "裂变加盟商培训", "线上线下培训", "员工培训/晋升"]; // 2026-10-15 概述页新增裂变卡（statEmpsOf 已剔测试门店）

// 从阶段名解析「第N天」（兜底用：stageStats 缺失时按名字推算日期）
function cnDayNum(s) {
  const m = /第([0-9０-９]+)天/.exec(s || "");
  if (m) return parseInt(m[1].replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)), 10);
  const m2 = /第([一二三四五六七八九十]+)天/.exec(s || "");
  if (!m2) return null;
  const cn = m2[1], D = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
  if (cn === "十") return 10;
  let n = 0;
  const i = cn.indexOf("十");
  if (i === -1) return D[cn] || null;
  if (i > 0) n += D[cn[0]] || 0;
  n *= 10;
  if (i < cn.length - 1) n += D[cn[i + 1]] || 0;
  return n;
}
// 周期判断（2026-09-19 统一口径）：与 dueDateOf 同源——一个阶段=一天，
// 应完成日期 ≤ 今天才算已到周期；未到周期的阶段不展示（避免满屏未来"未签到/未考"）。
// ⚠️ 旧版按阶段名「第N天」推算，导致明细表列头日期与阶段完成情况/弹窗（dueDateOf）不一致：
// 182期第四天实际 9-18 完成，明细表却把 9-18 列挂成第五天（用户报障 9-19）。
/* ---------- 排课模板自动鉴别（fix112，参考「加盟商培训日报触发器」的设定）----------
   两种排课模板：
   A. 一天一阶段（182期式）：阶段顺序 = 全局天序（沿用旧口径）。
   B. 一天上下午两阶段（181/183期式）：同一天两个阶段（如第1天上午理论+下午技术），
      阶段名里的「第N天」就是全局天数，不能再按顺序推（否则第二天起全部错位一天）。
   鉴别：阶段名解析出的「第N天」出现重复天号 → 疑似 B；
   用 empDetails 任务完成时间交叉验证两个假设（完成日大多应落在 映射日期 上，与触发器同款验证），
   择分高者；无完成数据时默认 B（近年新模板）。 */
function dateAfterStartN(sd, n) {
  const dt = new Date(sd + "T00:00:00");
  dt.setDate(dt.getDate() + n - 1);
  const pad = x => String(x).padStart(2, "0");
  return dt.getFullYear() + "-" + pad(dt.getMonth() + 1) + "-" + pad(dt.getDate());
}
function stageDayMapOf(p) {
  if (!p) return null;
  if (p.__sdm) return p.__sdm;
  const list = p.stageStats || [];
  const names = list.map(x => x.phaseName || "");
  const days = names.map(n => cnDayNum(n));
  const cnt = {};
  days.forEach(d => { if (d != null) cnt[d] = (cnt[d] || 0) + 1; });
  const hasDup = Object.keys(cnt).some(k => cnt[k] > 1);
  const seqMap = new Map(names.map((n, i) => [n, i + 1]));
  let res;
  if (!hasDup || !p.startDate) {
    res = { mode: "seq", map: seqMap };
  } else {
    // ampm 假设：阶段名「第N天」= 全局天数（无天数后缀的阶段回退顺序号）
    const ampmMap = new Map();
    names.forEach((n, i) => ampmMap.set(n, days[i] != null ? days[i] : i + 1));
    // 完成时间交叉验证：任务完成日 == startDate+(全局天-1) 的比例越高假设越可信
    const score = m => {
      let hit = 0, tot = 0;
      const det0 = p.empDetails || {};
      for (const eid in det0) {
        for (const s of ((det0[eid] || {}).stages || [])) {
          const d = m.get(s.n || "");
          if (d == null) continue;
          const expect = dateAfterStartN(p.startDate, d);
          for (const t of (s.t || [])) {
            const c = String(t[5] || "");
            if (!/^\d{4}-\d{2}-\d{2}/.test(c)) continue;
            tot++;
            if (c.slice(0, 10) === expect) hit++;
          }
        }
      }
      return tot ? hit / tot : -1; // 无完成数据 → -1，两个假设并列时 ampm 胜出
    };
    res = (score(ampmMap) >= score(seqMap)) ? { mode: "ampm", map: ampmMap } : { mode: "seq", map: seqMap };
  }
  p.__sdm = res;
  return res;
}

function isStageDue(p, sn) {
  const due = dueDateOf(p, sn);
  if (!due) return true; // 无法推算（无 stageStats/startDate）→ 一律展示
  const d = new Date(due + "T00:00:00");
  const today = new Date(); today.setHours(0, 0, 0, 0);
  return d <= today;
}

function pct(s) {
  if (!s) return 0;
  return parseFloat(String(s).replace("%", "")) || 0;
}
function barHtml(v, strict100) {
  const cls = v >= 80 ? "g" : v >= 40 ? "o" : "r";
  // strict100：该列满 100% 才算达标，<100% 数字反红（当前阶段完成情况专用，fix205）
  const num = strict100 && v < 100 ? `<span style="color:#e64340;font-weight:600">${v.toFixed(1)}%</span>` : `${v.toFixed(1)}%`;
  return `<span class="bar"><i class="${cls}" style="width:${Math.min(v, 100)}%"></i></span>${num}`;
}
// 上传类任务（fix202/fix203/fix206）：
// A「上传拼盘实操考核图片」与 B「上传慧运营的拼盘学习工具考核截图」同权——都是真实考核（老师打分）：
// 未上传=未完成 / 已上传未打分=待审核（黄）/ 已打分=已完成（N分，<80 ✗ 未通过），照常进考试分数列
// （fix206 用户拍板：废除 fix203 的“A 纯上传、上传即完成、80 分不显示”特判，两态口径作废）
function isUploadWorkT(t) { return t && /^上传/.test(t[0] || "") && (t[0] || "").includes("拼盘"); }
// 考核类任务：考试(type4)、课题名带「考核」（如「上传…考核截图/考核图片」，即使还没提交/没打分
// 也要计入应完成——fix201 龙江 S 状态漏计导致混进已完成堆）、或带分数的作业/表单
function isExamT(t) { return t && (t[1] === 4 || (t[0] || "").includes("考核") || (t[3] != null && t[3] !== "-" && !isNaN(+t[3]))); }
// 学习任务完成率口径（Rain 2026-10-14 定稿）：必修的类型四类=理论考试(4)+实操考试(5)+视频课件(2/8)+图文课件(1/10)；
// 面授课程(3，仅签到动作)、表单(7)、问卷(6)、练习(11)一律不计入。平台默认全部必修（studyRequirement 拿不到，按全必修处理）
function isCourseT(t) { return t && [1, 2, 4, 5, 8, 10].includes(t[1]); }
// 阶段弹窗「必修课」列口径（Rain 2026-10-14 定稿）：只算图文(1/10)+视频课件(2/8)——
// 上传/实操(type5)归「实操」列、考试(type4)归「考试分数」列，三列互不重叠；
// 注意 isCourseT 是完成率口径（含考试/实操），列展示别混用
function isMediaT(t) { return t && [1, 2, 8, 10].includes(t[1]); }
// 单科考核分数展示：待阅卷橙字、未考红字、0分红字、未过红字、<80红字
function scoreCell(t, suffix) {
  const suf = suffix === false ? "" : "分";
  if (!t) return `<span style="color:#e64340;font-weight:600">缺考</span>`;
  const upB = isUploadWorkT(t); // 上传考核（A/B 同权 fix206）：待阅卷态叫「待审核」
  // 考试券状态：DYJ=已提交待老师阅卷；S/未提交=未考；W 但没分数=已交未阅（也归待阅卷）
  if (t[2] === "DYJ" || t[4] === "待阅卷") return `<span style="color:#e6a23c;font-weight:600">${upB ? "待审核" : "待阅卷"}</span>`;
  if (t[2] !== "W") return `<span style="color:#e64340;font-weight:600">缺考</span>`;
  const n = +t[3];
  if (isNaN(n)) return `<span style="color:#e6a23c;font-weight:600">${upB ? "待审核" : "待阅卷"}</span>`;
  const bad = n < 80 || t[4] === "否";
  return `<span style="${bad ? "color:#e64340;font-weight:600" : ""}">${n}${suf}${t[4] === "否" ? "(未过)" : ""}</span>`;
}
function esc(s) { return (s == null ? "" : String(s)).replace(/[<>&"]/g, c => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" }[c])); }

/* ---------- 阶段完成口径（2026-09-18 Rain 定稿）----------
   完成率 = (必修课完成项数 + 考试合格科数) ÷ (必修课应完成项数 + 考试应完成科数)
   · 必修课 = 网课(3)/实操课(8)，完成 = 任务状态 W
   · 考核类 = 考试(type4)、课题名带「考核」的任务（如「上传…考核截图」，fix201 起
     未提交/未打分也计入应完成，否则没提交的人会漏计混进「已完成」）或带分数的任务
   · 考核合格 = 已完成(W) 且 未被判「否」 且（有分数时 ≥80）；「待阅卷」不算合格
   · 无判分的普通作业/表单(5/7)只在明细里展示，不计入完成率
   ⚠️ 平台 stageStatistics 的已完成/完成率与真实任务数据不符（182期第四天平台报
   100%，实际全员截图待阅卷）→ 有员工明细时一律按真实任务口径重算。 */
function isGradedT(t) {
  return t && (t[1] === 4 || (t[0] || "").includes("考核") || (t[4] != null && t[4] !== "-") ||
    (t[3] != null && t[3] !== "-" && !isNaN(+t[3])));
}
function examPassT(t) {
  // 合格 = 已上传(W) + 老师已阅卷 + 及格（有分数 ≥80，无分数需平台判「是」）
  // 「待阅卷」= 老师还没打分 → 统计上算未完成（明细里单独标黄色「待阅卷」）
  if (!t || t[2] !== "W" || t[4] === "否" || t[4] === "待阅卷") return false;
  // fix202/fix206：上传考核（A/B 同权）已上传但老师未打分 = 待审核 ≠ 完成；已打分走下面 ≥80 口径
  if (isUploadWorkT(t) && !(t[3] != null && t[3] !== "-" && !isNaN(+t[3]))) return false;
  const n = +t[3];
  if (t[3] != null && t[3] !== "-" && !isNaN(n)) return n >= 80;
  return t[4] === "是";
}
// 考核未通过判定（fix203 用户铁律：所有理论考试必须 ≥80 才合格）：
// 有分数且 <80，或平台判「否」→ 未通过（红字 ✗），不算已完成
function examFailT(t) {
  if (!t || t[2] !== "W") return false;
  if (t[4] === "否") return true;
  const n = +t[3];
  return t[3] != null && t[3] !== "-" && !isNaN(n) && n < 80;
}
// 任务完成标签（仅展示用；统计口径见 examPassT）：待阅卷单独标出，但计入未完成
// fix203：考核已打分但 <80 / 判「否」→ ✗ 未通过（红），不再显示 ✓ 已完成
// fix206：上传考核 A/B 同权三态——未上传=未完成 / 已上传未打分=待审核 / 已打分=已完成（N分）或 ✗ 未通过
function taskLabel(t) {
  if (t && isUploadWorkT(t)) {
    if (t[2] === "W" && t[3] != null && t[3] !== "-" && !isNaN(+t[3])) {
      return examFailT(t) ? { txt: "✗ 未通过", ok: false, pending: false } : { txt: "✓ 已完成", ok: true, pending: false };
    }
    if (t[2] === "W" || t[2] === "DYJ" || t[4] === "待阅卷") return { txt: "待审核", ok: false, pending: true };
    return { txt: "✗ 未完成", ok: false, pending: false };
  }
  if (t && (t[4] === "待阅卷" || t[2] === "DYJ")) return { txt: "待阅卷", ok: false, pending: true };
  if (t && t[2] === "W") {
    if ((t[1] === 4 || isExamT(t)) && examFailT(t)) return { txt: "✗ 未通过", ok: false, pending: false };
    return { txt: "✓ 已完成", ok: true, pending: false };
  }
  return { txt: "✗ 未完成", ok: false, pending: false };
}
function stageTasksOf(p, e, stageName) {
  const det = p.empDetails && p.empDetails[String(e.employeeId)];
  const stg = det && (det.stages || []).find(s => (s.n || "") === stageName);
  return { det, stg, ts: (stg && stg.t) || [] };
}
// 单学员单阶段「需完成项」合计 {total, done}（必修 + 考核按项计，其余类型不计）
function stageRequired(p, e, stageName) {
  const { det, stg, ts } = stageTasksOf(p, e, stageName);
  let total = 0, done = 0;
  ts.forEach(t => {
    if (isGradedT(t)) { total++; if (examPassT(t)) done++; }
    else if (isCourseT(t)) { total++; if (t[2] === "W") done++; } // 必修四类；面授(3)/表单(7)不计
  });
  // 该阶段只剩普通作业/表单（无必修无考核）→ 退回非面授任务口径（面授3仅签到不统计，2026-10-14 Rain 铁律）；
  // 纯面授阶段 total=0，调用方按「—」/签到完成处理
  if (!total) {
    const rest = ts.filter(t => t[1] !== 3);
    total = rest.length; done = rest.filter(t => t[2] === "W").length;
  }
  return { total, done, hasStage: !!det && !!stg, hasEmp: !!det };
}

// 把学员的区域链路 "总经办/加盟服务部/新店运营组/刘浩区域" 拆出层级
function orgParts(emp) {
  const s = emp.organizeNames || emp.storeNames || "";
  return s.split("/").map(x => x.trim()).filter(Boolean);
}
function regionOf(emp) { const p = orgParts(emp); return p[p.length - 1] || "未分配"; }
function groupOf(emp) { const p = orgParts(emp); return p.length >= 2 ? p[p.length - 2] : "未分配"; }

/* ---------- 裂变培训口径（2026-10-08 用户拍板） ---------- */
// ① 学员门店归属：以飞书「免训不免考跟进（饼干）」按加盟客户姓名登记的门店名为准
//   （映射由每晚 22:20 夜间快照查飞书后落盘 data/fission_feishu_map.json，随数据更新入库）；
//   查不到 → 多店挂名回退「名下平台门店中开业最晚」（与夜间报表同规则），单店原样。
//   如黄载均名下 3 店，明细里只显示归属店「厦门思明五一广场店」，其余已训门店不多此一举列出。
// ② 门店名含「测试」的（如测试门店（直营））：可以展示，但不计入任何统计（人数/汇总/完成率）。
let FISSION_CAT = "裂变加盟商培训";
let FISSION_MAP = {};
let CUR_PLAN = null; // renderCat 里更新，供 storeOf 的裂变归属使用
/* 平台门店名显示修正（2026-12-18 Rain）：平台返回「南宁兴宁朝阳店」，实际店名为「南宁朝阳店」。
   只改显示与统计分组名，不改 storeId/接口数据；新增错名时往表里加一行即可。 */
const STORE_NAME_FIX = { "南宁兴宁朝阳店": "南宁朝阳店" };
function fixStoreName(s) { const x = String(s || "").trim(); return STORE_NAME_FIX[x] || x; }
function isFissionPlan(p) { return !!p && effCat(p) === FISSION_CAT; }
function isTestStoreName(s) { return /测试/.test(String(s || "")); }
function fissionStoreOf(p, e) {
  const name = String(e.empName || "").trim();
  if (FISSION_MAP[name]) return fixStoreName(FISSION_MAP[name]);
  const names = String(e.storeNames || "").split(/[、,，;；]/).map(s => s.trim()).filter(Boolean);
  if (names.length <= 1) return fixStoreName(names[0] || "");
  const open = {};
  (p.storeStats || []).forEach(s => open[fixStoreName(s.storeName)] = String(s.storeOpeningTime || ""));
  let best = names[0];
  for (const n of names) { const a = open[fixStoreName(n)] || "", b = open[fixStoreName(best)] || ""; if (a && (!b || a > b)) best = n; }
  return fixStoreName(best);
}
function storeOf(emp) {
  if (CUR_PLAN && isFissionPlan(CUR_PLAN)) {
    const fs = fissionStoreOf(CUR_PLAN, emp);
    if (fs) return fs;
  }
  return fixStoreName(emp.storeNames) || "无门店";
}
// 统计口径学员（裂变剔除测试门店学员；其他板块=在职学员，行为不变）
function statEmpsOf(p) {
  const all = (p.emps || []).filter(e => statusOf(e) != null);
  return isFissionPlan(p) ? all.filter(e => !isTestStoreName(fissionStoreOf(p, e))) : all;
}
// 裂变门店口径（2026-10-08 Rain 拍板）：平台 overview 的 shouldTrainStoreCount/trainedStoreCount
// 把学员名下全部挂店都算进去（黄载均挂3店→应学门店6/已参训门店3），与飞书名单口径不符。
// → 按统计口径学员的归属门店去重数=应学门店；其中任一学员有学习进度(done>0)的门店数=已参训门店。
function fissionStoreStat(p) {
  const sm = new Map();
  statEmpsOf(p).forEach(e => {
    const sn = fissionStoreOf(p, e);
    if (!sn) return;
    if (!sm.has(sn)) sm.set(sn, false);
    const st = empStat(p, e);
    if (st && st.done > 0) sm.set(sn, true);
  });
  return { should: sm.size, trained: [...sm.values()].filter(Boolean).length };
}
function hydrateFissionMap() {
  fetch("data/fission_feishu_map.json?t=" + Date.now()).then(r => r.ok ? r.json() : null).then(m => {
    if (m && m.map) {
      const changed = JSON.stringify(m.map) !== JSON.stringify(FISSION_MAP);
      FISSION_MAP = m.map;
      if (changed && typeof DATA !== "undefined") render();
    }
  }).catch(() => {});
}
function uniqSort(a) { return [...new Set(a)].sort(); }

function statusOf(emp) {
  if (emp.empStatus && emp.empStatus !== "zc") return null; // 不在职不显示
  return emp.trainingStatus;
}

// 计划内按 key 聚合学员（状态以员工明细 done/total 为准，trainingStatus 不可靠）
// 裂变板块：测试门店学员不计入统计（2026-10-08 用户拍板，statEmpsOf 统一口径）
function aggregate(plan, keyFn) {
  const map = {};
  statEmpsOf(plan).forEach(e => {
    const st = statusOf(e);
    if (st == null) return;
    const s = empStat(plan, e);
    const status = s ? s.status : st; // 有明细用明细，无明细回退列表状态
    const k = keyFn(e);
    if (!map[k]) map[k] = { name: k, total: 0, done: 0, doing: 0, todo: 0 };
    map[k].total++;
    if (s && s.total) { map[k].tT = (map[k].tT || 0) + s.total; map[k].tD = (map[k].tD || 0) + s.done; map[k].hasT = true; }
    if (status === 2) map[k].done++;
    else if (status === 1) map[k].doing++;
    else map[k].todo++;
  });
  const arr = Object.values(map);
  // 完成率 = 必修课+考核口径（empStat 内已统一，2026-09-18），无明细时回退人数口径
  arr.forEach(a => a.rate = a.hasT && a.tT ? a.tD / a.tT * 100 : (a.total ? a.done / a.total * 100 : 0));
  arr.sort((a, b) => b.rate - a.rate || b.total - a.total);
  return arr;
}

// 手动分类覆盖（2026-09-18 升级：三处持久化，不再只靠 localStorage）
// ① localStorage（即时/离线） ② 本机更新服务 data/cat_overrides.json（写入即生效）
// ③ 随更新推送进仓库 → 线上静态文件（跨设备/清缓存兜底）
// 读取时合并：静态文件、本机服务的记录会覆盖补齐 localStorage 缺的部分
const CAT_OV_KEY = "study_cat_override_v1";
let CAT_OV = (() => { try { return JSON.parse(localStorage.getItem(CAT_OV_KEY)) || {}; } catch (e) { return {}; } })();
function effCat(p) { return CAT_OV[p.planId] || p.category; }
const CAT_OV_SVC = "http://localhost:8767/api/cat_overrides";
function mergeCatOv(map) {
  if (!map || typeof map !== "object") return false;
  const merged = { ...CAT_OV, ...Object.fromEntries(Object.entries(map).filter(([k, v]) => k && v)) };
  if (JSON.stringify(merged) === JSON.stringify(CAT_OV)) return false;
  CAT_OV = merged;
  try { localStorage.setItem(CAT_OV_KEY, JSON.stringify(CAT_OV)); } catch (e) {}
  window.__directIdx = null; // 归口覆盖变化 → 直营索引必须重建（effCat 影响「其他」剔除与线上线下同源清单）
  return true;
}
function hydrateCatOv() {
  // 仓库静态文件（跨设备兜底）
  fetch("data/cat_overrides.json?t=" + Date.now()).then(r => r.ok ? r.json() : null).then(m => { if (mergeCatOv(m)) render(); }).catch(() => {});
  // 本机更新服务（最新写入）
  fetch(CAT_OV_SVC + "?t=" + Date.now()).then(r => r.ok ? r.json() : null).then(d => {
    if (d && d.ok && d.overrides && mergeCatOv(d.overrides)) render();
  }).catch(() => {});
}
let __catToastT = null;
function catToast() {
  let t = document.getElementById("catToast");
  if (!t) {
    t = document.createElement("div"); t.id = "catToast";
    t.style.cssText = "position:fixed;bottom:24px;left:50%;transform:translateX(-50%);background:var(--nav);color:#fff;padding:8px 18px;border-radius:20px;font-size:13px;z-index:9999;opacity:0;transition:opacity .25s;pointer-events:none;box-shadow:0 4px 14px rgba(0,0,0,.25)";
    document.body.appendChild(t);
  }
  t.textContent = "✓ 已保存，刷新不会丢（线上同步随下次更新数据）";
  t.style.opacity = "1";
  clearTimeout(__catToastT);
  __catToastT = setTimeout(() => { t.style.opacity = "0"; }, 2000);
}
function saveCatOv() {
  try { localStorage.setItem(CAT_OV_KEY, JSON.stringify(CAT_OV)); } catch (e) {}
  try {
    fetch(CAT_OV_SVC, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ overrides: CAT_OV }) }).catch(() => {});
  } catch (e) {}
  catToast();
}
function moveCat(planId, to) {
  if (to) CAT_OV[planId] = to; else delete CAT_OV[planId];
  saveCatOv();
  window.__directIdx = null; // 直营索引重建（effCat 变化）
  state.planIdx = 0;
  render();
}
// 确认转移（9/19 用户拍板）：下拉只选目标，点「确认转移」才真正转走，防误触
function confirmMove(planId) {
  const sel = document.getElementById("mvSel");
  if (!sel) return;
  const to = sel.value;
  const p = (DATA.plans || []).find(x => String(x.planId) === String(planId));
  const cur = CAT_OV[planId] || (p ? p.category : "");
  if (to === cur) return; // 目标与当前归口一致，无需转移
  moveCat(planId, to);
}
function isSurvey(p) { return SURVEY_RE.test(p.planName || ""); }
const PUB_GROUPS = ["培训组(直营组)", "新店运营组", "加盟营运组", "新店筹建组"];
/* 「学习任务」页签（10/29 二改）：内容=培训组(直营组)发布、平台分类为「线上直播课」/「项目学习任务」
   的计划（不限创建人），剔测试与问卷；内部 state.cat 不变兼容旧分享 */
function isTaskPlan(p) {
  if ((p.pubGroup || "") !== "培训组(直营组)") return false;
  if (!["线上直播课", "项目学习任务"].includes(p.categoryName || "")) return false;
  if (/测试/.test(p.planName || "")) return false;
  return true;
}
function plansOf(cat, gOverride) {
  let arr = cat === "线上线下培训"
    ? DATA.plans.filter(isTaskPlan)
    : DATA.plans.filter(p => effCat(p) === cat);
  arr = arr.filter(p => !isSurvey(p) && !PLAN_EXCLUDE.some(k => (p.planName || "").includes(k)));
  // 其他 Tab：只保留四个组发布的计划，支持组别导航筛选
  if (cat === "其他") { const g = gOverride || state.gFilter; arr = arr.filter(p => p.pubGroup && (g === "全部" || p.pubGroup === g)); }
  return arr;
}
function setGFilter(v) { state.gFilter = v; state.planIdx = 0; render(); }
function surveysOf() {
  return DATA.plans.filter(p => effCat(p) === "线上线下培训" && isSurvey(p) && !PLAN_EXCLUDE.some(k => (p.planName || "").includes(k)));
}

/* ---------- 右上角区间筛选（按计划开始日期 / 评估提交时间） ---------- */
const fmtLocal = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function monthStart(offset) { // offset 0=本月1日, -1=上月1日（本地时区，不能用 toISOString 的 UTC）
  const n = new Date();
  return fmtLocal(new Date(n.getFullYear(), n.getMonth() + offset, 1));
}
function monthRange(offset) { // offset 0=本月, -1=上月
  const n = new Date();
  const y = n.getFullYear(), m = n.getMonth() + offset;
  const from = new Date(y, m, 1), to = new Date(y, m + 1, 0);
  return [fmtLocal(from), fmtLocal(to)];
}
function dateInrange(dateStr) {
  if (state.range === "全部" || !dateStr) return state.range === "全部";
  const d = String(dateStr).slice(0, 10);
  let from, to;
  if (state.range === "本月") [from, to] = monthRange(0);
  else if (state.range === "上月") [from, to] = monthRange(-1);
  else { from = state.rFrom; to = state.rTo; if (!from && !to) return true; }
  if (from && d < from) return false;
  if (to && d > to) return false;
  return true;
}
/* 计划入时段（2026-10-08 用户拍板）：按「计划起止区间与所选时段有交集」判定——
   跨月培训（如裂变 9/24~10/13）在它跨到的每个月都可见，不再因开始日期在上月而被「本月」过滤掉。
   单点时间（评价提交、问卷）仍用 dateInrange 按点判定 */
function planInrange(p) {
  if (state.range === "全部") return true;
  const s = String(p.startDate || "").slice(0, 10);
  if (!s) return false;
  const e = String(p.endDate || "").slice(0, 10) || s;
  let from, to;
  if (state.range === "本月") [from, to] = monthRange(0);
  else if (state.range === "上月") [from, to] = monthRange(-1);
  else { from = state.rFrom; to = state.rTo; if (!from && !to) return true; }
  if (from && e < from) return false; // 时段开始前计划已结束
  if (to && s > to) return false;     // 时段结束后计划才开始
  return true;
}
function plansInRange(cat, gOverride) { return plansOf(cat, gOverride).filter(planInrange); }

// 默认状态校准：高亮按钮与 state.range 一致，日期输入预填「本月1日 ~ 今天」
// fix：此前 HTML 把 active 写死在「全部」，而 state.range 默认「本月」，色块与实际数据口径对不上造成误会
function initRangeBar() {
  document.querySelectorAll("#rangeBar button").forEach(b => b.classList.toggle("active", b.dataset.r === state.range));
  const rf = document.getElementById("rFrom"), rt = document.getElementById("rTo");
  const n = new Date();
  const today = fmtLocal(n);
  const first = fmtLocal(new Date(n.getFullYear(), n.getMonth(), 1));
  if (rf && !rf.value) rf.value = first;
  if (rt && !rt.value) rt.value = today;
}
initRangeBar();

// 多选课程汇总视图
function renderMulti(plans, gnav) {
  const el = document.getElementById("main");
  const sel = state.multiSel || [];
  const chosen = sel.length ? sel : plans.map((_, i) => i);
  const rows = plans.map((p, i) => {
    const ov = p.overview || {};
    let T = 0, D = 0, esum = 0, en = 0;
    (p.emps || []).forEach(e => {
      const st = empStat(p, e);
      if (st && st.total) { T += st.total; D += st.done; }
      const det = p.empDetails && p.empDetails[String(e.employeeId)];
      ((det && det.stages) || []).forEach(sg => (sg.t || []).forEach(t => {
        if (t[2] === "W" && t[3] != null && t[3] !== "-" && !isNaN(+t[3])) { esum += +t[3]; en++; }
      }));
    });
    const fsSt = isFissionPlan(p) ? fissionStoreStat(p) : null; // 裂变门店口径按飞书归属，不用平台数
    return { i, p, ov, emps: (p.emps || []).length, T, D, rate: T ? D / T * 100 : null, esum, en, should: fsSt ? fsSt.should : (ov.shouldTrainStoreCount || 0), trained: fsSt ? fsSt.trained : (ov.trainedStoreCount || 0) };
  });
  const c = rows.filter(r => chosen.includes(r.i));
  const S = a => a.reduce((x, y) => x + y, 0);
  const totT = S(c.map(r => r.T)), totD = S(c.map(r => r.D));
  const totE = S(c.map(r => r.esum)), totN = S(c.map(r => r.en));
  const cards = `
    <div class="cards">
      <div class="card"><div class="k">课程数</div><div class="v">${c.length}<small> 门</small></div></div>
      <div class="card"><div class="k">应学人数</div><div class="v">${S(c.map(r => r.ov.numberOfPersonsDueToComplete ?? r.emps))}</div></div>
      <div class="card"><div class="k">已完成</div><div class="v">${S(c.map(r => r.ov.numberOfPeopleCompleted ?? 0))}</div></div>
      <div class="card"><div class="k">完成率</div><div class="v">${totT ? (totD / totT * 100).toFixed(1) : "0.0"}<small>%</small></div></div>
      <div class="card"><div class="k">考试平均分</div><div class="v">${totN ? (totE / totN).toFixed(1) : "-"}</div></div>
      <div class="card"><div class="k">应学门店</div><div class="v">${S(c.map(r => r.should))}</div></div>
      <div class="card"><div class="k">已参训门店</div><div class="v">${S(c.map(r => r.trained))}</div></div>
      <div class="card"><div class="k">任务进度</div><div class="v" style="font-size:16px;line-height:2.4">${totD.toLocaleString()} / ${totT.toLocaleString()}</div></div>
    </div>`;
  const tbl = c.map(r => `<tr><td style="text-align:left">${esc(r.p.planName)}</td><td>${r.ov.numberOfPersonsDueToComplete ?? r.emps}</td><td>${r.ov.numberOfPeopleCompleted ?? "-"}</td><td>${r.rate != null ? barHtml(r.rate) : "-"}</td><td>${r.en ? (r.esum / r.en).toFixed(1) : "-"}</td><td>${r.trained}/${r.should}</td><td>${r.should ? (r.trained / r.should * 100).toFixed(1) + "%" : "-"}</td></tr>`).join("");
  el.innerHTML = `${gnav}
    <div class="planbar" style="flex-wrap:wrap;align-items:flex-start">
      <label style="display:flex;align-items:center;gap:5px;font-size:13px;cursor:pointer;white-space:nowrap"><input type="checkbox" checked onchange="state.multi=this.checked;state.multiSel=[];renderCat()"> 多选汇总</label>
      <select multiple size="8" style="min-width:420px" onchange="state.multiSel=[...this.selectedOptions].map(o=>+o.value);renderMulti(plansInRange(state.cat), '')">${plans.map((x, i) => `<option value="${i}" ${chosen.includes(i) ? "selected" : ""}>${esc(x.planName)}（${x.startDate || "?"}）</option>`).join("")}</select>
      <span class="badge b-gray">已选 ${sel.length || plans.length} 门${sel.length ? "" : "（默认全部）"}</span>
    </div>
    ${cards}
    <div class="sec"><h3>所选课程明细</h3><table><tr><th>课程</th><th>应学人数</th><th>已完成</th><th>完成率</th><th>考试平均分</th><th>参训门店</th><th>参与率</th></tr>${tbl}</table></div>`;
}

/* ---------- 应完成日期推算 ----------
   规则（Rain 2026-09-18 定）：一个阶段算一天。
   fix112 升级：先做排课模板自动鉴别（stageDayMapOf）——
   一天上下午两阶段模板（183期式）按阶段名「第N天」取全局天；一天一阶段模板按顺序号。
   应完成日期 = 任务发布时间(startDate) + (全局天 - 1) 天。 */
function dueDateOf(p, stageName) {
  if (!p || !p.startDate) return "";
  const sdm = stageDayMapOf(p);
  let n = sdm ? sdm.map.get(stageName || "") : null;
  if (n == null) {
    // stageStats 缺失/阶段名对不上 → 退回按阶段名「第N天」推算（旧口径兜底）
    const day = cnDayNum(stageName);
    if (day == null) return "";
    n = day;
  }
  return dateAfterStartN(p.startDate, n);
}

// 列头全局天数编号（2026-09-19 Rain 拍板）：与加盟商培训日报同一套编号——一个阶段=一天，
// 第N天 = 阶段在 stageStats 中的全局序号+1（等价于 应完成日期-startDate+1 天）。
// 背景：平台阶段名各类分别重头计数（理论课第一天→技术培训第一~五天→门店实操第六七八天→理论课第九天），
// 而日报用全局编号（技术培训第5天=9-18）。看板照抄平台名导致「第五天」两系统差一天，
// 用户按日报口径反复报障（第五天=18号）。列头一律用全局编号，原始阶段名放 th 的 title 悬浮可查。
const STAGE_TYPE_ALIAS = { "门店实操": "门店实践" };
function stageDayLabel(p, stageName) {
  const name = stageName || "";
  const m = /^【(.+?)】/.exec(name);
  const typ = m ? (STAGE_TYPE_ALIAS[m[1]] || m[1]) : "";
  const sdm = stageDayMapOf(p);
  let n = sdm ? sdm.map.get(name) : null;
  if (n == null && p && p.startDate) {
    const due = dueDateOf(p, name);
    if (due) n = Math.round((new Date(due + "T00:00:00") - new Date(p.startDate + "T00:00:00")) / 86400000) + 1;
  }
  if (!n || n < 1) return esc(name).replace(/新加盟商培训/g, ""); // 兜底：无法定位全局天数时保持原样
  // fix112：上下午拆分模板 → 同一天多个阶段标注（上午/下午，按 stageStats 顺序先上午后下午）
  let suf = "";
  if (sdm && sdm.mode === "ampm") {
    const sameDay = (p.stageStats || []).filter(x => sdm.map.get(x.phaseName || "") === n);
    if (sameDay.length > 1) {
      const idx = sameDay.findIndex(x => (x.phaseName || "") === name);
      suf = idx === 0 ? "（上午）" : "（下午）";
    }
  }
  return (typ ? esc(typ) : "") + "第" + n + "天" + suf;
}

function setRange(r) {
  state.range = r;
  if (r === "区间") {
    state.rFrom = document.getElementById("rFrom").value || null;
    state.rTo = document.getElementById("rTo").value || null;
    if (!state.rFrom && !state.rTo) return;
  }
  // 点「本月/上月」时把日期输入框同步成对应区间，保证输入框与高亮按钮口径一致
  if (r === "本月" || r === "上月") {
    const [f, t] = monthRange(r === "本月" ? 0 : -1);
    const rf = document.getElementById("rFrom"), rt = document.getElementById("rTo");
    if (rf) rf.value = f;
    if (rt) rt.value = t;
  }
  state.planIdx = 0;
  document.querySelectorAll("#rangeBar button").forEach(b => b.classList.toggle("active", b.dataset.r === r));
  render();
}

/* ---------- 员工真实进度（以员工明细接口为准） ---------- */
// 2026-09-18 口径全局统一（Rain 定稿）：完成率/完成状态只认「必修课 + 考核」——
// 必修课(3/8)=状态W；考核(考试/打分作业/拼盘截图)=合格才算（打分≥80、未判否），
// 「待阅卷」不算完成；无判分的普通作业/表单不计入分母。
// 平台 det.done/det.total 把待阅卷也算完成（182期第四天虚报100%），不再直接采信。
function empStat(p, e) {
  const det = p.empDetails && p.empDetails[String(e.employeeId)];
  if (!det || det.total == null) return null;
  let total = 0, done = 0;
  (det.stages || []).forEach(s => (s.t || []).forEach(t => {
    if (isGradedT(t)) { total++; if (examPassT(t)) done++; }
    else if (isCourseT(t)) { total++; if (t[2] === "W") done++; } // 必修四类：视频/图文课件+实操视频；面授(3)/表单(7)不计
  }));
  if (!total) { total = det.total || 0; done = det.done || 0; } // 明细里没任务 → 退回平台数
  const status = total > 0 && done >= total ? 2 : done > 0 ? 1 : 0;
  return { det, done, total, rate: total ? done / total * 100 : 0, status };
}

/* ---------- 概述 ---------- */
function renderOverview() {
  const el = document.getElementById("main");
  const catCards = CORE_CATS.map(cat => {
    // 11/13 Rain：关注计划不受时段筛选——勾了就按所选计划统计；未勾才用当前时段计划
    const favs = planFavGet(cat);
    const plans = favs.length ? plansOf(cat).filter(p => favs.includes(p.planName)) : plansInRange(cat);
    let emps = 0, done = 0, tT = 0, tD = 0, hasT = false;
    plans.forEach(p => statEmpsOf(p).forEach(e => {
      if (statusOf(e) == null) return;
      const st = empStat(p, e);
      if (st && st.total) { hasT = true; tT += st.total; tD += st.done; }
      emps++;
      if (st ? st.status === 2 : e.trainingStatus === 2) done++;
    }));
    // 完成率 = 必修课+考核口径（empStat 内已统一，2026-09-18），无明细回退人数口径
    const rate = hasT && tT ? tD / tT * 100 : (emps ? done / emps * 100 : 0);
    const list = favs.length ? plans : plans.slice(0, 5);
    const latest = list.map(p => {
      // 整体完成率与卡片同口径：任务进度优先（平台字段为0时兜底）
      let t = 0, d2 = 0;
      (p.emps || []).forEach(e => { const s = empStat(p, e); if (s) { t += s.total; d2 += s.done; } });
      let ovRate;
      if (t) ovRate = (d2 / t * 100).toFixed(1) + "%";
      else if (p.overview && p.overview.percentageComplete != null) ovRate = pct(p.overview.percentageComplete).toFixed(1) + "%";
      else ovRate = "-";
      return `<tr><td>${esc(p.planName)}</td><td>${p.startDate || "-"}</td><td>${ovRate}</td></tr>`;
    }).join("") || `<tr><td colspan=3 class=empty>暂无计划</td></tr>`;
    return `<div class="sec">
      <h3>${cat === "线上线下培训" ? "学习任务" : cat} <span class="badge b-blue">${plans.length} 个计划</span><button class="btn" style="padding:4px 10px;font-size:12px;margin-left:8px" onclick="catPlanManage('${cat}')">⚙ 管理关注</button></h3>
      <div class="cards">
        <div class="card"><div class="k">学员总数</div><div class="v">${emps}</div></div>
        <div class="card"><div class="k">已完成</div><div class="v">${done}</div></div>
        <div class="card"><div class="k">完成率</div><div class="v">${rate.toFixed(1)}<small>%</small></div></div>
      </div>
      <table><tr><th>最近计划</th><th>开始日期</th><th>整体完成率</th></tr>${latest}</table>
    </div>`;
  }).join("");
  const pcSec = `<div class="sec" style="margin-bottom:0">
      <h3>课程学习情况 <span id="pcFavCnt" class="badge b-blue"></span><button class="btn" style="padding:4px 10px;font-size:12px;margin-left:8px" onclick="pcDashManage()">⚙ 管理关注</button></h3>
      <div id="pcDashCards"></div>
    </div>`;
  el.innerHTML = `<div class="summary-sec">${catCards}${pcSec}</div>`;
  pcDashRender();
}

/* ---------- 概述 · 各分类卡「管理关注」（11/13 Rain：勾选卡片里展示哪些计划） ---------- */
/* 勾选存 localStorage（planFavIds: {分类:[计划名…]}），只影响本浏览器；不勾=默认显示最近 5 个计划 */
function planFavAll() {
  try { return JSON.parse(localStorage.getItem("planFavIds") || "{}") || {}; } catch (e) { return {}; }
}
function planFavGet(cat) { return planFavAll()[cat] || []; }
function planFavSet(cat, names) {
  const all = planFavAll();
  if (names.length) all[cat] = names; else delete all[cat];
  try { localStorage.setItem("planFavIds", JSON.stringify(all)); } catch (e) {}
}
let planDlgMode = "all"; // 弹窗内筛选：all=全部计划（默认）/ month=仅本月
function catPlanManage(cat, mode) {
  if (mode) planDlgMode = mode;
  const favs = planFavGet(cat);
  const allPlans = plansOf(cat).slice().sort((a, b) => String(b.startDate || "").localeCompare(String(a.startDate || "")));
  let plans = allPlans;
  if (planDlgMode === "month") {
    const [f, t] = monthRange(0);
    plans = allPlans.filter(p => {
      const s = String(p.startDate || "").slice(0, 10); if (!s) return false;
      const e = String(p.endDate || "").slice(0, 10) || s;
      return !(f && e < f) && !(t && s > t);
    });
  }
  const old = document.getElementById("planFavDlg"); if (old) old.remove();
  const ov = document.createElement("div");
  ov.id = "planFavDlg";
  ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:1000;display:flex;align-items:center;justify-content:center";
  const rows = plans.map(p => `<label style="display:flex;gap:8px;align-items:center;padding:6px 0;cursor:pointer;border-bottom:1px solid var(--line)">
      <input type="checkbox" data-pn="${esc(p.planName)}" ${favs.includes(p.planName) ? "checked" : ""}>
      <span style="flex:1">${esc(p.planName)}</span>
      <span style="color:var(--t2);font-size:12px;white-space:nowrap">${p.startDate || "-"}</span></label>`).join("")
    || `<div class="empty">该筛选下暂无计划</div>`;
  const tab = (k, label) => `<button class="btn" style="padding:4px 12px;font-size:12px;${planDlgMode === k ? "background:var(--acc);color:#fff;border-color:var(--acc)" : ""}" onclick="catPlanManage('${cat}','${k}')">${label}</button>`;
  ov.innerHTML = `<div style="background:var(--card);color:var(--t1);border-radius:14px;max-width:520px;width:92%;max-height:80vh;display:flex;flex-direction:column;box-shadow:0 18px 60px rgba(0,0,0,.35)" onclick="event.stopPropagation()">
    <div style="padding:14px 18px;border-bottom:1px solid var(--line);display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
      <b>管理关注的计划 · ${esc(cat === "线上线下培训" ? "学习任务" : cat)}</b>
      <div style="display:flex;gap:8px;align-items:center">
        ${tab("all", "全部计划")}${tab("month", "仅本月")}
        <button class="btn" style="padding:5px 12px;font-size:12px" onclick="planFavSave('${cat}')">保存</button>
        <button class="btn" style="padding:5px 12px;font-size:12px" onclick="document.getElementById('planFavDlg').remove()">取消</button>
      </div>
    </div>
    <div style="overflow:auto;padding:8px 18px;font-size:13px">${rows}</div>
    <div style="padding:8px 18px 12px;font-size:11px;color:var(--t2)">默认列出全部计划（${allPlans.length} 个），点「仅本月」只看本月；勾选保存后卡片统计与表格只按所选计划算；全部不勾 = 回到当前时段口径。</div>
  </div>`;
  ov.addEventListener("click", e => { if (e.target === ov) ov.remove(); });
  document.body.appendChild(ov);
}
function planFavSave(cat) {
  const dlg = document.getElementById("planFavDlg"); if (!dlg) return;
  const names = [...dlg.querySelectorAll("input[data-pn]")].filter(cb => cb.checked).map(cb => cb.getAttribute("data-pn"));
  planFavSet(cat, names);
  dlg.remove(); renderOverview();
}

/* ---------- 概述 · 课程学习情况卡（11/3 Rain：勾选关注的公开课在概述页展示） ---------- */
/* 勾选存 localStorage（pcFavIds），只影响本浏览器；完成率口径与公开课明细一致=去重完成人数/在职花名册 */
function pcFavGet() {
  try { return (JSON.parse(localStorage.getItem("pcFavIds") || "[]") || []).map(String); } catch (e) { return []; }
}
function pcFavSet(ids) { try { localStorage.setItem("pcFavIds", JSON.stringify(ids)); } catch (e) {} }
function pcEmpCache() {
  if (window.__pcEmpP) return window.__pcEmpP;
  window.__pcEmpP = fetch("data/public_course_emp.json", { cache: "no-store" }).then(r => r.json()).catch(() => null);
  return window.__pcEmpP;
}
function pcCourseStat(j, courseId) {
  const badStore = s => /测试/.test(s || "") || /[，,、;；]/.test(s || "");
  const rows0 = ((j.courses || {})[String(courseId)] || []).filter(e => !badStore(e.s));
  const roster = (j.roster || []).filter(e => !badStore(e.s));
  const dedup = {}; /* 同人同店去重，保留最近完成时间（与 pcRenderBody 同口径） */
  rows0.forEach(e => { const k = (e.n || "") + "|" + (e.s || ""); if (!dedup[k] || (e.t || "") > dedup[k].t) dedup[k] = e; });
  const rows = Object.values(dedup);
  const last = rows.reduce((m, e) => (e.t || "") > m ? e.t : m, "");
  return { done: rows.length, total: roster.length, last };
}
function pcDashRender() {
  const box = document.getElementById("pcDashCards"); if (!box) return;
  const list = DATA.publicCourses || [];
  const fav = pcFavGet().filter(id => list.some(c => String(c.courseId) === id));
  const cnt = document.getElementById("pcFavCnt"); if (cnt) cnt.textContent = fav.length + " 门课程";
  if (!fav.length) { box.innerHTML = `<div style="color:var(--t2);font-size:13px;padding:8px 0">还没有关注课程，点右上「⚙ 管理关注」勾选要展示的课程。</div>`; return; }
  box.innerHTML = `<div style="color:var(--t2);font-size:13px;padding:8px 0">加载中…</div>`;
  pcEmpCache().then(j => {
    const box2 = document.getElementById("pcDashCards"); if (!box2) return;
    if (!j) { box2.innerHTML = `<div style="color:#e6a23c;font-size:13px;padding:8px 0">课程明细数据加载失败，请刷新重试。</div>`; return; }
  box2.innerHTML = (() => {
    const rows = fav.map(id => {
      const c = list.find(x => String(x.courseId) === id); if (!c) return null;
      const s = pcCourseStat(j, id);
      const rate = s.total ? s.done / s.total * 100 : 0;
      return { c, s, rate };
    }).filter(Boolean);
    if (!rows.length) return `<div style="color:var(--t2);font-size:13px;padding:8px 0">关注的课程已下架，点上方「⚙ 管理关注」重新勾选。</div>`;
    const totDone = rows.reduce((a, r) => a + r.s.done, 0);
    const avg = rows.length ? rows.reduce((a, r) => a + r.rate, 0) / rows.length : 0;
    const lastAll = rows.reduce((m, r) => (r.s.last || "") > m ? r.s.last : m, "");
    const trs = rows.sort((a, b) => b.rate - a.rate).map(r => `
      <tr style="cursor:pointer" onclick="pcOpen(${r.c.courseId})" title="点击查看明细">
        <td>${esc(r.c.courseName)}</td>
        <td style="white-space:nowrap">${esc((r.s.last || "—").slice(0, 10))}</td>
        <td>${r.rate.toFixed(1)}%</td>
      </tr>`).join("");
    return `<div class="cards">
        <div class="card"><div class="k">关注课程</div><div class="v">${rows.length}</div></div>
        <div class="card"><div class="k">已完成人次</div><div class="v">${totDone}</div></div>
        <div class="card"><div class="k">平均完成率</div><div class="v">${avg.toFixed(1)}<small>%</small></div></div>
      </div>
      <table><tr><th>课程</th><th>最近完成</th><th>整体完成率</th></tr>${trs}</table>
      <div style="font-size:11px;color:var(--t2);margin-top:6px">最近完成：${esc((lastAll || "—").slice(0, 10))} · 点击课程行查看门店/人员明细</div>`;
  })();
  });
}
function pcDashManage() {
  const list = DATA.publicCourses || [];
  const fav = pcFavGet();
  const old = document.getElementById("pcFavDlg"); if (old) old.remove();
  const ov = document.createElement("div");
  ov.id = "pcFavDlg";
  ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:1000;display:flex;align-items:center;justify-content:center";
  ov.innerHTML = `<div style="background:var(--card);color:var(--t1);border-radius:14px;max-width:560px;width:92%;max-height:80vh;display:flex;flex-direction:column;box-shadow:0 18px 60px rgba(0,0,0,.35)" onclick="event.stopPropagation()">
    <div style="padding:14px 18px;border-bottom:1px solid var(--line);display:flex;justify-content:space-between;align-items:center">
      <b>管理关注的课程</b>
      <div style="display:flex;gap:8px">
        <button class="btn" style="padding:5px 12px;font-size:12px" onclick="pcFavSave()">保存</button>
        <button class="btn" style="padding:5px 12px;font-size:12px" onclick="document.getElementById('pcFavDlg').remove()">取消</button>
      </div>
    </div>
    <div style="overflow:auto;padding:10px 18px;font-size:13px">
      ${list.map(c => `<label style="display:flex;gap:8px;align-items:center;padding:6px 0;cursor:pointer">
        <input type="checkbox" data-cid="${c.courseId}" ${fav.includes(String(c.courseId)) ? "checked" : ""}>
        <span>${esc(c.courseName)}</span></label>`).join("") || `<div style="color:var(--t2)">暂无课程</div>`}
    </div>
    <div style="padding:8px 18px 12px;font-size:11px;color:var(--t2)">勾选保存后，概述页「课程学习情况」只展示所选课程；选择保存在本浏览器。</div>
  </div>`;
  ov.addEventListener("click", e => { if (e.target === ov) ov.remove(); });
  document.body.appendChild(ov);
}
function pcFavSave() {
  const dlg = document.getElementById("pcFavDlg"); if (!dlg) return;
  pcFavSet([...dlg.querySelectorAll("input[type=checkbox]:checked")].map(i => i.dataset.cid));
  dlg.remove(); pcDashRender();
}

/* ---------- 分类页 ---------- */
/* 「其他」页签 → 公开课学习情况（2026-10-28）：课程列表来自 data.publicCourses（fetch_study 采集），
   点课程优先经本机 8767 实时拉明细；公共链接降级读静态 data/public_course_emp.json（fetch_study 每日全量抓取） */
function renderPublicCourses() {
  const el = document.getElementById("main");
  const list = (DATA.publicCourses || []);
  const totalLearn = list.reduce((s, c) => s + (c.storeCount || 0), 0);
  /* 标签导航：与搜索并存（10/28 用户要求） */
  const tagCnt = {};
  list.forEach(c => (c.tags || []).forEach(t => tagCnt[t] = (tagCnt[t] || 0) + 1));
  const tags = Object.keys(tagCnt).sort((a, b) => tagCnt[b] - tagCnt[a]);
  if (state.pcTag && !tags.includes(state.pcTag)) state.pcTag = null;
  const tagNav = tags.map(t => `<button class="btn" style="padding:5px 12px;font-size:12px;${state.pcTag === t ? "" : "background:var(--line);color:var(--t1)"}" onclick="pcSetTag('${esc(t).replace(/'/g, "\\'")}')">${esc(t)} <span style="opacity:.7">${tagCnt[t]}</span></button>`).join("");
  el.innerHTML = `
    <div class="cards">
      <div class="card"><div class="k">公开课总数</div><div class="v">${list.length}</div></div>
      <div class="card"><div class="k">学习门店人次合计</div><div class="v">${totalLearn}</div></div>
    </div>
    <div class="sec">
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">
        <button class="btn" style="padding:5px 12px;font-size:12px;${!state.pcTag ? "" : "background:var(--line);color:var(--t1)"}" onclick="pcSetTag(null)">全部</button>${tagNav}
      </div>
      <div style="display:flex;gap:8px;align-items:center;margin-bottom:10px">
        <input id="pcQuery" placeholder="搜索课程名 / 标签…" value="${esc(state.pcQuery || "")}"
          style="flex:1;max-width:320px;padding:8px 12px;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--t1);font-size:13px"
          oninput="state.pcQuery=this.value;clearTimeout(window.__pcT);window.__pcT=setTimeout(pcRenderTable,250)">
        <span style="font-size:12px;color:var(--t2)">点击课程查看学习明细</span>
      </div>
      <div id="pcTableWrap"></div>
    </div>
    <div id="pcModal"></div>`;
  pcRenderTable();
  /* 分享直达（#p=<courseId>）：任何一次公开课面板渲染后自动重开该课明细（热刷新重绘也不丢） */
  if (window.__pcAuto && list.some(x => String(x.courseId) === String(window.__pcAuto))) pcOpen(window.__pcAuto);
}
function pcClose() { const m = document.getElementById("pcModal"); if (m) m.innerHTML = ""; window.__pc = null; window.__pcAuto = null; closeOrPcCloseThenRender(); }
function pcSetTag(t) { state.pcTag = t; renderPublicCourses(); }
/* 只重绘课程表格（10/29 修复搜索框输入即失焦/输入法被打断：面板 innerHTML 不整体重建，输入框保持焦点） */
function pcRenderTable() {
  const wrap = document.getElementById("pcTableWrap"); if (!wrap) return;
  const list = (DATA.publicCourses || []);
  const kw = (state.pcQuery || "").toLowerCase();
  const filtered = state.pcTag ? list.filter(c => (c.tags || []).includes(state.pcTag)) : list;
  const shown = kw ? filtered.filter(c => (c.courseName || "").toLowerCase().includes(kw) || (c.tags || []).some(t => String(t).toLowerCase().includes(kw))) : filtered;
  const rows = shown.map(c => `<tr style="cursor:pointer" onclick="pcOpen(${c.courseId}, this)">
      <td class="l"><b>${esc(c.courseName)}</b></td>
      <td class="l">${(c.tags || []).map(t => `<span class="badge" style="background:var(--line);color:var(--t2);margin-right:4px">${esc(t)}</span>`).join("") || "—"}</td>
      <td><b>${c.storeCount || 0}</b></td>
      <td><span style="color:var(--acc);font-size:12px">查看明细 ▸</span></td>
    </tr>`).join("") || `<tr><td colspan="4" style="text-align:center;color:var(--t2);padding:18px 0">没有匹配的公开课</td></tr>`;
  wrap.innerHTML = `<table>
      <tr><th class="l">课程名称</th><th class="l">标签</th><th>学习门店数</th><th></th></tr>
      ${rows}
    </table>`;
}
/* 弹窗状态：region=区域导航（含 全部）；done=all|done|undone；exp=展开的门店集合 */
window.__pc = null;
function pcRenderBody() {
  const st = window.__pc; if (!st) return;
  const body = document.getElementById("pcBody"); if (!body) return;
  const badStore = s => /测试/.test(s || "") || /[，,、;；]/.test(s || ""); /* 测试门店 + 一人多店混合店名剔除（10/28） */
  const doneRows0 = st.rows.filter(e => !badStore(e.s));
  const roster = st.roster.filter(e => !badStore(e.s));
  /* 同人同店去重：平台记录可能重复（重复学习/翻页重叠），保留最近完成时间 */
  const dedup = {};
  doneRows0.forEach(e => { const k = (e.n || "") + "|" + (e.s || ""); if (!dedup[k] || (e.t || "") > dedup[k].t) dedup[k] = e; });
  const doneRows = Object.values(dedup).sort((a, b) => (b.t || "").localeCompare(a.t || ""));
  /* 门店 -> 区域 映射（花名册）；区域名取组织末段 */
  const storeRegion = {};
  roster.forEach(e => { if (e.s && e.g) storeRegion[e.s] = String(e.g).split(/[\/\\]/).pop(); });
  doneRows.forEach(e => { if (e.s && e.g) storeRegion[e.s] = String(e.g).split(/[\/\\]/).pop(); });
  const regionOf = s => storeRegion[s] || "其他";
  /* 组人员：已完成（有完成时间）+ 应学未完成（花名册中该门店在职且不在已完成名单） */
  const doneKey = new Set(doneRows.map(e => (e.n || "") + "|" + (e.s || "")));
  const storeMap = {};  // store -> {done:[], undone:[]}
  const touch = s => (storeMap[s] = storeMap[s] || { done: [], undone: [] });
  doneRows.forEach(e => { const s = e.s || "-"; touch(s).done.push({ n: e.n, r: e.r, t: e.t }); });
  roster.forEach(e => {
    const s = e.s || "-";
    if (doneKey.has((e.n || "") + "|" + (e.s || ""))) return;
    touch(s).undone.push({ n: e.n, r: e.r });
  });
  const stores = Object.keys(storeMap);
  /* 区域聚合 */
  const regAgg = {};
  stores.forEach(s => {
    const g = regionOf(s);
    const a = regAgg[g] = regAgg[g] || { total: 0, done: 0, last: "" };
    a.total += storeMap[s].done.length + storeMap[s].undone.length;
    a.done += storeMap[s].done.length;
    storeMap[s].done.forEach(e => { if (e.t > a.last) a.last = e.t; });
  });
  const regs = Object.keys(regAgg).sort((x, y) => regAgg[y].done / (regAgg[y].total || 1) - regAgg[x].done / (regAgg[x].total || 1));
  if (!st._init) { st.region = "全部"; }  /* 首次默认全体，点区域联动 */
  else if (st.region !== "全部" && !regAgg[st.region]) st.region = regs.length ? regs[0] : "全部";
  st._init = true;
  const cur = st.region === "全部" ? null : st.region;
  const agg = cur ? regAgg[cur] : { total: st.totalAll, done: doneRows.length, last: st.lastAll };
  const rate = agg.total ? Math.round(agg.done / agg.total * 100) : 0;
  /* 该区域门店排序：有完成的按最近完成时间降序，无完成的跟后面按店名 */
  const inReg = cur ? stores.filter(s => regionOf(s) === cur) : stores;
  inReg.sort((a, b) => {
    const la = storeMap[a].done.reduce((m, e) => e.t > m ? e.t : m, "");
    const lb = storeMap[b].done.reduce((m, e) => e.t > m ? e.t : m, "");
    if (la && lb) return lb.localeCompare(la);
    if (la) return -1; if (lb) return 1;
    return a.localeCompare(b, "zh");
  });
  const inRegAll = inReg;
  const inRegF = st._solo ? inReg.filter(s => s === st._solo) : inReg; /* 快照2：仅当前展开门店 */
  const doneBtn = (k, label, n) => `<button class="btn" style="padding:5px 12px;font-size:12px;${st.done === k ? "" : "background:var(--line);color:var(--t1)"}" onclick="pcSetDone('${k}')">${label} ${n}</button>`;
  st._inReg = inReg; st._storeMap = storeMap; st._rate = rate; st._agg = agg; st._cur = cur; /* 快照用 */
  st._inRegF = inRegF;
  /* 人员行按筛选 */
  const showStore = s => {
    const d = storeMap[s].done, u = storeMap[s].undone;
    if (st.done === "done") return d.length ? [d, []] : null;
    if (st.done === "undone") return u.length ? [[], u] : null;
    if (st.done === "alldone") return (d.length && !u.length) ? [d, []] : null; /* 只看全员完成门店 */
    return [d, u];
  };
  const storeRows = inRegF.map(s => {
    const du = showStore(s); if (!du) return "";
    const [d, u] = du;
    const total = d.length + u.length, last = d.reduce((m, e) => e.t > m ? e.t : m, "");
    const open = st.exp[s];
    const ppl = !open ? "" : d.map(e => `<tr style="background:var(--bg)">
        <td class="l" style="padding-left:28px">${esc(e.n)}</td><td class="l">${esc(e.r || "-")}</td>
        <td colspan="2"><span style="color:var(--acc)">已完成</span><span style="float:right">${esc(e.t || "-")}</span></td></tr>`).join("")
      + u.map(e => `<tr style="background:var(--bg)">
        <td class="l" style="padding-left:28px">${esc(e.n)}</td><td class="l">${esc(e.r || "-")}</td>
        <td colspan="2"><span style="color:#e6a23c;font-weight:bold">未完成</span></td></tr>`).join("");
    return `<tr style="cursor:pointer" onclick="pcToggleStore('${esc(s).replace(/'/g, "\\'")}')">
        <td class="l"><b>${esc(s)}</b>${open ? ' <span style="color:var(--t2);font-size:11px">▾</span>' : ' <span style="color:var(--t2);font-size:11px">▸</span>'}</td>
        <td><b style="color:${d.length === total ? "var(--acc)" : "#e6a23c"}">${d.length}</b> / ${total}</td>
        <td class="l">${last ? esc(last) : `<span style="color:#e6a23c">未开始</span>`}</td>
        <td class="l">${total && d.length === total ? `<span style="color:var(--acc)">✓ 全员完成</span>` : (d.length ? `<span style="color:#e6a23c">未完成 ${u.length} 人</span>` : `<span style="color:#e6a23c">全部未完成</span>`)}</td>
      </tr>${ppl}`;
  }).join("") || `<tr><td colspan="4" style="text-align:center;color:var(--t2);padding:16px 0">该筛选下暂无数据</td></tr>`;
  const regBtns = ["全部", ...regs].map(g => {
    const a = g === "全部" ? { total: st.totalAll, done: doneRows.length } : regAgg[g];
    const rt = a.total ? Math.round(a.done / a.total * 100) : 0;
    return `<button class="btn" style="padding:5px 10px;font-size:12px;${st.region === g ? "" : "background:var(--line);color:var(--t1)"}" onclick="pcSetRegion('${esc(g).replace(/'/g, "\\'")}')">${esc(g)} <span style="opacity:.7">${rt}%</span></button>`;
  }).join("");
  body.innerHTML = `
    <div id="pcRegRow" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px"><span style="font-size:12px;color:var(--t2);align-self:center">区域：</span>${regBtns}</div>
    <div class="cards" style="margin-bottom:10px">
      <div class="card"><div class="k">${cur ? esc(cur) + " · 应学" : "全体应学"}</div><div class="v">${agg.total}</div></div>
      <div class="card"><div class="k">已完成</div><div class="v" style="color:var(--acc)">${agg.done}</div></div>
      <div class="card"><div class="k">未完成</div><div class="v" style="color:#e6a23c">${agg.total - agg.done}</div></div>
      <div class="card"><div class="k">完成率</div><div class="v">${rate}%</div></div>
    </div>
    <div id="pcDoneRow" style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">
      ${doneBtn("all", "全部", agg.total)}${doneBtn("done", "已完成", agg.done)}${doneBtn("undone", "未完成", agg.total - agg.done)}${doneBtn("alldone", "全员完成", inReg.filter(s => storeMap[s].done.length && !storeMap[s].undone.length).length)}
    </div>
    <table><tr><th class="l">门店（点击展开人员）</th><th>完成/应学</th><th class="l">最近完成时间</th><th class="l">状态</th></tr>${storeRows}</table>
    <div style="margin-top:8px;font-size:11px;color:var(--t2)">应学口径 = 在职门店员工花名册（${roster.length} 人，快照 ${st.genAt}）；已完成来自平台学习记录。</div>`;
}
function pcSetRegion(g) { const st = window.__pc; if (!st) return; st.region = g; pcRenderBody(); }
function pcSetDone(k) { const st = window.__pc; if (!st) return; st.done = k; pcRenderBody(); }
function pcToggleStore(s) { const st = window.__pc; if (!st) return; st.exp[s] = !st.exp[s]; pcRenderBody(); }
/* 公开课快照（10/29 Rain 定稿）：两个独立按钮各自生成——
   ①区域快照：当前所选区域的数据表（不带按钮行）②门店快照：当前点开的门店展开明细。
   所有按钮（区域/筛选/标题栏）截图时隐藏；课程名+发布日期由标题栏自带。 */
window._pcSnapCtx = function () {
  const st = window.__pc; if (!st) return null;
  const card = document.getElementById("pcCard"); if (!card) return null;
  const tip = html => {
    let ov = document.getElementById("pcSnapTip");
    if (ov) ov.remove();
    ov = document.createElement("div"); ov.id = "pcSnapTip";
    ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:100001;display:flex;align-items:center;justify-content:center;padding:24px";
    ov.innerHTML = `<div style="background:#fff;color:#1A2A4A;border-radius:12px;max-width:640px;width:100%;padding:18px 20px;max-height:90vh;overflow:auto" onclick="event.stopPropagation()">${html}</div>`;
    document.body.appendChild(ov);
  };
  const c = (DATA.publicCourses || []).find(x => x.courseId === st.courseId) || {};
  const courseName = (c.courseName || "公开课").replace(/[\\/:*?"<>|]/g, "").trim();
  const wrap = card.parentElement;
  /* 干净截图（10/29）：把卡片克隆到屏幕外的纯白容器里截，背后页面内容完全不进入画面 */
  const snap = async () => {
    document.querySelectorAll("#pcSnapStage").forEach(n => n.remove());
    const stage = document.createElement("div");
    stage.id = "pcSnapStage";
    stage.style.cssText = "position:fixed;top:0;left:-20000px;background:#ffffff;z-index:-1;width:" + Math.max(card.scrollWidth, 720) + "px";
    const clone = card.cloneNode(true);
    clone.style.cssText += ";max-height:none;overflow:visible;width:100%;box-shadow:none;border-radius:0;background:#ffffff";
    const pb = clone.querySelector("#pcBody"); if (pb) pb.style.overflow = "visible";
    ["pcRegRow", "pcDoneRow", "pcHdrBtns"].forEach(id => { const el = clone.querySelector("#" + id); if (el) el.style.display = "none"; });
    stage.appendChild(clone);
    document.body.appendChild(stage);
    try {
      const cv = await html2canvas(clone, { backgroundColor: "#ffffff", scale: 2, logging: false, useCORS: true, width: stage.scrollWidth, height: clone.scrollHeight, windowWidth: stage.scrollWidth, windowHeight: clone.scrollHeight + 400, scrollX: 0, scrollY: 0, x: 0, y: 0 });
      return cv;
    } finally { stage.remove(); }
  };
  const showOne = async (cv, label) => {
    const blob = await new Promise(r => cv.toBlob(r, "image/png"));
    let copied = false;
    try { await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]); copied = true; } catch (e) {}
    const dataUrl = cv.toDataURL("image/png");
    const fname = courseName + " " + label + ".png";
    tip(`<div style="font-size:15px;font-weight:700;margin-bottom:6px">${copied ? "✅ 已复制" : "🖼 已生成"}（${esc(label)}）</div>
      <img src="${dataUrl}" style="width:100%;border:1px solid #e3e6ee;border-radius:8px">
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px">
        <a download="${fname}" href="${dataUrl}" style="background:#f0f2f7;color:#1A2A4A;border-radius:8px;padding:8px 18px;cursor:pointer;font-size:13px;text-decoration:none">下载</a>
        <button onclick="document.getElementById('pcSnapTip').remove()" style="background:#2f6fed;color:#fff;border:none;border-radius:8px;padding:8px 18px;cursor:pointer;font-size:13px">完成</button>
      </div>`, true);
    return dataUrl;
  };
  const hideUi = hide => {
    ["pcRegRow", "pcDoneRow", "pcHdrBtns"].forEach(id => { const el = document.getElementById(id); if (el) el.style.display = hide ? "none" : ""; });
  };
  return { st, tip, courseName, snap, showOne, hideUi };
};
/* ①区域快照：保持当前所选区域/筛选，收起门店人员 */
window.pcSnapRegion = async function () {
  const cx = window._pcSnapCtx(); if (!cx) return;
  const { st, tip, snap, showOne, hideUi } = cx;
  tip('<div style="font-size:14px">⏳ 正在生成区域快照…</div>');
  try { await window._loadHtml2canvas(); } catch (e) { tip(`<div style="color:#e64340">html2canvas 加载失败</div>`); return; }
  const oldExp = { ...st.exp }, oldSolo = st._solo;
  try {
    st.exp = {}; st._solo = null; pcRenderBody();
    hideUi(true);
    const cv = await snap();
    hideUi(false);
    await showOne(cv, "区域完成视图");
  } catch (e) {
    tip(`<div style="color:#e64340">生成失败：${esc(String(e && e.message || e))}</div>`);
  } finally { st.exp = oldExp; st._solo = oldSolo; pcRenderBody(); }
};
/* ②门店快照：仅当前点开的门店，展开人员明细 */
window.pcSnapStore = async function () {
  const cx = window._pcSnapCtx(); if (!cx) return;
  const { st, tip, snap, showOne, hideUi } = cx;
  const soloStore = Object.keys(st.exp || {}).find(s => st.exp[s]);
  if (!soloStore) { tip(`<div style="font-size:14px">请先点击展开一家门店，再点「门店快照」</div>`); return; }
  tip('<div style="font-size:14px">⏳ 正在生成门店快照…</div>');
  try { await window._loadHtml2canvas(); } catch (e) { tip(`<div style="color:#e64340">html2canvas 加载失败</div>`); return; }
  const oldExp = { ...st.exp }, oldSolo = st._solo;
  try {
    st._solo = soloStore; st.exp = { [soloStore]: true }; pcRenderBody();  /* 仅渲染该店并保持展开 */
    hideUi(true);
    const cv = await snap();
    hideUi(false);
    await showOne(cv, "门店明细 · " + soloStore);
  } catch (e) {
    tip(`<div style="color:#e64340">生成失败：${esc(String(e && e.message || e))}</div>`);
  } finally { st._solo = oldSolo; st.exp = oldExp; pcRenderBody(); }
};
/* 公开课明细分享（10/29）：#p=<courseId> 直达链接，对方打开自动落「其他」页签并弹出该课明细，数据随看板同步 */
window.pcShare = function () {
  const st = window.__pc; if (!st) return;
  const url = location.origin + location.pathname + "#p=" + encodeURIComponent(st.courseId);
  let ov = document.getElementById("shareOverlay");
  if (ov) ov.remove();
  ov = document.createElement("div");
  ov.id = "shareOverlay";
  ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:100002;display:flex;align-items:center;justify-content:center;padding:24px";
  ov.onclick = e => { if (e.target === ov) ov.remove(); };
  document.body.appendChild(ov);
  ov.innerHTML = `
    <div style="background:#fff;border-radius:12px;max-width:560px;width:100%;padding:18px 20px" onclick="event.stopPropagation()">
      <div style="font-size:15px;font-weight:700;color:#1A2A4A;margin-bottom:6px">🔗 分享链接已生成</div>
      <div style="font-size:12px;color:#7a8399;margin-bottom:10px">对方打开后直接进入公开课面板并弹出这门课的学习明细，可按区域/门店/人员浏览，数据随看板每日自动更新</div>
      <textarea id="shareUrlBox" readonly style="width:100%;height:72px;border:1px solid #e3e6ee;border-radius:8px;padding:8px;font-size:12px;color:#1A2A4A;resize:none">${url}</textarea>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px">
        <button id="shareCopyBtn" style="background:#2f6fed;color:#fff;border:none;border-radius:8px;padding:8px 18px;cursor:pointer;font-size:13px">复制链接</button>
        <button onclick="document.getElementById('shareOverlay').remove()" style="background:#f0f2f7;color:#1A2A4A;border:none;border-radius:8px;padding:8px 18px;cursor:pointer;font-size:13px">关闭</button>
      </div>
    </div>`;
  const box = ov.querySelector("#shareUrlBox");
  box.onclick = () => box.select();
  ov.querySelector("#shareCopyBtn").onclick = () => {
    box.select(); box.setSelectionRange(0, url.length);
    let done = false;
    try { done = document.execCommand("copy"); } catch (e) {}
    if (!done && navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(url).then(() => {}, () => {}); done = true; }
    const b = ov.querySelector("#shareCopyBtn"); if (b) { b.textContent = done ? "✅ 已复制" : "复制失败，请手动复制"; setTimeout(() => { if (b) b.textContent = "复制链接"; }, 2000); }
  };
  setTimeout(() => { box.focus(); box.select(); }, 50);
};

function pcOpen(courseId, trEl) {
  let m = document.getElementById("pcModal");
  if (!m) { m = document.createElement("div"); m.id = "pcModal"; document.body.appendChild(m); } /* 概述页课程卡无现成容器，动态补（fix242） */
  const c = (DATA.publicCourses || []).find(x => String(x.courseId) === String(courseId)) || {};
  window.__pc = { courseId, region: "全部", done: "all", exp: {}, rows: [], roster: [], _init: false };
  const isShare = document.body.classList.contains("share-mode");
  m.innerHTML = `<div style="position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:999;display:flex;align-items:center;justify-content:center" ${isShare ? "" : 'onclick="if(event.target===this)pcClose()"'}>
    <div id="pcCard" style="background:var(--card);color:var(--t1);border-radius:14px;max-width:860px;width:94%;max-height:86vh;display:flex;flex-direction:column;box-shadow:0 18px 60px rgba(0,0,0,.35)">
      <div style="padding:14px 18px;border-bottom:1px solid var(--line);display:flex;align-items:center;justify-content:space-between">
        <div id="pcTitle"><b style="font-size:15px">${esc(c.courseName || "公开课")}</b>${c.pt ? `<span style="color:var(--t2);font-size:12px;margin-left:10px">📅 发布 ${esc(c.pt)}</span>` : ""}<span style="color:var(--t2);font-size:12px;margin-left:10px">按区域 · 门店 · 人员三级查看</span></div>
        <div id="pcHdrBtns" style="display:flex;gap:8px">
          <button class="btn" style="padding:5px 12px;font-size:12px" onclick="pcSnapRegion()">📸 区域快照</button>
          <button class="btn" style="padding:5px 12px;font-size:12px" onclick="pcSnapStore()">📸 门店快照</button>
          <button class="btn" style="padding:5px 12px;font-size:12px" onclick="pcShare()">🔗 分享</button>
          ${isShare ? "" : `<button class="btn" style="padding:5px 12px;font-size:12px" onclick="pcClose()">关闭</button>`}
        </div>
      </div>
      <div id="pcBody" style="overflow:auto;padding:12px 18px;font-size:13px;color:var(--t2)">加载中…</div>
    </div></div>`;
  /* 花名册（未完成分母）与明细快照都来自静态文件；8767 在线时用实时明细替换快照明细 */
  const loadStatic = fetch("data/public_course_emp.json", { cache: "no-store" })
    .then(r => r.json())
    .then(j => {
      const st = window.__pc; if (!st) return null;
      st.rows = (j.courses || {})[String(courseId)] || [];
      st.roster = j.roster || [];
      st.genAt = j.generatedAt || "";
      st.pt = c.pt || (j.pts || {})[String(courseId)] || "";
      /* 标题栏回填发布时间（仅当模板未渲染过时补，防重复） */
      if (st.pt) {
        const ttl = document.getElementById("pcTitle");
        if (ttl && !ttl.textContent.includes("发布")) ttl.innerHTML += ` <span style="color:var(--t2);font-size:12px;margin-left:10px">📅 发布 ${esc(st.pt)}</span>`;
      }
      return j;
    });
  loadStatic.then(j => {
    if (!window.__pc) return;
    const st = window.__pc;
    st.totalAll = st.roster.length;
    st.lastAll = st.rows.reduce((mx, e) => (e.t || "") > mx ? e.t : mx, "");
    pcRenderBody();
    /* 本机 8767 在线 → 实时明细替换快照（门店无区域字段，沿用花名册映射） */
    if (j) fetch("http://localhost:8767/api/pub_course_emp?courseId=" + courseId, { signal: AbortSignal.timeout(4000) })
      .then(r => r.json()).then(rj => {
        if (!rj.ok || !window.__pc) return;
        st.rows = (rj.rows || []).map(e => ({ n: e.employeeName, s: e.storeName, r: e.roleName, t: e.finishTime }));
        pcRenderBody();
      }).catch(() => {});
  }).catch(() => {
    const body = document.getElementById("pcBody"); if (!body) return;
    body.innerHTML = `<span style="color:#e6a23c">明细数据加载失败，请刷新页面重试。</span>`;
  });
}

function renderCat() {
  const el = document.getElementById("main");
  // 「其他」页签（10/28 定稿）：原组别计划常为空 → 改为公开课学习情况面板
  if (state.cat === "其他" && (DATA.publicCourses || []).length) { renderPublicCourses(); return; }
  // 其他 Tab：组别固定导航（始终可见，带数量），避免筛选到空组别后"回不去"
  const gnav = state.cat === "其他" ? `<div class="planbar" style="flex-wrap:wrap">
    ${["全部", ...PUB_GROUPS].map(g => {
      const n = plansInRange("其他", g).length;
      return `<button class="btn" style="padding:7px 14px;font-size:13px;${state.gFilter === g ? "" : "background:var(--line);color:var(--t1)"}" onclick="setGFilter('${g}')">${g === "全部" ? "全部组别" : g}<span style="opacity:.75;margin-left:4px">${n}</span></button>`;
    }).join("")}</div>` : "";
  const plans = plansInRange(state.cat);
  if (!plans.length) { el.innerHTML = gnav + `<div class="sec empty">该组别暂无计划数据</div>`; return; }
  if (state.multi) { renderMulti(plans, gnav); return; }
  state.planIdx = Math.min(state.planIdx, plans.length - 1);
  const p = plans[state.planIdx];
  CUR_PLAN = p; // 供 storeOf 裂变归属使用（弹窗/表格门店列统一口径）
  const statEmps = statEmpsOf(p); // 裂变=剔除测试门店学员后的统计口径；其他板块=在职学员

  const opts = plans.map((x, i) => `<option value="${i}" ${i === state.planIdx ? "selected" : ""}>${esc(x.planName)}（${x.startDate || "?"}）</option>`).join("");
  const multiBox = `<label style="display:flex;align-items:center;gap:5px;font-size:13px;cursor:pointer;white-space:nowrap"><input type="checkbox" onchange="state.multi=this.checked;state.multiSel=[];renderCat()"> 多选汇总</label>`;
  const mvSel = `<select id="mvSel" title="选择要转移到的板块（点「确认转移」生效）" style="max-width:170px">
      <option value="" ${!CAT_OV[p.planId] ? "selected" : ""}>📁 ${esc(effCat(p) === "线上线下培训" ? "学习任务" : effCat(p))}</option>
      ${["线上线下培训", "其他"].filter(c => c !== effCat(p)).map(c => `<option value="${c}" ${CAT_OV[p.planId] === c ? "selected" : ""}>移到「${c === "线上线下培训" ? "学习任务" : c}」</option>`).join("")}
    </select>
    <button class="btn" style="padding:6px 12px;font-size:12px;white-space:nowrap" onclick="confirmMove('${p.planId}')" title="选好目标板块后点此确认转移；选回「📁 当前板块」再确认=撤销转移">确认转移</button>`;
  const ov = p.overview || {};

  // 学习时间：优先平台有效期（"起 至 止"），否则计划起止日期，两行显示
  const validRaw = ov.periodOfValidity || "";
  const [vFrom, vTo] = validRaw.includes("至") ? validRaw.split("至").map(x => x.trim()) : [p.startDate, p.endDate];
  const timeCard = `<div class="card"><div class="k">学习时间</div><div class="v" style="font-size:14px;line-height:2;text-align:left">开始：${esc(vFrom || "-")}<br>结束：${esc(vTo || "-")}</div></div>`;

  // 概述卡片
  // 学习任务完成率（2026-10-14 定稿）：已完成学习任务 ÷ 应学习任务
  // 口径=必修四类（理论考试4+实操考试5+视频课件2/8+图文课件1/10，须带必修标记；面授3仅签到不计）
  // 侧实现：empStat/isCourseT 已按四类过滤；studyRequirement 接口拿不到，平台默认全必修按全必修处理
  // （必修课(网课/实操)+考核合格 ÷ 应完成；与二级汇总/整体完成率同一口径，无明细才回退平台字段）
  let cardRate = 0;
  {
    let tT = 0, tD = 0, hasT = false;
    statEmps.forEach(e => { if (statusOf(e) == null) return; const st = empStat(p, e); if (st && st.total) { hasT = true; tT += st.total; tD += st.done; } });
    if (hasT && tT) cardRate = tD / tT * 100;
    else cardRate = pct(ov.percentageComplete) || 0;
  }
  // 考试平均分（含带分数的考核类任务，如上传图片打分）
  let examAvg = null;
  {
    let sum = 0, n = 0;
    statEmps.forEach(e => {
      const det = p.empDetails && p.empDetails[String(e.employeeId)];
      if (!det) return;
      (det.stages || []).forEach(sg => (sg.t || []).forEach(t => {
        if (t[2] === "W" && t[3] !== undefined && t[3] !== "-" && t[3] !== null && !isNaN(+t[3])) { sum += +t[3]; n++; }
      }));
    });
    examAvg = n ? (sum / n).toFixed(1) : null;
  }
  // 裂变板块（2026-10-08）：应学/已完成按统计口径人数（不含测试门店学员），不用平台overview数
  const cardTotal = isFissionPlan(p) ? statEmps.length : (ov.numberOfPersonsDueToComplete ?? (p.emps || []).length);
  const cardDone = isFissionPlan(p) ? statEmps.filter(e => { const s = empStat(p, e); return s ? s.status === 2 : statusOf(e) === 2; }).length : ov.numberOfPeopleCompleted;
  // 裂变门店三卡：平台把学员名下全部挂店都算进去（黄载均→应学6/已参训3），按飞书归属重算；其他板块不变
  const fsSt = isFissionPlan(p) ? fissionStoreStat(p) : null;
  const cardStores = fsSt ? fsSt.should : (ov.shouldTrainStoreCount ?? (p.storeStats || []).length);
  const cardTrained = fsSt ? fsSt.trained : (ov.trainedStoreCount ?? "-");
  const cardPart = fsSt
    ? (fsSt.should ? (fsSt.trained / fsSt.should * 100).toFixed(1) : "-")
    : (ov.shouldTrainStoreCount ? ((ov.trainedStoreCount || 0) / ov.shouldTrainStoreCount * 100).toFixed(1) : "-");
  const cards = `
    <div class="cards">
      <div class="card"><div class="k">应学人数</div><div class="v">${cardTotal}</div></div>
      <div class="card"><div class="k">已完成</div><div class="v">${cardDone}</div></div>
      <div class="card"><div class="k">学习任务完成率</div><div class="v">${(cardRate || 0).toFixed(1)}<small>%</small></div></div>
      <div class="card"><div class="k">考试平均分</div><div class="v">${examAvg ?? "-"}</div></div>
      <div class="card"><div class="k">应学门店</div><div class="v">${cardStores}</div></div>
      <div class="card"><div class="k">已参训门店</div><div class="v">${cardTrained}</div></div>
      <div class="card"><div class="k">参与率</div><div class="v">${cardPart}<small>%</small></div></div>
      ${timeCard}
    </div>`;

  // 阶段统计（行可点 -> 阶段学员明细）
  // ⚠️ 平台的 stageStatistics 与真实任务数据严重不符（182期第四天平台报「25人已完成/100%」，
  // 实际全员拼盘截图还是「待阅卷」）→ 有员工明细时一律按真实任务口径重算。
  const stageRows = (p.stageStats || []).filter(s => isStageDue(p, s.phaseName)).map((s, i) => {
    const key = s.phaseName;
    let todo = 0, doing = 0, doneN = 0, rT = 0, rD = 0, nDet = 0;
    statEmps.forEach(e => {
      const r = stageRequired(p, e, key);
      if (!r.hasEmp) return;              // 该学员无明细 → 退回平台数
      nDet++;
      rT += r.total; rD += r.done;
      if (!r.hasStage || !r.total) { todo++; return; }  // 该阶段无任务 → 未开始
      if (r.done >= r.total) doneN++;
      else if (r.done > 0) doing++;
      else todo++;
    });
    let sRate = pct(s.phaseCompletionRate);
    let todoC = s.uninitiatedNumber, doingC = s.numberOfPeopleInProgress, doneC = s.numberOfPeopleCompleted;
    // 裂变板块：应完成=统计口径人数（不含测试门店学员，2026-10-08），人数重算不依赖平台虚数
    const dueC = isFissionPlan(p) ? statEmps.length : s.numberOfPersonsDueToComplete;
    if (nDet && (rT || isFissionPlan(p))) { todoC = todo; doingC = doing; doneC = doneN; sRate = rT ? rD / rT * 100 : 0; }
    return `<tr class="clickable" onclick="openStage('${esc(key).replace(/'/g, "")}')"><td>${esc(s.phaseName)}</td><td style="white-space:nowrap;color:${dueDateOf(p, key) ? "var(--t1)" : "var(--t2)"}">${dueDateOf(p, key) || "—"}</td><td>${dueC}</td><td>${todoC}</td><td>${doingC}</td><td>${doneC}</td><td>${barHtml(sRate)}</td></tr>`;
  }).join("");

  // 二级
  const SUBS = state.cat === "线上线下培训" ? ["区域汇总", "组别汇总", "门店分数排名及明细"] : ["全部", "区域汇总", "组别汇总", "门店分数排名及明细"];
  if (!SUBS.includes(state.sub)) state.sub = SUBS[0];
  let body = "";
  if (state.sub === "区域汇总") body = aggTable(aggregate(p, regionOf), "区域");
  else if (state.sub === "组别汇总") body = aggTable(aggregate(p, groupOf), "组别");
  else if (state.sub === "门店分数排名及明细") body = storeRankTable(p);
  else body = (() => {
    const emps = (p.emps || []).filter(e => statusOf(e) != null);
    return emps.length ? `<div style="font-size:12px;color:var(--t2);margin-bottom:6px">${esc((p.planName || "学习看板") + " 学员学习明细")}</div>${aggDetailTable(p, emps)}` : `<div class="empty">暂无学员数据</div>`;
  })();

  el.innerHTML = `
    ${gnav}
    <div class="planbar">
      <select onchange="state.planIdx=+this.value;renderCat()">${opts}</select>
      ${multiBox}
      ${mvSel}
      <span class="badge b-gray">学员 ${isFissionPlan(p) ? statEmps.length : (p.emps || []).length} 人${isFissionPlan(p) && (p.emps || []).length !== statEmps.length ? `（测试 ${(p.emps || []).length - statEmps.length} 人不计）` : ""}</span>
      ${p.overview ? "" : `<span class="badge b-red">概述数据无权限（非计划管理员）</span>`}
    </div>
    ${cards}
    ${stageRows ? `<div class="sec"><h3>阶段完成情况</h3><div style="font-size:12px;color:var(--t2);margin-bottom:6px">点击阶段行可查看该阶段每位学员的学习 / 考试 / 实操完成情况；应完成日期按排课模板自动鉴别推算（一天一阶段 / 一天上下午两阶段，同触发器口径；任务发布日 = 第 1 天）；完成率 =（必修课完成项数 ＋ 考试合格科数）÷ 两项应完成总数，拼盘截图等考核要老师打分（≥80）才算合格，待阅卷 = 未完成</div><table><tr><th>阶段</th><th>应完成日期</th><th>应完成</th><th>未开始</th><th>进行中</th><th>已完成</th><th>完成率</th></tr>${stageRows}</table></div>` : ""}
    <div class="sec"${state.sub === "全部" ? ' style="margin-left:calc(50% - 50vw + 24px);margin-right:calc(50% - 50vw + 24px)"' : ""}>
      <h3>二级汇总</h3>
      <div class="subtabs">
        ${SUBS.map(s => `<button class="${state.sub === s ? "active" : ""}" onclick="state.sub='${s}';renderCat()">${s}</button>`).join("")}
        <button class="btn" style="padding:5px 14px;font-size:12px;margin-left:8px" onclick="sharePng('all')">🖼 快照</button>
        ${state.sub === "全部" ? `<button class="btn" style="padding:5px 14px;font-size:12px;margin-left:8px" onclick="openDailyReport()">📄 日报</button>` : ""}
      </div>
      <div id="allSecBody" style="overflow-x:auto">${body}</div>
    </div>`;
}

function aggTable(arr, label) {
  if (!arr.length) return `<div class="empty">暂无学员数据</div>`;
  return `<table><tr><th>${label}</th><th>总人数</th><th>已完成</th><th>进行中</th><th>未开始</th><th>完成率</th><th style="width:90px">操作</th></tr>
    ${arr.map(a => `<tr><td>${esc(a.name)}</td><td>${a.total}</td><td>${a.done}</td><td>${a.doing}</td><td>${a.todo}</td><td>${barHtml(a.rate)}</td>
      <td><button class="btn" style="padding:5px 12px;font-size:12px" onclick="openAgg('${label}','${encodeURIComponent(a.name)}')">查看明细</button></td></tr>`).join("")}</table>`;
}
/* 二级汇总行明细：区域/组别 -> 学员整计划学习明细 */
let aggFilter = "全部";
function planTasks(p, e) { // 整计划所有阶段任务拍平
  const det = p.empDetails && p.empDetails[String(e.employeeId)];
  if (!det || !det.stages) return [];
  return det.stages.reduce((a, s) => a.concat(s.t || []), []);
}
let aggReopen = null;
function openAgg(label, nameEnc, keep) {
  const name = decodeURIComponent(nameEnc);
  if (!keep) aggFilter = "全部";
  const plans = plansInRange(state.cat);
  const p = plans[state.planIdx];
  const keyFn = label === "区域" ? regionOf : groupOf;
  let emps = (p.emps || []).filter(e => statusOf(e) != null && keyFn(e) === name);
  emps = aggFilterEmps(p, emps);
  aggReopen = () => openAgg(label, nameEnc, true);
  window.__aggShare = { kind: "agg", label, nameEnc };
  aggDetailRender(p, emps, (p.planName || "") + " · " + name + " · 学习明细");
}
function aggFilterEmps(p, emps) {
  const isDone = e => {
    const st = empStat(p, e);
    if (st) return st.total > 0 && st.done >= st.total;
    return statusOf(e) === 2; // 无明细计划回退平台完成状态
  };
  if (aggFilter === "已完成") return emps.filter(isDone);
  if (aggFilter === "未完成") return emps.filter(e => !isDone(e));
  return emps;
}
// 明细表按门店降序聚拢（Rain 2026-10-08：同门店人员挨在一起方便看；中文 locale 排序）
function sortByStoreDesc(emps) {
  return [...emps].sort((a, b) => String(storeOf(b)).localeCompare(String(storeOf(a)), "zh-Hans-CN"));
}
// 签到时间（Rain 2026-10-09）：面授/签到(type 3)任务的完成时间即签到时间，取 HH:MM；
// 该阶段无签到类任务时回退当天首个完成时间（=开始学习的时刻）
function signTimeOf(sts) {
  const t = (sts || []).find(x => x[1] === 3 && x[5] && x[5] !== "-") || (sts || []).find(x => x[5] && x[5] !== "-");
  return t ? String(t[5]).slice(11, 16) : "";
}
// 平台真实考勤（faceCourseDetail，fetch 层并入 p.att）：att[employeeId][阶段名]=[sign,leave]
// sign: yqd=已签到 / wqd=未签到；leave: "请假" / ""。无记录返回 null（按任务完成时间回退推断）
function attRecOf(p, e, sn) {
  const a = p.att && p.att[String(e.employeeId)];
  return a ? (a[sn] || null) : null;
}
function isSignedRec(rec) { return !!rec && rec[0] === "yqd"; }
function isLeaveRec(rec) { return !!rec && !!rec[1] && rec[1] !== "-" && rec[0] !== "yqd"; }  // 平台非请假行 leave="-"
// 弹窗正文：按天（阶段）一列展示出勤+分数（区域/组别/门店明细共用）
function aggDetailTable(p, emps) {
  emps = sortByStoreDesc(emps);
  // 阶段列表（按计划阶段顺序，去重）；无明细的计划（直播类等）回退完成状态
  const hasDet = p.empDetails && Object.keys(p.empDetails).length > 0;
  const stageNames = [];
  (function () {
    const det0 = p.empDetails && Object.values(p.empDetails)[0];
    (det0 && det0.stages || []).forEach(s => { if (s.n && !stageNames.includes(s.n)) stageNames.push(s.n); });
    // 兜底：汇总所有学员出现的阶段
    Object.values(p.empDetails || {}).forEach(det => (det.stages || []).forEach(s => { if (s.n && !stageNames.includes(s.n)) stageNames.push(s.n); }));
  })();
  // 未到周期的阶段（未来天）不展示
  for (let i = stageNames.length - 1; i >= 0; i--) if (!isStageDue(p, stageNames[i])) stageNames.splice(i, 1);
  const leaveOf = (sn, e) => {
    const lv = p.leaves && p.leaves[sn];
    return !!(lv && (lv.includes(String(e.employeeId)) || lv.includes(e.empName)));
  };
  const rows = emps.map((e, i) => {
    if (!hasDet) {
      const st = statusOf(e);
      const [txt, cls] = st === 2 ? ["已完成", "b-green"] : st === 1 ? ["进行中", "b-orange"] : ["未开始", "b-gray"];
      return `<tr><td>${i + 1}</td><td style="white-space:nowrap">${esc(e.empName)}</td><td style="max-width:130px">${esc(storeOf(e))}</td><td style="text-align:center"><span class="badge ${cls}">${txt}</span></td></tr>`;
    }
    const ts = planTasks(p, e);
    const stat = empStat(p, e);
    const det = p.empDetails && p.empDetails[String(e.employeeId)];
    // 出勤 = 实际出勤 / 应出勤（周期内已开始天数；请假不计出勤）
    // 平台真实考勤优先（attRecOf）：已签到才算出勤；无考勤记录的阶段回退任务完成时间推断
    const attCnt = stageNames.filter(sn => {
      if (leaveOf(sn, e)) return false;              // 手工请假名单不计出勤
      const rec = attRecOf(p, e, sn);
      if (rec) return isSignedRec(rec);              // 平台考勤：已签到才计
      const stg = det && (det.stages || []).find(s => (s.n || "") === sn);
      return stg && (stg.t || []).some(t => t[5] && t[5] !== "-");
    }).length;
    const cnt = a => `${a.filter(t => t[2] === "W").length}/${a.length}`;
    const dayCells = stageNames.map(sn => {
      const stg = det && (det.stages || []).find(s => (s.n || "") === sn);
      const sts = stg ? (stg.t || []) : [];
      // 出勤：请假（手工名单/平台记录）> 已签到（平台考勤，显示签到时间）> 未签到；无考勤记录回退任务完成推断
      let att = `<span style="font-size:11px;font-weight:600;color:var(--orange)">未签到</span>`;
      if (leaveOf(sn, e)) att = `<span style="font-size:11px;color:var(--t2)">请假</span>`;
      else {
        const rec = attRecOf(p, e, sn);
        const sigT = signTimeOf(sts);
        if (isLeaveRec(rec)) att = `<span style="font-size:11px;font-weight:600;color:var(--t2)">请假</span>`;
        else if (isSignedRec(rec)) att = `<span style="font-size:11px;font-weight:600;color:var(--green)">已签到</span>${sigT ? ` <span style="font-size:11px;color:var(--t2)">${sigT}</span>` : ""}`;
        else if (rec) att = `<span style="font-size:11px;font-weight:600;color:var(--orange)">未签到</span>`;
        else if (sigT) att = `<span style="font-size:11px;font-weight:600;color:var(--green)">已签到</span> <span style="font-size:11px;color:var(--t2)">${sigT}</span>`;
      }
      // 分数：该天全部考核，多科/隔开；未考=有考试未完成；—=无考试；红=未达80
      const exams = sts.filter(isExamT);
      // 必修四类=视频/图文课件(1/2/8/10)：面授(3，仅签到)不计入
      // 必修课列=图文/视频课件(isMediaT)，与实操/考试列互不重叠（2026-10-14 Rain 定稿）
      const learn = sts.filter(isMediaT);
      // 必修课列：显示完成数/应完成数，未完成时列出具体缺的课程名
      const learnDone = learn.filter(t => t[2] === "W");
      const learnMissing = learn.filter(t => t[2] !== "W").map(t => t[0]);
      let learnStr = "";
      if (learn.length) {
        const allDone = learn.every(t => t[2] === "W");
        const color = allDone ? "var(--t2)" : "#e64340";
        const fontWeight = allDone ? "400" : "600";
        const countTxt = `${learnDone.length}/${learn.length}`;
        // 未完成时，列出具体缺的课程名（最多3个，避免溢出）
        const missingTxt = learnMissing.length ? `<div style="font-size:10px;color:#e64340;margin-top:2px">缺：${learnMissing.slice(0, 3).join("、")}${learnMissing.length > 3 ? ` 等${learnMissing.length}门` : ""}</div>` : "";
        learnStr = `<div style="font-size:11px;color:${color};font-weight:${fontWeight}">必修课 ${countTxt}</div>${missingTxt}`;
      }
      let scoreStr = "";
      if (exams.length) {
        // 多科竖排，每科一行，避免横向超出格子；无考试则不显示该行
        scoreStr = `<div>${exams.map(t => scoreCell(t, false)).join("</div><div>")}</div>`;
      }
      const prax = sts.filter(t => t[1] === 5); // 实操=类型5（v155 原逻辑，定义行曾在重构中丢失导致 prax is not defined）
      const pDone = prax.filter(t => examPassT(t)).length;
      const praxStr = prax.length ? `<div style="font-size:11px;font-weight:${pDone < prax.length ? 600 : 400};color:${pDone < prax.length ? "#e64340" : "var(--t2)"}">实操 ${pDone}/${prax.length}</div>` : "";
      return `<td style="text-align:center;border-left:1px solid var(--line);font-size:12px;line-height:1.5;vertical-align:top"><div>${att}</div>${scoreStr}${praxStr}${learnStr}</td>`;
    }).join("");
    return `<tr><td style="white-space:nowrap">${esc(e.empName)}</td><td style="white-space:nowrap">${esc(storeOf(e))}</td><td style="text-align:center;white-space:nowrap">${attCnt}/${stageNames.length}</td><td style="text-align:center">${stat ? `${stat.done}/${stat.total}` : "-"}</td>${dayCells}</tr>`;
  }).join("");
  return !hasDet
    ? `<div style="font-size:12px;color:#b45309;background:#fff7e6;border:1px solid #ffe3a3;border-radius:8px;padding:8px 12px;margin-bottom:8px">⚠️ 该计划为直播/特殊类型，慧运营平台不提供任务明细接口（明细接口对该计划返回失败），无法统计每人的必修课/考试/实操/总进度，仅展示平台返回的完成状态。</div>${rows ? `<table><tr><th>序号</th><th>姓名</th><th>门店</th><th>完成状态</th></tr>${rows}</table>` : `<div class="empty">无符合筛选条件的学员</div>`}`
    : (rows ? `<table><tr><th>姓名</th><th>门店</th><th>出勤</th><th>总进度</th>${stageNames.map(sn => { const ds = dueDateOf(p, sn); const short = stageDayLabel(p, sn); return `<th style="text-align:center;border-left:1px solid var(--line);white-space:normal;word-break:break-all;min-width:92px" title="阶段：${esc(sn)}">${short}${ds ? `<div style="font-size:11px;font-weight:400;color:var(--t2)">${ds}</div>` : ""}</th>`; }).join("")}</tr>${rows}</table>` : `<div class="empty">无符合筛选条件的学员</div>`);
}

// 线上线下培训的明细版式：姓名/门店/区域/实操/考试分数/阶段进度/完成任务明细（抓取同新加盟商培训）
function flatDetailTable(p, emps) {
  const hasDet = p.empDetails && Object.keys(p.empDetails).length > 0;
  if (!hasDet) return aggDetailTable(p, emps);
  // 出勤：整个计划的出勤情况 = 实际出勤(已签到的天数) / 应出勤(周期内已开始的天数，未来天不计)
  const stageNames = [];
  (p.emps || []).forEach(e0 => { const d0 = p.empDetails && p.empDetails[String(e0.employeeId)]; (d0 && d0.stages || []).forEach(s => { if (s.n && !stageNames.includes(s.n)) stageNames.push(s.n); }); });
  for (let i = stageNames.length - 1; i >= 0; i--) if (!isStageDue(p, stageNames[i])) stageNames.splice(i, 1);
  const dueDays = stageNames.length;
  const rows = emps.map(e => {
    const ts = planTasks(p, e);
    const exams = ts.filter(isExamT);
    const stat = empStat(p, e);
    const det = p.empDetails && p.empDetails[String(e.employeeId)];
    const att = stageNames.filter(sn => {
      const lv = p.leaves && p.leaves[sn];
      if (lv && (lv.includes(String(e.employeeId)) || lv.includes(e.empName))) return false; // 请假不计出勤
      const stg = det && det.stages && det.stages.find(x => x.n === sn);
      return stg && (stg.t || []).some(t => t[5] && t[5] !== "-");
    }).length;
    const scoreStr = exams.length ? exams.map(t => scoreCell(t, false)).join("</div><div>") : "—";
    // 面授课程（仅签到动作）不统计也不列出（2026-10-14 Rain 铁律，与阶段弹窗同口径）
    const detail = ts.filter(t => t[1] !== 3).map(t => {
      const [name, type, st, score, isPass] = t;
      const lb = taskLabel(t);
      let extra = "";
      if ((type === 4 || isExamT(t)) && !lb.pending) extra = score !== "-" && score != null ? `（${score}分）` : "（缺考）";
      const col = lb.ok ? "var(--t1)" : lb.pending ? "#e6a23c" : "#e64340";
      return `<div style="padding:1px 0;color:${col}">${esc(name)}：${lb.txt}${extra}</div>`;
    }).join("") || `<div style="color:var(--t2)">无任务数据</div>`;
    const fins = ts.filter(t => t[2] === "W" && t[5]).map(t => t[5]).sort();
    const finStr = fins.length ? fins[fins.length - 1] : "—";
    return `<tr><td style="white-space:nowrap">${esc(e.empName)}</td><td style="white-space:nowrap">${esc(storeOf(e))}</td><td style="white-space:nowrap">${esc(regionOf(e))}</td><td style="text-align:center;white-space:nowrap">${att}/${dueDays}</td><td style="text-align:center"><div>${scoreStr}</div></td><td style="text-align:center">${stat ? `${stat.done}/${stat.total}` : "-"}</td><td>${detail}</td><td style="white-space:nowrap;font-size:12px">${finStr}</td></tr>`;
  }).join("");
  return `<table><tr><th>姓名</th><th>门店</th><th>区域</th><th>出勤</th><th>考试分数</th><th>阶段进度</th><th style="min-width:260px">完成任务明细</th><th>完成时间</th></tr>${rows}</table>`;
}

function aggDetailRender(p, emps, title) {
  document.getElementById("mTitle").textContent = title + (p && p.startDate ? ` 【任务发布时间：${p.startDate}】` : "");
  document.getElementById("mBody").innerHTML = `
    <div style="display:flex;gap:6px;margin-bottom:10px;align-items:center">
      ${["全部", "已完成", "未完成"].map(f => `<button class="btn" style="padding:5px 14px;font-size:12px;${aggFilter === f ? "" : "background:var(--line);color:var(--t1)"}" onclick="aggFilter='${f}';aggReopen&&aggReopen()">${f}</button>`).join("")}
      <button class="btn" style="padding:5px 14px;font-size:12px" onclick="openShareOverlay('agg')">🔗 分享</button>
      <button class="btn" style="padding:5px 14px;font-size:12px" onclick="sharePng('modal')">🖼 图片</button>
      <span style="margin-left:auto;font-size:12px;color:var(--t2)">共 ${emps.length} 人</span>
    </div>
    ${state.cat === "线上线下培训" ? flatDetailTable(p, emps) : aggDetailTable(p, emps)}`;
  document.getElementById("mask").classList.add("show");
}

/* ---------- 门店分数排名 ---------- */
function storeScore(s) {
  // 综合分 = 参训率30% + 整体完成率70%（满分100；后续接入考试成绩再加权）
  const train = pct(s.trainRate), comp = pct(s.completionRate || s.ztwclValue);
  return train * 0.3 + comp * 0.7;
}
function storeRankTable(p) {
  // 两列口径（fix204 Rain 2026-09-22 定稿）：
  // · 当前阶段完成情况 = 截至「昨天23:59」已完成(需合格)任务 ÷ 当时应完成任务；
  //   冻结值由数据管线每天凌晨同步算好写进 p.frozen（asOf=昨天），白天各轮更新原样沿用，
  //   防止白天补做把"昨天该完成的"虚增造成偏差；无冻结数据时显示 —（等下次凌晨同步）
  // · 总学习进度 = 全部任务实时完成进度（empStat 口径），随每次数据同步实时更新
  const fz = p.frozen && p.frozen.asOf ? p.frozen : null;
  let rows = (p.storeStats || []).map(s => {
    const emps = (p.emps || []).filter(e => storeOf(e) === s.storeName && statusOf(e) != null);
    let fDone = 0, fTotal = 0, done = 0, total = 0, fDoneEmp = 0;
    emps.forEach(e => {
      const fe = fz && fz.emps && fz.emps[String(e.employeeId)];
      if (fe) { fDone += fe[0]; fTotal += fe[1]; if (fe[1] > 0 && fe[0] >= fe[1]) fDoneEmp++; }
      const st = empStat(p, e);
      if (st) { done += st.done; total += st.total; }
    });
    const stageRate = fTotal ? fDone / fTotal * 100 : null;
    const rate = total ? done / total * 100 : pct(s.completionRate || s.ztwclValue);
    const link = (s.organizeLink || "").split("/").filter(Boolean);
    return { s, stageRate, rate, empN: emps.length, fDoneEmp, region: link[link.length - 1] || "" };
  }).sort((a, b) => (b.stageRate == null ? -1 : b.stageRate) - (a.stageRate == null ? -1 : a.stageRate) || b.rate - a.rate);
  // 裂变板块（2026-10-08 用户拍板）：
  // · 只显示「有归属学员」的门店——黄载均名下已训门店（米兰公馆/宏达路）不再多此一举列出；
  // · 飞书登记门店若不在平台 storeStats（未开业）也补一行，数据按归属学员实时计算；
  // · 测试门店可以展示（行保留），但标注「不计统计」，且不参与人数/汇总类统计。
  if (isFissionPlan(p)) {
    const have = new Set(rows.map(r => r.s.storeName));
    statEmpsOf(p).forEach(e => {
      const fs = fissionStoreOf(p, e);
      if (!fs || isTestStoreName(fs) || have.has(fs)) return;
      have.add(fs);
      const fe = fz && fz.emps && fz.emps[String(e.employeeId)];
      const st2 = empStat(p, e);
      rows.push({
        s: { storeName: fs, storeId: fs, storeStudyStatus: "已参训" },
        stageRate: fe && fe[1] ? fe[0] / fe[1] * 100 : null,
        rate: st2 && st2.total ? st2.done / st2.total * 100 : null,
        empN: 1, fDoneEmp: fe && fe[1] > 0 && fe[0] >= fe[1] ? 1 : 0, region: "",
      });
    });
    rows = rows.filter(r => r.empN > 0 || isTestStoreName(r.s.storeName));
    rows.sort((a, b) => (b.stageRate == null ? -1 : b.stageRate) - (a.stageRate == null ? -1 : a.stageRate) || b.rate - a.rate);
  }
  const kw = (state.storeSearch || "").trim().toLowerCase();
  const shown = kw ? rows.filter(r => (r.s.storeName || "").toLowerCase().includes(kw) || (r.region || "").toLowerCase().includes(kw)) : rows;
  if (!rows.length) return `<div class="empty">暂无门店数据</div>`;
  return `<div style="margin-bottom:8px;display:flex;align-items:center;gap:8px">
    <input id="storeSearch" placeholder="搜索门店 / 区域…" value="${esc(state.storeSearch || "")}" oninput="state.storeSearch=this.value;if(!window.__storeSearchIME)setTimeout(()=>{if(!window.__storeSearchIME){renderCat();var i=document.getElementById('storeSearch');if(i){i.focus();var v=i.value;i.setSelectionRange(v.length,v.length);}}},300)" oncompositionstart="window.__storeSearchIME=1" oncompositionend="window.__storeSearchIME=0;state.storeSearch=this.value;renderCat()" onkeydown="if(event.key==='Enter'){window.__storeSearchIME=0;state.storeSearch=this.value;renderCat()}" style="padding:7px 12px;border:1px solid var(--line);border-radius:8px;font-size:13px;width:220px">
    <span style="font-size:12px;color:var(--t2)">${kw ? `匹配 ${shown.length} / ${rows.length} 家` : `共 ${rows.length} 家`}</span>
  </div>
  <table><tr><th>排名</th><th>门店</th><th>区域</th><th>门店参训人数</th><th title="${fz ? `截至 ${fz.asOf} 23:59 当前阶段任务已全部完成（100%）的参训人数` : "冻结统计未生成，待下次凌晨同步"}">当前阶段已完成人数</th><th title="${fz ? `截至 ${fz.asOf} 23:59：已完成（需合格）任务 ÷ 应完成任务（凌晨同步冻结，白天不刷新）` : "冻结统计未生成，待下次凌晨同步"}">当前阶段完成情况</th><th title="全部任务实时完成进度（随每次数据同步更新）">总学习进度</th><th>状态</th><th style="width:90px">操作</th></tr>
    ${shown.map((r, i) => `<tr>
      <td>${i + 1}</td><td style="white-space:nowrap">${esc(r.s.storeName)}${isFissionPlan(p) && isTestStoreName(r.s.storeName) ? ` <span class="badge b-gray" title="测试门店：仅展示，不计入学员人数/汇总/完成率等统计">测试 · 不计统计</span>` : ""}</td>
      <td style="color:var(--t2)">${esc(r.region)}</td>
      <td style="text-align:center">${r.empN}</td>
      <td style="text-align:center;font-weight:600;color:${fz && r.fDoneEmp >= r.empN && r.empN > 0 ? "#3B6D11" : "#1A2A4A"}">${fz ? r.fDoneEmp : "—"}</td>
      <td>${r.stageRate == null ? `<span style="color:var(--t2)">—</span>` : barHtml(r.stageRate, true)}</td>
      <td>${barHtml(r.rate)}</td>
      <td><span class="badge ${r.s.storeStudyStatus === "已参训" ? "b-green" : "b-orange"}">${esc(r.s.storeStudyStatus || "-")}</span></td>
      <td style="text-align:center"><button class="btn" style="padding:4px 10px;font-size:12px" onclick="event.stopPropagation();openStore('${r.s.storeId}')">查看明细</button></td>
    </tr>`).join("")}</table>
    <div style="margin-top:8px;font-size:12px;color:var(--t2)">当前阶段已完成人数 = 截至 ${fz ? fz.asOf : "—"} 23:59 当前阶段任务已全部完成（100%）的参训人数；当前阶段完成情况 = 截至 ${fz ? fz.asOf : "—"} 23:59 已完成（需合格）任务 ÷ 应完成任务，每日凌晨同步时计算一次、白天沿用不刷新${fz && fz.approx ? "（凌晨同步缺失，当前为近似值）" : ""}${fz ? "" : "（冻结统计未生成，待下次凌晨同步）"}；总学习进度 = 全部任务实时完成进度，随每次数据同步更新；点「查看明细」看门店员工学习明细</div>`;
}

/* ---------- 阶段学员明细弹窗 ---------- */
function taskBadge(t) {
  const [name, type, st, score, isPass] = t;
  const lb = taskLabel(t);
  const label = TYPE_NAME[type] || "任务";
  let cls = lb.ok ? "b-green" : lb.txt.includes("未通过") ? "b-red" : "b-orange";
  let extra = "";
  if (isExamT(t) && !lb.pending) extra = score !== "-" && score != null ? ` ${score}分${isPass === "否" ? "(未过)" : ""}` : " 未考";
  return `<span class="badge ${cls}" style="margin:2px 4px 2px 0">${esc(name)}（${label}）${lb.txt.replace(/^[✓✗]\s*/, "")}${extra}</span>`;
}
function openStage(stageName) {
  state.stageKey = stageName;
  renderStageModal();
  document.getElementById("mask").classList.add("show");
}
// 学员组别/区域（从组织链路取四组+区域）
function mGroup(e) {
  const chains = (e.organizeNames || "").split("、");
  for (const ch of chains) {
    const parts = ch.split("/").map(x => x.trim()).filter(Boolean);
    for (let i = 0; i < parts.length; i++) {
      const g = parts[i];
      if (g.includes("培训组")) return { g: "培训组(直营组)", r: parts[i + 1] || "-" };
      if (g === "新店运营组" || g === "加盟营运组") return { g, r: parts[i + 1] || "-" };
      if (g.includes("筹建组")) return { g: "新店筹建组", r: parts[i + 1] || "-" };
    }
  }
  return { g: "其他", r: regionOf(e) || "-" };
}
function toggleDFilter(kind, val, cb) {
  const set = state["d" + kind];
  if (cb.checked) set[val] = 1; else delete set[val];
  renderStageModal();
}
function setDStatus(v) { state.dStatus = v; renderStageModal(); }
function renderStageModal() {
  const stageName = state.stageKey;
  const plans = plansInRange(state.cat);
  const p = plans[state.planIdx];
  const due = dueDateOf(p, stageName);
  document.getElementById("mTitle").textContent = (p.planName || "") + " · " + (stageDayLabel(p, stageName) || stageName) + " · 学习明细";
  state.__stageDateMeta = (p.startDate ? `任务发布：${p.startDate}` : "") + (due ? `　应完成：${due}` : "");
  let emps = (p.emps || []).filter(e => statusOf(e) != null);
  const allGroups = ["培训组(直营组)", "新店运营组", "加盟营运组", "新店筹建组"];
  const gset = state.dGroups, rset = state.dRegions;
  if (gset && Object.keys(gset).length) emps = emps.filter(e => gset[mGroup(e).g]);
  if (rset && Object.keys(rset).length) emps = emps.filter(e => rset[mGroup(e).r]);
  // 该学员在该阶段的任务包（用于出勤/进度列展示）
  const stageOf = e => {
    const det = p.empDetails && p.empDetails[String(e.employeeId)];
    return det && (det.stages || []).find(s => (s.n || "") === stageName);
  };
  // 已完成/未完成 —— 与阶段汇总表同一口径：必修课全完成 + 考核全合格（截图打分≥80）才算已完成；
  // 纯面授阶段（无可统计任务）→ 按面授签到（任务W）判定，避免全员误判「未完成」
  const stageDone = e => {
    const r = stageRequired(p, e, stageName);
    if (r.hasStage && r.total > 0) return r.done >= r.total;
    const stg = stageOf(e);
    const ts0 = stg ? (stg.t || []) : [];
    return ts0.length > 0 && ts0.every(t => t[2] === "W");
  };
  if (state.dStatus === "已完成") emps = emps.filter(stageDone);
  if (state.dStatus === "未完成") emps = emps.filter(e => !stageDone(e));
  const regions = uniqSort(emps.map(e => mGroup(e).r));
  const boxes = (kind, set, opts) => opts.map(o => `<label style="margin:0 10px 0 0;white-space:nowrap;cursor:pointer"><input type="checkbox" ${set[o] ? "checked" : ""} onclick="toggleDFilter('${kind}','${esc(o)}',this)" style="vertical-align:-2px"> ${esc(o)}</label>`).join("");
  // 出勤：请假（data/leave.json 手工名单）> 平台考勤（请假/已签到+时间/未签到）> 未签到（按任务完成时间回退）
  const attOf = e => {
    const lv = p.leaves && p.leaves[stageName];
    if (lv && (lv.includes(String(e.employeeId)) || lv.includes(e.empName))) return ["请假", "b-gray"];
    const rec = attRecOf(p, e, stageName);
    if (isLeaveRec(rec)) return ["请假", "b-gray"];
    if (rec) {
      if (!isSignedRec(rec)) return ["未签到", "b-orange"];
      const stg0 = stageOf(e);
      const tm = stg0 ? signTimeOf(stg0.t) : "";
      return [tm ? `已签到 ${tm}` : "已签到", "b-green"];
    }
    const stg = stageOf(e);
    if (stg) {
      const tm = signTimeOf(stg.t);
      if (tm) return [`已签到 ${tm}`, "b-green"];
    }
    return ["未签到", "b-orange"];
  };
  const rows = emps.map(e => {
    const stage = stageOf(e);
    const ts = stage ? stage.t : [];
    // 必修四类=视频/图文课件(1/2/8/10)：面授(3，仅签到)不计；作业/表单(5/7)单列
    // 列口径（2026-10-14 Rain 定稿，三列互斥且相加=阶段进度）：必修课=图文/视频课件(isMediaT)+表单(7，如原材千元备货表，按必修学习项统计)；
    // 实操=需上传文件的实操考试(5)；考试分数=isExamT 但剔除 type5（拼盘上传归实操列，不重复计分）
    const learn = ts.filter(t => isMediaT(t) || t[1] === 7), exams = ts.filter(t => isExamT(t) && t[1] !== 5), ops = ts.filter(t => t[1] === 5);
    const cnt = a => a.length ? `${a.filter(t => t[2] === "W").length}/${a.length}` : "—";
    // 分数：该阶段全部考核（不含拼盘上传），前缀显示 x/y 计数（与必修课/实操列相加=阶段进度）；未考=有考试未完成；—=无考试；红=未达80
    let scoreStr = "—";
    if (exams.length) {
      const exDone = exams.filter(t => t[2] === "W" && !examFailT(t)).length;
      scoreStr = `<div style="font-weight:600">${exDone}/${exams.length}</div><div>${exams.map(t => scoreCell(t)).join("/")}</div>`;
    }
    // 阶段进度 = 必修课 + 实操 + 考试 三列之和（互斥可加，2026-10-14 Rain 铁律：必修+实操=阶段进度必须对得上）；
    // 面授(3)与无分表单(7)不计；考核/上传需合格（<80=未通过不算完成）；无可统计任务显示 —
    const cnted = [...learn, ...ops, ...exams];
    const stageDoneCnt = cnted.length ? `${cnted.filter(t => t[2] === "W" && (!isExamT(t) || !examFailT(t))).length}/${cnted.length}` : "—";
    const [attTxt, attCls] = attOf(e);
    const mg = mGroup(e);
    // 任务明细：一行一个课题「课题名：完成情况」；面授课程（仅签到动作）不统计也不列出（2026-10-14）
    const detail = ts.filter(t => t[1] !== 3).map(t => {
      const [name, type, st, score, isPass] = t;
      const lb = taskLabel(t);
      let extra = "", bad = !lb.ok;
      if (isUploadWorkT(t)) {
        // 上传考核（fix206 A/B 同权）：已打分显示（N分），未打分=待审核由标签表达，未上传=未完成
        if (t[2] === "W" && score !== "-" && score != null && !isNaN(+score)) {
          extra = `（${score}分）`;
          if (+score < 80 || isPass === "否") bad = true;
        }
      } else if ((type === 4 || isExamT(t)) && !lb.pending) {
        if (score !== "-" && score != null && !isNaN(+score)) { extra = `（${score}分）`; if (+score < 80 || +score === 0 || isPass === "否") bad = true; }
        else extra = "（缺考）";
      }
      const col = lb.ok ? "var(--t1)" : lb.pending ? "#e6a23c" : "#e64340";
      return `<div style="padding:1px 0;color:${col}">${esc(name)}：${lb.txt}${extra}</div>`;
    }).join("") || (ts.length ? `<div style="color:var(--t2)">面授课程（仅签到），无统计任务</div>` : `<div style="color:var(--t2)">无任务数据</div>`);
    return `<tr>
      <td>${esc(e.empName)}</td>
      <td style="max-width:130px">${esc(storeOf(e))}</td>
      <td>${esc(mg.r)}</td>
      <td><span class="badge ${attCls}">${attTxt}</span></td>
      <td>${cnt(learn)}</td>
      <td>${scoreStr}</td>
      <td>${cnt(ops)}</td>
      <td>${stageDoneCnt}</td>
      <td>${detail}</td>
    </tr>`;
  }).join("");
  document.getElementById("mBody").innerHTML = `
    ${state.__stageDateMeta ? `<div style="font-size:12px;color:var(--t2);margin-bottom:6px">${state.__stageDateMeta}</div>` : ""}
    <details style="margin-bottom:8px;font-size:12px;color:var(--t2)">
      <summary style="cursor:pointer;user-select:none;font-weight:600;color:var(--t1)">📖 口径说明（点击展开/收起）</summary>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:4px 18px;margin-top:6px;line-height:1.6">
        <div>· <b>口径范围：</b>必修课/考试/实操/进度均为<b>该阶段</b>口径</div>
        <div>· <b>出勤：</b>平台面授真实考勤（10-09 起）；已签到旁时间=该课任务完成时间</div>
        <div>· <b>请假：</b>平台考勤登记 或 培训部手工名单，当天不计出勤</div>
        <div>· <b>考试分数：</b>当天全部考核成绩，多科以 / 隔开；x/y=考试科数</div>
        <div>· <b>缺考：</b>当天有考核但未提交；<b>待阅卷：</b>已提交待老师阅卷</div>
        <div>· <b>—：</b>当天无考核安排</div>
        <div>· <b>红色分数：</b>该科未达 80 分</div>
        <div>· <b>已完成：</b>上传作业 + 老师已阅卷 + 考试及格（≥80）</div>
        <div>· <b>待阅卷/待审核：</b>黄色单独标注，统计上计入未完成</div>
        <div>· <b>带「考核」任务：</b>未提交同样计入应完成</div>
        <div>· <b>拼盘两件套同权（fix206）：</b>拼盘实操考核图片 + 慧运营拼盘工具截图均=真实考核（老师打分）</div>
        <div>· <b>未通过：</b>所有考核打分 &lt;80 一律 ✗ 未通过（红）并计入未完成</div>
      </div>
    </details>
    <div class="mfilter" style="margin-bottom:8px;display:flex;flex-wrap:wrap;align-items:center;gap:4px;font-size:13px">
      <b>组别：</b>${boxes("Groups", gset, allGroups)}
    </div>
    <div class="mfilter" style="margin-bottom:8px;display:flex;flex-wrap:wrap;align-items:center;gap:4px;font-size:13px">
      <b>区域：</b>${boxes("Regions", rset, regions)}
    </div>
    <div class="mfilter" style="margin-bottom:8px;font-size:13px;display:flex;align-items:center;gap:6px">
      <b>完成状态：</b>
      ${["全部", "已完成", "未完成"].map(f => `<button class="btn" style="padding:5px 14px;font-size:12px;${state.dStatus === f ? "" : "background:var(--line);color:var(--t1)"}" onclick="setDStatus('${f}')">${f}</button>`).join("")}
      <button class="btn" style="padding:5px 14px;font-size:12px" onclick="openShareOverlay('stage')">🔗 分享</button>
      <button class="btn" style="padding:5px 14px;font-size:12px" onclick="sharePng('modal')">🖼 图片</button>
      <span style="color:var(--t2);margin-left:8px">共 ${emps.length} 人</span>
    </div>
    ${rows ? `<table><tr><th>姓名</th><th>门店</th><th>区域</th><th>出勤</th><th>必修课</th><th>考试分数</th><th>实操</th><th>阶段进度</th><th>完成任务明细</th></tr>${rows}</table>` : `<div class="empty">无符合筛选条件的学员</div>`}`;
}

/* ---------- 门店明细弹窗 ---------- */
let empsCache = [];
function openStore(storeId) {
  const plans = plansInRange(state.cat);
  const p = plans[state.planIdx];
  const st = (p.storeStats || []).find(s => String(s.storeId) === String(storeId));
  // 裂变：飞书登记门店可能不在平台 storeStats（排行行为补行，storeId 即门店名），按名匹配
  const target = st ? st.storeName : String(storeId);
  let emps = (p.emps || []).filter(e => storeOf(e) === target && statusOf(e) != null);
  emps = aggFilterEmps(p, emps);
  aggReopen = () => openStore(storeId);
  window.__aggShare = { kind: "store", storeId: String(storeId) };
  aggDetailRender(p, emps, (st ? st.storeName : "门店") + " · 学习明细");
}
function empStatusBadge(stat, e) {
  const [txt, cls] = stat
    ? (stat.status === 2 ? ["已完成", "b-green"] : stat.status === 1 ? ["进行中", "b-orange"] : ["未开始", "b-gray"])
    : (((STATUS_MAP[e.trainingStatus]) || ["未知", "b-gray"]));
  return `<span class="badge ${cls}">${txt}</span>${stat ? `<span style="color:var(--t2);font-size:12px"> ${stat.done}/${stat.total}</span>` : ""}`;
}
function renderStoreModal() {
  const p = plansInRange(state.cat)[state.planIdx];
  const cats = ["全部", "新加盟商培训", "裂变加盟商培训", "线上线下培训", "员工培训/晋升", "公开课学习"];
  let body = "";
  if (state.empFilter === "全部") {
    const rows = empsCache.map(e => {
      const stat = empStat(p, e);
      return `<tr><td>${esc(e.empName)}</td><td>${esc(e.empCode || "")}</td><td>${esc(e.positionName || "")}</td>
        <td style="color:var(--t2)">${esc((e.organizeNames || "").split("/").pop() || "")}</td>
        <td>${empStatusBadge(stat, e)}</td></tr>`;
    }).join("");
    body = rows ? `<table><tr><th>姓名</th><th>工号</th><th>职位</th><th>区域</th><th>学习进度</th></tr>${rows}</table>` : `<div class="empty">该门店在本计划下无在职学员</div>`;
  } else {
    // 跨计划档案：该员工在所选学习方式下所有计划的完成情况
    const plans = plansInRange(state.empFilter).slice(0, 20);
    const rows = [];
    empsCache.forEach(e => {
      plans.forEach(pl => {
        const pe = (pl.emps || []).find(x => x.employeeId === e.employeeId);
        if (!pe || statusOf(pe) == null) return;
        const stat = empStat(pl, pe);
        rows.push(`<tr><td>${esc(e.empName)}</td><td>${esc(pl.planName)}</td><td>${pl.startDate || "-"}</td><td>${empStatusBadge(stat, pe)}</td></tr>`);
      });
    });
    body = rows.length
      ? `<table><tr><th>姓名</th><th>计划</th><th>开始日期</th><th>学习进度</th></tr>${rows.join("")}</table>`
      : `<div class="empty">该门店学员在「${state.empFilter}」下暂无学习记录</div>`;
  }
  document.getElementById("mBody").innerHTML = `
    <div class="filters">${cats.map(c => `<button class="${state.empFilter === c ? "active" : ""}" onclick="state.empFilter='${c}';renderStoreModal()">${c}</button>`).join("")}</div>
    ${body}`;
}
function closeModal() { document.getElementById("mask").classList.remove("show"); closeOrPcCloseThenRender(); }

/* ---------- 员工培训/晋升 · 学习地图 ---------- */
function setPRegion(v) { state.pRegion = v; state.pGroup = "全部"; state.pStore = "全部"; renderPromo(); }
function setPGroup(v) { state.pGroup = v; state.pStore = "全部"; renderPromo(); }
function setPStore(v) { state.pStore = v; renderPromo(); }
function renderPromo() {
  const el = document.getElementById("main");
  const maps = DATA.maps || [];
  if (state.promoSub === "培训计划") { state.cat = state.tab; renderCat(); return; }
  if (state.promoSub === "晋升报名") { renderPromoSignup(); return; }
  if (!maps.length) { el.innerHTML = `<div class="sec empty">暂无学习地图数据，请先运行 fetch_study.py 更新</div>`; return; }
  state.promoMapIdx = Math.min(state.promoMapIdx, maps.length - 1);
  const mp = maps[state.promoMapIdx];
  const all = (mp.emps || []).filter(e => !((e.storeName || "").includes("测试")));
  // 注册日期筛选（issueDate = 地图发放/注册时间）
  const all0 = state.promoSince ? all.filter(e => (e.issueDate || "").slice(0, 10) >= state.promoSince) : all;
  // 区域 / 组别 / 门店 级联导航筛选（作用于下方卡片与两张表）
  const uniqSort = a => [...new Set(a)].sort();
  // 区域口径同新加盟商培训板块：只认组织链路里的「XX区域」，总部部门（招商部/工程/营销组等）不作为区域
  const promoRegionOf = e => {
    const segs = orgParts(e).filter(s => s.endsWith("区域"));
    return segs.length ? segs[segs.length - 1] : null;
  };
  const fRegion = all0.filter(e => state.pRegion === "全部" || promoRegionOf(e) === state.pRegion);
  const fGroup = fRegion.filter(e => state.pGroup === "全部" || groupOf(e) === state.pGroup);
  const emps = fGroup.filter(e => state.pStore === "全部" || storeOf(e) === state.pStore);
  const navSel = (label, opts, cur, fn) => `<span style="font-size:13px;color:var(--t2)">${label}</span>
    <select onchange="${fn}(this.value)" style="padding:7px 10px;border:1px solid var(--line);border-radius:8px;font-size:13px;max-width:200px">
      ${opts.map(o => `<option value="${esc(o)}" ${cur === o ? "selected" : ""}>${esc(o)}</option>`).join("")}
    </select>`;
  const navBar = `<div class="planbar">
    ${navSel("区域", ["全部", ...uniqSort(all0.map(promoRegionOf).filter(Boolean))], state.pRegion, "setPRegion")}
    ${navSel("组别", ["全部", ...uniqSort(fRegion.map(groupOf))], state.pGroup, "setPGroup")}
    ${navSel("门店", ["全部", ...uniqSort(fGroup.map(storeOf))], state.pStore, "setPStore")}
    ${(state.pRegion !== "全部" || state.pGroup !== "全部" || state.pStore !== "全部") ? `<button class="btn" style="padding:6px 12px;font-size:12px;background:var(--navy)" onclick="setPRegion('全部');setPGroup('全部');setPStore('全部')">清空筛选</button>` : ""}
  </div>`;
  const num = e => parseFloat(e.completionSchedule) || 0;
  const doneN = emps.filter(e => num(e) >= 100).length;
  const avgP = emps.length ? emps.reduce((a, e) => a + num(e), 0) / emps.length : 0;
  // 岗位汇总
  const byPos = {};
  emps.forEach(e => {
    const k = e.positionName || "未定岗";
    (byPos[k] = byPos[k] || { n: 0, sum: 0, done: 0 });
    byPos[k].n++; byPos[k].sum += num(e); if (num(e) >= 100) byPos[k].done++;
  });
  const posRows = Object.entries(byPos).sort((a, b) => b[1].n - a[1].n).map(([k, v]) =>
    `<tr><td>${esc(k)}</td><td>${v.n}</td><td>${v.done}</td><td>${barHtml(v.sum / v.n)}</td></tr>`).join("")
    || `<tr><td colspan=4 class=empty>无符合筛选条件的人员</td></tr>`;
  // 员工明细
  const empRows = emps.slice().sort((a, b) => num(b) - num(a)).map(e => {
    const p = num(e);
    const st = p >= 100 ? ["已完成", "b-green"] : p > 0 ? ["进行中", "b-orange"] : ["未开始", "b-gray"];
    return `<tr><td>${esc(e.employeeName)}</td><td>${esc(e.positionName || "")}</td><td>${esc(e.storeName || "")}</td>
      <td style="color:var(--t2)">${esc(e.stageName || "")}</td>
      <td>${barHtml(p)}</td><td><span class="badge ${st[1]}">${st[0]}</span></td>
      <td style="color:var(--t2);font-size:12px">${(e.issueDate || "").slice(0, 10)}</td></tr>`;
  }).join("") || `<tr><td colspan=7 class=empty>无符合筛选条件的人员</td></tr>`;
  el.innerHTML = `
    <div class="planbar">
      <select onchange="state.promoMapIdx=+this.value;renderPromo()">${maps.map((m, i) => `<option value="${i}" ${i === state.promoMapIdx ? "selected" : ""}>${esc(m.mapName)}（${m.empCount}人）</option>`).join("")}</select>
      <span style="font-size:13px;color:var(--t2)">注册日期≥</span>
      <button class="btn" style="padding:6px 12px;font-size:12px;background:${state.promoSince === monthStart(0) ? "#186BEB" : "var(--navy)"}" onclick="state.promoSince=monthStart(0);renderPromo()">当月</button>
      <button class="btn" style="padding:6px 12px;font-size:12px;background:${state.promoSince === monthStart(-1) ? "#186BEB" : "var(--navy)"}" onclick="state.promoSince=monthStart(-1);renderPromo()">上月</button>
      <input type="date" value="${state.promoSince}" onchange="state.promoSince=this.value;renderPromo()" style="padding:7px 10px;border:1px solid var(--line);border-radius:8px;font-size:13px">
      ${state.promoSince ? `<button class="btn" style="padding:6px 12px;font-size:12px;background:var(--navy)" onclick="state.promoSince='';renderPromo()">看全部</button>` : ""}
    </div>
    ${navBar}
    <div class="cards">
      <div class="card"><div class="k">注册人数（${state.promoSince ? state.promoSince + " 起" : "全部"}）</div><div class="v">${emps.length}</div></div>
      <div class="card"><div class="k">已完成</div><div class="v">${doneN}</div></div>
      <div class="card"><div class="k">平均进度</div><div class="v">${avgP.toFixed(1)}<small>%</small></div></div>
      <div class="card"><div class="k">地图总人数</div><div class="v">${mp.empCount}</div></div>
    </div>
    <div class="sec"><h3>岗位应学汇总</h3>
      <div style="font-size:12px;color:var(--t2);margin-bottom:6px">按职位统计注册人员的应学完成情况（该职位对应此学习地图）</div>
      <table><tr><th>岗位</th><th>人数</th><th>已完成</th><th>平均进度</th></tr>${posRows}</table>
    </div>
    <div class="sec"><h3>学员学习进度</h3>
      <table><tr><th>姓名</th><th>岗位</th><th>门店</th><th>当前阶段</th><th>进度</th><th>状态</th><th>注册日期</th></tr>${empRows}</table>
    </div>`;
}

/* ---------- 评价管理（讲师评价 / 课程满意度调研） ---------- */
function evalTabsHtml() {
  return `<div class="subtabs" style="margin-bottom:16px">
    <button class="${state.evalSub === "新加盟商培训讲师评价" ? "active" : ""}" onclick="state.evalSub='新加盟商培训讲师评价';render()">新加盟商培训讲师评价</button>
    <button class="${state.evalSub === "课程满意度调研" ? "active" : ""}" onclick="state.evalSub='课程满意度调研';render()">课程满意度调研</button>
  </div>`;
}
function renderEval() {
  document.getElementById("main").innerHTML = evalTabsHtml() + `<div id="evalBody"></div>`;
  if (state.evalSub === "课程满意度调研") renderSurvey(); else renderLectureEval();
}

/* 生成链接 + 二维码（课程名称 + 链接 + 复制文本带字样） */
function qrHtml(text) {
  try {
    const qr = qrcode(0, "M");
    qr.addData(text);
    qr.make();
    return `<div style="background:#fff;border:1px solid var(--line);border-radius:12px;padding:12px;display:inline-block;text-align:center">
      ${qr.createSvgTag({ cellSize: 3, margin: 2 })}
      <div style="font-size:12px;color:var(--t1);font-weight:600;margin-top:6px;max-width:180px;word-break:break-all">${esc(qrLabel)}</div>
    </div>`;
  } catch (e) { return `<span class="badge b-red">二维码生成失败：${esc(e)}</span>`; }
}
let qrLabel = "";
function baseOrigin() {
  // 本地预览用 localhost，线上用当前站点根
  return location.origin + location.pathname.replace(/[^/]*$/, "");
}
function buildFormLink(params) {
  return baseOrigin() + "eval_form.html?" + params;
}
function genLink(kind) { // kind: "lecture"（老师评价门店，需选门店） | "survey"（门店填，无需选门店）
  const c = document.getElementById("genCourse").value;
  const out = document.getElementById("genOut");
  if (!c) { out.textContent = "请先选择课程"; return; }
  const isSurvey = kind === "survey";
  let s = "";
  if (!isSurvey) {
    s = document.getElementById("genStore").value.trim();
    if (!s) { out.textContent = "请先选择门店"; return; }
  }
  const label = isSurvey ? (c + " · 满意度调查") : (c + " · 讲师评价");
  const link = buildFormLink((isSurvey ? "type=sat&" : "type=lecture&") + (s ? "store=" + encodeURIComponent(s) + "&" : "") + "course=" + encodeURIComponent(c));
  const copyText = `【${label}】\n${s ? "评价门店：" + s + "\n" : ""}填写链接：${link}\n（手机打开即可填写，提交）`;
  qrLabel = label;
  lastLink = link;
  out.innerHTML = `
    <div style="display:flex;gap:20px;flex-wrap:wrap;align-items:flex-start;margin-top:6px">
      <div style="flex:1;min-width:260px">
        <div style="font-size:13px;margin-bottom:6px"><b>${esc(label)}</b></div>
        <div style="font-size:12px;color:var(--t2);word-break:break-all;margin-bottom:8px">门店链接：<a href="${link}" target="_blank" style="color:#186BEB">${link}</a></div>
        <button class="btn" style="padding:6px 14px;font-size:13px" onclick="copyText()">复制链接及名称</button>
      </div>
      ${qrHtml(link)}
    </div>`;
  lastCopyText = copyText;
}
let lastLink = "", lastCopyText = "";
function copyText() {
  navigator.clipboard.writeText(lastCopyText).then(() => {
    const btn = event && event.target;
    if (btn) { const t = btn.textContent; btn.textContent = "已复制"; setTimeout(() => btn.textContent = t, 1500); }
  });
}
function storesOfPlanName(planName) {
  const p = (DATA.plans || []).find(x => x.planName === planName);
  if (!p) return [];
  let stores = [...new Set((p.storeStats || []).map(s => s.storeName).filter(Boolean))];
  if (!stores.length) stores = [...new Set((p.emps || []).map(e => (e.storeNames || "").trim()).filter(Boolean))]; // 直播课无门店统计时从学员列表兜底
  return stores.sort((a, b) => a.localeCompare(b, "zh"));
}
function syncStores() { // 讲师评价链接：门店下拉自动关联该课程参训门店
  const sel = document.getElementById("genStore");
  if (!sel) return;
  const stores = storesOfPlanName(document.getElementById("genCourse").value);
  sel.innerHTML = stores.map(s => `<option value="${esc(s)}">${esc(s)}</option>`).join("") || `<option value="">（该课程暂无门店数据）</option>`;
}
function linkGenHtml(kind, plans) {
  const opts = plans.map((p, i) => `<option value="${esc(p.planName)}">${esc(p.planName)}（${p.startDate || "?"}）</option>`).join("");
  const storeSel = kind === "survey" ? "" :
    `<select id="genStore" onchange="" style="flex:1;min-width:160px;padding:9px 12px;border:1.5px solid var(--line);border-radius:8px;font-size:13px;background:#fff"></select>`;
  return `<div class="sec">
    <h3>${kind === "survey" ? "满意度调查链接生成（课程嫁接）" : "讲师评价链接生成（课程嫁接）"}</h3>
    <div style="font-size:12px;color:var(--t2);margin-bottom:8px">${kind === "survey" ? "课程取自「线上线下培训」板块计划，门店由填写人打开链接后自行填写" : "课程取自「新加盟商培训」板块计划，门店自动关联参训门店；链接发给<strong>授课老师</strong>，由老师评价对应门店，理论/技术/实操由老师勾选后填写"}；链接与二维码均带课程名称+${kind === "survey" ? "满意度调查" : "讲师评价"}字样</div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px">
      <select id="genCourse" ${kind === "survey" ? "" : `onchange="syncStores()"`} style="flex:2;min-width:240px;padding:9px 12px;border:1.5px solid var(--line);border-radius:8px;font-size:13px;background:#fff">${opts}</select>
      ${storeSel}
      <button class="btn" onclick="genLink('${kind}')">生成链接+二维码</button>
    </div>
    <div id="genOut" style="font-size:13px;color:var(--t2);word-break:break-all"></div>
  </div>`;
}

/* 目录一：新加盟商培训讲师评价 */
function renderLectureEval() {
  const allEvals = DATA.evaluations || [];
  const evals = allEvals.filter(v => dateInrange(new Date(v.time).toISOString().slice(0, 10)));
  const byStore = {};
  evals.forEach(v => { (byStore[v.store] = byStore[v.store] || []).push(v); });
  const stores = Object.keys(byStore);
  const modBadge = (label, txt) => txt ? `<div class="mod-line"><span class="badge b-blue">${label}</span><span class="mod-txt">${esc(txt)}</span></div>` : "";
  const rows = stores.map(s => {
    const list = byStore[s];
    return `<tr><td style="vertical-align:top"><b>${esc(s)}</b></td><td>${list.map(v => `
      <div class="eval-card">
        <div style="font-size:12px;color:var(--t2);margin-bottom:6px">${new Date(v.time).toLocaleString("zh-CN").replace(/:\d{2}$/, "")} · 授课老师：${esc(v.by) || "-"}${v.course ? ` · 课程：${esc(v.course)}` : ""}</div>
        ${modBadge("理论", v.th)}${modBadge("技术", v.tech)}${modBadge("实操", v.prac) || (!v.th && !v.tech && !v.prac ? '<i style="color:var(--t2);font-size:12px">（无文字评价）</i>' : "")}
      </div>`).join("")}</td></tr>`;
  }).join("") || `<tr><td class="empty" colspan="2">暂无授课老师提交评价</td></tr>`;
  const lecturePlans = plansOf("新加盟商培训");
  document.getElementById("evalBody").innerHTML = `
    <div class="sec">
      <h3>讲师评价（新加盟商培训 · 授课老师评门店）</h3>
      <div class="cards">
        <div class="card"><div class="k">已收评价门店</div><div class="v">${stores.length}</div></div>
        <div class="card"><div class="k">评价总数</div><div class="v">${evals.length}</div></div>
        <div class="card"><div class="k">理论评语</div><div class="v">${evals.filter(v => v.th).length}</div></div>
        <div class="card"><div class="k">技术评语</div><div class="v">${evals.filter(v => v.tech).length}</div></div>
        <div class="card"><div class="k">实操评语</div><div class="v">${evals.filter(v => v.prac).length}</div></div>
      </div>
      <div class="note" style="font-size:12px;color:var(--t2)">评价由授课老师通过 H5 链接提交（按门店自动整合），跑一次 fetch_study.py 后在此更新；右上角区间筛选同时生效。</div>
    </div>
    ${linkGenHtml("lecture", lecturePlans)}
    <div class="sec">
      <h3>各门店评价内容</h3>
      <table><tr><th style="width:180px">门店</th><th>评价内容</th></tr>${rows}</table>
    </div>`;
  syncStores();
}

/* 目录二：课程满意度调研（慧运营问卷 + 自建课题调研 + H5满意度提交） */
const SCORE_NUM = { "非常满意（5分）": 5, "满意（4分）": 4, "良好（3分）": 3, "一般（2分）": 2, "不满意（1分）": 1, "很满意": 5, "满意": 4, "一般": 3, "不满意": 2 };
function lessonNum(s) { // 提取"第X节/讲"的序号（支持中文数字），用于问卷计划与H5提交课程匹配
  const CN = { "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9, "十": 10 };
  const m = (s || "").match(/第([一二三四五六七八九十\d]+)[节讲]/);
  if (!m) return null;
  const t = m[1];
  if (/^\d+$/.test(t)) return String(+t);
  if (t === "十") return "10";
  const a = CN[t[0]], b = CN[t[t.length - 1]];
  return String(t.includes("十") ? (a || 1) * 10 + (b || 0) : a);
}
function surveySubs(planName) { // 与该问卷同场次课程的 H5 满意度提交
  const n = lessonNum(planName);
  return (DATA.courseSurveys || []).filter(v => n && lessonNum(v.course) === n);
}
function avgScore(subs) { // 满意度平均分（5分制，按"是否满意"选项）
  const s = subs.filter(v => SCORE_NUM[v.score]);
  if (!s.length) return null;
  return s.reduce((a, v) => a + SCORE_NUM[v.score], 0) / s.length;
}
function surveyAvgScore(planName) { return avgScore(surveySubs(planName)); }
/* 自建课题调研（存 localStorage，仅看板端管理） */
function customSurveysOf() { try { return JSON.parse(localStorage.getItem("customSurveys") || "[]"); } catch (e) { return []; } }
function saveCustomSurveys(list) { localStorage.setItem("customSurveys", JSON.stringify(list)); }
function addCustomSurvey() {
  const name = (document.getElementById("csName").value || "").trim();
  const date = document.getElementById("csDate").value || new Date().toISOString().slice(0, 10);
  if (!name) { document.getElementById("csTip").textContent = "请先填写调研名称"; return; }
  const list = customSurveysOf();
  if (list.some(c => c.name === name)) { document.getElementById("csTip").textContent = "该调研已存在"; return; }
  list.push({ name, date });
  saveCustomSurveys(list);
  document.getElementById("csTip").textContent = "";
  render();
}
function delCustomSurvey(i) {
  const list = customSurveysOf();
  if (!confirm("删除自建调研「" + list[i].name + "」？（不影响已提交的问卷数据）")) return;
  list.splice(i, 1);
  saveCustomSurveys(list);
  render();
}
function subsForTopic(name) { // 自建调研的提交：先按课程名精确匹配，再按场次序号兜底
  const exact = (DATA.courseSurveys || []).filter(v => v.course === name);
  if (exact.length) return exact;
  const n = lessonNum(name);
  return (DATA.courseSurveys || []).filter(v => n && lessonNum(v.course) === n);
}
function adviceTable(subs) { // 建议明细：姓名/门店/区域/课程节奏/课程内容/讲解清晰度/是否满意/建议/课程建议
  const rows = subs.map(v => `<tr>
    <td>${esc(v.by) || "-"}</td><td>${esc(v.store)}</td><td>${esc(v.region) || "-"}</td>
    <td>${esc(v.rhythm) || "-"}</td><td>${esc(v.content) || "-"}</td><td>${esc(v.clarity) || "-"}</td>
    <td><span class="badge ${(v.score || "").startsWith("非常满意") || v.score === "很满意" ? "b-green" : (v.score || "").startsWith("不满意") ? "b-red" : "b-blue"}">${esc(v.score) || "-"}</span></td>
    <td style="white-space:normal">${esc(v.comment) || "-"}</td>
    <td style="white-space:normal">${esc(v.next) || "-"}</td></tr>`).join("");
  return `<table><tr><th>姓名</th><th>门店</th><th>区域</th><th>课程节奏</th><th>课程内容</th><th>讲解清晰度</th><th>是否满意</th><th>建议</th><th>课程建议</th></tr>${rows}</table>`;
}
function renderSurvey() {
  const surveys = surveysInRange();
  const survRows = surveys.map((p, i) => {
    const emps = (p.emps || []).filter(e => statusOf(e) != null);
    const done = emps.filter(e => (empStat(p, e) || {}).status === 2 || e.trainingStatus === 2).length;
    const avg = surveyAvgScore(p.planName);
    const subs = surveySubs(p.planName);
    return `<tr class="clickable" onclick="openSurvey(${i})">
      <td>${esc(p.planName)}</td><td>${p.startDate || "-"}</td><td>${done}</td>
      <td>${avg != null ? `<span class="badge b-green">${avg.toFixed(1)} 分</span><span style="color:var(--t2);font-size:12px">（${subs.length}份）</span>` : `<span style="color:var(--t2)">—</span>`}</td>
      <td onclick="event.stopPropagation()">${subs.length ? `<button class="btn" style="padding:5px 12px;font-size:12px" onclick="openAdvice(${i})">查看建议${subs.filter(v => (v.comment || "").trim() || (v.next || "").trim()).length ? `（${subs.filter(v => (v.comment || "").trim() || (v.next || "").trim()).length}）` : ""}</button>` : `<span style="color:var(--t2);font-size:12px">暂无</span>`}</td></tr>`;
  }).join("");
  const customs = customSurveysOf().filter(c => dateInrange(c.date));
  const customRows = customs.map((c, i) => {
    const subs = subsForTopic(c.name).filter(v => dateInrange(new Date(v.time).toISOString().slice(0, 10)));
    const avg = avgScore(subs);
    return `<tr>
      <td><b>${esc(c.name)}</b><span class="badge b-blue" style="margin-left:6px">自建</span></td><td>${c.date || "-"}</td><td>${subs.length}</td>
      <td>${avg != null ? `<span class="badge b-green">${avg.toFixed(1)} 分</span><span style="color:var(--t2);font-size:12px">（${subs.length}份）</span>` : `<span style="color:var(--t2)">—</span>`}</td>
      <td>${subs.length ? `<button class="btn" style="padding:5px 12px;font-size:12px" onclick="openAdviceC(${i})">查看建议${subs.filter(v => (v.comment || "").trim() || (v.next || "").trim()).length ? `（${subs.filter(v => (v.comment || "").trim() || (v.next || "").trim()).length}）` : ""}</button>` : `<span style="color:var(--t2);font-size:12px">暂无</span>`}
        <button class="btn" style="padding:5px 10px;font-size:12px;background:var(--line)" onclick="delCustomSurvey(${i})">删</button></td></tr>`;
  }).join("");

  const onlinePlans = plansOf("线上线下培训");
  document.getElementById("evalBody").innerHTML = `
    <div class="sec">
      <h3>课程满意度 · 调研列表</h3>
      <div style="font-size:12px;color:var(--t2);margin-bottom:6px">含慧运营调查问卷（已从培训统计中移入本板块，点击行查看答题明细）与自建课题调研；评分取「是否满意」平均分（非常满意5分～不满意1分），括号内为收到份数</div>
      <table><tr><th>问卷名称</th><th>日期</th><th>已提交</th><th>评分</th><th>查看建议</th></tr>${survRows}${customRows}</table>
    </div>
    <div class="sec">
      <h3>新增课题调研（自建）</h3>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:4px">
        <input id="csName" placeholder="调研名称（建议含课程/期数，如：第X节直播课满意度调研）" style="flex:2;min-width:240px;padding:9px 12px;border:1.5px solid var(--line);border-radius:8px;font-size:13px;background:#fff" />
        <input id="csDate" type="date" style="padding:9px 12px;border:1.5px solid var(--line);border-radius:8px;font-size:13px;background:#fff" />
        <button class="btn" onclick="addCustomSurvey()">添加调研</button>
      </div>
      <div id="csTip" style="font-size:12px;color:#D9363E"></div>
      <div style="font-size:12px;color:var(--t2)">添加后自动汇总该名称课程（或同场次序号课程）的 H5 满意度提交，生成链接可到下方「满意度调查链接生成」处生成后发给伙伴填写</div>
    </div>
    ${linkGenHtml("survey", onlinePlans)}`;
  syncStores();
}
function surveysInRange() { return surveysOf().filter(p => dateInrange(p.startDate)); }
let surveyFilter = "全部";
function openSurvey(idx, keepFilter) {
  const p = surveysInRange()[idx];
  if (!keepFilter) surveyFilter = "全部";
  document.getElementById("mTitle").textContent = p.planName + " · 答题明细";
  let emps = (p.emps || []).filter(e => statusOf(e) != null).map(e => {
    const stat = empStat(p, e);
    const ok = (stat && stat.status === 2) || e.trainingStatus === 2;
    return { e, stat, ok };
  });
  if (surveyFilter !== "全部") emps = emps.filter(x => surveyFilter === "已完成" ? x.ok : !x.ok);
  const doneAll = (p.emps || []).filter(e => statusOf(e) != null && ((empStat(p, e) || {}).status === 2 || e.trainingStatus === 2)).length;
  const rows = emps.map(({ e, stat, ok }) => `<tr><td>${esc(e.empName)}</td><td>${esc(storeOf(e))}</td>
      <td><span class="badge ${ok ? "b-green" : "b-orange"}">${ok ? "已完成" : "未完成"}</span>${stat ? `<span style="color:var(--t2);font-size:12px"> ${stat.done}/${stat.total}</span>` : ""}</td></tr>`).join("");
  document.getElementById("mBody").innerHTML = `
    <div style="display:flex;gap:6px;margin-bottom:10px">
      ${["全部", "已完成", "未完成"].map(f => `<button class="btn" style="padding:5px 14px;font-size:12px;${surveyFilter === f ? "" : "background:var(--line);color:var(--t1)"}" onclick="surveyFilter='${f}';openSurvey(${idx},true)">${f}</button>`).join("")}
      <span style="margin-left:auto;font-size:12px;color:var(--t2);align-self:center">共 ${(p.emps || []).filter(e => statusOf(e) != null).length} 人 · 已完成 ${doneAll} 人</span>
      <button class="btn" style="padding:5px 14px;font-size:12px;align-self:center" onclick="sharePng('modal')">🖼 图片</button>
    </div>
    ${rows ? `<table><tr><th>姓名</th><th>门店</th><th>答题状态</th></tr>${rows}</table>` : `<div class="empty">该筛选条件下无人员</div>`}`;
  document.getElementById("mask").classList.add("show");
}
function openAdvice(idx) {
  const p = surveysInRange()[idx];
  const subs = surveySubs(p.planName);
  document.getElementById("mTitle").textContent = p.planName + " · 建议明细（" + subs.length + "份）";
  document.getElementById("mBody").innerHTML = `<div style="display:flex;justify-content:flex-end;margin-bottom:8px"><button class="btn" style="padding:5px 14px;font-size:12px" onclick="sharePng('modal')">🖼 图片</button></div>` + (subs.length ? adviceTable(subs) : `<div class="empty">该问卷对应课程暂无提交</div>`);
  document.getElementById("mask").classList.add("show");
}
function openAdviceC(idx) {
  const c = customSurveysOf().filter(x => dateInrange(x.date))[idx];
  if (!c) return;
  const subs = subsForTopic(c.name).filter(v => dateInrange(new Date(v.time).toISOString().slice(0, 10)));
  document.getElementById("mTitle").textContent = c.name + " · 建议明细（" + subs.length + "份）";
  document.getElementById("mBody").innerHTML = `<div style="display:flex;justify-content:flex-end;margin-bottom:8px"><button class="btn" style="padding:5px 14px;font-size:12px" onclick="sharePng('modal')">🖼 图片</button></div>` + (subs.length ? adviceTable(subs) : `<div class="empty">该调研暂无提交</div>`);
  document.getElementById("mask").classList.add("show");
}

/* ---------- 离职管理档案（离职员工不参与任何统计） ---------- */
function resignedLearnMap() { // employeeId -> [{name, done, total, pct, kind}]
  const m = {};
  const add = (id, name, done, total, kind) => {
    if (done == null || total == null || !total) return;
    (m[id] = m[id] || []).push({ name, done, total, pct: Math.round(done / total * 1000) / 10, kind });
  };
  (DATA.plans || []).forEach(p => (p.emps || []).forEach(e => {
    const d = (p.empDetails || {})[String(e.employeeId)];
    add(e.employeeId, p.planName, d && d.done, d && d.total, "计划");
  }));
  (DATA.maps || []).forEach(mp => (mp.emps || []).forEach(e =>
    add(e.employeeId, mp.mapName, Number(e.completionSchedule), 100, "地图")));
  return m;
}
function renderResign() {
  const roster = DATA.resigned || [];
  // 兼容旧数据：花名册缺失时回退从计划/地图学员行提取离职员工
  if (!roster.length) {
    const seen = {};
    (DATA.plans || []).forEach(p => (p.emps || []).forEach(e => { if (e.empStatus && e.empStatus !== "zc") seen[e.employeeId] = { employeeName: e.empName, employeeCode: e.empCode, positionName: e.positionName, store: storeOf(e), region: regionOf(e), departureDate: "" }; }));
    (DATA.maps || []).forEach(mp => (mp.emps || []).forEach(e => { if (e.empStatus && e.empStatus !== "zc" && !seen[e.employeeId]) seen[e.employeeId] = { employeeName: e.employeeName, employeeCode: e.employeeCode, positionName: e.positionName, store: e.storeName, region: e.organizeName, departureDate: "" }; }));
    roster.push(...Object.entries(seen).map(([id, v]) => ({ employeeId: id, ...v })));
  }
  const learn = resignedLearnMap();
  // 学习项下拉（全部 / 各计划 / 各地图）
  const items = [];
  (DATA.plans || []).forEach(p => { if ((p.emps || []).length) items.push(p.planName); });
  (DATA.maps || []).forEach(mp => items.push("【地图】" + mp.mapName));
  const sel = state.resignItem || "全部";
  const q = (state.resignQ || "").trim().toLowerCase();
  const matched = roster.filter(r => !q || [r.store, r.employeeName, r.positionName, r.region, r.departureDate].some(v => String(v || "").toLowerCase().includes(q)));
  const rows = matched.map(r => {
    const ls = learn[r.employeeId] || [];
    const shown = sel === "全部" ? ls : ls.filter(l => sel === "【地图】" + l.name || l.name === sel);
    const learnHtml = shown.length
      ? shown.map(l => `<div style="display:flex;align-items:center;gap:6px;margin:2px 0">
          <span style="font-size:12px;color:var(--t2);white-space:nowrap;max-width:180px;overflow:hidden;text-overflow:ellipsis" title="${esc(l.name)}">${esc(l.name)}</span>
          ${barHtml(l.pct)}<span style="font-size:12px;color:var(--t2)">${l.done}/${l.total}</span></div>`).join("")
      : `<span style="color:var(--t2);font-size:12px">—</span>`;
    return `<tr>
      <td>${esc(r.store) || "-"}</td><td><b>${esc(r.employeeName)}</b></td><td>${esc(r.positionName) || "-"}</td>
      <td style="color:var(--t2);font-size:12px">${esc(r.region) || "-"}</td>
      <td style="white-space:normal;min-width:240px">${learnHtml}</td>
      <td>${r.departureDate || "-"}</td></tr>`;
  }).join("") || `<tr><td colspan="6" class="empty">${q ? `无匹配「${esc(state.resignQ.trim())}」的离职员工` : "当前数据中无离职员工"}</td></tr>`;
  document.getElementById("main").innerHTML = `
    <div class="sec">
      <h3>离职管理档案</h3>
      <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:8px">
        <span style="font-size:13px;color:var(--t2)">学习项筛选</span>
        <select onchange="state.resignItem=this.value;renderResign()" style="padding:8px 12px;border:1.5px solid var(--line);border-radius:8px;font-size:13px;background:#fff;max-width:420px">
          <option value="全部"${sel === "全部" ? " selected" : ""}>全部学习项</option>
          ${items.map(n => `<option value="${esc(n)}"${sel === n ? " selected" : ""}>${esc(n)}</option>`).join("")}
        </select>
        <span style="font-size:13px;color:var(--t2)">搜索</span>
        <input value="${esc(state.resignQ || "")}" placeholder="门店 / 姓名 / 职位 / 区域 / 离职日期"
          oninput="state.resignQ=this.value;clearTimeout(window.__rsT);window.__rsT=setTimeout(renderResign,250)"
          style="padding:8px 12px;border:1.5px solid var(--line);border-radius:8px;font-size:13px;background:#fff;width:230px">
        <span style="font-size:12px;color:var(--t2)">离职员工（${q ? `${matched.length}/${roster.length} 人` : `${roster.length} 人`}）单独归档，不参与看板任何统计口径</span>
      </div>
      <table><tr><th>门店</th><th>姓名</th><th>职位</th><th>所属区域</th><th>各项学习汇总</th><th>离职日期</th></tr>${rows}</table>
    </div>`;
}

/* ---------- 公开课 ---------- */
function renderOpen() {
  document.getElementById("main").innerHTML = `<div class="sec"><h3>公开课学习（自由学习课程集合）</h3><div class="empty">公开课为首页导航自由学习，不强制统计；后续可接入课程库与学时排行（staffCourseHoursRanking）</div></div>`;
}

/* ---------- 直营学习明细（培训组-直营组 8 店，2026-09-19） ----------
   口径：学习率 = 课程已完成项目 ÷ 课程应完成项目（免修任务剔除，与计划板块一致）
   任务形态：视频(2,8) / 文件(1,7,10) / 考试(4) / 实操上传(5)；面授签到(3)、问卷(6)、练习(11) 单独标注
   数据：计划任务 = plans[].empDetails（已有全量）；学习地图 = data.directMaps.emps（新增抓取） */
const D_FORM = { 1: "文件", 2: "视频", 7: "文件", 8: "视频", 10: "文件", 4: "考试", 5: "实操" };
const D_FORMS = ["视频", "文件", "考试", "实操"];
const D_TYPE_NAME = { 3: "面授/签到", 6: "问卷", 11: "练习" };
// 地图任务枚举与计划不同（2026-09-19 实测：status 0=未开始/2=进行中/3=已完成）：
// 2=岗位学习课程（视频）3=考核 9=练习题库 —— 3 与计划的面授枚举冲突，必须独立映射
const D_MAP_FORM = { 2: "视频", 3: "考试" };
const D_MAP_TYPE_NAME = { 9: "练习题库" };
function dFormOf(type) { return D_FORM[type] || null; }
function dMapFormOf(type) { return D_MAP_FORM[type] || null; }
function dTypeName(type) { return D_FORM[type] || D_TYPE_NAME[type] || "其他"; }
function dMapTypeName(type) { return D_MAP_FORM[type] || D_MAP_TYPE_NAME[type] || "其他"; }
// 单任务四形态格子：属于该形态 → ✓(绿)/✗(红)，否则 —
function dFormCell(form, type, done) {
  if (dFormOf(type) !== form) return `<span style="color:#c4cad6">—</span>`;
  return done ? `<span style="color:#1aad19;font-weight:700">✓</span>` : `<span style="color:#e64340;font-weight:700">✗</span>`;
}
function dMapFormCell(form, type, done) {
  if (dMapFormOf(type) !== form) return `<span style="color:#c4cad6">—</span>`;
  return done ? `<span style="color:#1aad19;font-weight:700">✓</span>` : `<span style="color:#e64340;font-weight:700">✗</span>`;
}
// 直营板块进度着色（9/19 用户拍板：各板块学习进度 <90% 红、≥90% 绿）——只作用于直营板块，不动全局 barHtml
function dBar(v) {
  if (v == null) return "—";
  const col = v >= 90 ? "#1aad19" : "#e64340";
  return `<span class="bar"><i class="${v >= 80 ? "g" : v >= 40 ? "o" : "r"}" style="width:${Math.min(v, 100)}%"></i></span><span style="color:${col};font-weight:600">${v.toFixed(1)}%</span>`;
}
function dRateCol(v) { return v == null ? "inherit" : v >= 90 ? "#1aad19" : "#e64340"; }
// 直营板块时段筛选（9/19 用户拍板：全部/本月数据/上月数据）——语义同看板全局区间：计划按 startDate、地图按 issueDate 归属月份
function dMonthOff() { return (state.dRange || "全部").startsWith("本月") ? 0 : (state.dRange || "全部").startsWith("上月") ? -1 : null; }
function dInRange(dateStr) {
  const off = dMonthOff();
  if (off == null) return true;
  if (!dateStr) return false;
  const d = String(dateStr).slice(0, 10);
  const [from, to] = monthRange(off);
  return d >= from && d <= to;
}
// 按 state.dRange 计算单员统计（P.plans/P.maps 为原始全量数组，此处过滤后现算；「其他」分类不统计口径同看板）
// 用户拍板（9/19）：时段筛选只作用于学习任务（计划按 startDate 归属月份）；学习地图不受筛选，始终统计全部
function dCalc(P) {
  const pls = P.plans.filter(x => effCat(x.plan) !== "其他" && dInRange(x.plan.startDate));
  const pDone = pls.reduce((a, x) => a + (x.det ? x.det.done : 0), 0), pTotal = pls.reduce((a, x) => a + (x.det ? x.det.total : 0), 0);
  const maps = P.maps;
  const mAvg = maps.length ? maps.reduce((a, m) => a + (parseFloat(m.progress) || 0), 0) / maps.length : null;
  let mDone = 0, mTotal = 0;
  maps.forEach(m => (m.stages || []).forEach(sg => (sg.tasks || []).forEach(tk => { mTotal++; if (String(tk.status) === "3") mDone++; })));
  const pRate = pTotal ? pDone / pTotal * 100 : null;
  const sRate = (pTotal + mTotal) ? (pDone + mDone) / (pTotal + mTotal) * 100 : null;
  return { pls, pDone, pTotal, pRate, maps, mAvg, mDone, mTotal, sRate };
}
function dSetRange(v) { state.dRange = v; renderDirect(); }
// 门店/直营组任务完成率口径（9/19 用户拍板）：
// 完成率 = 有派发伙伴的已完成项目总和 ÷ 应完成项目总和（分母只算被派发的人，未派发伙伴不计入）
// 有无派发判定 = 计划 empDetails 里是否有该伙伴明细；无人被派发 → 「无派发任务」
// 同时返回覆盖人数（covered/total 人），展示覆盖面避免「1 人完成 = 100%」误导
function dTaskStats(eids) {
  const set = new Set(eids.map(String));
  const coveredSet = new Set();
  let done = 0, den = 0, hasTask = false;
  (DATA.plans || []).forEach(p => {
    if (PLAN_EXCLUDE.some(k => (p.planName || "").includes(k))) return;
    if (isSurvey(p)) return;
    if (effCat(p) !== "线上线下培训") return; // 9/19 v92 铁律：任务完成率只统计「线上线下培训」板块课程
    if (!dInRange(p.startDate)) return;
    const ed = p.empDetails || {};
    const hit = [];
    set.forEach(eid => {
      const det = ed[eid] || ed[String(eid)];
      if (det) { hit.push(det); coveredSet.add(eid); }
    });
    if (!hit.length) return;
    hasTask = true;
    done += hit.reduce((a, t) => a + (t.done || 0), 0);
    den += hit.reduce((a, t) => a + (t.total || 0), 0);
  });
  return { done, den, covered: coveredSet.size, total: set.size, hasTask, rate: den ? done / den * 100 : null };
}
// 无派发任务标签（伙伴行/卡片通用）
const dNoAssign = () => `<span class="badge b-gray">无派发任务</span>`;
// 直营员工索引（构建一次）：{emps:[eid], byStore:{店:[eid]}, prof:{eid:{...}}, plans:{eid:[{plan,det}]}, mapsAv:{eid:{avg,n,done}}}
function directIndex() {
  if (window.__directIdx) return window.__directIdx;
  const dm = (DATA.directMaps || {}).emps || {};
  // 离职判定：从计划学员列表取 empStatus（地图接口不含该字段）
  const empStatusMap = {};
  (DATA.plans || []).forEach(p => (p.emps || []).forEach(e => { empStatusMap[String(e.employeeId)] = e.empStatus; }));
  const prof = {}, byStore = {};
  Object.keys(dm).forEach(eid => {
    const rec = dm[eid] || {};
    const maps = rec.maps || [];
    const progOf = m => { const n = parseFloat(m.progress); return isNaN(n) ? 0 : n; };
    const mAvg = maps.length ? maps.reduce((a, m) => a + progOf(m), 0) / maps.length : null;
    // 跨计划任务聚合（9/19 v92 用户拍板铁律）：直营学习任务只统计「线上线下培训」板块课程——
    // 员工培训/晋升、其他等其余板块一律不计入统计、不列入清单（端口=线上线下培训页签）；
    // 剔除问卷/调查类（归评价管理）；无明细的线上线下培训课程也列出（占位卡，如质效第四讲）
    const pls = [];
    (DATA.plans || []).forEach(p => {
      if (PLAN_EXCLUDE.some(k => (p.planName || "").includes(k))) return;
      if (isSurvey(p)) return; // 问卷/调查类归「评价管理」，直营不展示、不统计
      if (effCat(p) !== "线上线下培训") return; // 只认线上线下培训板块（effCat 手动归口覆盖生效）
      const det = (p.empDetails && p.empDetails[String(eid)]) || null; // null → 占位卡（与页签课程清单一致）
      pls.push({ plan: p, det });
    });
    pls.sort((a, b) => (b.plan.startDate || "").localeCompare(a.plan.startDate || ""));
    const pDone = pls.reduce((a, x) => a + (x.det ? x.det.done : 0), 0), pTotal = pls.reduce((a, x) => a + (x.det ? x.det.total : 0), 0);
    // 地图任务级统计（汇总进度口径：地图已完成任务/地图任务总数）
    let mDone = 0, mTotal = 0;
    maps.forEach(m => (m.stages || []).forEach(sg => (sg.tasks || []).forEach(tk => { mTotal++; if (String(tk.status) === "3") mDone++; })));
    const sRate = (pTotal + mTotal) ? (pDone + mDone) / (pTotal + mTotal) * 100 : null;
    const st = rec.store || "无门店";
    prof[eid] = {
      name: rec.name || ("#" + eid), store: st, position: rec.position || "", role: rec.role || "",
      empStatus: empStatusMap[eid] || "zc",
      plans: pls, pDone, pTotal, pRate: pTotal ? pDone / pTotal * 100 : null,
      maps, mAvg, mDone, mTotal, sRate,
    };
    // 多店挂名人员不占门店卡（2026-10-08 用户拍板）：督导等 store 为「店A、店B」拼接串的人
    // 不按整串单独成「店」，仍计入直营伙伴总数与汇总卡（人数/任务/地图/汇总均不变）
    if (!st.includes("、")) (byStore[st] = byStore[st] || []).push(eid);
  });
  const emps = Object.keys(prof);
  // 门店排序：人数多的在前
  const stores = Object.keys(byStore).sort((a, b) => byStore[b].length - byStore[a].length);
  window.__directIdx = { emps, byStore, stores, prof };
  return window.__directIdx;
}
function renderDirect() {
  const el = document.getElementById("main");
  const idx = directIndex();
  if (!idx.emps.length) {
    el.innerHTML = `<div class="sec"><h3>直营学习明细</h3><div class="empty">暂无直营组地图明细数据，请更新后查看（fetch_study.py 新增 directMaps 抓取）</div></div>`;
    return;
  }
  // 汇总（按时段筛选：全部/本月数据/上月数据）
  // 任务完成率=新口径（dTaskStats：分母含未派发伙伴）；地图/汇总部分沿用逐员累计
  const TS = dTaskStats(idx.emps);
  const tD = TS.done, tT = TS.den;
  let mSum = 0, mN = 0, mDoneAll = 0, mTotAll = 0;
  idx.emps.forEach(eid => {
    const S = dCalc(idx.prof[eid]);
    mDoneAll += S.mDone; mTotAll += S.mTotal;
    if (S.mAvg != null) { mSum += S.mAvg * S.maps.length; mN += S.maps.length; }
  });
  const rate = TS.rate, mAvg = mN ? mSum / mN : 0, sD = tD + mDoneAll, sT = tT + mTotAll, sRateAll = sT ? sD / sT * 100 : 0;
  // 门店排序（9/19 用户拍板）：按汇总完成率（任务+地图）降序，随当前时段筛选联动；同率时人数多的在前
  const storeRows = idx.stores.map(st => {
    const eids = idx.byStore[st];
    let ms = 0, mn = 0, mdd = 0, mtt = 0;
    eids.forEach(eid => {
      const S = dCalc(idx.prof[eid]);
      mdd += S.mDone; mtt += S.mTotal;
      if (S.mAvg != null) { ms += S.mAvg * S.maps.length; mn += S.maps.length; }
    });
    const TSn = dTaskStats(eids);
    const r = TSn.rate, ma = mn ? ms / mn : 0;
    const sd2 = TSn.done + mdd, st3 = TSn.den + mtt, sr = st3 ? sd2 / st3 * 100 : 0;
    return { st, eids, TSn, r, ma, sr };
  }).sort((a, b) => (b.sr - a.sr) || (b.eids.length - a.eids.length));
  const storeCards = storeRows.map(x => `<div class="card" style="cursor:pointer" onclick="openDirectStore('${esc(x.st).replace(/'/g, "\\'")}')">
      <div class="k">${esc(x.st)}</div>
      <div class="v">${x.eids.length}<small> 人</small></div>
      <div style="font-size:12px;color:var(--t2);margin-top:6px">任务完成率 ${x.TSn.hasTask ? `${dBar(x.r)} <span style="color:var(--t2)">覆盖 ${x.TSn.covered}/${x.eids.length}人</span>` : dNoAssign()}</div>
      <div style="font-size:12px;color:var(--t2)">地图进度 ${dBar(x.ma)}</div>
      <div style="font-size:12px;color:var(--t2)">汇总进度 ${dBar(x.sr)}</div>
    </div>`).join("");
  if (state.__tgSolo) { /* 独立分享单页：只渲染通岗板块 */
    el.innerHTML = tongGangSec() || `<div class="sec empty">暂无通岗地图数据</div>`;
    return;
  }
  el.innerHTML = `
    <div class="sec">
      <h3>直营学习明细（培训组-直营组）<button class="btn directShareBtn" style="margin-left:auto;padding:6px 14px;font-size:12px" onclick="openShareOverlay('direct')">🔗 分享本页（门店自查链接）</button></h3>
      <div style="font-size:12px;color:var(--t2);margin:-4px 0 10px">
        口径：学习任务（含任务完成率）只统计「线上线下培训」板块课程，与该页签完全同源（问卷/调查类归评价管理；员工培训/晋升、其他等板块不计入）· 门店/直营组任务完成率 = 被派发伙伴的已完成 ÷ 应完成项目总和（未派发伙伴不计入分母），旁标覆盖人数，无人被派发显示「无派发任务」· 学习地图为平台完成进度 · 任务形态分 视频/文件/考试/实操（上传作业），无则显示 — · 门店卡片按汇总完成率降序排列（随上方时段筛选联动）
      </div>
      <div class="filters" style="margin-bottom:12px">
        ${["全部", "本月数据", "上月数据"].map(r => `<button class="${(state.dRange || "全部") === r ? "active" : ""}" onclick="dSetRange('${r}')">${r}</button>`).join("")}
        ${(state.dRange || "全部") !== "全部" ? `<span style="font-size:12px;color:var(--t2);align-self:center;margin-left:6px">学习任务只统计${state.dRange.startsWith("本月") ? "本月" : "上月"}发布的计划；学习地图不受筛选，始终为全部</span>` : ""}
      </div>
      <div class="cards" style="margin-bottom:12px">
        <div class="card" style="grid-column:span 2"><div class="k">直营门店</div><div class="v">${idx.stores.length}<small> 家</small></div></div>
        <div class="card" style="grid-column:span 2"><div class="k">直营伙伴</div><div class="v">${idx.emps.length}<small> 人</small></div></div>
      </div>
      <div class="cards" style="grid-template-columns:repeat(3,1fr);margin-bottom:18px">
        <div class="card"><div class="k">任务完成率</div>${TS.hasTask
          ? `<div class="v" style="color:${dRateCol(rate)}">${rate.toFixed(1)}<small>%</small></div><div style="font-size:12px;color:var(--t2);margin-top:4px">${tD} / ${tT} 项 · 覆盖 ${TS.covered}/${TS.total} 人</div>`
          : `<div style="font-size:13px;color:var(--t2);padding:10px 0">${dNoAssign()}</div>`}</div>
        <div class="card"><div class="k">地图平均进度</div><div class="v" style="color:${dRateCol(mAvg)}">${mAvg.toFixed(1)}<small>%</small></div><div style="font-size:12px;color:var(--t2);margin-top:4px">共 ${mN} 张地图在学</div></div>
        <div class="card"><div class="k">汇总进度</div><div class="v" style="color:${dRateCol(sRateAll)}">${sRateAll.toFixed(1)}<small>%</small></div><div style="font-size:12px;color:var(--t2);margin-top:4px">${sD} / ${sT} 项（任务+地图）</div></div>
      </div>
      <div class="cards" style="margin-top:10px">${storeCards}</div>
      ${tongGangSec()}
      ${directMapSec()}
    </div>`;
}
/* ---------- 苍井食堂 · 通岗学习地图（11/12）：后厨通岗/前厅通岗两张地图，员工学习情况 ---------- */
function tongGangAgg() {
  const ms = (DATA.maps || []).filter(m => /苍井食堂/.test(m.mapName || ""));
  return ms.map(m => {
    const learners = (m.emps || []).map(e => ({
      eid: String(e.employeeId), name: e.employeeName || "", store: e.storeName || "", position: (Array.isArray(e.roleNames) ? e.roleNames.join("/") : e.roleNames) || "",
      prog: parseFloat(e.completionSchedule) || 0, status: e.status
    })).sort((x, y) => y.prog - x.prog);
    const avg = learners.length ? learners.reduce((s, l) => s + l.prog, 0) / learners.length : 0;
    const doneCnt = learners.filter(l => l.prog >= 100).length;
    return { mapId: m.mapId, mapName: m.mapName, learners, avg, doneCnt };
  }).sort((x, y) => y.learners.length - x.learners.length);
}
function tongEmpRec(eid) {
  const emps = (DATA.tongMaps || {}).emps || {};
  const E = emps[String(eid)];
  if (!E) return null;
  const rec = (E.maps || []).find(m => m.mapName === state.tgName) || E.maps[0];
  return rec ? { E, rec } : null;
}
function tongGangSec() {
  const agg = tongGangAgg();
  if (!agg.length) return "";
  const rows = agg.map(a => `<tr style="cursor:pointer" onclick="openTongGang('${esc(a.mapName).replace(/'/g, "\\'")}')">
      <td><b>${esc(a.mapName)}</b></td>
      <td>${a.learners.length}<small> 人</small></td>
      <td>${dBar(a.avg)}</td>
      <td><span style="color:${a.doneCnt ? "#1aad19" : "var(--t2)"};font-weight:600">${a.doneCnt}</span><span style="color:var(--t2)"> / ${a.learners.length}</span></td>
      <td><span style="color:#186BEB">明细 ›</span></td></tr>`).join("");
  return `
    <h3 style="margin-top:22px;display:flex;align-items:center;flex-wrap:wrap;gap:8px">苍井食堂 · 通岗学习地图学习情况 <span class="badge b-blue">${agg.length} 张地图</span><button class="btn tgShareBtn" style="margin-left:auto;padding:6px 14px;font-size:12px" onclick="openShareOverlay('tonggang')">🔗 分享链接（只看本板块）</button></h3>
    <table>
      <tr><th>学习地图</th><th>在学人数</th><th>平均进度</th><th>已完成人数</th><th></th></tr>
      ${rows}
    </table>`;
}
function openTongGang(nm) {
  state.tgName = nm;
  window.__directBack = "direct";
  document.getElementById("mTitle").textContent = "苍井食堂 · " + nm + " · 员工学习进度";
  renderTongGangModal();
  document.getElementById("mask").classList.add("show");
}
function renderTongGangModal() {
  const a = tongGangAgg().find(x => x.mapName === state.tgName);
  if (!a) { document.getElementById("mBody").innerHTML = `<div class="empty">无数据</div>`; return; }
  const rows = a.learners.map(l => {
    // 状态按进度判定（11/13 用户纠正）：100%=已完成，>0%=进行中，0%=未开始（平台 status 口径不符）
    const st = l.prog >= 100 ? `<span class="badge b-green">已完成</span>` : l.prog > 0 ? `<span class="badge b-orange">进行中</span>` : `<span class="badge b-gray">未开始</span>`;
    return `<tr style="cursor:pointer" onclick="openTongGangEmp('${l.eid}')" title="点击查看学习内容明细">
      <td><b>${esc(l.name)}</b></td><td>${esc(l.store || "—")}</td><td>${esc(l.position || "—")}</td>
      <td>${dBar(l.prog)}</td>
      <td>${st}</td>
      <td><span style="color:#186BEB">明细 ›</span></td></tr>`;
  }).join("");
  document.getElementById("mBody").innerHTML = `
    <div class="filters">
      <span style="font-size:12px;color:var(--t2)">共 ${a.learners.length} 人在学 · 平均进度 ${a.avg.toFixed(1)}% · 已完成 ${a.doneCnt} 人 · 点击行查看学习内容明细</span>
      <button class="btn" style="padding:5px 14px;font-size:12px;margin-left:auto" onclick="sharePng('modal')">🖼 图片</button>
    </div>
    <table>
      <tr><th>姓名</th><th>门店</th><th>岗位</th><th>地图进度</th><th>状态</th><th></th></tr>
      ${rows}
    </table>`;
}
function openTongGangEmp(eid) {
  state.tgEmp = String(eid);
  window.__tgBack = "map";
  const x = tongEmpRec(eid);
  const E = (x || {}).E || {};
  document.getElementById("mTitle").textContent = (E.name || "") + " · " + (state.tgName || "") + " · 学习内容明细";
  renderTongGangEmpModal();
  document.getElementById("mask").classList.add("show");
}
function renderTongGangEmpModal() {
  const x = tongEmpRec(state.tgEmp);
  if (!x) { document.getElementById("mBody").innerHTML = `<div class="empty">暂无该员工的学习明细数据（本轮抓取未包含，等下一轮刷新后可见）</div>`; return; }
  const { E, rec } = x;
  const prog = parseFloat(rec.progress) || 0;
  const back = `<button class="btn" style="padding:6px 12px;font-size:12px;background:var(--navy)" onclick="openTongGang('${esc(state.tgName).replace(/'/g, "\\'")}')">← 返回地图</button>`;
  // 逐阶段：任务表（阶段/任务/类型/状态/分数/完成时间），口径同直营学习档案地图部分
  const stageBlocks = (rec.stages || []).map(st => {
    const rows = (st.tasks || []).map(tk => {
      const done = String(tk.status) === "3";
      return `<tr>
        <td style="color:var(--t2);font-size:12px;white-space:nowrap">${esc(st.stageName || "")}</td>
        <td>${esc(tk.taskName || "")}</td>
        <td>${esc(dMapTypeName(tk.taskType))}</td>
        <td>${done ? `<span style="color:#1aad19;font-weight:600">已完成</span>` : String(tk.status) === "2" ? `<span style="color:#e69119;font-weight:600">进行中</span>` : `<span style="color:#e64340;font-weight:600">未开始</span>`}</td>
        <td>${tk.realScore != null && tk.realScore !== "-" ? esc(String(tk.realScore)) : "—"}</td>
        <td style="color:var(--t2);font-size:12px;white-space:nowrap">${tk.finishTime && tk.finishTime !== "-" ? esc(String(tk.finishTime).slice(0, 16)) : "—"}</td>
      </tr>`;
    }).join("");
    const tDone = (st.tasks || []).filter(tk => String(tk.status) === "3").length;
    const head = `<tr><th>阶段</th><th>任务</th><th>类型</th><th>状态</th><th>分数</th><th>完成时间</th></tr>`;
    const openAttr = tDone < (st.tasks || []).length ? " open" : "";
    return `<details${openAttr} style="margin-bottom:8px">
      <summary style="cursor:pointer;font-weight:600;padding:6px 0">${esc(st.stageName || "阶段")} <span style="float:right;font-size:12px;color:var(--t2)">${tDone}/${(st.tasks || []).length} 项 ${dBar((st.tasks || []).length ? tDone / st.tasks.length * 100 : 0)}</span></summary>
      <div style="overflow:auto"><table>${head}${rows}</table></div>
    </details>`;
  }).join("");
  const summary = rec.summary || {};
  const sumCards = ["learningPeriod", "finishCond"].map(k => summary[k] ? `<div class="card" style="min-width:150px"><div class="k" style="font-size:12px">${k === "learningPeriod" ? "学习期限" : "结业条件"}</div><div style="font-size:14px;font-weight:600">${esc(String(summary[k]))}</div></div>` : "").join("");
  document.getElementById("mBody").innerHTML = `
    <div class="filters">${back}
      <span style="font-size:12px;color:var(--t2)">地图进度 ${prog.toFixed(1)}% · 当前阶段 ${esc(rec.stageName || "—")} · ${esc(E.store || "")}</span>
      <button class="btn" style="padding:5px 14px;font-size:12px;margin-left:auto" onclick="sharePng('modal')">🖼 图片</button>
    </div>
    ${sumCards ? `<div class="summary-sec" style="margin-bottom:10px">${sumCards}</div>` : ""}
    ${stageBlocks || `<div class="empty">该员工暂无阶段任务明细（可能尚未开始学习）</div>`}`;
}
/* ---------- 苍井寿司 · 各职位学习地图汇总（11/12）：直营伙伴职位地图逐张汇总，点行看每位伙伴进度 ---------- */
// 聚合：{mapName: {learners:[{eid,P,prog,status}], avg, doneCnt, tDone, tTotal}}
function directMapAgg() {
  const idx = directIndex();
  const agg = {};
  idx.emps.forEach(eid => {
    const P = idx.prof[eid];
    (P.maps || []).forEach(m => {
      const nm = m.mapName || "未命名地图";
      const a = agg[nm] = agg[nm] || { learners: [], tDone: 0, tTotal: 0 };
      const prog = parseFloat(m.progress) || 0;
      a.learners.push({ eid, P, prog, status: m.status, stageName: m.stageName || "" });
      (m.stages || []).forEach(sg => (sg.tasks || []).forEach(tk => { a.tTotal++; if (String(tk.status) === "3") a.tDone++; }));
    });
  });
  Object.values(agg).forEach(a => {
    a.learners.sort((x, y) => y.prog - x.prog);
    a.avg = a.learners.length ? a.learners.reduce((s, l) => s + l.prog, 0) / a.learners.length : 0;
    a.doneCnt = a.learners.filter(l => l.prog >= 100).length;
  });
  return Object.entries(agg).sort((x, y) => y[1].learners.length - x[1].learners.length);
}
function directMapSec() {
  const agg = directMapAgg();
  if (!Object.keys(agg).length) return "";
  const rows = agg.map(([nm, a]) => `<tr style="cursor:pointer" onclick="openDirectMap('${esc(nm).replace(/'/g, "\\'")}')">
      <td><b>${esc(nm)}</b></td>
      <td>${a.learners.length}<small> 人</small></td>
      <td>${dBar(a.avg)}</td>
      <td><span style="color:${a.doneCnt ? "#1aad19" : "var(--t2)"};font-weight:600">${a.doneCnt}</span><span style="color:var(--t2)"> / ${a.learners.length}</span></td>
      <td>${dBar(a.tTotal ? a.tDone / a.tTotal * 100 : null)} <span style="color:var(--t2);font-size:12px">${a.tDone}/${a.tTotal}</span></td>
      <td><span style="color:#186BEB">明细 ›</span></td></tr>`).join("");
  return `
    <h3 style="margin-top:22px">苍井寿司 · 各职位学习地图汇总 <span class="badge b-blue">${agg.length} 张地图</span></h3>
    <div style="font-size:12px;color:var(--t2);margin-bottom:8px">直营伙伴在学的各职位学习地图逐张汇总 · 平均进度/已完成按伙伴维度（进度≥100% 计完成）· 地图任务完成=已完成任务/总任务 · 不受时段筛选，恒为全部 · 点击行看每位伙伴的进度明细</div>
    <table>
      <tr><th>学习地图</th><th>在学人数</th><th>平均进度</th><th>已完成人数</th><th>地图任务完成</th><th></th></tr>
      ${rows}
    </table>`;
}
function openDirectMap(nm) {
  state.dMapName = nm;
  window.__directBack = "direct";
  document.getElementById("mTitle").textContent = "苍井寿司 · " + nm + " · 伙伴进度";
  renderDirectMapModal();
  document.getElementById("mask").classList.add("show");
}
function renderDirectMapModal() {
  const idx = directIndex();
  const a = (directMapAgg().find(([n]) => n === state.dMapName) || [null, null])[1];
  if (!a) { document.getElementById("mBody").innerHTML = `<div class="empty">无数据</div>`; return; }
  const rows = a.learners.map(l => {
    const st = l.P.empStatus === "zc" ? `<span class="badge b-green">在职</span>` : `<span class="badge b-gray">离职</span>`;
    return `<tr style="cursor:pointer" onclick="openDirectEmp('${l.eid}')">
      <td><b>${esc(l.P.name)}</b></td><td>${esc(l.P.store || "—")}</td><td>${esc(l.P.position || "—")}</td>
      <td>${dBar(l.prog)}</td>
      <td>${esc(l.stageName || "—")}</td>
      <td>${st}</td>
      <td><span style="color:#186BEB">档案 ›</span></td></tr>`;
  }).join("");
  document.getElementById("mBody").innerHTML = `
    <div class="filters">
      <span style="font-size:12px;color:var(--t2)">共 ${a.learners.length} 人在学 · 平均进度 ${a.avg.toFixed(1)}% · 已完成 ${a.doneCnt} 人 · 点击行查看伙伴学习档案</span>
      <button class="btn" style="padding:5px 14px;font-size:12px;margin-left:auto" onclick="sharePng('modal')">🖼 图片</button>
    </div>
    <table>
      <tr><th>姓名</th><th>门店</th><th>岗位</th><th>地图进度</th><th>当前阶段</th><th>状态</th><th></th></tr>
      ${rows}
    </table>`;
}
/* 门店弹窗：该店伙伴列表 + 岗位/状态筛选 */
function directSetPos(v) { state.dPos = v; renderDirectStoreModal(); }
function directSetSt(v) { state.dEmpStatus2 = v; renderDirectStoreModal(); }
function openDirectStore(store) {
  state.dStore = store; state.dPos = "全部"; state.dEmpStatus2 = "全部";
  window.__directBack = "store";
  document.getElementById("mTitle").textContent = store + " · 伙伴学习明细";
  renderDirectStoreModal();
  document.getElementById("mask").classList.add("show");
}
function renderDirectStoreModal() {
  const idx = directIndex();
  const store = state.dStore;
  const eids = (idx.byStore[store] || []).slice();
  const positions = [...new Set(eids.map(eid => idx.prof[eid].position).filter(Boolean))].sort();
  let list = eids.filter(eid => {
    const P = idx.prof[eid];
    if (state.dPos !== "全部" && P.position !== state.dPos) return false;
    if (state.dEmpStatus2 === "在职" && P.empStatus !== "zc") return false;
    if (state.dEmpStatus2 === "离职" && P.empStatus === "zc") return false;
    return true;
  });
  // 排序：地图进度高的在前（按当前时段）
  list.sort((a, b) => (dCalc(idx.prof[b]).mAvg || 0) - (dCalc(idx.prof[a]).mAvg || 0));
  const rows = list.map(eid => {
    const P = idx.prof[eid];
    const S = dCalc(P);
    const st = P.empStatus === "zc" ? `<span class="badge b-green">在职</span>` : `<span class="badge b-gray">离职</span>`;
    // 任务完成率（9/19 用户拍板）：筛选时段内无任何任务明细派发给该伙伴 → 显示「无派发任务」，不算 0%
    const hasAssign = S.pls.some(x => x.det);
    return `<tr style="cursor:pointer" onclick="openDirectEmp('${eid}')">
      <td><b>${esc(P.name)}</b></td><td>${esc(P.position || "—")}</td>
      <td>${hasAssign ? `${dBar(S.pRate || 0)} <span style="color:var(--t2);font-size:12px">${S.pDone}/${S.pTotal}</span>` : dNoAssign()}</td>
      <td>${S.mAvg == null ? "—" : dBar(S.mAvg)} <span style="color:var(--t2);font-size:12px">${S.maps.length} 张</span></td>
      <td>${S.sRate == null ? "—" : dBar(S.sRate)} <span style="color:var(--t2);font-size:12px">${S.pDone + S.mDone}/${S.pTotal + S.mTotal}</span></td>
      <td>${st}</td>
      <td><span style="color:#186BEB">明细 ›</span></td></tr>`;
  }).join("") || `<tr><td colspan="7" class="empty">无符合筛选条件的伙伴</td></tr>`;
  const sel = (opts, cur, fn) => `<select onchange="${fn}(this.value)" style="padding:7px 10px;border:1px solid var(--line);border-radius:8px;font-size:13px">
    ${opts.map(o => `<option value="${esc(o)}" ${cur === o ? "selected" : ""}>${esc(o)}</option>`).join("")}</select>`;
  document.getElementById("mBody").innerHTML = `
    <div class="filters">
      ${sel(["全部", ...positions], state.dPos, "directSetPos")}
      ${sel(["在职", "全部", "离职"], state.dEmpStatus2 || "在职", "directSetSt")}
      <span style="font-size:12px;color:var(--t2)">共 ${list.length} 人 · <b style="color:var(--t1)">当前时段：${esc(state.dRange || "全部")}</b>（学习地图恒为全部）· 点击行看学习档案</span>
      <button class="btn" style="padding:5px 14px;font-size:12px;margin-left:auto" onclick="sharePng('modal')">🖼 图片</button>
    </div>
    <table>
      <tr><th>姓名</th><th>岗位</th><th>任务完成率（已完成/应完成）</th><th>地图平均进度</th><th>汇总进度（任务+地图）</th><th>状态</th><th></th></tr>
      ${rows}
    </table>`;
}
/* 伙伴档案弹窗：二级导航分类展示（汇总 / 学习任务 / 学习地图） */
function dSetForm(v) { state.dForm = v; renderDirectEmpModal(); }
function dSetEmpTab(v) { state.dEmpTab = v; renderDirectEmpModal(); }
function dSetCat(v) { state.dCat = v; renderDirectEmpModal(); }
function openDirectEmp(eid) {
  state.dEmp = String(eid); state.dForm = "全部"; state.dEmpTab = "sum"; state.dCat = "全部";
  window.__directBack = "emp";
  document.getElementById("mTitle").textContent = (directIndex().prof[String(eid)] || {}).name + " · 学习档案";
  renderDirectEmpModal();
  document.getElementById("mask").classList.add("show");
}
// 任务形态筛选：全匹配（全部）/只看该形态（含未完成）
function dTaskPass(t) {
  if (state.dForm === "全部") return true;
  return dFormOf(t[1]) === state.dForm;
}
function renderDirectEmpModal() {
  const idx = directIndex();
  const P = idx.prof[state.dEmp];
  if (!P) return;
  const S = dCalc(P); // 时段筛选（全部/本月数据/上月数据）
  // ① 汇总：分分类（空壳 total=0 不计；「其他」分类不统计，口径同看板）
  const byCat = {};
  S.pls.forEach(({ plan, det }) => {
    if (!det || !det.total || effCat(plan) === "其他") return;
    const c = effCat(plan);
    byCat[c] = byCat[c] || { d: 0, t: 0 };
    byCat[c].d += det.done; byCat[c].t += det.total;
  });
  const catChips = Object.entries(byCat).map(([c, v]) =>
    `<div class="card" style="min-width:150px"><div class="k">${esc(c)}</div><div class="v" style="font-size:20px;color:${v.t ? dRateCol(v.d / v.t * 100) : "inherit"}">${v.t ? (v.d / v.t * 100).toFixed(1) : "—"}<small>%</small></div><div style="font-size:12px;color:var(--t2)">${v.d}/${v.t} 项</div></div>`).join("");
  const mDone = S.maps.filter(m => parseFloat(m.progress) >= 100).length;
  const back = `<button class="btn" style="padding:6px 12px;font-size:12px;background:var(--navy)" onclick="openDirectStore('${esc(P.store).replace(/'/g, "\\'")}')">← 返回门店</button>`;
  // ② 学习任务：按计划分组（形态四列）
  const formBar = `<div class="filters">${["全部", ...D_FORMS].map(f =>
    `<button class="${(state.dForm || "全部") === f ? "active" : ""}" onclick="dSetForm('${f}')">${f}${f === "全部" ? "" : "（含未完成）"}</button>`).join("")}</div>`;
  const planCard = ({ plan, det }) => {
    // 线上线下培训页签同源课程但平台无明细（如质效第四讲接口故障）→ 占位卡，与页签课程清单保持一致
    if (!det) return `<details style="margin-bottom:8px">
      <summary style="cursor:pointer;font-weight:600;padding:6px 0">${esc(plan.planName)} <span style="color:var(--t2);font-weight:400;font-size:12px">（${plan.startDate || "—"}）</span>
        <span style="float:right;font-size:12px;color:var(--t2)">平台学习明细暂缺</span></summary>
      <div style="padding:6px 0;color:var(--t2);font-size:12px">该课程暂无学习明细数据（平台明细接口未返回），课程列出以与「线上线下培训」页签保持一致。</div>
    </details>`;
    const rows = [];
    (det.stages || []).forEach(st => {
      (st.t || []).filter(dTaskPass).forEach(t => {
        const done = t[2] === "W";
        const graded = t[1] === 4 || t[1] === 5;
        rows.push(`<tr>
          <td style="color:var(--t2);font-size:12px;white-space:nowrap">${esc(st.n || "")}</td>
          <td>${esc(t[0])}</td>
          ${D_FORMS.map(f => `<td style="text-align:center">${dFormCell(f, t[1], done)}</td>`).join("")}
          <td>${esc(dTypeName(t[1]))}</td>
          <td>${done ? `<span style="color:#1aad19;font-weight:600">已完成</span>` : `<span style="color:#e64340;font-weight:600">未完成</span>`}</td>
          <td>${graded ? scoreCell(t) : (t[3] != null && t[3] !== "-" ? esc(t[3]) : "—")}</td>
          <td style="color:var(--t2);font-size:12px;white-space:nowrap">${t[5] && t[5] !== "-" ? esc(String(t[5]).slice(0, 16)) : "—"}</td>
        </tr>`);
      });
    });
    if (!rows.length) return null;
    const head = `<tr><th>阶段</th><th>任务</th>${D_FORMS.map(f => `<th style="text-align:center">${f}</th>`).join("")}<th>类型</th><th>状态</th><th>分数</th><th>完成时间</th></tr>`;
    const openAttr = det.done < det.total ? " open" : "";
    return `<details${openAttr} style="margin-bottom:8px">
      <summary style="cursor:pointer;font-weight:600;padding:6px 0">${esc(plan.planName)} <span style="color:var(--t2);font-weight:400;font-size:12px">（${plan.startDate || "—"}）</span>
        <span style="float:right;font-size:12px;color:var(--t2)">${det.done}/${det.total} 项 ${dBar(det.total ? det.done / det.total * 100 : 0)}</span></summary>
      <div style="overflow:auto"><table>${head}${rows.join("")}</table></div>
    </details>`;
  };
  // 清单与汇总同口径：随直营时段筛选（9/19 用户拍板：页面选「上月数据」，点进明细必须也是上月，不能还是全部）
  // 课程范围仍=「线上线下培训」板块全量（directIndex 已同源同滤 effCat+剔问卷+剔关键词，
  // 范围内无明细的课程照样列占位卡）；「全部」时段下清单=页签课程全集
  const rendered = S.pls.map(info => ({ html: planCard(info) })).filter(r => r.html);
  const allValid = rendered;
  const dRg = esc(state.dRange || "全部");
  const planBlocks = allValid.map(r => r.html).join("")
    || `<div class="empty">${(state.dRange || "全部") === "全部" ? "该伙伴暂无培训计划任务记录" : `该时段（${dRg}）暂无派发的线上线下培训课程`}</div>`;
  // ③ 学习地图
  const mapBlocks = S.maps.map(m => {
    const prog = parseFloat(m.progress) || 0;
    const rows = [];
    (m.stages || []).forEach(st => {
      (st.tasks || []).filter(tk => state.dForm === "全部" || dMapFormOf(tk.taskType) === state.dForm).forEach(tk => {
        const done = String(tk.status) === "3";
        rows.push(`<tr>
          <td style="color:var(--t2);font-size:12px;white-space:nowrap">${esc(st.stageName || "")}</td>
          <td>${esc(tk.taskName || "")}</td>
          ${D_FORMS.map(f => `<td style="text-align:center">${dMapFormCell(f, tk.taskType, done)}</td>`).join("")}
          <td>${esc(dMapTypeName(tk.taskType))}</td>
          <td>${done ? `<span style="color:#1aad19;font-weight:600">已完成</span>` : String(tk.status) === "2" ? `<span style="color:#e69119;font-weight:600">进行中</span>` : `<span style="color:#e64340;font-weight:600">未开始</span>`}</td>
          <td>${tk.realScore != null && tk.realScore !== "-" ? esc(String(tk.realScore)) : "—"}</td>
          <td style="color:var(--t2);font-size:12px;white-space:nowrap">${tk.finishTime && tk.finishTime !== "-" ? esc(String(tk.finishTime).slice(0, 16)) : "—"}</td>
        </tr>`);
      });
    });
    const head = `<tr><th>阶段</th><th>任务</th>${D_FORMS.map(f => `<th style="text-align:center">${f}</th>`).join("")}<th>类型</th><th>状态</th><th>分数</th><th>完成时间</th></tr>`;
    const st2 = prog >= 100 ? ["已完成", "b-green"] : prog > 0 ? ["进行中", "b-orange"] : ["未开始", "b-gray"];
    return `<div style="border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin-bottom:8px">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
        <b>${esc(m.mapName || "")}</b><span class="badge ${st2[1]}">${st2[0]}</span>
        <span style="margin-left:auto;font-size:12px;color:var(--t2)">当前阶段：${esc(m.stageName || "—")}</span>
        <span style="min-width:160px">${dBar(prog)}</span>
      </div>
      ${rows.length ? `<div style="overflow:auto;margin-top:8px"><table>${head}${rows.join("")}</table></div>` : `<div class="empty" style="padding:6px 0">该地图暂无阶段任务明细</div>`}
    </div>`;
  }).join("") || `<div class="empty">该伙伴暂未加入任何学习地图</div>`;
  // ---- 二级导航：汇总 / 学习任务 / 学习地图 分类展示 ----
  const tabDefs = [
    ["sum", "汇总", ""],
    ["task", "学习任务", allValid.length ? `${allValid.length} 个计划` : ""],
    ["map", "学习地图", S.maps.length ? `${S.maps.length} 张` : ""],
  ];
  const tabBar = `<div style="display:flex;gap:6px;background:var(--card);border:1px solid var(--line);padding:6px;border-radius:10px;margin-bottom:12px;position:sticky;top:-17px;z-index:5">
    ${tabDefs.map(([k, lb, bd]) => {
      const on = (state.dEmpTab || "sum") === k;
      return `<button onclick="dSetEmpTab('${k}')" style="border:none;flex:1;background:${on ? "var(--blue)" : "transparent"};color:${on ? "#fff" : "var(--t2)"};padding:9px 10px;border-radius:8px;font-size:13px;font-weight:600;cursor:pointer;white-space:nowrap">${lb}${bd ? `<span style="font-size:11px;opacity:.8;margin-left:4px">${bd}</span>` : ""}</button>`;
    }).join("")}
  </div>`;
  const sumPanel = `
    <div class="cards">
      <div class="card" style="min-width:150px"><div class="k">任务完成率</div>${S.pls.some(x => x.det)
        ? `<div class="v" style="font-size:20px;color:${dRateCol(S.pRate)}">${S.pRate == null ? "0.0" : S.pRate.toFixed(1)}<small>%</small></div><div style="font-size:12px;color:var(--t2)">${S.pDone}/${S.pTotal} 项</div>`
        : `<div style="font-size:13px;color:var(--t2);padding:8px 0">${dNoAssign()}</div>`}</div>
      ${catChips}
      <div class="card" style="min-width:150px"><div class="k">学习地图</div><div class="v" style="font-size:20px;color:${dRateCol(S.mAvg)}">${S.mAvg == null ? "—" : S.mAvg.toFixed(1)}<small>%</small></div><div style="font-size:12px;color:var(--t2)">${S.maps.length} 张（完成 ${mDone}）</div></div>
      <div class="card" style="min-width:150px"><div class="k">汇总进度</div><div class="v" style="font-size:20px;color:${dRateCol(S.sRate)}">${S.sRate == null ? "—" : S.sRate.toFixed(1)}<small>%</small></div><div style="font-size:12px;color:var(--t2)">${S.pDone + S.mDone}/${S.pTotal + S.mTotal} 项（任务+地图）</div></div>
    </div>
    <div style="font-size:12px;color:var(--t2);margin-top:10px">口径：汇总与学习任务清单同口径，随直营时段筛选（当前：${dRg}）· 任务只统计「线上线下培训」板块课程（已完成/应完成项目，免修剔除）· 「全部」时段下清单=该页签课程全集 · 学习地图为平台完成进度、不受筛选 · 明细请在上方导航切换「学习任务」「学习地图」查看</div>`;
  const taskPanel = `
    <div style="font-size:12px;color:var(--t2);margin-bottom:8px">只统计「线上线下培训」板块课程 · 随直营时段筛选（当前：${dRg}）· 点击计划名展开任务明细</div>
    ${formBar}
    ${planBlocks}`;
  const mapPanel = `
    <div style="font-size:12px;color:var(--t2);margin-bottom:8px">平台学习地图 · 按阶段展示任务明细</div>
    ${formBar}
    ${mapBlocks}`;
  const panels = { sum: sumPanel, task: taskPanel, map: mapPanel };
  document.getElementById("mBody").innerHTML = `
    <div style="display:flex;gap:8px;align-items:center;margin-bottom:8px">${back}
      <span style="font-size:13px;color:var(--t2)">${esc(P.store)} · ${esc(P.position || "")} ${P.role ? "· " + esc(P.role) : ""} · 时段：<b style="color:var(--t1)">${esc(state.dRange || "全部")}</b></span>
      <button class="btn" style="padding:5px 14px;font-size:12px;margin-left:auto" onclick="sharePng('modal')">🖼 图片</button></div>
    ${tabBar}
    ${panels[state.dEmpTab || "sum"]}`;
}

/* ---------- 主渲染 ---------- */
function render() {
  CUR_PLAN = null; // 每次重渲染先清空，renderCat 里按当前计划重设（裂变归属用）
  // 隐藏平台上还没有数据的分类（学员/门店全空，如"裂变加盟商培训"配置好后会自动出现）
  const visibleCats = DATA.categories.filter(c => {
    const ps = (DATA.plans || []).filter(p => p.category === c);
    return ps.some(p => (p.emps || []).length > 0 || (p.storeStats || []).length > 0);
  });
  // 「直营学习明细」排在「其他」前面（用户拍板 9/19）：分类保持原顺序，「其他」挪到直营之后
  const catsSorted = visibleCats.filter(c => c !== "其他");
  /* 「其他」页签显示名改「课程学习情况」（10/29），内部 state.tab 仍为「其他」兼容旧分享链接 */
  const tabs = [["概述", ""], ...catsSorted.map(c => [c, c === "线上线下培训" ? "学习任务" : ""]), ["直营学习明细", ""], ...(visibleCats.includes("其他") ? [["其他", "课程学习情况"]] : []), ["评价管理", ""], ["离职管理档案", ""]];
  document.getElementById("mainTabs").innerHTML = tabs.map(([t, lbl]) => {
    let n;
    if (t === "概述" || t === "评价管理" || t === "离职管理档案") n = "";
    else if (t === "直营学习明细") n = `<span class="n">${(window.__directIdx || directIndex()).emps.length}</span>`;
    else n = `<span class="n">${plansInRange(t).length}</span>`;
    return `<button class="${state.tab === t ? "active" : ""}" onclick="state.tab='${t}';state.planIdx=0;render()">${lbl || t}${n}</button>`;
  }).join("");
  if (!tabs.some(([t]) => t === state.tab)) { state.tab = "概述"; state.planIdx = 0; }
  if (state.tab === "概述") renderOverview();
  else if (state.tab === "评价管理") renderEval();
  else if (state.tab === "离职管理档案") renderResign();
  else if (state.tab === "公开课学习") renderOpen();
  else if (state.tab === "员工培训/晋升") renderPromo();
  else if (state.tab === "直营学习明细") renderDirect();
  else { state.cat = state.tab; renderCat(); }
  // 学习地图/培训计划 二级切换（仅员工培训/晋升）
  const bar = document.getElementById("promoBar");
  if (state.tab === "员工培训/晋升") {
    bar.style.display = "flex";
    bar.innerHTML = `<button class="${state.promoSub === "学习地图" ? "active" : ""}" onclick="state.promoSub='学习地图';state.promoMapIdx=0;render()">学习地图（晋升阶梯）</button>
      <button class="${state.promoSub === "培训计划" ? "active" : ""}" onclick="state.promoSub='培训计划';render()">晋升培训计划</button>` +
      /* 晋升报名管理 = 密码门禁（10/17 v145）：入口全设备可见，输对密码才进（远端 Rain 常用电脑可用） */
      `<button class="${state.promoSub === "晋升报名" ? "active" : ""}" onclick="state.promoSub='晋升报名';render()">晋升报名管理</button>`;
  } else bar.style.display = "none";
  // 直营数据独立时间控制（state.dRange 自有「全部/本月数据/上月数据」按钮，不受看板全局筛选影响）：
  // 直营页隐藏全局时间条，避免误以为全局条能控制直营数据（9/19 用户拍板）
  const rb = document.getElementById("rangeBar");
  if (rb) rb.style.display = state.tab === "直营学习明细" ? "none" : "";
}

/* fix235: 历史计划分片（archive.json）后台合并 —— 首屏只加载近120天，老计划不阻塞渲染。
   合并后若无弹窗打开则重渲染一次；有弹窗则挂 __archDirty，关闭弹窗时再渲染 */
function hydrateArchive() {
  if (location.hash.startsWith("#p=")) return; // 分享直达模式不需要历史计划
  fetch("data/archive.json").then(r => r.ok ? r.json() : null).then(a => {
    if (!a || !a.plans || !a.plans.length) return;
    const have = new Set((DATA.plans || []).map(p => String(p.planId)));
    const add = a.plans.filter(p => !have.has(String(p.planId)));
    if (!add.length) return;
    add.forEach(p => (p.storeStats || []).forEach(s => { s.storeName = fixStoreName(s.storeName); }));
    DATA.plans = (DATA.plans || []).concat(add);
    // v198: 归档分片是按归档顺序存的，直接追加会把老计划（门店无忧/176期）插到 181~188 期中间，
    // 下拉列表看起来像「中间缺了几期」。合并后按开始日期统一降序。
    DATA.plans.sort((a, b) => String(b.startDate || "").localeCompare(String(a.startDate || "")));
    const busy = document.getElementById("mask")?.classList.contains("show")
      || (document.getElementById("pcModal") || {}).innerHTML;
    if (busy) window.__archDirty = true;
    else render();
  }).catch(() => {});
}
function closeOrPcCloseThenRender() { // 弹窗关闭后补一次渲染（若 archive 合并被弹窗推迟）
  if (window.__archDirty) { window.__archDirty = false; render(); }
}

/* fix235 提速：不带 ?v= 缓存破坏，走 ETag 304（数据没变秒开）；历史计划由 archive.json 后台合并 */
fetch("data/data.json").then(r => r.json()).then(d => {
  DATA = d;
  // 平台门店名修正：统一在数据入口改写 storeStats 门店名（与 storeOf 显示一致，匹配逻辑不受影响）
  (DATA.plans || []).forEach(p => (p.storeStats || []).forEach(s => { s.storeName = fixStoreName(s.storeName); }));
  document.getElementById("genTime").textContent = "数据更新于 " + String(d.generatedAt || "").slice(0, 16);  // 时:分即可，不显示秒
  render();
  if (typeof applyShareView === "function") applyShareView();
  /* 公开课分享直达（#p=<courseId>）：进入分享模式（隐藏看板界面，只显示课程明细）并弹出该课明细 */
  if (location.hash.startsWith("#p=")) {
    document.body.classList.add("share-mode");
    const cid = decodeURIComponent(location.hash.slice(3));
    state.tab = "其他"; state.planIdx = 0;
    if ((DATA.publicCourses || []).some(x => String(x.courseId) === cid)) window.__pcAuto = cid;
    render();
  }
  hydrateCatOv(); // 拉取落盘的分类覆盖，防止 localStorage 被清/换源后丢失
  hydrateFissionMap(); // 拉取飞书「免训不免考跟进」姓名→门店映射（裂变归属，每晚快照刷新）
  hydrateArchive(); // fix235: 后台加载历史计划分片（data/archive.json），合并后择机重渲染
}).catch(e => {
  document.getElementById("main").innerHTML = `<div class="sec empty">数据加载失败：${esc(e)}<br>请先运行 fetch_study.py，并用「启动看板.bat」打开</div>`;
});

/* ---------- 分享链接（参考巡店看板 fix134 逻辑） ---------- */
function b64uEnc(s){ return btoa(unescape(encodeURIComponent(s))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,""); }
function b64uDec(s){ s = String(s).replace(/-/g,"+").replace(/_/g,"/"); while(s.length % 4) s += "="; try{ return decodeURIComponent(escape(atob(s))); }catch(e){ return ""; } }
const SHARE_BASE_KEYS = ["tab","planIdx","sub","range","rFrom","rTo","gFilter","promoSub","promoMapIdx","promoSince","pRegion","pGroup","pStore","evalSub","storeSearch"];
const SHARE_MODAL_KEYS = SHARE_BASE_KEYS.concat(["dStatus","stageKey","dGroups","dRegions"]);
function shareSnap(mod){
  const keys = mod ? SHARE_MODAL_KEYS : SHARE_BASE_KEYS;
  const o = {};
  keys.forEach(k => o[k] = state[k]);
  return o;
}
window.openShareOverlay = function(mod){
  let st;
  if (mod === "agg" && window.__aggShare) {
    st = shareSnap("modal");
    st.m = "agg"; st.kind = __aggShare.kind;
    if (__aggShare.kind === "agg") { st.label = __aggShare.label; st.nameEnc = __aggShare.nameEnc; }
    else st.storeId = __aggShare.storeId;
    st.aggFilter = (typeof aggFilter !== "undefined") ? aggFilter : "全部";
  } else if (mod === "stage" && state.stageKey) {
    st = shareSnap("modal"); st.m = "stage";
  } else if (mod === "direct") {
    // 直营学习明细独立单页：打开只见这一页，页内钻取/筛选可用，数据随看板自动同步
    st = shareSnap(); st.tab = "直营学习明细"; st.solo = "direct";
  } else if (mod === "tonggang") {
    // 苍井食堂通岗板块独立单页：打开只见通岗板块，页内钻取可用，数据随看板自动同步
    st = shareSnap(); st.tab = "直营学习明细"; st.solo = "tonggang";
  } else {
    st = shareSnap();
  }
  const url = location.origin + location.pathname + "#s=" + b64uEnc(JSON.stringify(st));
  let ov = document.getElementById("shareOverlay");
  if (!ov) {
    ov = document.createElement("div");
    ov.id = "shareOverlay";
    ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:99999;display:flex;align-items:center;justify-content:center;padding:24px";
    ov.onclick = e => { if (e.target === ov) ov.remove(); };
    document.body.appendChild(ov);
  }
  const isModal = !!st.m;
  const hint = isModal ? "对方打开后仅看到这个弹窗的学习明细（只读）"
    : st.solo === "direct" ? "对方打开后只看到「直营学习明细」单页，可点击门店/伙伴逐层查询，数据随看板自动更新"
    : st.solo === "tonggang" ? "对方打开后只看到「苍井食堂 · 通岗学习地图学习情况」板块，可点击查看每位员工的学习内容明细，数据随看板自动更新"
    : "对方打开后直接落到当前页签/筛选的视图";
  ov.innerHTML = `
    <div style="background:#fff;border-radius:12px;max-width:560px;width:100%;padding:18px 20px" onclick="event.stopPropagation()">
      <div style="font-size:15px;font-weight:700;color:#1A2A4A;margin-bottom:6px">🔗 分享链接已生成</div>
      <div style="font-size:12px;color:#7a8399;margin-bottom:10px">${hint}</div>
      <textarea id="shareUrlBox" readonly style="width:100%;height:72px;border:1px solid #e3e6ee;border-radius:8px;padding:8px;font-size:12px;color:#1A2A4A;resize:none">${url}</textarea>
      <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px">
        <button id="shareCopyBtn" style="background:#2f6fed;color:#fff;border:none;border-radius:8px;padding:8px 18px;cursor:pointer;font-size:13px">复制链接</button>
        <button onclick="document.getElementById('shareOverlay').remove()" style="background:#f0f2f7;color:#1A2A4A;border:none;border-radius:8px;padding:8px 18px;cursor:pointer;font-size:13px">关闭</button>
      </div>
    </div>`;
  const box = ov.querySelector("#shareUrlBox");
  box.onclick = () => box.select();
  ov.querySelector("#shareCopyBtn").onclick = () => {
    box.select(); box.setSelectionRange(0, url.length);
    let done = false;
    try{ done = document.execCommand("copy"); }catch(e){}
    if (!done && navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(url).then(()=>{},()=>{}); done = true; }
    const btn = ov.querySelector("#shareCopyBtn");
    btn.textContent = done ? "✅ 已复制" : "请手动 Ctrl+C 复制";
    setTimeout(() => { btn.textContent = "复制链接"; }, 2000);
  };
  setTimeout(() => box.select(), 50);
};
function readShareHash(){
  const m = (location.hash || "").match(/[#&]s=([A-Za-z0-9\-_]+)/);
  if (!m) return null;
  try { const o = JSON.parse(b64uDec(m[1])); return (o && o.tab !== undefined) ? o : null; } catch(e){ return null; }
}
function showShareRoBar(){
  if (document.getElementById("shareRoBar")) return;
  document.body.insertAdjacentHTML("beforeend",
    '<div id="shareRoBar" style="position:fixed;left:0;right:0;bottom:0;background:#1A2A4A;color:#fff;padding:7px 16px;font-size:12px;text-align:center;z-index:99998">📖 只读分享视图 · 由他人通过分享链接打开</div>');
}
function applyShareView(){
  const o = readShareHash();
  if (!o) return;
  SHARE_MODAL_KEYS.forEach(k => { if (o[k] !== undefined) state[k] = o[k]; });
  // 还原区间筛选控件状态
  document.querySelectorAll("#rangeBar button").forEach(b => b.classList.toggle("active", b.dataset.r === state.range));
  const rf = document.getElementById("rFrom"), rt = document.getElementById("rTo");
  if (state.range === "区间") { if (rf) rf.value = state.rFrom || ""; if (rt) rt.value = state.rTo || ""; }
  if (o.aggFilter) { try { aggFilter = o.aggFilter; } catch(e){} }
  // 弹窗级分享：隐藏页面全部背景，只显示弹窗本体（参考巡店看板独占模式）
  if (o.m) {
    if (!document.getElementById("shareSoloStyle")) {
      const st2 = document.createElement("style");
      st2.id = "shareSoloStyle";
      st2.textContent = "body.share-solo>header,body.share-solo #mainTabs,body.share-solo #main,body.share-solo #promoBar{display:none!important}body.share-solo{overflow:hidden}";
      document.head.appendChild(st2);
    }
    document.body.classList.add("share-solo");
  }
  // 独立单页分享（直营学习明细 / 苍井食堂通岗板块）：隐藏顶栏/页签/二级条，只留这一页，页内钻取全部可用
  if (o.solo === "direct" || o.solo === "tonggang") {
    state.tab = "直营学习明细";
    state.__tgSolo = o.solo === "tonggang";
    if (!document.getElementById("shareSoloPageStyle")) {
      const st3 = document.createElement("style");
      st3.id = "shareSoloPageStyle";
      st3.textContent = "body.share-solo-page>header,body.share-solo-page #mainTabs,body.share-solo-page #promoBar,body.share-solo-page .directShareBtn,body.share-solo-page .tgShareBtn{display:none!important}body.share-solo-page #main{padding-top:22px}";
      document.head.appendChild(st3);
    }
    document.body.classList.add("share-solo-page");
    // 数据随看板同步：每5分钟静默拉一次，generatedAt 变了就热替换重绘（不打断当前浏览）
    if (!window.__soloRefresh) {
      window.__soloRefresh = setInterval(async () => {
        try {
          const d = await (await fetch("data/data.json")).json(); // fix235: 走 ETag 304，未变不重下
          if (d.generatedAt !== DATA.generatedAt) { DATA = d; window.__directIdx = null; render(); }
        } catch (e) {}
      }, 60 * 1000);
    }
  }
  render();
  showShareRoBar();
  // 弹窗级分享：还原对应弹窗
  if (o.m === "agg") {
    try {
      if (o.kind === "store") openStore(o.storeId);
      else openAgg(o.label, o.nameEnc, true);
    } catch(e){ console.warn("agg share replay failed", e); }
  } else if (o.m === "stage" && o.stageKey) {
    try { openStage(o.stageKey); } catch(e){ console.warn("stage share replay failed", e); }
  }
  if (o.m) {
    // 弹窗遮罩改为不透明全屏，看不到也点不到弹窗以外内容
    setTimeout(() => {
      const mask = document.getElementById("mask");
      if (mask && mask.classList.contains("show")) {
        mask.style.background = "#f2f4f8";
        const box = mask.querySelector(".modal");
        if (box) { box.style.maxWidth = "100%"; box.style.width = "100%"; box.style.height = "100vh"; box.style.maxHeight = "100vh"; box.style.borderRadius = "0"; box.style.margin = "0"; }
      }
    }, 100);
  }
}

/* ---------- 分享PNG图片：渲染当前页面/弹窗为图片，复制到剪贴板直接粘贴发送 ---------- */
window._loadHtml2canvas = function () {
  if (window.html2canvas) return Promise.resolve();
  return new Promise((res, rej) => {
    const s = document.createElement("script");
    // 本地内置文件优先（jsdelivr 国内经常连不上），失败再兜底 CDN
    s.src = "html2canvas.min.js?v=84";
    s.onload = res;
    s.onerror = () => {
      const s2 = document.createElement("script");
      s2.src = "https://cdn.jsdelivr.net/npm/html2canvas@1.4.1/dist/html2canvas.min.js";
      s2.onload = res; s2.onerror = () => rej(new Error("html2canvas 加载失败"));
      document.head.appendChild(s2);
    };
    document.head.appendChild(s);
  });
};
window.sharePng = async function (mode) {
  // 提示浮层（进度/成功/失败/兜底预览共用）
  const showTip = (html, sticky) => {
    let ov = document.getElementById("pngShareTip");
    if (!ov) { ov = document.createElement("div"); ov.id = "pngShareTip"; ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:100000;display:flex;align-items:center;justify-content:center;padding:24px"; document.body.appendChild(ov); }
    ov.onclick = e => { if (e.target === ov && !sticky) ov.remove(); };
    ov.innerHTML = `<div style="background:#fff;border-radius:12px;max-width:640px;width:100%;padding:18px 20px;max-height:90vh;overflow:auto" onclick="event.stopPropagation()">${html}</div>`;
    return ov;
  };
  showTip('<div style="font-size:14px;color:#1A2A4A">⏳ 正在生成图片，请稍候…</div>');
  try {
    await window._loadHtml2canvas();
    const modal = document.getElementById("mask");
    const isModal = mode === "modal" && modal && modal.classList.contains("show");
    let restore = null;
    let target;
    const subTitle = { "全部": "全体学习明细", "区域汇总": "区域汇总", "组别汇总": "组别汇总", "门店分数排名及明细": "门店分数排名及明细" }[state.sub] || state.sub;
    const snapTitle = mode === "all"
      ? (((plansInRange(state.cat)[state.planIdx] || {}).planName || "学习看板") + " · " + subTitle)
      : isModal ? ((modal.querySelector(".mhead h3") || {}).textContent || "学习明细") : ((document.querySelector("header h1") || {}).textContent || "学习看板");
    if (mode === "all") {
      // fix236: 二级汇总快照改干净容器重排 —— 顶部加课程标题+生成时间，克隆表格并整列删掉「操作」按钮列
      const box = document.getElementById("allSecBody");
      if (box) {
        const tbl = box.querySelector("table");
        const stage = document.createElement("div");
        stage.id = "pngSnapStage";
        stage.style.cssText = "position:fixed;left:-99999px;top:0;background:#fff;padding:20px 24px;color:#1A2A4A";
        const t1 = document.createElement("div");
        t1.style.cssText = "font-size:18px;font-weight:700;margin-bottom:4px";
        t1.textContent = snapTitle;
        const t2 = document.createElement("div");
        t2.style.cssText = "font-size:12px;color:#7a8399;margin-bottom:12px";
        t2.textContent = "生成时间 " + new Date().toLocaleString("zh-CN", { hour12: false }).replace(/:\d{2}$/, "");
        stage.appendChild(t1); stage.appendChild(t2);
        if (tbl) {
          const c = tbl.cloneNode(true);
          const headCells = Array.from(c.querySelectorAll("tr:first-child th"));
          const opIdx = headCells.findIndex(th => th.textContent.trim() === "操作");
          if (opIdx >= 0) c.querySelectorAll("tr").forEach(r => { const cs = r.children; if (cs[opIdx]) cs[opIdx].remove(); });
          c.style.width = "auto";
          stage.appendChild(c);
        } else stage.appendChild(box.cloneNode(true));
        document.body.appendChild(stage);
        target = stage;
        restore = () => { const st = document.getElementById("pngSnapStage"); if (st) st.remove(); };
      }
    } else {
      target = isModal ? modal.querySelector(".modal") : document.body;
      if (isModal && target) {
        // 临时解除弹窗限高与内部滚动（限高在 .modal 上，不在遮罩上），让整张表全部渲染，截完还原
        const mb = target.querySelector(".mbody");
        const oldM = target.style.maxHeight, oldO = target.style.overflow, oldB = mb ? mb.style.overflow : "";
        target.style.maxHeight = "none"; target.style.overflow = "visible";
        if (mb) mb.style.overflow = "visible";
        // html2canvas 对 position:fixed 祖先内的元素会按视口高度裁剪 → 截图瞬间把遮罩改为 static
        const oldPos = modal.style.position, oldPad = modal.style.padding, oldOv = modal.style.overflow;
        modal.style.position = "static"; modal.style.padding = "0"; modal.style.overflow = "visible";
        // 快照只留标题+日期+表格：隐藏口径说明、筛选行与所有按钮（组别/区域/完成状态），截完还原（10/17 Rain，fix236 补按钮）
        const fixups = [];
        modal.querySelectorAll("details, .mfilter").forEach(d => { fixups.push([d, "display", d.style.display]); d.style.display = "none"; });
        target.querySelectorAll("button").forEach(b => { fixups.push([b, "display", b.style.display]); b.style.display = "none"; });
        restore = () => { target.style.maxHeight = oldM; target.style.overflow = oldO; if (mb) mb.style.overflow = oldB; modal.style.position = oldPos; modal.style.padding = oldPad; modal.style.overflow = oldOv; fixups.forEach(([el, k, v]) => { if (k === "open") el.open = v; else el.style[k] = v; }); };
      }
    }
    const title = snapTitle;
    const canvas = await html2canvas(target, {
      useCORS: true, backgroundColor: "#f2f4f8", scale: 2, logging: false,
      width: target.scrollWidth || undefined, height: target.scrollHeight || undefined,
      windowWidth: target.scrollWidth || undefined, windowHeight: target.scrollHeight || undefined,
      scrollX: 0, scrollY: 0,
      ignoreElements: el => ["shareOverlay", "pngShareTip", "shareRoBar"].includes(el.id)
    });
    if (restore) restore();
    const blob = await new Promise(r => canvas.toBlob(r, "image/png"));
    // 优先复制到剪贴板：微信/聊天窗口直接 Ctrl+V 发送
    let copied = false;
    try { await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]); copied = true; } catch (e) {}
    const dataUrl = canvas.toDataURL("image/png");
    const fname = title.replace(/[\\/:*?"<>|]/g, "").trim() + ".png";
    if (copied) {
      showTip(`<div style="font-size:15px;font-weight:700;color:#1A2A4A;margin-bottom:6px">✅ 图片已复制</div>
        <img src="${dataUrl}" style="width:100%;border:1px solid #e3e6ee;border-radius:8px">
        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px">
          <a download="${fname}" href="${dataUrl}" style="background:#f0f2f7;color:#1A2A4A;border-radius:8px;padding:8px 18px;cursor:pointer;font-size:13px;text-decoration:none">下载文件</a>
          <button onclick="document.getElementById('pngShareTip').remove()" style="background:#2f6fed;color:#fff;border:none;border-radius:8px;padding:8px 18px;cursor:pointer;font-size:13px">完成</button>
        </div>`, true);
    } else {
      const tryCopy = async () => {
        let ok = false;
        try { await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]); ok = true; } catch (e) {}
        const btn = document.getElementById("pngCopyBtn");
        if (btn) btn.textContent = ok ? "✅ 已复制，去聊天窗口粘贴" : "复制失败，请长按图片保存/转发";
        if (ok) setTimeout(() => { const t = document.getElementById("pngShareTip"); if (t) t.remove(); }, 1500);
      };
      let canShare = false;
      try { canShare = !!(navigator.canShare && navigator.canShare({ files: [new File([blob], fname, { type: "image/png" })] })); } catch (e) {}
      showTip(`<div style="font-size:15px;font-weight:700;color:#1A2A4A;margin-bottom:6px">🖼 图片已生成</div>
        <div style="font-size:12px;color:#7a8399;margin-bottom:10px">浏览器未自动复制。可点「复制图片」重试；手机上推荐「转发/分享」直接调起微信发送，或长按图片保存后转发。</div>
        <img src="${dataUrl}" style="width:100%;border:1px solid #e3e6ee;border-radius:8px">
        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px;flex-wrap:wrap">
          <button id="pngCopyBtn" onclick="_pngCopyRetry()" style="background:#2f6fed;color:#fff;border:none;border-radius:8px;padding:8px 18px;cursor:pointer;font-size:13px">复制图片</button>
          ${canShare ? `<button onclick="_pngShareRetry()" style="background:#07c160;color:#fff;border:none;border-radius:8px;padding:8px 18px;cursor:pointer;font-size:13px">转发/分享</button>` : ""}
          <a download="${fname}" href="${dataUrl}" style="background:#2f6fed;color:#fff;border-radius:8px;padding:8px 18px;cursor:pointer;font-size:13px;text-decoration:none">下载文件</a>
          <button onclick="document.getElementById('pngShareTip').remove()" style="background:#f0f2f7;color:#1A2A4A;border:none;border-radius:8px;padding:8px 18px;cursor:pointer;font-size:13px">关闭</button>
        </div>`, true);
      window._pngCopyRetry = tryCopy;
      window._pngShareRetry = async () => {
        try {
          const file = new File([blob], fname, { type: "image/png" });
          await navigator.share({ files: [file], title: title });
        } catch (e) {}
      };
    }
  } catch (e) {
    if (typeof restore === "function") { try { restore(); } catch (_e) {} }
    showTip(`<div style="font-size:15px;font-weight:700;color:#e64340;margin-bottom:6px">生成失败</div><div style="font-size:12px;color:#7a8399">${esc(String(e && e.message || e))}<br>可改用「🔗 分享」按钮发链接。</div>
      <div style="display:flex;justify-content:flex-end;margin-top:10px"><button onclick="document.getElementById('pngShareTip').remove()" style="background:#f0f2f7;color:#1A2A4A;border:none;border-radius:8px;padding:8px 18px;cursor:pointer;font-size:13px">关闭</button></div>`, true);
  }
};

// ============ 门店学习日报（2026-10-15 Rain）：二级汇总「📄 日报」按钮 ============
// 版式 = 22:20 夜间快照的竖版「门店学习报表」（_night_snapshot.js buildStoreHtml 同源）；
// 差异：实时读页面 data、门店可勾选、卡片在页内预览并可逐张快照复制（html2canvas，同 sharePng 体验）。
(function () {
  const DR_COURSE = new Set([1, 2, 7, 8, 10]); // 课程学习=课件/文件+视频（含表单，与夜间报表同口径）
  const DR_EXAM = new Set([4]);
  const DR_UP = new Set([5]);
  const DR_PASS = 80;
  const drNum = v => { const n = parseFloat(v); return isNaN(n) ? null : n; };

  function drStageRow(stage) {
    let cT = 0, cD = 0; const exams = []; const ups = [];
    let uT = 0, uP = 0, uWait = 0;
    let allDone = true; const times = [];
    for (const t of (stage.t || [])) {
      const name = t[0], ty = t[1], stt = t[2], score = drNum(t[3]), tm = t[5];
      const done = stt === "W";
      const hasTime = tm && tm !== "-";
      if (DR_EXAM.has(ty)) {
        const pass = done && score != null && score >= DR_PASS;
        exams.push({ name, stt, score, pass, wait: done && score == null });
        if (pass) { if (hasTime) times.push(tm); } else allDone = false;
      } else if (DR_UP.has(ty)) {
        uT++;
        // fix(10/27)：DYJ/待阅卷 = 已提交待老师打分 → 待审核，不是缺考（王雪松食安口诀案例）
        const wait = stt === "DYJ" || t[4] === "待阅卷" || (done && score == null);
        ups.push({ name, stt, score, done, wait });
        if (done && score != null) { uP++; if (hasTime) times.push(tm); }
        else if (!wait) allDone = false;
      } else {
        cT++;
        if (done) { cD++; if (hasTime) times.push(tm); } else allDone = false;
      }
    }
    const finish = allDone && times.length ? times.sort().pop() : null;
    return { name: stage.n || "", cT, cD, exams, ups, uT, uP, uWait, finish };
  }

  function drStoreCardHtml(plan, storeName, learners, generatedAt) {
    const _p2 = n => String(n).padStart(2, "0");
    const now = new Date();
    const snapAt = now.getFullYear() + "-" + _p2(now.getMonth() + 1) + "-" + _p2(now.getDate()) + " " + _p2(now.getHours()) + ":" + _p2(now.getMinutes());
    const periodEnd = plan.endDate || "";
    const joins = learners.map(e => String(e.joinDate || "").slice(0, 10)).filter(Boolean).sort();
    const periodStart = joins[0] || plan.startDate || "";
    const rowsOf = learners.map(e => {
      const det = (plan.empDetails || {})[String(e.employeeId)];
      return { emp: e, hasDetail: !!det, rows: det ? (det.stages || []).map(drStageRow) : [] };
    });
    const stageNames = rowsOf.find(r => r.rows.length) ? rowsOf.find(r => r.rows.length).rows.map(r => r.name) : [];
    const seqCn = ["①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩", "⑪", "⑫", "⑬", "⑭", "⑮"];
    const cellHtml = (r, sIdx) => {
      if (!r.hasDetail) return '<div style="color:#9aa1af;font-size:12px;padding:6px 0">暂无明细数据</div>';
      const row = r.rows[sIdx];
      if (!row) return '<div style="color:#9aa1af">—</div>';
      const lines = [];
      if (!row.cT) lines.push(["课程学习", "—", "na"]);
      else if (row.cD === row.cT) lines.push(["课程学习", row.cD + "/" + row.cT, "ok"]);
      else if (row.cD === 0) lines.push(["课程学习", "0/" + row.cT, "bad"]);
      else lines.push(["课程学习", row.cD + "/" + row.cT, "bad"]);
      if (!row.exams.length) lines.push(["考试", "—", "na"]);
      else for (const ex of row.exams) {
        if (ex.pass) lines.push(["考试", ex.name + " " + ex.score + "分", "ok"]);
        else if (ex.wait) lines.push(["考试", ex.name + " 待审核", "wait"]);
        else if (ex.stt === "W") lines.push(["考试", ex.name + " " + (ex.score != null ? ex.score + "分(未过)" : "未出分"), "bad"]);
        else lines.push(["考试", ex.name + " 缺考", "bad"]);
      }
      if (!row.uT) lines.push(["上传作业", "—", "na"]);
      else for (const up of row.ups) {
        // fix(10/28)：DYJ/待阅卷 是已提交待打分，必须先于 !done 判定，否则永远落「缺考」
        if (up.wait) lines.push(["上传作业", up.name + " 待审核", "wait"]);
        else if (!up.done) lines.push(["上传作业", up.name + " 缺考", "bad"]);
        else if (up.score >= DR_PASS) lines.push(["上传作业", up.name + " " + up.score + "分", "ok"]);
        else lines.push(["上传作业", up.name + " " + up.score + "分(未过)", "bad"]);
      }
      lines.push(["完成时间", row.finish ? row.finish.slice(5, 16) : "—", row.finish ? "time" : "na"]);
      return lines.map(l => '<div class="li"><span class="lb">' + l[0] + '</span><span class="v ' + l[2] + '">' + esc(l[1]) + "</span></div>").join("");
    };
    const bodyRows = [];
    for (let s = 0; s < stageNames.length; s++) {
      bodyRows.push('<tr><td class="stg">' + (seqCn[s] || s + 1) + " " + esc(stageNames[s]) + "</td>" +
        rowsOf.map(r => "<td>" + cellHtml(r, s) + "</td>").join("") + "</tr>");
    }
    if (!stageNames.length) bodyRows.push('<tr><td class="stg">—</td><td colspan="' + rowsOf.length + '" style="color:#9aa1af">暂无阶段数据</td></tr>');
    const W = Math.min(1400, 420 + rowsOf.length * 210);
    return '<div class="drcard" style="width:' + W + 'px;background:#fff;border:1px solid #e2e5ec;border-radius:12px;padding:16px 18px">' +
      '<div class="cap"><span class="t">' + esc(String(plan.planName || "多店加盟商培训").replace(/裂变/g, "多店")) + " · 门店学习报表</span>" +
      '<span class="s">数据生成 ' + esc((generatedAt || "").slice(5, 16)) + " · 快照 " + esc(snapAt.slice(5, 16)) + "</span></div>" +
      '<div class="hrow">' +
      '<div class="hcell"><p class="hl">门店名</p><p class="hv">' + esc(storeName || "—") + "</p></div>" +
      '<div class="hcell"><p class="hl">学习周期</p><p class="hv nw">' + esc(periodStart) + " ~ " + esc(periodEnd) + "</p></div>" +
      '<div class="hcell"><p class="hl">学员人数</p><p class="hv nw">' + learners.length + "</p></div></div>" +
      '<table><tr><th style="width:150px">阶段</th>' +
      rowsOf.map(r => "<th>姓名　" + esc(r.emp.empName || "") + "</th>").join("") +
      "</tr>" + bodyRows.join("") + "</table>" +
      '<div class="leg"><span><b style="color:#3B6D11">绿</b>=完成 / 考试≥' + DR_PASS + "分 / 审核通过</span>" +
      '<span><b style="color:#854F0B">黄</b>=已交待老师审核</span>' +
      '<span><b style="color:#A32D2D">红</b>=未完成 / 缺考</span>' +
      '<span><b style="color:#9aa1af">—</b>=本阶段无此项</span></div></div>';
  }

  const DR_CSS = ".drcard{font-family:'Microsoft YaHei',system-ui,sans-serif;color:#1A2A4A}" +
    ".drcard *{box-sizing:border-box;margin:0;padding:0}" +
    ".drcard .cap{display:flex;align-items:baseline;justify-content:space-between;margin-bottom:10px}" +
    ".drcard .cap .t{font-size:15px;font-weight:500}" +
    ".drcard .cap .s{font-size:11.5px;color:#8b93a3}" +
    ".drcard .hrow{display:grid;grid-template-columns:1.5fr 1.9fr .7fr;gap:8px;margin-bottom:10px}" +
    ".drcard .hcell{background:#f3f5f9;border-radius:8px;padding:7px 12px}" +
    ".drcard .hl{font-size:11.5px;color:#7a8399}" +
    ".drcard .hv{font-size:12.5px;font-weight:500;margin-top:1px}" +
    ".drcard .hv.nw{white-space:nowrap}" +
    ".drcard table{width:100%;border-collapse:collapse;table-layout:fixed}" +
    ".drcard th,.drcard td{border:1px solid #e2e5ec;padding:5px 9px;font-size:12px;vertical-align:top;text-align:left;white-space:normal;word-break:break-all}" +
    ".drcard th{background:#f3f5f9;font-weight:500}" +
    ".drcard .stg{font-weight:500;font-size:12px}" +
    ".drcard .li{display:flex;justify-content:space-between;gap:8px;padding:1px 0}" +
    ".drcard .lb{color:#98a0b0;font-size:11.5px;flex:none}" +
    ".drcard .v{font-size:12px;text-align:right}" +
    ".drcard .ok{color:#3B6D11;font-weight:500}.drcard .bad{color:#A32D2D;font-weight:500}" +
    ".drcard .wait{color:#854F0B;font-weight:500}.drcard .part{color:#185FA5;font-weight:500}.drcard .bad-incomplete{color:#A32D2D;font-weight:600}" +
    ".drcard .time{color:#1A2A4A}.drcard .na{color:#9aa1af}" +
    ".drcard .leg{display:flex;gap:12px;margin-top:9px;font-size:11.5px;color:#7a8399;flex-wrap:wrap}";

  window.openDailyReport = function () {
    const plans = plansInRange(state.cat);
    const p = plans[state.planIdx];
    if (!p) return;
    const emps = statEmpsOf(p);
    const byStore = new Map();
    emps.forEach(e => { const s = storeOf(e) || "无门店"; if (!byStore.has(s)) byStore.set(s, []); byStore.get(s).push(e); });
    const stores = [...byStore.keys()].sort((a, b) => a.localeCompare(b, "zh-CN"));
    let ov = document.getElementById("dailyReportOv");
    if (!ov) {
      ov = document.createElement("div"); ov.id = "dailyReportOv";
      ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.55);z-index:100000;display:flex;align-items:center;justify-content:center;padding:24px";
      document.body.appendChild(ov);
    }
    ov.onclick = e => { if (e.target === ov) ov.remove(); };
    ov.innerHTML = `<style>${DR_CSS}</style>
      <div style="background:#fff;border-radius:12px;max-width:560px;width:100%;max-height:88vh;display:flex;flex-direction:column" onclick="event.stopPropagation()">
        <div style="padding:16px 20px 10px;border-bottom:1px solid #eef0f5">
          <div style="font-size:15px;font-weight:700;color:#1A2A4A">📄 门店学习日报 · 选择门店</div>
          <div style="font-size:12px;color:#7a8399;margin-top:4px">${esc(p.planName || "")} · 实时读取当前数据，版式同每日门店学习报表</div>
        </div>
        <div style="padding:10px 20px;border-bottom:1px solid #eef0f5;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <button onclick="drToggleAll(true)" style="background:#f0f2f7;border:none;border-radius:6px;padding:4px 12px;cursor:pointer;font-size:12px">全选</button>
          <button onclick="drToggleAll(false)" style="background:#f0f2f7;border:none;border-radius:6px;padding:4px 12px;cursor:pointer;font-size:12px">清空</button>
          <span style="font-size:12px;color:#7a8399" id="drCount"></span>
        </div>
        <div style="padding:8px 20px;overflow:auto;flex:1" id="drStoreList">
          ${stores.map((s, i) => `<label style="display:flex;align-items:center;gap:8px;padding:7px 4px;border-bottom:1px dashed #eef0f5;cursor:pointer;font-size:13px;color:#1A2A4A">
            <input type="checkbox" class="drChk" value="${esc(s)}" ${stores.length === 1 ? "checked" : ""} onchange="drCountUpd()">
            <span style="flex:1">${esc(s)}</span><span style="color:#7a8399;font-size:12px">${byStore.get(s).length} 人</span></label>`).join("") || '<div style="color:#9aa1af;font-size:13px;padding:12px 0">无学员数据</div>'}
        </div>
        <div style="padding:12px 20px;border-top:1px solid #eef0f5;display:flex;justify-content:flex-end;gap:10px">
          <button onclick="document.getElementById('dailyReportOv').remove()" style="background:#f0f2f7;color:#1A2A4A;border:none;border-radius:8px;padding:8px 18px;cursor:pointer;font-size:13px">关闭</button>
          <button onclick="drGenerate()" style="background:#2f54eb;color:#fff;border:none;border-radius:8px;padding:8px 22px;cursor:pointer;font-size:13px">生成日报</button>
        </div>
      </div>`;
    drCountUpd();
  };
  window.drToggleAll = function (on) { document.querySelectorAll("#dailyReportOv .drChk").forEach(c => c.checked = on); drCountUpd(); };
  window.drCountUpd = function () {
    const n = document.querySelectorAll("#dailyReportOv .drChk:checked").length;
    const el = document.getElementById("drCount"); if (el) el.textContent = "已选 " + n + " 家门店";
  };
  window.drGenerate = async function () {
    const picked = [...document.querySelectorAll("#dailyReportOv .drChk:checked")].map(c => c.value);
    if (!picked.length) { alert("请先勾选至少一家门店"); return; }
    const plans = plansInRange(state.cat);
    const p = plans[state.planIdx];
    const emps = statEmpsOf(p);
    const byStore = new Map();
    emps.forEach(e => { const s = storeOf(e) || "无门店"; if (!byStore.has(s)) byStore.set(s, []); byStore.get(s).push(e); });
    const genAt = (typeof DATA !== "undefined" && DATA && DATA.generatedAt) || "";
    let ov = document.getElementById("dailyReportOv");
    ov.innerHTML = `<style>${DR_CSS}</style>
      <div style="background:#eef1f6;border-radius:12px;max-width:96vw;width:1460px;max-height:92vh;display:flex;flex-direction:column" onclick="event.stopPropagation()">
        <div style="padding:12px 18px;display:flex;align-items:center;gap:10px;border-bottom:1px solid #dde2ec;background:#fff;border-radius:12px 12px 0 0">
          <b style="font-size:14px;color:#1A2A4A">📄 门店学习日报（${picked.length} 家）</b>
          <span style="font-size:12px;color:#7a8399">点「快照」图片自动复制，聊天窗口 Ctrl+V 直接发</span>
          <span style="flex:1"></span>
          <button onclick="openDailyReport()" style="background:#f0f2f7;border:none;border-radius:6px;padding:5px 12px;cursor:pointer;font-size:12px">← 重选门店</button>
          <button onclick="document.getElementById('dailyReportOv').remove()" style="background:#f0f2f7;border:none;border-radius:6px;padding:5px 12px;cursor:pointer;font-size:12px">关闭</button>
        </div>
        <div id="drCards" style="overflow:auto;padding:16px;display:flex;flex-direction:column;gap:18px;align-items:flex-start">
          ${picked.map((s, i) => {
      const card = drStoreCardHtml(p, s, byStore.get(s) || [], genAt);
      return `<div style="display:flex;flex-direction:column;gap:6px;align-items:flex-start">
              <button onclick="drSnap(${i})" style="background:#2f54eb;color:#fff;border:none;border-radius:6px;padding:5px 14px;cursor:pointer;font-size:12px">📸 快照「${esc(s)}」</button>
              <div id="drCard${i}">${card}</div></div>`;
    }).join("")}
        </div></div>`;
    try { await window._loadHtml2canvas(); } catch (e) { /* 下载时再试一次 */ }
  };
  // 快照（与页内「🖼 快照」同款体验）：html2canvas 出图 → 复制剪贴板 → 弹预览（可重试复制）
  window.drSnap = async function (i) {
    const el = document.getElementById("drCard" + i);
    if (!el) return;
    const btn = el.parentElement.querySelector("button");
    const old = btn.textContent; btn.textContent = "⏳ 生成中…"; btn.disabled = true;
    const showTip = html => {
      let ov = document.getElementById("pngShareTip");
      if (!ov) { ov = document.createElement("div"); ov.id = "pngShareTip"; ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:100001;display:flex;align-items:center;justify-content:center;padding:24px"; document.body.appendChild(ov); }
      ov.onclick = e => { if (e.target === ov) ov.remove(); };
      ov.innerHTML = `<div style="background:#fff;border-radius:12px;max-width:640px;width:100%;padding:18px 20px;max-height:90vh;overflow:auto" onclick="event.stopPropagation()">${html}</div>`;
      return ov;
    };
    try {
      await window._loadHtml2canvas();
      const cv = await html2canvas(el.firstElementChild, { backgroundColor: "#ffffff", scale: 2, logging: false });
      const blob = await new Promise(r => cv.toBlob(r, "image/png"));
      const dataUrl = cv.toDataURL("image/png");
      const storeName = el.querySelector(".hcell .hv").textContent.trim();
      const fname = storeName.replace(/[\\/:*?"<>|]/g, "_") + "-门店学习报表.png";
      let copied = false;
      try { await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]); copied = true; } catch (e) {}
      if (copied) {
        showTip(`<div style="font-size:15px;font-weight:700;color:#1A2A4A;margin-bottom:6px">✅ 「${esc(storeName)}」图片已复制</div>
            <img src="${dataUrl}" style="width:100%;border:1px solid #e3e6ee;border-radius:8px">
          <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px">
            <button id="drCopyBtn" onclick="_drCopyRetry()" style="background:#2f6fed;color:#fff;border:none;border-radius:8px;padding:8px 18px;cursor:pointer;font-size:13px">重新复制</button>
            <button onclick="document.getElementById('pngShareTip').remove()" style="background:#f0f2f7;color:#1A2A4A;border:none;border-radius:8px;padding:8px 18px;cursor:pointer;font-size:13px">完成</button>
          </div>`);
      } else {
        showTip(`<div style="font-size:15px;font-weight:700;color:#1A2A4A;margin-bottom:6px">🖼 图片已生成</div>
          <div style="font-size:12px;color:#7a8399;margin-bottom:10px">浏览器未自动复制（剪贴板权限受限）。可点「复制图片」重试，或长按/右键图片保存后转发。</div>
          <img src="${dataUrl}" style="width:100%;border:1px solid #e3e6ee;border-radius:8px">
          <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px">
            <button id="drCopyBtn" onclick="_drCopyRetry()" style="background:#2f6fed;color:#fff;border:none;border-radius:8px;padding:8px 18px;cursor:pointer;font-size:13px">复制图片</button>
            <button onclick="document.getElementById('pngShareTip').remove()" style="background:#f0f2f7;color:#1A2A4A;border:none;border-radius:8px;padding:8px 18px;cursor:pointer;font-size:13px">完成</button>
          </div>`);
      }
      window._drCopyRetry = async () => {
        let ok = false;
        try { await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]); ok = true; } catch (e) {}
        const b = document.getElementById("drCopyBtn");
        if (b) b.textContent = ok ? "✅ 已复制，去聊天窗口粘贴" : "复制失败，请右键图片保存";
        if (ok) setTimeout(() => { const t = document.getElementById("pngShareTip"); if (t) t.remove(); }, 1500);
      };
      btn.textContent = old;
    } catch (e) { alert("生成图片失败：" + (e && e.message || e)); btn.textContent = old; }
    btn.disabled = false;
  };
})();

// ============ 晋升报名管理（2026-10-15 Rain）：子页签仅本机可见 ============
// 本机判定复用更新按钮 fix220 模式：探测 8767 看板管家 /ping，可达才显示「晋升报名管理」子页签；
// 其他电脑打开同一链接：无本机服务 → 页签不出现、分享链接带 promoSub=晋升报名 也会被强制回退。
// 数据 = Supabase puzzle_records（game=promo_signup，与 signup.html 报名页同源），本页可增/改/删。
(function () {
  const SB_URL = "https://furiqmhvflnjllrwfhyw.supabase.co/rest/v1/puzzle_records";
  const SB_KEY = "sb_publishable_bMQvqugXZvjgs9w5y_2ZJA_LETBEnjO";
  const DIRECT_STORES = ["广州佳润广场店","广州天河正佳广场店","广州海珠同创店","中山康华店","中山利和店","中山悦盈店","中山黄圃店","中山远洋城店","珠海横琴励骏庞都广场店"];
  const POSITIONS = ["转正","初级师傅","中级师傅","星级师傅","初级店长"];
  const sbHeaders = () => ({ "apikey": SB_KEY, "Authorization": "Bearer " + SB_KEY, "Content-Type": "application/json", "Prefer": "return=minimal" });
  const fmtT = ts => { const n = +ts; if (!n) return "—"; const d = new Date(n); const p = x => String(x).padStart(2, "0"); return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes()); };
  const parseName = raw => { try { const o = JSON.parse(raw); return { name: o.name || "", pos: o.position || "" }; } catch (e) { return { name: String(raw || ""), pos: "" }; } };

  // 本机服务探测（页面加载后异步进行，最多重试 5 次；探测成功即刷新页签）
  let tried = 0;
  function probeLocal() {
    tried++;
    fetch("http://localhost:8767/ping", { cache: "no-store" }).then(r => r.json()).then(j => {
      if (j && j.ok && !window._localSvc) { window._localSvc = true; if (state.tab === "员工培训/晋升") render(); }
    }).catch(async () => {
      /* 服务不在 → 通过常驻管家 8766 自动拉起 8767 后重探（10/16，免手动一键启动） */
      const ok = await psEnsureSvc();
      if (ok && !window._localSvc) { window._localSvc = true; if (state.tab === "员工培训/晋升") render(); }
      else if (tried < 5) setTimeout(probeLocal, 2500);
    });
  }
  probeLocal();

  function psErr(msg) {
    const el = document.getElementById("psErr");
    if (el) el.textContent = msg;
  }

  /* 确保本机 8767 服务在线：不在时通过常驻管家 8766 的 /wake 自动拉起。
     10/16 改快失败：探测各带 1.5s 超时；只有 8766 管家真的在本机应答才等待拉起，
     远端设备（无本机服务）1~3 秒内直接返回 false → CRUD 立即走 Supabase 直连。 */
  async function psEnsureSvc() {
    const ping = () => fetch("http://localhost:8767/ping", { cache: "no-store", signal: AbortSignal.timeout(1500) }).then(r => r.json()).then(j => !!(j && j.ok)).catch(() => false);
    const butler = () => fetch("http://localhost:8766/ping", { cache: "no-store", signal: AbortSignal.timeout(1500) }).then(r => r.json()).then(j => !!(j && (j.ok || j.status === "ok"))).catch(() => false);
    if (await ping()) return true;
    if (!(await butler())) return false; // 8766 管家也不在 → 不在本机，别等了
    try { await fetch("http://localhost:8766/wake?board=study", { cache: "no-store" }); } catch (e) {}
    for (let i = 0; i < 8; i++) { await new Promise(r => setTimeout(r, 1000)); if (await ping()) return true; }
    return false;
  }

  async function psLoad() {
    const box = document.getElementById("psList");
    if (!box) return;
    box.innerHTML = `<div style="color:#7a8399;font-size:13px;padding:14px 0">加载中…</div>`;
    try {
      await psEnsureSvc();
      /* 优先走本机 8767 代理（service key 仅在本机服务端）；失败降级直连 supabase */
      let r = await fetch("http://localhost:8767/api/promo_records").catch(() => null);
      if (r && r.ok) {
        const j = await r.json();
        if (!j.ok) throw new Error(j.msg || "代理返回失败");
        var rows = j.rows || [];
      } else {
        const r2 = await fetch(SB_URL + "?game=eq.promo_signup&select=id,store,name,time,errors&order=time.desc&limit=200", { headers: sbHeaders() });
        if (!r2.ok) throw new Error("HTTP " + r2.status);
        var rows = await r2.json();
      }
      if (typeof PS_ROWS !== "undefined") PS_ROWS = rows;
      window.PS_ROWS = rows;
      psFillMonths();
      psApply();
    } catch (e) {
      box.innerHTML = `<div style="color:#A32D2D;font-size:13px;padding:14px 0">名单加载失败：${esc(e.message || String(e))}<br><span style="color:#7a8399">本机到 Supabase 的网络（代理）可能不通，请检查代理节点后刷新重试；报名数据本身不受影响。</span></div>`;
    }
  }

  function psTable(rows) {
    const box = document.getElementById("psList");
    if (!box) return;
    if (!rows.length) { box.innerHTML = `<div style="color:#7a8399;font-size:13px;padding:14px 0">暂无提报记录（店长提交后自动出现在这里）</div>`; return; }
    box.innerHTML = `<table><tr><th>提报时间</th><th>门店</th><th>姓名</th><th>提报职位</th><th style="min-width:240px">学习地图学习（提报职位及之前全部地图）</th><th style="min-width:220px">学习任务学习（线上线下培训派发任务）</th><th style="width:160px">操作</th></tr>` +
      rows.map(r => {
        const p = parseName(r.name);
        const j = psJudge(r.store || "", p.name, p.pos);
        return `<tr data-psid="${r.id}"><td style="white-space:nowrap">${fmtT(r.time)}</td><td>${esc(r.store || "—")}</td><td>${esc(p.name)}</td><td>${esc(p.pos || "—")}</td>
          <td style="white-space:normal;word-break:break-all">${j.mapHtml}</td>
          <td style="white-space:normal;word-break:break-all">${j.asgHtml}</td>
          <td style="white-space:nowrap"><button class="btn" style="padding:3px 10px;font-size:12px" onclick="psShot('${r.id}',this)">🖼 快照</button>
          <button class="btn" style="padding:3px 10px;font-size:12px" onclick="psEdit('${r.id}')">编辑</button>
          <button class="btn" style="padding:3px 10px;font-size:12px;background:#fdecec;color:#A32D2D" onclick="psDel('${r.id}')">删除</button></td></tr>`;
      }).join("") + `</table>`;
  }

  /* ---- 学习进度判定（10/17 Rain 定稿口径）----
     符合晋升条件 = ①本职位之前的所有晋升地图全部学完且考核通过（≥80分）
     ②本职位地图除「待培训部安排考核」的晋升考核外全部完成。
     晋升考核未安排只提示不判❌；「学习任务学习」计划仅展示、不参与判定。 */
  function psNorm(s) { return String(s || "").replace(/[ \u3000\u00a0\u200b\u200c\u200d\ufeff]/g, "").trim(); }
  function psMapRank(n) {
    n = n || "";
    if (/初级学徒|转正/.test(n)) return 0;
    if (/学徒/.test(n)) return 1;
    if (/初级师傅/.test(n)) return 2;
    if (/中级师傅/.test(n)) return 3;
    if (/星级师傅/.test(n)) return 4;
    if (/初级店长/.test(n)) return 5;
    if (/店长/.test(n)) return 6;
    if (/资深店长/.test(n)) return 7;
    return 99; // 未识别名称的晋升地图一并计入
  }
  function psPosRank(p) {
    p = p || "";
    if (/初级学徒|转正/.test(p)) return 0;
    if (/学徒/.test(p)) return 1;
    if (/初级师傅/.test(p)) return 2;
    if (/中级师傅/.test(p)) return 3;
    if (/星级师傅/.test(p)) return 4;
    if (/初级店长/.test(p)) return 5;
    if (/店长/.test(p)) return 6;
    if (/资深店长/.test(p)) return 7;
    return 99; // 职位未识别 → 全部地图都算
  }
  const PS_PATH = ["初级学徒", "学徒", "初级师傅", "中级师傅", "星级师傅", "初级店长", "店长", "资深店长"];
  function psJudge(store, name, pos) {
    if (!name) return { cls: "na", mapHtml: `<span style="color:#9aa1af">—</span>`, asgHtml: `<span style="color:#9aa1af">—</span>` };
    const sN = psNorm(store), nN = psNorm(name), R = psPosRank(pos);
    const hits = [];
    (DATA.maps || []).forEach(mp => {
      if ((mp.categoryName || "") !== "晋升") return;
      const r = psMapRank(mp.mapName || "");
      // 晋升到某职位 = 之前层级（不含本职位）的全部地图都需完成（2026-10-15 Rain 定稿：晋升中级师傅→学到初级师傅即可）
      // 转正提报（R=0）：需完成「初级学徒」地图本身 → 用 r <= R；其余晋升沿用 r < R（不含本职位）
      const need = (pos && /转正/.test(pos)) ? r <= R : r < R;
      if (need) (mp.emps || []).forEach(e => {
        if (psNorm(e.employeeName) !== nN) return;
        const es = psNorm(e.storeName || "");
        if (!es || (es !== sN && sN.indexOf(es) < 0 && es.indexOf(sN) < 0)) return;
        hits.push({ mp, e, r });
      });
    });
    if (!hits.length) {
      /* fix(10/27)：未匹配时按姓名全局搜晋升地图（忽略门店），把实际找到的门店/地图报出来，
         避免「直营明细里有地图、提报却显示未匹配」时无从排查（主看板数据只在刷新时加载一次） */
      const found = [];
      (DATA.maps || []).forEach(mp => {
        if ((mp.categoryName || "") !== "晋升") return;
        (mp.emps || []).forEach(e => {
          if (psNorm(e.employeeName) !== nN) return;
          found.push((mp.mapName || "") + "@" + (e.storeName || "?"));
        });
      });
      if (found.length) return { cls: "na",
        mapHtml: `<span style="color:#b06000">学习地图中找到该员工：<b>${esc(found.join("、"))}</b>；提报门店「${esc(sN)}」与之不一致，请编辑提报或核对地图派发门店</span>`,
        asgHtml: `<span style="color:#9aa1af">—</span>` };
      return { cls: "na",
        mapHtml: `<span style="color:#9aa1af">未在学习地图匹配到该员工（核对姓名/门店；或该员工尚未派发晋升地图）</span>`,
        asgHtml: `<span style="color:#9aa1af">—</span>` };
    }
    // 按晋升路径排序：初级学徒→学徒→初级师傅→中级师傅→星级师傅→初级店长→店长→资深店长
    hits.sort((a, b) => (a.r - b.r) || ((+b.e.completionSchedule || 0) - (+a.e.completionSchedule || 0)));
    const dmEmps = (DATA.directMaps || {}).emps || {};
    let allDone = true;
    const mapSegs = [], taskLines = [];
    const empIds = new Set(hits.map(h => String(h.e.employeeId)));
    hits.forEach(({ mp, e }, hi) => {      const prog = +e.completionSchedule || 0;
      const mtasks = [];
      const rec = dmEmps[String(e.employeeId)];
      const mrec = rec && (rec.maps || []).find(m => String(m.mapId) === String(mp.mapId));
      if (mrec && (mrec.stages || []).length) {
        /* 只有路径最后一环（晋升到提报职位的考核）才算"待培训部安排考核"；前面地图的晋升考核直接忽略（10/15 朱骏锋纠偏） */
        const isGateMap = hi === hits.length - 1;
        var examPending = false;
        mrec.stages.forEach(st => (st.tasks || []).forEach(t => {
          const tn = t.taskName || "?";
          if (/晋升.*考核/.test(tn)) { if (isGateMap && String(t.status) !== "3") examPending = true; return; } /* 晋升考核/晋升初级师傅考核 等均≠员工未学 */
          if (String(t.status) !== "3") mtasks.push(esc((st.stageName || "") + "：" + tn + "（未完成）"));
          else {
            const sc = parseFloat(t.realScore);
            if (!isNaN(sc) && sc < 80 && /考核|考试|练习/.test(tn)) mtasks.push(esc((st.stageName || "") + "：" + tn + " " + sc + "分（未达标）"));
          }
        }));
        /* 10/17 Rain 定稿：「待培训部安排考核」不算不符合——晋升考核未安排只提示，不判❌ */
      }
      const mapOk = !mtasks.length;
      if (!mapOk) allDone = false;
      let seg = `<b style="cursor:pointer;text-decoration:underline dotted" onclick="psMapDetail('${String(e.employeeId).replace(/'/g, "")}','${String(mp.mapId).replace(/'/g, "")}','${esc(nN)}','${esc(sN)}')">${esc(mp.mapName || "")}</b> 进度 ${prog.toFixed(0)}% ${mapOk ? "✅" : "❌"}`;
      if (e.stageName && e.stageName !== "-" && !mapOk) seg += `（当前阶段：${esc(e.stageName)}）`;
      if (mtasks.length) seg += `<div style="color:#A32D2D;font-size:12px;margin-top:2px">${mtasks.join("<br>")}</div>`;
      else if (examPending) seg += `<div style="color:#B8860B;font-size:12px;margin-top:2px">晋升考核待培训部安排（不影响判定）</div>`;
      else if (!mrec && prog < 100) { seg += `<div style="color:#9aa1af;font-size:12px;margin-top:2px">非直营组学员，未完成任务明细需在学习地图后台查看</div>`; allDone = false; }
      mapSegs.push(seg);
    });
    /* 学习任务学习 = 「线上线下培训」类计划派发给该员工的学习情况：按计划列 已学/应学（2026-10-15 Rain 定稿，不列明细） */
    const asgSegs = [];
    (DATA.plans || []).forEach(p => {
      if ((p.category || p.categoryName || "") !== "线上线下培训") return;
      const pe = (p.emps || []).find(x => empIds.has(String(x.employeeId)) ||
        (psNorm(x.empName) === nN && (() => { const xs = psNorm(x.storeNames || ""); return xs && (xs === sN || sN.indexOf(xs) >= 0 || xs.indexOf(sN) >= 0); })()));
      if (!pe) return;
      const det = p.empDetails && p.empDetails[String(pe.employeeId)];
      let line;
      if (det && det.stages) {
        /* 只统计学习任务：剔除面授(3)/问卷(6)/练习(11)（2026-10-15 Rain：调查问卷这类不统计） */
        const ts = det.stages.reduce((a, s) => a.concat(s.t || []), []).filter(t => ![3, 6, 11].includes(+t[1]));
        const done = ts.filter(t => t[2] === "W").length;
        if (!ts.length) return; /* 剔除问卷等后无学习任务 → 整个计划不统计 */
        const ok = done >= ts.length;
        /* 10/17 Rain 定稿：晋升判定只看学习地图，学习任务计划仅展示不参与判定 */
        line = `<b style="cursor:pointer;text-decoration:underline dotted" onclick="psPlanDetail('${esc(String(pe.employeeId))}','${esc(String(p.planName || "")).replace(/'/g, "\\'")}')">${esc(p.planName || "")}</b> 已学 ${done}/${ts.length} ${ok ? "✅" : "❌"}`;
      } else {
        const ok = pe.trainingStatus === 2;
        /* 同上：计划整体未完成仅展示，不参与晋升判定 */
        line = `<b>${esc(p.planName || "")}</b> ${ok ? "已完成 ✅" : "整体未完成 ❌"}`;
      }
      asgSegs.push(line);
    });
    const asgHtml = asgSegs.length
      ? `<div style="font-size:12px;display:flex;flex-direction:column;gap:6px">${asgSegs.join("")}</div>`
      : `<span style="color:#9aa1af">暂无派发的学习任务</span>`;
    const verdict = allDone
      ? `<span style="color:#3B6D11;font-weight:600">符合晋升条件 ✅</span>`
      : `<span style="color:#A32D2D;font-weight:600">不符合晋升条件 ❌</span>`;
    return { cls: allDone ? "ok" : "bad",
      mapHtml: `${verdict}<div style="font-size:12px;display:flex;flex-direction:column;gap:6px;margin-top:6px">${mapSegs.join("")}</div>`,
      asgHtml };
  }

  window.psUnlock = function () {
    const v = (document.getElementById("psPin") || {}).value || "";
    const err = document.getElementById("psPinErr");
    if (v.split("").reverse().join("") !== PS_PIN_REV) { if (err) err.textContent = "密码不对，再试试"; return; }
    sessionStorage.setItem("psOk", "1");
    renderPromoSignup();
  };

  function psForm(title, rec) {
    const p = rec ? parseName(rec.name) : { name: "", pos: "" };
    let ov = document.getElementById("psFormOv");
    if (ov) ov.remove();
    ov = document.createElement("div"); ov.id = "psFormOv";
    ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:100000;display:flex;align-items:center;justify-content:center";
    ov.onclick = e => { if (e.target === ov) ov.remove(); };
    ov.innerHTML = `<div style="background:#fff;border-radius:12px;width:400px;max-width:92vw;padding:20px" onclick="event.stopPropagation()">
      <b style="font-size:15px;color:#1A2A4A">${esc(title)}</b>
      <div style="margin-top:14px;display:flex;flex-direction:column;gap:10px;font-size:13px">
        <label>门店<select id="psStore" style="margin-top:4px;width:100%;padding:9px;border:1px solid #E6E9F0;border-radius:8px">${DIRECT_STORES.map(s => `<option ${rec && rec.store === s ? "selected" : ""}>${esc(s)}</option>`).join("")}</select></label>
        <label>姓名<input id="psName" value="${esc(p.name)}" style="margin-top:4px;width:100%;padding:9px;border:1px solid #E6E9F0;border-radius:8px" /></label>
        <label>提报职位<select id="psPos" style="margin-top:4px;width:100%;padding:9px;border:1px solid #E6E9F0;border-radius:8px">${POSITIONS.map(s => `<option ${p.pos === s ? "selected" : ""}>${esc(s)}</option>`).join("")}</select></label>
      </div>
      <div id="psFormErr" style="color:#A32D2D;font-size:12px;margin-top:8px;min-height:16px"></div>
      <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:6px">
        <button onclick="document.getElementById('psFormOv').remove()" style="background:#f0f2f7;color:#1A2A4A;border:none;border-radius:8px;padding:8px 18px;cursor:pointer;font-size:13px">取消</button>
        <button id="psSaveBtn" style="background:#2f54eb;color:#fff;border:none;border-radius:8px;padding:8px 22px;cursor:pointer;font-size:13px">保存</button>
      </div></div>`;
    document.body.appendChild(ov);
    document.getElementById("psSaveBtn").onclick = async () => {
      const store = document.getElementById("psStore").value;
      const name = document.getElementById("psName").value.trim();
      const pos = document.getElementById("psPos").value;
      const errEl = document.getElementById("psFormErr");
      if (!name) { errEl.textContent = "请填写姓名"; return; }
      const btn2 = document.getElementById("psSaveBtn");
      btn2.disabled = true; btn2.textContent = "保存中…";
      try {
        await psEnsureSvc();
        let r, j;
        const viaProxy = rec
          ? { u: "http://localhost:8767/api/promo_upd", b: { id: rec.id, store, name: JSON.stringify({ name, position: pos }) } }
          : { u: "http://localhost:8767/api/promo_add", b: { store, name: JSON.stringify({ name, position: pos }), time: Date.now() } };
        r = await fetch(viaProxy.u, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(viaProxy.b) }).catch(() => null);
        j = r ? await r.json().catch(() => ({})) : null;
        if (!j || !j.ok) {
          if (rec) {
            r = await fetch(SB_URL + "?id=eq." + rec.id, { method: "PATCH", headers: sbHeaders(), body: JSON.stringify({ store, name: JSON.stringify({ name, position: pos }) }) });
          } else {
            r = await fetch(SB_URL, { method: "POST", headers: sbHeaders(), body: JSON.stringify({ game: "promo_signup", store, time: Date.now(), errors: 0, name: JSON.stringify({ name, position: pos }) }) });
          }
          if (!r.ok) { const t = await r.text(); throw new Error("HTTP " + r.status + " " + t.slice(0, 120)); }
        }
        ov.remove(); psErr(""); psLoad();
      } catch (e) {
        btn2.disabled = false; btn2.textContent = "保存";
        errEl.textContent = "保存失败：" + (e.message || e) + "（本机到 Supabase 网络可能不通）";
      }
    };
  }

  window.psAdd = function () { psForm("新增提报", null); };
  window.psEdit = function (id) {
    const rec = (window.PS_ROWS || []).find(r => String(r.id) === String(id));
    if (rec) psForm("编辑提报", rec);
  };
  window.psDel = async function (id) {
    if (!confirm("确定删除这条提报记录？删除后不可恢复。")) return;
    try {
      await psEnsureSvc();
      let r = await fetch("http://localhost:8767/api/promo_del", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }), signal: AbortSignal.timeout(3000) }).catch(() => null);
      let j = r ? await r.json().catch(() => ({})) : null;
      if (!j || !j.ok) {
        /* 直连 Supabase 匿名删除（RLS 已放行 DELETE，10/16 实测 204），网络抖动自动重试 3 次 */
        let last = null;
        for (let i = 0; i < 3; i++) {
          try {
            r = await fetch(SB_URL + "?id=eq." + id, { method: "DELETE", headers: sbHeaders(), signal: AbortSignal.timeout(15000) });
            if (r.ok) { last = null; break; }
            last = new Error("HTTP " + r.status + " " + (await r.text()).slice(0, 120));
          } catch (e) { last = e; }
          await new Promise(res => setTimeout(res, 4000));
        }
        if (last) throw last;
      }
      psErr(""); psLoad();
    } catch (e) { psErr("删除失败：" + (e.message || e)); }
  };

  // 计划学习明细弹窗（10/17：点击「学习任务学习」列粗体计划名查看该员工本计划任务明细）
  window.psPlanDetail = function (empId, planName) {
    let plan = null;
    (DATA.plans || []).forEach(p => {
      if ((p.planName || "") === planName && (p.category || p.categoryName || "") === "线上线下培训") plan = p;
    });
    const det = plan && plan.empDetails && plan.empDetails[String(empId)];
    let inner;
    if (!det || !det.stages) {
      inner = `<div style="color:#9aa1af;font-size:13px;padding:12px 0">该计划无本员工的任务明细数据（按整体状态展示）</div>`;
    } else {
      /* 按类别（考试/实操/视频/图文…）分组呈现（10/17 Rain） */
      const TYPE_ORDER = ["理论/考试", "实操", "视频", "图文", "表单", "练习", "其他"];
      const all = det.stages.reduce((a, s) => a.concat(s.t || []), []);
      const groups = {};
      all.forEach(t => {
        if ([3, 6, 11].includes(+t[1])) return; /* 面授/问卷/练习不统计 */
        const lbl = psTypeLabel(t[1]);
        (groups[lbl] = groups[lbl] || []).push(t);
      });
      let total = 0, doneN = 0;
      const secs = TYPE_ORDER.filter(l => groups[l]).map(l => {
        const items = groups[l];
        const okN = items.filter(t => t[2] === "W").length;
        total += items.length; doneN += okN;
        const lines = items.map(t => {
          const done = t[2] === "W";
          return `<div style="padding:3px 0 3px 14px;font-size:12.5px">· ${esc(t[0] || "?")} —— <span style="color:${done ? "#3B6D11" : "#A32D2D"};font-weight:600">${done ? "✅ 已完成" : "❌ 未完成"}</span></div>`;
        }).join("");
        return `<div style="margin-top:6px"><b style="font-size:12.5px;color:#1A2A4A">${l}：</b><span style="font-size:11.5px;color:#7a8399">已完成 ${okN}/${items.length}</span>${lines}</div>`;
      }).join("");
      inner = `<div style="font-size:12.5px;color:#1A2A4A;background:#f0f5ff;border:1px solid #dfe7f5;border-radius:8px;padding:8px 12px"><b>已完成任务：</b>${doneN}/${total}（面授/问卷/练习不统计）</div>${secs || `<div style="color:#9aa1af;font-size:13px;padding:8px 0">剔除后无学习任务</div>`}`;
    }
    let ov = document.getElementById("psMapOv");
    if (ov) ov.remove();
    ov = document.createElement("div"); ov.id = "psMapOv";
    ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:100002;display:flex;align-items:center;justify-content:center;padding:24px";
    ov.onclick = e => { if (e.target === ov) ov.remove(); };
    ov.innerHTML = `<div style="background:#fff;border-radius:12px;width:640px;max-width:94vw;max-height:86vh;overflow:auto;padding:20px" onclick="event.stopPropagation()">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px">
        <b style="font-size:15.5px;color:#1A2A4A">${esc(planName)} 任务明细</b>
        <div style="display:flex;gap:8px">
        <button onclick="psModalShot(this)" style="background:#185FA5;color:#fff;border:none;border-radius:8px;padding:6px 14px;cursor:pointer;font-size:13px">🖼 快照</button>
        <button onclick="document.getElementById('psMapOv').remove()" style="background:#f0f2f7;color:#1A2A4A;border:none;border-radius:8px;padding:6px 14px;cursor:pointer;font-size:13px">关闭</button>
        </div>
      </div>
      <div id="psMapCardBody" style="margin-top:12px;background:#fff;padding:6px">${inner}</div></div>`;
    document.body.appendChild(ov);
  };

  // 明细弹窗快照（10/17）：整卡 html2canvas 出图 → 复制剪贴板
  window.psModalShot = async function (btn) {
    const card = document.getElementById("psMapCardBody");
    if (!card || btn.disabled) return;
    const old = btn.textContent; btn.textContent = "⏳ 生成中…"; btn.disabled = true;
    const showTip = html => {
      let ov = document.getElementById("pngShareTip");
      if (!ov) { ov = document.createElement("div"); ov.id = "pngShareTip"; ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:100003;display:flex;align-items:center;justify-content:center;padding:24px"; document.body.appendChild(ov); }
      ov.onclick = e => { if (e.target === ov) ov.remove(); };
      ov.innerHTML = `<div style="background:#fff;border-radius:12px;max-width:720px;width:100%;padding:18px 20px;max-height:90vh;overflow:auto" onclick="event.stopPropagation()">${html}</div>`;
      return ov;
    };
    try {
      await window._loadHtml2canvas();
      const cv = await html2canvas(card, { backgroundColor: "#ffffff", scale: 2, logging: false });
      const blob = await new Promise(r => cv.toBlob(r, "image/png"));
      const dataUrl = cv.toDataURL("image/png");
      let copied = false;
      try { await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]); copied = true; } catch (e) {}
      showTip(`<div style="font-size:15px;font-weight:700;color:#1A2A4A;margin-bottom:6px">${copied ? "✅ 图片已复制" : "🖼 图片已生成"}</div>
        ${copied ? "" : `<div style="font-size:12px;color:#7a8399;margin-bottom:10px">浏览器未自动复制（剪贴板权限受限），可右键图片复制或保存后转发。</div>`}
        <img src="${dataUrl}" style="width:100%;border:1px solid #e3e6ee;border-radius:8px">
        <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px">
          <button onclick="document.getElementById('pngShareTip').remove()" style="background:#f0f2f7;color:#1A2A4A;border:none;border-radius:8px;padding:8px 18px;cursor:pointer;font-size:13px">完成</button>
        </div>`);
    } catch (e) { alert("生成图片失败：" + (e && e.message || e)); }
    btn.textContent = old; btn.disabled = false;
  };

  // 地图学习明细弹窗（10/17 Rain：点击管理表格里的黑体地图名查看该员工本地图完整学习情况）
  /* 任务类型 → 中文分类（10/17 Rain：明细弹窗按类别分组呈现，考试：/实操：/视频：…） */
  function psTypeLabel(ty) {
    ty = +ty;
    if (ty === 4) return "理论/考试";
    if (ty === 5) return "实操";
    if (ty === 2 || ty === 8) return "视频";
    if (ty === 1 || ty === 10) return "图文";
    if (ty === 3) return "面授";
    if (ty === 6) return "问卷";
    if (ty === 7) return "表单";
    if (ty === 11) return "练习";
    return "其他";
  }
  function psTaskLine(t, exam) {
    const done = String(t.status) === "3";
    const sc = parseFloat(t.realScore);
    const badScore = done && !isNaN(sc) && sc < 80 && /考核|考试|练习/.test(t.taskName || "");
    const stTxt = exam && !done ? "待安排考核" : (done ? (badScore ? "✗ 未通过" : "✅ 已完成") : "❌ 未完成");
    const stColor = done ? (badScore ? "#A32D2D" : "#3B6D11") : (exam ? "#B8860B" : "#A32D2D");
    const scTxt = done && !isNaN(sc) ? ` · <b style="color:${badScore ? "#A32D2D" : "#1A2A4A"}">${sc}分</b>` : "";
    const tmTxt = t.finishTime && t.finishTime !== "-" ? ` <span style="color:#9aa1af">(${esc(String(t.finishTime).slice(5, 16))})</span>` : "";
    return `<div style="padding:3px 0 3px 14px;font-size:12.5px">· ${esc(t.taskName || "?")} —— <span style="color:${stColor};font-weight:600">${stTxt}</span>${scTxt}${tmTxt}</div>`;
  }

  window.psMapDetail = function (empId, mapId, name, store) {
    const dmEmps = (DATA.directMaps || {}).emps || {};
    const rec = dmEmps[String(empId)];
    const mrec = rec && (rec.maps || []).find(m => String(m.mapId) === String(mapId));
    let prog = null, stageName = "";
    (DATA.maps || []).forEach(mp => {
      if ((mp.categoryName || "") !== "晋升" || String(mp.mapId) !== String(mapId)) return;
      const e = (mp.emps || []).find(x => String(x.employeeId) === String(empId));
      if (e) { prog = +e.completionSchedule || 0; stageName = e.stageName || ""; }
    });
    let inner;
    if (!mrec || !(mrec.stages || []).length) {
      inner = `<div style="color:#9aa1af;font-size:13px;padding:12px 0">非直营组学员，未完成任务明细需在学习地图后台查看${prog != null ? `（当前进度 ${prog.toFixed(0)}%）` : ""}</div>`;
    } else {
      /* 按阶段 → 类别（考试/实操/视频/图文…）分组呈现（10/17 Rain：别堆一起，人家看不懂） */
      const TYPE_ORDER = ["理论/考试", "实操", "视频", "图文", "面授", "表单", "问卷", "练习", "其他"];
      let total = 0, doneN = 0;
      const stageBlocks = mrec.stages.map(st => {
        const groups = {};
        (st.tasks || []).forEach(t => {
          const lbl = psTypeLabel(t.taskType);
          (groups[lbl] = groups[lbl] || []).push(t);
          total++; if (String(t.status) === "3") doneN++;
        });
        const secs = TYPE_ORDER.filter(l => groups[l]).map(l => {
          const items = groups[l];
          const okN = items.filter(t => String(t.status) === "3").length;
          const exam = l === "理论/考试";
          return `<div style="margin-top:6px"><b style="font-size:12.5px;color:#1A2A4A">${l}：</b><span style="font-size:11.5px;color:#7a8399">已完成 ${okN}/${items.length}</span>${items.map(t => psTaskLine(t, exam && /晋升.*考核/.test(t.taskName || ""))).join("")}</div>`;
        }).join("");
        const sOkN = (st.tasks || []).filter(t => String(t.status) === "3").length;
        return `<div style="margin-top:10px;padding:8px 10px;background:#f8f9fc;border-radius:8px">
          <b style="font-size:13px;color:#1A2A4A">${esc(st.stageName || "")}</b>
          <span style="font-size:11.5px;color:#7a8399;margin-left:8px">阶段任务已完成 ${sOkN}/${(st.tasks || []).length}</span>
          ${secs}</div>`;
      }).join("");
      inner = `<div style="font-size:12.5px;color:#1A2A4A;background:#f0f5ff;border:1px solid #dfe7f5;border-radius:8px;padding:8px 12px">
          <b>总进度：</b>${prog != null ? prog.toFixed(0) + "%" : "—"}　<b>已完成任务：</b>${doneN}/${total}${stageName && stageName !== "-" ? `　<b>当前阶段：</b>${esc(stageName)}` : ""}
        </div>${stageBlocks}`;
    }
    let ov = document.getElementById("psMapOv");
    if (ov) ov.remove();
    ov = document.createElement("div"); ov.id = "psMapOv";
    ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.5);z-index:100002;display:flex;align-items:center;justify-content:center;padding:24px";
    ov.onclick = e => { if (e.target === ov) ov.remove(); };
    const mpName = (mrec && mrec.mapName) || "";
    ov.innerHTML = `<div style="background:#fff;border-radius:12px;width:720px;max-width:94vw;max-height:86vh;overflow:auto;padding:20px" onclick="event.stopPropagation()">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:12px">
        <div>
          <b style="font-size:15.5px;color:#1A2A4A">${esc(name)} · ${esc(mpName || "学习地图")} 明细</b>
          <div style="font-size:12.5px;color:#7a8399;margin-top:4px">${esc(store || "")}${prog != null ? ` · 总进度 <b style="color:#1A2A4A">${prog.toFixed(0)}%</b>` : ""}${stageName && stageName !== "-" ? ` · 当前阶段：${esc(stageName)}` : ""}</div>
        </div>
        <div style="display:flex;gap:8px">
        <button onclick="psModalShot(this)" style="background:#185FA5;color:#fff;border:none;border-radius:8px;padding:6px 14px;cursor:pointer;font-size:13px">🖼 快照</button>
        <button onclick="document.getElementById('psMapOv').remove()" style="background:#f0f2f7;color:#1A2A4A;border:none;border-radius:8px;padding:6px 14px;cursor:pointer;font-size:13px">关闭</button>
        </div>
      </div>
      <div id="psMapCardBody" style="margin-top:12px;background:#fff;padding:6px">${inner}</div></div>`;
    document.body.appendChild(ov);
  };

  // 单行快照：带表头、不含「操作」列 → html2canvas 出图 → 复制剪贴板（同 drSnap 体验）
  window.psShot = async function (id, btn) {
    const srcTable = document.querySelector("#psList table");
    const row = srcTable && srcTable.querySelector(`tr[data-psid="${id}"]`);
    if (!row) return;
    const old = btn.textContent; btn.textContent = "⏳ 生成中…"; btn.disabled = true;
    const showTip = html => {
      let ov = document.getElementById("pngShareTip");
      if (!ov) { ov = document.createElement("div"); ov.id = "pngShareTip"; ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:100001;display:flex;align-items:center;justify-content:center;padding:24px"; document.body.appendChild(ov); }
      ov.onclick = e => { if (e.target === ov) ov.remove(); };
      ov.innerHTML = `<div style="background:#fff;border-radius:12px;max-width:720px;width:100%;padding:18px 20px;max-height:90vh;overflow:auto" onclick="event.stopPropagation()">${html}</div>`;
      return ov;
    };
    try {
      await window._loadHtml2canvas();
      // 克隆表格 → 只留该行 → 删掉「操作」列 → 离屏渲染
      const t = srcTable.cloneNode(true);
      Array.from(t.querySelectorAll("tr")).forEach(tr => { if (tr !== t.rows[0] && tr.getAttribute("data-psid") !== String(id)) tr.remove(); });
      Array.from(t.rows).forEach(tr => tr.deleteCell(-1)); // 去掉操作列
      const holder = document.createElement("div");
      holder.style.cssText = "position:fixed;left:0;top:0;z-index:-1;background:#ffffff;padding:14px;opacity:1;pointer-events:none";
      holder.appendChild(t);
      t.style.width = srcTable.offsetWidth - 160 + "px";
      t.style.borderCollapse = "collapse";
      document.body.appendChild(holder);
      try {
        const cv = await html2canvas(t, { backgroundColor: "#ffffff", scale: 2, logging: false });
        const blob = await new Promise(r => cv.toBlob(r, "image/png"));
        const dataUrl = cv.toDataURL("image/png");
        let copied = false;
        try { await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]); copied = true; } catch (e) {}
        showTip(`<div style="font-size:15px;font-weight:700;color:#1A2A4A;margin-bottom:6px">${copied ? "✅ 图片已复制" : "🖼 图片已生成"}</div>
          ${copied ? "" : `<div style="font-size:12px;color:#7a8399;margin-bottom:10px">浏览器未自动复制（剪贴板权限受限），可右键图片复制或保存后转发。</div>`}
          <img src="${dataUrl}" style="width:100%;border:1px solid #e3e6ee;border-radius:8px">
          <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px">
            <button onclick="document.getElementById('pngShareTip').remove()" style="background:#f0f2f7;color:#1A2A4A;border:none;border-radius:8px;padding:8px 18px;cursor:pointer;font-size:13px">完成</button>
          </div>`);
      } finally { holder.remove(); }
    } catch (e) { alert("生成图片失败：" + (e && e.message || e)); }
    btn.textContent = old; btn.disabled = false;
  };

  /* 密码门禁：PIN PX123（源码里倒序轻混淆，防随手点开；改 PIN 找 Rain 改这行） */
  const PS_PIN_REV = "321XP";
  function renderPromoSignup() {
    const el = document.getElementById("main");
    if (sessionStorage.getItem("psOk") !== "1") {
      el.innerHTML = `<div class="sec">
        <h3>晋升报名管理 <span class="badge b-blue">🔒 限授权人员</span></h3>
        <div style="font-size:12.5px;color:#7a8399;line-height:1.8;margin:10px 0">
          本板块含门店人员晋升数据，仅限培训部操作。请输入访问密码（本次打开期间记住，刷新页面需重输）。
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <input id="psPin" type="password" inputmode="numeric" placeholder="访问密码" style="width:160px;padding:9px 12px;border:1px solid #E6E9F0;border-radius:8px;font-size:13px" onkeydown="if(event.key==='Enter')psUnlock()" />
          <button class="btn" style="padding:9px 20px;background:#185FA5;color:#fff" onclick="psUnlock()">解锁</button>
          <span id="psPinErr" style="color:#A32D2D;font-size:12.5px"></span>
        </div></div>`;
      return;
    }
    el.innerHTML = `<div class="sec">
      <h3>晋升报名管理 <span class="badge b-blue">🔒 限授权人员</span></h3>
      <div style="font-size:12.5px;color:#7a8399;line-height:1.8;margin-bottom:10px">
        来源 = 店长在报名链接（<a href="signup.html" target="_blank" style="color:#185FA5">signup.html</a>）提交的提报，实时读取；本页可补录、修改、删除。<br>
        本页签需输入访问密码进入，其他设备不知道密码只能看到密码框，看不到任何数据。
      </div>
      <div style="display:flex;gap:10px;align-items:center;margin-bottom:8px;flex-wrap:wrap">
        <button class="btn" style="padding:7px 18px" onclick="psAdd()">＋ 新增提报</button>
        <button class="btn" style="padding:7px 18px;background:var(--line);color:var(--t1)" onclick="psLoad()">↻ 刷新</button>
        <select id="psMonth" onchange="psApply()" style="padding:6px 10px;font-size:13px;border:1px solid var(--line);border-radius:6px;background:var(--card);color:var(--t1)"></select>
        <button class="btn" style="padding:7px 18px;background:#185FA5;color:#fff" onclick="psRosterPick()">📋 晋升名单</button>
        <span id="psErr" style="color:#A32D2D;font-size:12.5px"></span>
      </div>
      <div id="psList"></div>
    </div>`;
    psLoad();
  }
  /* 月份筛选 + 晋升名单（2026-10-15 Rain） */
  window.psApply = function () {
    if (window.PS_MODE === "roster") { psRosterShow(); return; }
    const m = (document.getElementById("psMonth") || {}).value || "";
    const rows = (window.PS_ROWS || []).filter(r => psMonthOf(r.time) === m || !m);
    psTable(rows);
  };
  function psMonthOf(t) {
    const d = new Date(+t || t);
    return isNaN(d) ? "" : d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0");
  }
  function psFillMonths() {
    const sel = document.getElementById("psMonth");
    if (!sel) return;
    const cur = sel.value;
    const months = [...new Set((window.PS_ROWS || []).map(r => psMonthOf(r.time)).filter(Boolean))].sort().reverse();
    sel.innerHTML = `<option value="">全部月份</option>` + months.map(m => `<option value="${m}">${m}</option>`).join("");
    if (cur) sel.value = cur; else if (months.length) sel.value = months[0];
  }
  window.psRosterPick = function () {
    const m = (document.getElementById("psMonth") || {}).value || "";
    const rows = (window.PS_ROWS || []).filter(r => psMonthOf(r.time) === m || !m);
    if (!rows.length) { psErr("当前筛选月份没有提报记录"); return; }
    psErr("");
    const seen = new Set();
    const ppl = [];
    rows.forEach(r => {
      const p = parseName(r.name);
      const k = psNorm(p.name) + "@" + psNorm(r.store);
      if (!p.name || seen.has(k)) return;
      seen.add(k);
      ppl.push({ id: r.id, name: p.name, store: r.store || "—", pos: p.pos || "—", month: psMonthOf(r.time) });
    });
    const ov = document.createElement("div");
    ov.style.cssText = "position:fixed;inset:0;background:rgba(20,25,40,.45);z-index:9998;display:flex;align-items:center;justify-content:center";
    ov.innerHTML = `<div style="background:var(--card,#fff);border-radius:12px;padding:18px 20px;min-width:340px;max-width:440px;max-height:75vh;overflow:auto">
      <b style="font-size:14px">选择晋升名单人员</b>
      <div style="font-size:12px;color:#7a8399;margin:4px 0 10px">提报月份默认取当前筛选月份${m ? "（" + m + "）" : "（全部）"}</div>
      ${ppl.map((p, i) => `<label style="display:flex;gap:8px;align-items:center;padding:5px 2px;font-size:13px;cursor:pointer">
        <input type="checkbox" class="psRosterCk" value="${p.id}" ${i === 0 ? "" : ""}>
        <span>${esc(p.name)} <span style="color:#7a8399">· ${esc(p.store)} · ${esc(p.pos)}</span></span></label>`).join("")}
      <div style="display:flex;gap:10px;margin-top:14px;justify-content:flex-end">
        <button class="btn" style="padding:6px 16px;background:var(--line);color:var(--t1)" onclick="this.closest('div[position]').parentNode.remove()">取消</button>
        <button class="btn" style="padding:6px 16px;background:#185FA5;color:#fff" id="psRosterOk">确定</button>
      </div></div>`;
    ov.setAttribute("position", "fixed");
    document.body.appendChild(ov);
    ov.addEventListener("click", e => { if (e.target === ov) ov.remove(); });
    ov.querySelector("#psRosterOk").onclick = () => {
      const ids = new Set([...ov.querySelectorAll(".psRosterCk:checked")].map(c => c.value));
      ov.remove();
      if (!ids.size) { psErr("未勾选任何人员"); return; }
      window.PS_ROSTER = ppl.filter(p => ids.has(String(p.id)));
      window.PS_MODE = "roster";
      psRosterShow();
    };
  };
  function psRosterShow() {
    const box = document.getElementById("psList");
    if (!box) return;
    const list = window.PS_ROSTER || [];
    const m = (document.getElementById("psMonth") || {}).value || "";
    box.innerHTML = `<div style="display:flex;gap:10px;align-items:center;margin-bottom:8px">
        <b style="font-size:13.5px">📋 晋升名单（${list.length} 人）</b>
        <button class="btn" style="padding:4px 14px;font-size:12.5px;background:var(--line);color:var(--t1)" onclick="window.PS_MODE='';psApply()">← 返回报名名单</button>
        <button class="btn" style="padding:4px 14px;font-size:12.5px" onclick="psRosterShot(this)">🖼 快照</button>
      </div>
      <table id="psRosterTable"><tr><th>姓名</th><th>门店</th><th>提报月份</th><th>晋升职位</th></tr>` +
      list.map(p => `<tr><td>${esc(p.name)}</td><td>${esc(p.store)}</td><td>${esc(m || p.month)}</td><td>${esc(p.pos)}</td></tr>`).join("") +
      `</table>`;
  }
  // 晋升名单整表快照（含表头）→ html2canvas 出图 → 复制剪贴板
  window.psRosterShot = async function (btn) {
    const t0 = document.getElementById("psRosterTable");
    if (!t0 || btn.disabled) return;
    const old = btn.textContent; btn.textContent = "⏳ 生成中…"; btn.disabled = true;
    const showTip = html => {
      let ov = document.getElementById("pngShareTip");
      if (!ov) { ov = document.createElement("div"); ov.id = "pngShareTip"; ov.style.cssText = "position:fixed;inset:0;background:rgba(0,0,0,.6);z-index:100001;display:flex;align-items:center;justify-content:center;padding:24px"; document.body.appendChild(ov); }
      ov.onclick = e => { if (e.target === ov) ov.remove(); };
      ov.innerHTML = `<div style="background:#fff;border-radius:12px;max-width:720px;width:100%;padding:18px 20px;max-height:90vh;overflow:auto" onclick="event.stopPropagation()">${html}</div>`;
      return ov;
    };
    try {
      await window._loadHtml2canvas();
      const t = t0.cloneNode(true);
      const holder = document.createElement("div");
      holder.style.cssText = "position:fixed;left:0;top:0;z-index:-1;background:#ffffff;padding:14px;opacity:1;pointer-events:none";
      holder.appendChild(t);
      t.style.borderCollapse = "collapse";
      document.body.appendChild(holder);
      try {
        const cv = await html2canvas(t, { backgroundColor: "#ffffff", scale: 2, logging: false });
        const blob = await new Promise(r => cv.toBlob(r, "image/png"));
        const dataUrl = cv.toDataURL("image/png");
        let copied = false;
        try { await navigator.clipboard.write([new ClipboardItem({ "image/png": blob })]); copied = true; } catch (e) {}
        showTip(`<div style="font-size:15px;font-weight:700;color:#1A2A4A;margin-bottom:6px">${copied ? "✅ 图片已复制" : "🖼 图片已生成"}</div>
          ${copied ? "" : `<div style="font-size:12px;color:#7a8399;margin-bottom:10px">浏览器未自动复制（剪贴板权限受限），可右键图片复制或保存后转发。</div>`}
          <img src="${dataUrl}" style="width:100%;border:1px solid #e3e6ee;border-radius:8px">
          <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:10px">
            <button onclick="document.getElementById('pngShareTip').remove()" style="background:#f0f2f7;color:#1A2A4A;border:none;border-radius:8px;padding:8px 18px;cursor:pointer;font-size:13px">完成</button>
          </div>`);
      } finally { holder.remove(); }
    } catch (e) { alert("生成图片失败：" + (e && e.message || e)); }
    btn.textContent = old; btn.disabled = false;
  };
  window.renderPromoSignup = renderPromoSignup;
})();
