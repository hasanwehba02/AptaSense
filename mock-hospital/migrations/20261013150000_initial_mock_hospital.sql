-- Synthetic mock-hospital database. Never load real patient records here.

create schema mock_hospital;
revoke all on schema mock_hospital from public;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'mock_hospital_runtime') then
    create role mock_hospital_runtime nologin nosuperuser nocreatedb nocreaterole noinherit;
  end if;
end
$$;

grant usage on schema mock_hospital to mock_hospital_runtime;

create table mock_hospital.patient (
  id uuid primary key default gen_random_uuid(),
  external_patient_id text not null unique,
  display_name text not null,
  date_of_birth date not null,
  status text not null default 'ACTIVE',
  synthetic boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint patient_external_id_format check (external_patient_id ~ '^SYNTH-[0-9]{4}$'),
  constraint patient_display_name_synthetic check (display_name ~ '^Synthetic Patient [A-Z]+$'),
  constraint patient_status_valid check (status in ('ACTIVE', 'INACTIVE')),
  constraint patient_must_be_synthetic check (synthetic = true)
);

grant select on mock_hospital.patient to mock_hospital_runtime;
revoke all on all tables in schema mock_hospital from public;
revoke all on all sequences in schema mock_hospital from public;
