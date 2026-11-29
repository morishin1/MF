import assert from 'node:assert/strict';
import {buildRenewalBoard} from '../lib/contract-renewal-board.js';
const today="2026-11-30";
const people=["expired","today","soon","missing","signed","later","perm","left","draft","changed","duplicate","short"].map(id=>({
 id,display_name:id,status:id==="left"?"left":"active",employment_type:id==="perm"?"正社員":"契約社員"
}));
const contract=(id,period_to,over={})=>({id:"c-"+id,employee_id:id,status:"active",fixed_term:true,period_from:"2026-11-01",period_to,...over});
const contracts=[contract("expired","2026-11-29"),contract("today","2026-11-30"),contract("soon","2026-12-29"),contract("signed","2026-12-14"),contract("later","2027-06-01"),
 contract("perm",null,{fixed_term:false}),contract("left","2026-11-30"),contract("draft","2026-11-30",{status:"draft"}),
 contract("changed","2026-12-01"),contract("duplicate","2026-12-10"),contract("duplicate","2026-12-20"),contract("short","2026-12-07",{period_from:"2026-12-01"})];
const m=(id,over={})=>({contract_id:"c-"+id,employee_id:id,kind:"renewal_decision",due_on:"2026-11-29",decision:"renew",...over});
const {rows}=buildRenewalBoard({people,contracts,today,milestones:[m("signed"),m("changed",{decision:"change"}),m("today",{dismissed_at:"2026-11-04"}),m("expired",{contract_id:"old"})]});
const row=id=>rows.find(x=>x.employeeId===id);
assert.equal(row("expired").group,"overdue");
assert.equal(row("today").daysLeft,0);
assert.equal(row("today").decision,null);
assert.equal(row("soon").group,"overdue"); // expected internal check day Nov 29
assert.equal(row("missing").group,"missing");
assert.equal(row("draft").group,"missing");
assert.equal(row("signed").group,"recorded");
assert.equal(row("changed").decision,"change");
assert.equal(row("later").group,"later");
assert.equal(row("perm"),undefined);
assert.equal(row("left"),undefined);
assert.match(row("duplicate").reason,/複数/);
assert.equal(row("short").reviewOn,"2026-12-01");
assert.equal(row("short").group,"soon");
console.log("OK: renewal dates, drafts, missing periods, decisions, and single-member grouping");
