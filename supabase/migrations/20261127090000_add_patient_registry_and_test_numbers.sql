create table respiratory.registered_patient (
  id uuid primary key default gen_random_uuid(),
  patient_number bigint generated always as identity unique,
  tc_lookup_key text not null unique check (tc_lookup_key ~ '^[0-9a-f]{64}$'),
  identity_check_key text not null check (identity_check_key ~ '^[0-9a-f]{64}$')
);

alter table respiratory.patient_reference
  add column registered_patient_id uuid references respiratory.registered_patient (id),
  add constraint registered_patient_branch_unique unique (integration_source_id, registered_patient_id);

alter table respiratory.test_order add column test_number bigint;
alter table respiratory.test_order disable trigger test_order_set_updated_at;
with numbered as (
  select id, row_number() over (order by ordered_at, id) as test_number
  from respiratory.test_order
)
update respiratory.test_order as current
set test_number = numbered.test_number from numbered where current.id = numbered.id;
alter table respiratory.test_order enable trigger test_order_set_updated_at;

create table respiratory.test_number_counter (
  singleton boolean primary key check (singleton),
  last_number bigint not null check (last_number >= 0)
);
insert into respiratory.test_number_counter (singleton, last_number)
select true, coalesce(max(test_number), 0) from respiratory.test_order;

create function respiratory.next_test_number() returns bigint
language sql security definer set search_path = ''
as $$
  update respiratory.test_number_counter
  set last_number = last_number + 1 where singleton
  returning last_number;
$$;

alter table respiratory.test_order
  alter column test_number set default respiratory.next_test_number(),
  alter column test_number set not null,
  add constraint test_order_number_unique unique (test_number);

revoke all on respiratory.test_number_counter from public, anon, authenticated, service_role, respiratory_runtime;
revoke all on respiratory.registered_patient from public, anon, authenticated, service_role;
grant select, insert on respiratory.registered_patient to respiratory_runtime;
revoke all on function respiratory.next_test_number() from public, anon, authenticated, service_role;
grant execute on function respiratory.next_test_number() to respiratory_runtime;
