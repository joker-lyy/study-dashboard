const fs=require('fs');
const D='E:/Rain/WB/WorkBuddy/工具制作/study-dashboard/';
const d=JSON.parse(fs.readFileSync(D+'data/data.json','utf8'));
const plans=(d.plans||[]).filter(p=>/裂变|加盟商培训/.test(p.planName||'') && /第七期|12/.test((p.startDate||'')+p.planName));
let out='';
// find plan with these employees
const all=(d.plans||[]);
for(const p of all){
  const emps=(p.emps||[]).filter(e=>/陆家杰|陆嘉良|陆艳萍/.test(e.empName||''));
  if(!emps.length) continue;
  if(!/2026-12/.test(p.startDate||'')) continue;
  out+='PLAN: '+p.planId+' '+p.planName+' '+p.startDate+'~'+p.endDate+' cat='+(p.categoryName||'')+'\n';
  for(const e of emps){
    out+='  emp '+e.empName+' store='+(e.storeName||e.store||'?')+' region='+(e.regionName||'')+'\n';
    const det=p.empDetails&&p.empDetails[String(e.employeeId)];
    if(!det){out+='    no empDetails\n';continue;}
    for(const s of (det.stages||[])){
      out+='    stage '+s.n+' tasks='+((s.tasks||[]).length)+' done='+((s.tasks||[]).filter(t=>t[2]==='W').length)+'\n';
    }
  }
}
fs.writeFileSync(D+'_probe2.txt', out||'no matching plan rows');
