-- Keep attempt history monotonic even when SQL bypasses the application service.
-- The existing trigger already calls this function for every update or delete.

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

  if new.status = old.status
    or (old.status = 'CREATED' and new.status in ('RUNNING', 'CANCELLED'))
    or (old.status = 'RUNNING' and new.status in ('COMPLETED', 'PARTIAL', 'FAILED', 'TIMED_OUT', 'CANCELLED')) then
    return new;
  end if;

  raise exception 'invalid test attempt status transition from % to %', old.status, new.status
    using errcode = '55000';
end;
$$;

revoke all on function respiratory.protect_terminal_attempt() from public, anon, authenticated, service_role;
