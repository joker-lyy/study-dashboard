const a = require("E:/Rain/WB/WorkBuddy/工具制作/study-dashboard/data/archive.json");
const ps = (a.plans || []).map(p => p.planId + " " + p.planName + " " + p.startDate);
require("fs").writeFileSync("E:/Rain/WB/WorkBuddy/工具制作/study-dashboard/_arch_list.txt", ps.join("\n") + "\narchive total: " + (a.plans || []).length + "\nkeys: " + Object.keys(a).join(","));
