-- Simulation-only policy: exact decimal boundaries, never clinical thresholds.
create unique index processing_config_one_active_per_panel_idx
on respiratory.processing_config (panel_type)
where status = 'ACTIVE';

do $$
declare
  config_id uuid := gen_random_uuid();
begin
  insert into respiratory.processing_config
    (id, panel_type, configuration_version, purpose, status)
  values
    (config_id, 'RESPIRATORY_8', 1, 'SIMULATION_ONLY', 'ACTIVE');

  insert into respiratory.processing_config_target
    (processing_config_id, panel_target_id, negative_max, positive_min)
  select config_id, id, 40.000, 60.000
  from respiratory.panel_target
  where panel_type = 'RESPIRATORY_8';
end;
$$;

create function respiratory.protect_processing_config()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' or old.status <> 'DRAFT'
    or exists (
      select 1 from respiratory.result_processing_run
      where processing_config_id = old.id
    ) then
    raise exception 'used or published processing configuration is immutable'
      using errcode = '55000';
  end if;

  if new.status = 'ACTIVE' and (
    select count(*)
    from respiratory.processing_config_target rule
    join respiratory.panel_target target on target.id = rule.panel_target_id
    where rule.processing_config_id = old.id
      and target.panel_type = old.panel_type
      and target.is_active
  ) <> 8 then
    raise exception 'active processing configuration requires exactly eight target rules'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger processing_config_immutable
before update or delete on respiratory.processing_config
for each row execute function respiratory.protect_processing_config();

create function respiratory.protect_processing_config_target()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  config_id uuid;
begin
  config_id := case when tg_op = 'INSERT' then new.processing_config_id else old.processing_config_id end;
  if (select status from respiratory.processing_config where id = config_id) <> 'DRAFT'
    or exists (
      select 1 from respiratory.result_processing_run
      where processing_config_id = config_id
    ) then
    raise exception 'published processing target rule is immutable'
      using errcode = '55000';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;

create trigger processing_config_target_immutable
before insert or update or delete on respiratory.processing_config_target
for each row execute function respiratory.protect_processing_config_target();

create function respiratory.validate_finalized_processing_run()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (
    select 1
    from respiratory.result_processing_run run
    where run.id = new.id and run.run_status = 'FINALIZED'
      and (select count(*) from respiratory.virus_result result where result.processing_run_id = run.id) <> 8
  ) then
    raise exception 'finalized processing run requires exactly eight results'
      using errcode = '23514';
  end if;
  return coalesce(new, old);
end;
$$;

create constraint trigger result_processing_run_exact_eight
after insert or update on respiratory.result_processing_run
deferrable initially deferred
for each row execute function respiratory.validate_finalized_processing_run();

create function respiratory.validate_display_processing_run()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.display_processing_run_id is not null and not exists (
    select 1
    from respiratory.result_processing_run run
    where run.id = new.display_processing_run_id
      and run.attempt_id = new.display_attempt_id
      and run.run_status = 'FINALIZED'
      and run.use_status = 'APPROVED'
  ) then
    raise exception 'display processing run must be finalized and approved'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create constraint trigger test_order_valid_display_run
after insert or update of display_attempt_id, display_processing_run_id on respiratory.test_order
deferrable initially deferred
for each row execute function respiratory.validate_display_processing_run();

create function respiratory.protect_displayed_processing_run()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if exists (
    select 1
    from respiratory.test_order test_order
    join respiratory.result_processing_run run
      on run.id = test_order.display_processing_run_id
    where run.id = new.id
      and (run.run_status <> 'FINALIZED' or run.use_status <> 'APPROVED')
  ) then
    raise exception 'displayed processing run must remain finalized and approved'
      using errcode = '23514';
  end if;
  return new;
end;
$$;

create constraint trigger result_processing_run_valid_display
after update of run_status, use_status on respiratory.result_processing_run
deferrable initially deferred
for each row execute function respiratory.protect_displayed_processing_run();

revoke all on function respiratory.protect_processing_config() from public, anon, authenticated, service_role;
revoke all on function respiratory.protect_processing_config_target() from public, anon, authenticated, service_role;
revoke all on function respiratory.validate_finalized_processing_run() from public, anon, authenticated, service_role;
revoke all on function respiratory.validate_display_processing_run() from public, anon, authenticated, service_role;
revoke all on function respiratory.protect_displayed_processing_run() from public, anon, authenticated, service_role;
