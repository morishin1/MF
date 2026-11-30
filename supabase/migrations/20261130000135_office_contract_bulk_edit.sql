-- Patches are produced by the Office API after checking each row's workflow and
-- permission rules. Re-check every selected revision under locks, even on a no-op.
create function public.gw_office_apply_contract_batch(p_tenant uuid,p_actor uuid,p_items jsonb)
returns integer language plpgsql security invoker set search_path='' as $$
declare
  item record;
  current_row public.gw_office_contract_cases;
  edited public.gw_office_contract_cases;
  changed integer:=0;
begin
  for item in select * from jsonb_to_recordset(p_items) as i(id uuid,revision integer,patch jsonb) order by id
  loop
    select * into current_row from public.gw_office_contract_cases
      where tenant_id=p_tenant and id=item.id for update;
    if current_row.id is null or current_row.revision is distinct from item.revision then
      raise exception using errcode='40001',message='contract_revision_conflict';
    end if;
    if item.patch='{}'::jsonb then continue; end if;
    select * into edited from jsonb_populate_record(current_row,item.patch);
    update public.gw_office_contract_cases set
      due_on=edited.due_on,renewal=edited.renewal,state=edited.state,needs_signature=edited.needs_signature,
      prepared_at=edited.prepared_at,prepared_by=edited.prepared_by,sent_file_id=edited.sent_file_id,
      sent_at=edited.sent_at,signed_at=edited.signed_at,legalsign_signer_url=edited.legalsign_signer_url,
      archived_at=edited.archived_at,archived_by=edited.archived_by,updated_at=now(),updated_by=p_actor,
      revision=revision+1 where id=current_row.id and tenant_id=p_tenant;
    changed:=changed+1;
  end loop;
  return changed;
end $$;
revoke all on function public.gw_office_apply_contract_batch(uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.gw_office_apply_contract_batch(uuid,uuid,jsonb) to service_role;
notify pgrst,'reload schema';
