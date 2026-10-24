-- Development rollback for the initial platform schema.
-- Run only against a disposable database. It removes every platform-owned row.

drop schema if exists respiratory cascade;

do $$
begin
  if exists (select 1 from pg_roles where rolname = 'respiratory_runtime') then
    drop role respiratory_runtime;
  end if;
end
$$;
