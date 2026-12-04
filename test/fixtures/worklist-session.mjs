// A synthetic tenant used by browser tests and the interactive review deployment.
export async function workSession(db) {
  const tenant=crypto.randomUUID();
  const people=["森田（サンプル）","池永（サンプル）","今福（サンプル）"].map(display_name=>({
    id:crypto.randomUUID(),user:crypto.randomUUID(),display_name,department:"業務",status:"active"
  }));
  const query=async(sql,args=[]) => (await db.query(sql,args)).rows;
  await query("insert into tenants values ($1)",[tenant]);
  for(const p of people) await query("insert into gw_employees(id,tenant_id,user_id,display_name,status) values ($1,$2,$3,$4,'active')",
    [p.id,tenant,p.user,p.display_name]);
  await db.exec("set role service_role");
  async function list(person,done) {
    const tasks=await query(`select t.id,t.title,coalesce(t.body,'') as note,t.assignee_id as owner,e.display_name as name,
      to_char(t.due_on,'YYYY-MM-DD') as due,t.status,t.created_at as created,t.updated_at::text as version,
      t.planned_starts_at as start,t.planned_ends_at as end,t.category='Slack依頼' as slack,t.link,
      (t.assignee_id=$2 or t.created_by=$3) as "canEdit",(t.status<>'done' and (t.assignee_id=$2 or t.created_by=$3)) as "canAssign"
      from gw_tasks t left join gw_employees e on t.assignee_id=e.id where t.tenant_id=$1 and
      t.status=any($4::text[]) order by t.created_at desc,t.id`,[tenant,person.id,person.user,done?["done"]:["todo","doing"]]);
    return {tasks,more:false,readonly:false};
  }
  async function write(person,body,data) {
    const [result]=await query("select gw_work_task($1,$2,false,$3,$4,$5,$6)::text as version",
      [tenant,person.user,body.action,body.id,body.version||null,JSON.stringify(data)]);
    return {id:body.id,version:result.version};
  }
  return {tenant,people,query,list,write};
}
