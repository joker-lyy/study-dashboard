const fs=require('fs');
const D='E:/Rain/WB/WorkBuddy/工具制作/study-dashboard/';
let out='';
try{
  const m=JSON.parse(fs.readFileSync(D+'data/fission_feishu_map.json','utf8'));
  out+='=== fission_feishu_map ===\n'+JSON.stringify(m,null,1).slice(0,3000)+'\n';
}catch(e){out+='map err '+e.message+'\n';}
try{
  const st=JSON.parse(fs.readFileSync(D+'data/stores.json','utf8'));
  const s=JSON.stringify(st);
  out+='=== stores hits ===\n'+(s.match(/.{0,80}南宁.{0,80}/g)||[]).join('\n')+'\n';
}catch(e){out+='stores err '+e.message+'\n';}
// where does detail table come from in data.json for current fission plan
try{
  const d=JSON.parse(fs.readFileSync(D+'data/data.json','utf8'));
  const s=JSON.stringify(d);
  const hits=(s.match(/.{0,60}南宁.{0,60}/g)||[]).slice(0,10);
  out+='=== data.json hits ===\n'+hits.join('\n')+'\n';
}catch(e){out+='data err '+e.message+'\n';}
fs.writeFileSync(D+'_m.txt',out);
