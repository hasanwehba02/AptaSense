create or replace function respiratory.protect_terminal_attempt()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status in ('COMPLETED', 'PARTIAL', 'FAILED', 'TIMED_OUT', 'CANCELLED') then
    raise exception 'terminal test attempt is immutable' using errcode = '55000';
  end if;

  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

revoke all on function respiratory.protect_terminal_attempt() from public, anon, authenticated, service_role;
