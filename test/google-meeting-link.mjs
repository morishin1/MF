import assert from "node:assert/strict";
import {listEvents, exchangeCode, sameEmployeeAccount} from "../lib/google-oauth.js";
const employee={email:"Test@example.org",status:"active"};
let verified=false;
const event={id:"1",start:{date:"2026-12-01"},hangoutLink:"https://meet.google.com/abc-defg-hij"};
const original = globalThis.fetch;
try {
  globalThis.fetch=async url=>{
    if(url.includes("/userinfo"))return Response.json({email:employee.email,email_verified:verified});
    if(url.includes("/token"))return Response.json({access_token:"mock"});
    if(url.includes("pageToken="))return Response.json({items:[{...event,id:"2",hangoutLink:"javascript:alert(1)"}]});
    return Response.json({items:[event,{...event,status:"cancelled"}],nextPageToken:"next"});
  };
  assert.equal((await exchangeCode("test")).email,null);
  verified=true;
  const {email}=await exchangeCode("test");
  assert.equal(sameEmployeeAccount(employee,email),true);
  assert.equal(sameEmployeeAccount({...employee,status:"inactive"},email),false);
  assert.equal(sameEmployeeAccount(employee,"other@example.org"),false);
  const rows=await listEvents("mock",{from:"2026-12-01",to:"2026-12-05"});
  assert.equal(rows.length,2);
  assert.equal(rows[0].meetingUrl,event.hangoutLink);
  assert.equal(rows[1].meetingUrl,null);
  console.log("PASS verified company email, account status, pagination, cancellation and meeting links");
} finally {globalThis.fetch=original;}
