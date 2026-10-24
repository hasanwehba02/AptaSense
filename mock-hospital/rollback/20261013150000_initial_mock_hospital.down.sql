-- Disposable local databases only. Removes every synthetic mock-patient row.

drop schema if exists mock_hospital cascade;

do $$
declare
  member_name text;
begin
  if exists (select 1 from pg_roles where rolname = 'mock_hospital_runtime') then
    for member_name in
      select member.rolname
      from pg_auth_members membership
      join pg_roles granted_role on granted_role.oid = membership.roleid
      join pg_roles member on member.oid = membership.member
      where granted_role.rolname = 'mock_hospital_runtime'
    loop
      execute format('revoke mock_hospital_runtime from %I', member_name);
    end loop;
    drop role mock_hospital_runtime;
  end if;
end
$$;
