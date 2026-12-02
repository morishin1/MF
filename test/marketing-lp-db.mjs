// Ephemeral PostgreSQL (WASM), no network or production credentials.
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {PGlite} from "@electric-sql/pglite";
const db=new PGlite();
const read=name=>readFileSync(new URL("../db/"+name,import.meta.url),"utf8");
const [t,u,pr,other]=[1,2,3,4].map(n=>"00000000-0000-4000-8000-00000000000"+n);
try{
 await db.exec("create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create table auth.users(id uuid primary key); create table public.tenants(id uuid primary key)");
 await db.exec(read("proposal_marketing_pr_drafts.sql"));
 await db.exec("alter default privileges in schema public grant all on tables to service_role");
 await db.exec(read("proposal_marketing_lps.sql"));
 const privileges = (await db.query(`select
   has_table_privilege('service_role','gw_marketing_lps','update') as edit,
   has_table_privilege('service_role','gw_marketing_lps','delete') as remove,
   has_table_privilege('service_role','gw_marketing_lp_publication_log','insert') as log,
   has_table_privilege('service_role','gw_marketing_lp_publication_log','update') as rewrite_log,
   has_table_privilege('service_role','gw_marketing_lp_publication_log','truncate') as clear_log`)).rows[0];
 assert.deepEqual(privileges,{edit:true,remove:false,log:true,rewrite_log:false,clear_log:false});
 await db.query("insert into tenants values ($1),($2)",[t,other]);await db.query("insert into auth.users values ($1),($2)",[u,other]);
 await db.query("insert into gw_marketing_pr_drafts(id,tenant_id,created_by,updated_by) values ($1,$2,$3,$3)",[pr,t,u]);
 const insert=(site,slug,def=true,tenant=t,owner=u)=>db.query("insert into gw_marketing_lps(tenant_id,created_by,pr_id,site_id,slug,is_default,draft) values($1,$2,$3,$4,$5,$6,'{}') returning id",[tenant,owner,pr,site,slug,def]);
 const id=(await insert("corp","sample-event")).rows[0].id;
 await assert.rejects(insert("corp","other-event"),{code:"23505"});
 await assert.rejects(insert("corp","sample-event",false),{code:"23505"});
 await insert("space","sample-event");await insert("corp","other-event",false);
 await assert.rejects(insert("corp","third-event",false,other),{code:"23503"});
 await assert.rejects(insert("corp","third-event",false,t,other),{code:"23503"});
 await db.query("update gw_marketing_lps set published=draft, published_version=draft_version, published_at=now(),state='live',approved_by=$2,verified_at=now(),version=2 where id=$1",[id,u]);
 await db.query("update gw_marketing_lps set draft=$2,version=3,draft_version=3 where id=$1 and version=2",[id,JSON.stringify({title:"new title"})]);
 const stale=await db.query("update gw_marketing_lps set draft='{}' where id=$1 and version=2 returning id",[id]);assert.equal(stale.rows.length,0);
 const snapshot=(await db.query("select draft,published from gw_marketing_lps where id=$1",[id])).rows[0];assert.equal(snapshot.draft.title,"new title");assert.deepEqual(snapshot.published,{});
 await db.query("update gw_marketing_lps set published=null,published_version=null,published_at=null,state='stopped',version=4 where id=$1",[id]);
 await assert.rejects(insert("corp","sample-event",false),{code:"23505"});
 for(const role of ["anon","authenticated"]){
  await db.exec("set role "+role);
  await assert.rejects(db.query("select draft from gw_marketing_lps"),{code:"42501"});
  await assert.rejects(db.query("delete from gw_marketing_lps"),{code:"42501"});
  await db.exec("reset role");
 }
 assert.equal((await db.query("select relrowsecurity from pg_class where relname='gw_marketing_lps'")).rows[0].relrowsecurity,true);
 console.log("Isolated PostgreSQL: migrations, tenant/owner FK, route and default uniqueness, version guard, snapshot isolation, stopping and direct access passed");
}finally{await db.close();}
