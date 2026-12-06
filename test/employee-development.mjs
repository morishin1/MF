import assert from "node:assert/strict";
import {DEVELOPMENT_TEMPLATE as T, developmentScore, normalizeDevelopmentTrial, loadEmployeeDevelopment} from "../lib/employee-development.js";
for(const role of ["individual","manager"]){assert.equal(T.criteria.reduce((s,c)=>s+c.weights[role],0),100);assert.equal(developmentScore(role,Object.fromEntries(T.criteria.map(c=>[c.key,{rating:4}]))).finalScore,100);assert.equal(developmentScore(role,{}).finalScore,null);assert.equal(developmentScore(role,Object.fromEntries(T.criteria.map(c=>[c.key,{rating:0}]))).finalScore,0);}
const ratings=Object.fromEntries(T.criteria.map((c,i)=>[c.key,{rating:[3,3,3,2,4,4][i],evidence:"根拠あり"}]));
assert.equal(developmentScore("manager",ratings).finalScore,81.3);
assert.equal(developmentScore("manager",{individual_outcome:{rating:0}}).checkedWeight,10);
assert.throws(()=>normalizeDevelopmentTrial({version:T.version,role:"individual",ratings:{individual_outcome:{rating:5,evidence:"根拠"}}}));
assert.throws(()=>normalizeDevelopmentTrial({version:T.version,role:"individual",ratings:{individual_outcome:{rating:2}}}));
assert.throws(()=>normalizeDevelopmentTrial({version:T.version,role:"manager",ratings}));
assert.equal(normalizeDevelopmentTrial({version:T.version,role:"manager",ratings,managerEvidence:Object.fromEntries(T.managerFields.map(([k])=>[k,"確認済み"]))}).score.finalScore,81.3);
assert.equal(await loadEmployeeDevelopment({}, "another-tenant", "emp"),null);
console.log("employee-development: score, unconfirmed, required evidence, tenant guard OK");
