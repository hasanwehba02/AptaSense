-- Terminal test attempts are immutable history. Active attempts may still make one
-- legal transition into a terminal state.

create function respiratory.protect_terminal_attempt()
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

create trigger test_attempt_terminal_immutable
before update or delete on respiratory.test_attempt
for each row execute function respiratory.protect_terminal_attempt();
