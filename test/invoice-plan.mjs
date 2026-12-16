import assert from "node:assert/strict";
import { parseMonthTab,candidates } from "../lib/invoice-sheet.js";
const row={employeeName:"例 示",engagementKind:"bp"};
for(const kind of ["PP","BP"]){
  const pp=kind==="PP";
  const head=[],line=[];
  head[pp?4:6]="技術者名";
  head[pp?6:9]=pp?"請求書\n作成済":"請求書\n作成完了";
  head[pp?2:3]=pp?"請求書":"請求書\n送付済み";
  head[pp?13:16]="請求書提出期限";
  line[pp?4:6]="例　示";
  line[pp?6:9]="TRUE";
  line[pp?2:3]=false;
  line[pp?13:16]="第三営業日";
  const source=[...Array(pp?3:2),head,line];
  const tab=parseMonthTab(kind,source);
  const r={...row,engagementKind:kind.toLowerCase()};
  assert.deepEqual(candidates([r],tab),[{kind,line:pp?5:4,created:"済",sent:"未",rule:"第三営業日"}]);
  assert.deepEqual(candidates([r,r],tab),[null,null]);
  assert.deepEqual(candidates([r],parseMonthTab(kind,[...source,line])),[null]);
  assert.throws(()=>parseMonthTab(kind,[[]]));
}
