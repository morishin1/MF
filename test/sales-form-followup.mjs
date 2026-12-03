import assert from "node:assert/strict";
import { autoNext } from "../lib/sales.js";
import { isDueFormCall } from "../lib/sales-attack-board.js";
const now = new Date("2026-12-03T01:00:00Z");
assert.deepEqual(autoNext("form_sent", now), {next_action:"フォーム送信後の架電",next_action_on:"2026-12-10"});
assert.deepEqual(autoNext("sent", now), {next_action:"反応確認",next_action_on:"2026-12-08"});
const row = {stage:"sent",lastChannelKey:"form",next:"フォーム送信後の架電",nextDue:"2026-12-10"};
assert.equal(isDueFormCall(row,"2026-12-09"),false);
assert.equal(isDueFormCall(row,"2026-12-10"),true);
assert.equal(isDueFormCall(row,"2026-12-11"),true);
for (const patch of [{stage:"responded"},{stage:"scheduled"},{lastChannelKey:"mail"},{meetingStatus:"scheduling"},{lpAppliedAt:"2026-12-09"},{lpCandidate:true},{next:"様子見"},{nextDue:null}]) {
  assert.equal(isDueFormCall({...row,...patch},"2026-12-10"),false,JSON.stringify(patch));
}
assert.equal(isDueFormCall({...row,next:"再電話"},"2026-12-10"),true);
console.log("フォーム送信後の5営業日・架電対象判定 OK");
