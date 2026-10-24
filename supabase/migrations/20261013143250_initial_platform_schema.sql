-- Respiratory testing platform schema.
-- This database stores synthetic/research testing data only. Patient demographics
-- remain in the separately owned hospital system.

create schema respiratory;

revoke all on schema respiratory from public, anon, authenticated, service_role;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'respiratory_runtime') then
    create role respiratory_runtime nologin nosuperuser nocreatedb nocreaterole noinherit;
  end if;
end
$$;

grant usage on schema respiratory to respiratory_runtime;

create function respiratory.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = statement_timestamp();
  return new;
end;
$$;

revoke all on function respiratory.set_updated_at() from public, anon, authenticated, service_role;

create function respiratory.reject_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% is append-only', tg_table_name using errcode = '55000';
end;
$$;

revoke all on function respiratory.reject_mutation() from public, anon, authenticated, service_role;

create table respiratory.integration_source (
  id uuid primary key default gen_random_uuid(),
  source_code text not null unique,
  name text not null,
  source_type text not null,
  status text not null default 'ACTIVE',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint integration_source_code_format check (source_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  constraint integration_source_name_length check (char_length(btrim(name)) between 1 and 200),
  constraint integration_source_type_valid check (source_type in ('MOCK_HOSPITAL', 'HOSPITAL_API')),
  constraint integration_source_status_valid check (status in ('ACTIVE', 'DISABLED'))
);

create trigger integration_source_set_updated_at
before update on respiratory.integration_source
for each row execute function respiratory.set_updated_at();

create table respiratory.patient_reference (
  id uuid primary key default gen_random_uuid(),
  integration_source_id uuid not null,
  external_patient_id text not null,
  created_at timestamptz not null default now(),
  constraint patient_reference_source_patient_unique unique (integration_source_id, external_patient_id),
  constraint patient_reference_id_source_unique unique (id, integration_source_id),
  constraint patient_reference_external_id_length check (char_length(btrim(external_patient_id)) between 1 and 256),
  constraint patient_reference_source_fk foreign key (integration_source_id)
    references respiratory.integration_source (id) on delete restrict
);

create table respiratory.app_user (
  id uuid primary key default gen_random_uuid(),
  identity_provider text not null,
  external_subject text not null,
  display_name text not null,
  email text,
  status text not null default 'ACTIVE',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint app_user_identity_unique unique (identity_provider, external_subject),
  constraint app_user_identity_provider_length check (char_length(btrim(identity_provider)) between 1 and 100),
  constraint app_user_external_subject_length check (char_length(btrim(external_subject)) between 1 and 255),
  constraint app_user_display_name_length check (char_length(btrim(display_name)) between 1 and 200),
  constraint app_user_email_length check (email is null or char_length(email) between 3 and 320),
  constraint app_user_status_valid check (status in ('ACTIVE', 'DISABLED'))
);

create trigger app_user_set_updated_at
before update on respiratory.app_user
for each row execute function respiratory.set_updated_at();

create table respiratory.user_role (
  user_id uuid not null,
  role_code text not null,
  created_at timestamptz not null default now(),
  primary key (user_id, role_code),
  constraint user_role_code_valid check (role_code in ('DOCTOR', 'TEST_OPERATOR', 'ADMIN')),
  constraint user_role_user_fk foreign key (user_id)
    references respiratory.app_user (id) on delete restrict
);

create table respiratory.user_integration_access (
  user_id uuid not null,
  integration_source_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (user_id, integration_source_id),
  constraint user_integration_access_user_fk foreign key (user_id)
    references respiratory.app_user (id) on delete restrict,
  constraint user_integration_access_source_fk foreign key (integration_source_id)
    references respiratory.integration_source (id) on delete restrict
);

create table respiratory.test_order (
  id uuid primary key default gen_random_uuid(),
  integration_source_id uuid not null,
  patient_reference_id uuid not null,
  ordered_by_user_id uuid,
  external_order_id text,
  panel_type text not null default 'RESPIRATORY_8',
  priority text not null default 'ROUTINE',
  status text not null default 'REQUESTED',
  latest_outcome text,
  version bigint not null default 1,
  ordered_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by_user_id uuid,
  close_reason text,
  cancelled_at timestamptz,
  cancelled_by_user_id uuid,
  cancellation_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint test_order_id_source_unique unique (id, integration_source_id),
  constraint test_order_external_id_length check (external_order_id is null or char_length(btrim(external_order_id)) between 1 and 256),
  constraint test_order_panel_valid check (panel_type = 'RESPIRATORY_8'),
  constraint test_order_priority_valid check (priority in ('ROUTINE', 'URGENT')),
  constraint test_order_status_valid check (status in ('REQUESTED', 'IN_PROGRESS', 'COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED', 'CLOSED')),
  constraint test_order_latest_outcome_valid check (latest_outcome is null or latest_outcome in ('COMPLETE', 'PARTIAL', 'FAILED')),
  constraint test_order_version_positive check (version > 0),
  constraint test_order_cancel_fields_consistent check (
    (cancelled_at is null and cancelled_by_user_id is null and cancellation_reason is null)
    or (cancelled_at is not null and cancelled_by_user_id is not null and cancellation_reason is not null and char_length(btrim(cancellation_reason)) between 1 and 1000)
  ),
  constraint test_order_cancelled_state_has_metadata check (status <> 'CANCELLED' or cancelled_at is not null),
  constraint test_order_close_fields_consistent check (
    (closed_at is null and closed_by_user_id is null and close_reason is null)
    or (closed_at is not null and closed_by_user_id is not null and close_reason is not null and char_length(btrim(close_reason)) between 1 and 1000)
  ),
  constraint test_order_closed_state_has_metadata check (status <> 'CLOSED' or closed_at is not null),
  constraint test_order_source_fk foreign key (integration_source_id)
    references respiratory.integration_source (id) on delete restrict,
  constraint test_order_patient_source_fk foreign key (patient_reference_id, integration_source_id)
    references respiratory.patient_reference (id, integration_source_id) on delete restrict,
  constraint test_order_ordered_by_fk foreign key (ordered_by_user_id)
    references respiratory.app_user (id) on delete restrict,
  constraint test_order_closed_by_fk foreign key (closed_by_user_id)
    references respiratory.app_user (id) on delete restrict,
  constraint test_order_cancelled_by_fk foreign key (cancelled_by_user_id)
    references respiratory.app_user (id) on delete restrict
);

create unique index test_order_source_external_order_unique
on respiratory.test_order (integration_source_id, external_order_id)
where external_order_id is not null;

create index test_order_patient_ordered_at_idx
on respiratory.test_order (patient_reference_id, ordered_at desc);

create index test_order_status_ordered_at_idx
on respiratory.test_order (status, ordered_at);

create trigger test_order_set_updated_at
before update on respiratory.test_order
for each row execute function respiratory.set_updated_at();

create table respiratory.order_submission (
  id uuid primary key default gen_random_uuid(),
  integration_source_id uuid not null,
  idempotency_key text not null,
  request_hash text not null,
  test_order_id uuid not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  constraint order_submission_source_key_unique unique (integration_source_id, idempotency_key),
  constraint order_submission_idempotency_key_length check (char_length(idempotency_key) between 1 and 200),
  constraint order_submission_request_hash_format check (request_hash ~ '^[0-9a-f]{64}$'),
  constraint order_submission_expiry_valid check (expires_at is null or expires_at > created_at),
  constraint order_submission_source_fk foreign key (integration_source_id)
    references respiratory.integration_source (id) on delete restrict,
  constraint order_submission_order_source_fk foreign key (test_order_id, integration_source_id)
    references respiratory.test_order (id, integration_source_id) on delete restrict
);

create table respiratory.test_sample (
  id uuid primary key default gen_random_uuid(),
  test_order_id uuid not null,
  integration_source_id uuid not null,
  sample_code text not null,
  sample_type text not null default 'NASAL_SWAB',
  status text not null default 'REGISTERED',
  collected_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint test_sample_source_code_unique unique (integration_source_id, sample_code),
  constraint test_sample_id_order_unique unique (id, test_order_id),
  constraint test_sample_code_length check (char_length(btrim(sample_code)) between 1 and 128),
  constraint test_sample_type_valid check (sample_type = 'NASAL_SWAB'),
  constraint test_sample_status_valid check (status in ('REGISTERED', 'VERIFIED', 'REJECTED', 'CONSUMED', 'DISCARDED')),
  constraint test_sample_order_source_fk foreign key (test_order_id, integration_source_id)
    references respiratory.test_order (id, integration_source_id) on delete restrict
);

create index test_sample_order_idx on respiratory.test_sample (test_order_id);

create trigger test_sample_set_updated_at
before update on respiratory.test_sample
for each row execute function respiratory.set_updated_at();

create table respiratory.device (
  id uuid primary key default gen_random_uuid(),
  device_code text not null unique,
  device_type text not null,
  status text not null default 'ACTIVE',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint device_code_format check (device_code ~ '^[A-Z0-9][A-Z0-9_-]{1,63}$'),
  constraint device_type_valid check (device_type in ('WOKWI_SIMULATOR', 'PHYSICAL_READER')),
  constraint device_status_valid check (status in ('ACTIVE', 'DISABLED', 'RETIRED'))
);

create trigger device_set_updated_at
before update on respiratory.device
for each row execute function respiratory.set_updated_at();

create table respiratory.device_credential (
  id uuid primary key default gen_random_uuid(),
  device_id uuid not null,
  key_prefix text not null unique,
  secret_hash text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  constraint device_credential_key_prefix_length check (char_length(key_prefix) between 8 and 32),
  constraint device_credential_secret_hash_length check (char_length(secret_hash) between 32 and 512),
  constraint device_credential_expiry_valid check (expires_at is null or expires_at > created_at),
  constraint device_credential_revocation_valid check (revoked_at is null or revoked_at >= created_at),
  constraint device_credential_device_fk foreign key (device_id)
    references respiratory.device (id) on delete restrict
);

create index device_credential_active_lookup_idx
on respiratory.device_credential (key_prefix)
where revoked_at is null;

create table respiratory.test_attempt (
  id uuid primary key default gen_random_uuid(),
  test_order_id uuid not null,
  sample_id uuid not null,
  device_id uuid,
  started_by_user_id uuid,
  attempt_number integer not null,
  status text not null default 'CREATED',
  failure_code text,
  failure_reason text,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  deadline_at timestamptz,
  completed_at timestamptz,
  constraint test_attempt_order_number_unique unique (test_order_id, attempt_number),
  constraint test_attempt_id_order_unique unique (id, test_order_id),
  constraint test_attempt_id_device_unique unique (id, device_id),
  constraint test_attempt_number_positive check (attempt_number > 0),
  constraint test_attempt_status_valid check (status in ('CREATED', 'RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED', 'TIMED_OUT', 'CANCELLED')),
  constraint test_attempt_failure_fields_consistent check (
    (failure_code is null and failure_reason is null)
    or (failure_code is not null and failure_reason is not null and char_length(btrim(failure_code)) between 1 and 100 and char_length(btrim(failure_reason)) between 1 and 1000)
  ),
  constraint test_attempt_active_timestamps_valid check (
    (status = 'CREATED' and started_at is null and completed_at is null)
    or (status = 'RUNNING' and started_at is not null and deadline_at is not null and completed_at is null)
    or (status in ('COMPLETED', 'PARTIAL', 'FAILED', 'TIMED_OUT') and started_at is not null and completed_at is not null)
    or (status = 'CANCELLED' and completed_at is not null)
  ),
  constraint test_attempt_deadline_after_start check (deadline_at is null or (started_at is not null and deadline_at > started_at)),
  constraint test_attempt_completed_after_start check (completed_at is null or started_at is null or completed_at >= started_at),
  constraint test_attempt_running_device_required check (status not in ('RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED', 'TIMED_OUT') or device_id is not null),
  constraint test_attempt_order_fk foreign key (test_order_id)
    references respiratory.test_order (id) on delete restrict,
  constraint test_attempt_sample_order_fk foreign key (sample_id, test_order_id)
    references respiratory.test_sample (id, test_order_id) on delete restrict,
  constraint test_attempt_device_fk foreign key (device_id)
    references respiratory.device (id) on delete restrict,
  constraint test_attempt_started_by_fk foreign key (started_by_user_id)
    references respiratory.app_user (id) on delete restrict
);

create unique index test_attempt_one_active_per_order_idx
on respiratory.test_attempt (test_order_id)
where status in ('CREATED', 'RUNNING');

create index test_attempt_overdue_idx
on respiratory.test_attempt (deadline_at)
where status in ('CREATED', 'RUNNING');

create table respiratory.panel_target (
  id uuid primary key default gen_random_uuid(),
  panel_type text not null,
  target_code text not null,
  display_name text not null,
  channel_number smallint not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint panel_target_code_unique unique (panel_type, target_code),
  constraint panel_target_channel_unique unique (panel_type, channel_number),
  constraint panel_target_panel_valid check (panel_type = 'RESPIRATORY_8'),
  constraint panel_target_code_format check (target_code ~ '^[A-Z][A-Z0-9_]{1,63}$'),
  constraint panel_target_display_name_length check (char_length(btrim(display_name)) between 1 and 200),
  constraint panel_target_channel_range check (channel_number between 1 and 8)
);

insert into respiratory.panel_target (panel_type, target_code, display_name, channel_number)
values
  ('RESPIRATORY_8', 'INFLUENZA_A', 'Influenza A', 1),
  ('RESPIRATORY_8', 'INFLUENZA_B', 'Influenza B', 2),
  ('RESPIRATORY_8', 'RSV', 'Respiratory Syncytial Virus', 3),
  ('RESPIRATORY_8', 'SARS_COV_2', 'SARS-CoV-2', 4),
  ('RESPIRATORY_8', 'RHINOVIRUS_ENTEROVIRUS', 'Rhinovirus/Enterovirus', 5),
  ('RESPIRATORY_8', 'HMPV', 'Human Metapneumovirus', 6),
  ('RESPIRATORY_8', 'ADENOVIRUS', 'Adenovirus', 7),
  ('RESPIRATORY_8', 'PARAINFLUENZA', 'Parainfluenza', 8);

create table respiratory.reader_message (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null,
  device_id uuid not null,
  message_id text not null,
  payload_hash text not null,
  payload_size_bytes integer not null,
  raw_payload jsonb,
  processing_status text not null,
  rejection_code text,
  received_at timestamptz not null default now(),
  constraint reader_message_device_message_unique unique (device_id, message_id),
  constraint reader_message_id_length check (char_length(message_id) between 1 and 200),
  constraint reader_message_payload_hash_format check (payload_hash ~ '^[0-9a-f]{64}$'),
  constraint reader_message_payload_size_valid check (payload_size_bytes between 0 and 65536),
  constraint reader_message_raw_payload_size_valid check (raw_payload is null or octet_length(raw_payload::text) <= 65536),
  constraint reader_message_status_valid check (processing_status in ('ACCEPTED', 'REJECTED', 'DUPLICATE_REPLAY')),
  constraint reader_message_rejection_consistent check (
    (processing_status = 'REJECTED' and rejection_code is not null and char_length(btrim(rejection_code)) between 1 and 100)
    or (processing_status <> 'REJECTED' and rejection_code is null)
  ),
  constraint reader_message_attempt_device_fk foreign key (attempt_id, device_id)
    references respiratory.test_attempt (id, device_id) on delete restrict
);

create index reader_message_attempt_received_idx
on respiratory.reader_message (attempt_id, received_at);

create table respiratory.sensor_reading (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null,
  panel_target_id uuid not null,
  signal_value numeric(7, 3),
  signal_unit text not null default 'SIMULATED_PERCENT_RESPONSE',
  validity_status text not null,
  invalid_reason text,
  received_at timestamptz not null default now(),
  constraint sensor_reading_attempt_target_unique unique (attempt_id, panel_target_id),
  constraint sensor_reading_identity_unique unique (id, attempt_id, panel_target_id),
  constraint sensor_reading_unit_valid check (signal_unit = 'SIMULATED_PERCENT_RESPONSE'),
  constraint sensor_reading_validity_valid check (validity_status in ('VALID', 'SENSOR_NO_DATA', 'MISSING_FROM_PAYLOAD', 'OUT_OF_RANGE', 'MALFORMED_VALUE')),
  constraint sensor_reading_value_consistent check (
    (validity_status = 'VALID' and signal_value between 0 and 100 and invalid_reason is null)
    or (validity_status <> 'VALID' and invalid_reason is not null and char_length(btrim(invalid_reason)) between 1 and 500)
  ),
  constraint sensor_reading_attempt_fk foreign key (attempt_id)
    references respiratory.test_attempt (id) on delete restrict,
  constraint sensor_reading_target_fk foreign key (panel_target_id)
    references respiratory.panel_target (id) on delete restrict
);

create trigger sensor_reading_append_only
before update or delete on respiratory.sensor_reading
for each row execute function respiratory.reject_mutation();

create table respiratory.processing_config (
  id uuid primary key default gen_random_uuid(),
  panel_type text not null,
  configuration_version integer not null,
  purpose text not null default 'SIMULATION_ONLY',
  status text not null default 'DRAFT',
  created_by_user_id uuid,
  created_at timestamptz not null default now(),
  constraint processing_config_panel_version_unique unique (panel_type, configuration_version),
  constraint processing_config_panel_valid check (panel_type = 'RESPIRATORY_8'),
  constraint processing_config_version_positive check (configuration_version > 0),
  constraint processing_config_purpose_valid check (purpose = 'SIMULATION_ONLY'),
  constraint processing_config_status_valid check (status in ('DRAFT', 'ACTIVE', 'RETIRED')),
  constraint processing_config_created_by_fk foreign key (created_by_user_id)
    references respiratory.app_user (id) on delete restrict
);

create table respiratory.processing_config_target (
  processing_config_id uuid not null,
  panel_target_id uuid not null,
  negative_max numeric(7, 3) not null,
  positive_min numeric(7, 3) not null,
  primary key (processing_config_id, panel_target_id),
  constraint processing_config_target_thresholds_valid check (
    negative_max between 0 and 100
    and positive_min between 0 and 100
    and negative_max < positive_min
  ),
  constraint processing_config_target_config_fk foreign key (processing_config_id)
    references respiratory.processing_config (id) on delete restrict,
  constraint processing_config_target_panel_target_fk foreign key (panel_target_id)
    references respiratory.panel_target (id) on delete restrict
);

create table respiratory.result_processing_run (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null,
  processing_config_id uuid not null,
  run_number integer not null,
  run_status text not null default 'PROCESSING',
  use_status text not null default 'CANDIDATE',
  initiated_by_user_id uuid,
  approved_by_user_id uuid,
  approval_reason text,
  approved_at timestamptz,
  voided_by_user_id uuid,
  void_reason text,
  voided_at timestamptz,
  created_at timestamptz not null default now(),
  finalized_at timestamptz,
  constraint result_processing_run_attempt_number_unique unique (attempt_id, run_number),
  constraint result_processing_run_id_attempt_unique unique (id, attempt_id),
  constraint result_processing_run_number_positive check (run_number > 0),
  constraint result_processing_run_status_valid check (run_status in ('PROCESSING', 'FINALIZED', 'FAILED')),
  constraint result_processing_run_use_status_valid check (use_status in ('CANDIDATE', 'APPROVED', 'SUPERSEDED', 'VOID')),
  constraint result_processing_run_finalized_consistent check ((run_status = 'PROCESSING' and finalized_at is null) or (run_status <> 'PROCESSING' and finalized_at is not null)),
  constraint result_processing_run_approval_consistent check (
    (use_status <> 'APPROVED')
    or (run_status = 'FINALIZED' and approved_at is not null and approval_reason is not null and char_length(btrim(approval_reason)) between 1 and 1000)
  ),
  constraint result_processing_run_void_consistent check (
    (use_status <> 'VOID' and voided_at is null and voided_by_user_id is null and void_reason is null)
    or (use_status = 'VOID' and voided_at is not null and void_reason is not null and char_length(btrim(void_reason)) between 1 and 1000)
  ),
  constraint result_processing_run_attempt_fk foreign key (attempt_id)
    references respiratory.test_attempt (id) on delete restrict,
  constraint result_processing_run_config_fk foreign key (processing_config_id)
    references respiratory.processing_config (id) on delete restrict,
  constraint result_processing_run_initiated_by_fk foreign key (initiated_by_user_id)
    references respiratory.app_user (id) on delete restrict,
  constraint result_processing_run_approved_by_fk foreign key (approved_by_user_id)
    references respiratory.app_user (id) on delete restrict,
  constraint result_processing_run_voided_by_fk foreign key (voided_by_user_id)
    references respiratory.app_user (id) on delete restrict
);

create unique index result_processing_run_one_approved_per_attempt_idx
on respiratory.result_processing_run (attempt_id)
where use_status = 'APPROVED';

alter table respiratory.test_order
  add column display_attempt_id uuid,
  add column display_processing_run_id uuid,
  add constraint test_order_display_fields_consistent check (
    (display_attempt_id is null and display_processing_run_id is null)
    or (display_attempt_id is not null and display_processing_run_id is not null)
  ),
  add constraint test_order_display_attempt_fk foreign key (display_attempt_id, id)
    references respiratory.test_attempt (id, test_order_id) on delete restrict,
  add constraint test_order_display_run_fk foreign key (display_processing_run_id, display_attempt_id)
    references respiratory.result_processing_run (id, attempt_id) on delete restrict;

create table respiratory.virus_result (
  id uuid primary key default gen_random_uuid(),
  processing_run_id uuid not null,
  attempt_id uuid not null,
  panel_target_id uuid not null,
  sensor_reading_id uuid not null,
  classification text not null,
  negative_max_used numeric(7, 3),
  positive_min_used numeric(7, 3),
  invalid_reason text,
  interpretation_metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint virus_result_run_target_unique unique (processing_run_id, panel_target_id),
  constraint virus_result_classification_valid check (classification in ('POSITIVE', 'NEGATIVE', 'INDETERMINATE', 'INVALID')),
  constraint virus_result_thresholds_valid check (
    (negative_max_used is null and positive_min_used is null)
    or (negative_max_used between 0 and 100 and positive_min_used between 0 and 100 and negative_max_used < positive_min_used)
  ),
  constraint virus_result_invalid_consistent check (
    (classification = 'INVALID' and invalid_reason is not null and char_length(btrim(invalid_reason)) between 1 and 500)
    or (classification <> 'INVALID' and invalid_reason is null and negative_max_used is not null)
  ),
  constraint virus_result_run_attempt_fk foreign key (processing_run_id, attempt_id)
    references respiratory.result_processing_run (id, attempt_id) on delete restrict,
  constraint virus_result_reading_evidence_fk foreign key (sensor_reading_id, attempt_id, panel_target_id)
    references respiratory.sensor_reading (id, attempt_id, panel_target_id) on delete restrict,
  constraint virus_result_target_fk foreign key (panel_target_id)
    references respiratory.panel_target (id) on delete restrict
);

create trigger virus_result_append_only
before update or delete on respiratory.virus_result
for each row execute function respiratory.reject_mutation();

create table respiratory.clinical_note (
  id uuid primary key default gen_random_uuid(),
  test_order_id uuid not null,
  author_id uuid not null,
  note_text text not null,
  created_at timestamptz not null default now(),
  constraint clinical_note_text_length check (char_length(btrim(note_text)) between 1 and 4000),
  constraint clinical_note_order_fk foreign key (test_order_id)
    references respiratory.test_order (id) on delete restrict,
  constraint clinical_note_author_fk foreign key (author_id)
    references respiratory.app_user (id) on delete restrict
);

create index clinical_note_order_created_idx
on respiratory.clinical_note (test_order_id, created_at);

create trigger clinical_note_append_only
before update or delete on respiratory.clinical_note
for each row execute function respiratory.reject_mutation();

create table respiratory.audit_event (
  id uuid primary key default gen_random_uuid(),
  test_order_id uuid,
  actor_type text not null,
  actor_id text,
  action text not null,
  previous_state text,
  new_state text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint audit_event_actor_type_valid check (actor_type in ('USER', 'DEVICE', 'INTEGRATION', 'SYSTEM')),
  constraint audit_event_actor_consistent check ((actor_type = 'SYSTEM' and actor_id is null) or (actor_type <> 'SYSTEM' and actor_id is not null and char_length(btrim(actor_id)) between 1 and 255)),
  constraint audit_event_action_length check (char_length(btrim(action)) between 1 and 100),
  constraint audit_event_details_size check (octet_length(details::text) <= 16384),
  constraint audit_event_order_fk foreign key (test_order_id)
    references respiratory.test_order (id) on delete restrict
);

create index audit_event_order_created_idx
on respiratory.audit_event (test_order_id, created_at);

create trigger audit_event_append_only
before update or delete on respiratory.audit_event
for each row execute function respiratory.reject_mutation();

grant select, insert, update on
  respiratory.integration_source,
  respiratory.patient_reference,
  respiratory.app_user,
  respiratory.user_role,
  respiratory.user_integration_access,
  respiratory.test_order,
  respiratory.order_submission,
  respiratory.test_sample,
  respiratory.device,
  respiratory.device_credential,
  respiratory.test_attempt,
  respiratory.result_processing_run
to respiratory_runtime;

grant select on respiratory.panel_target to respiratory_runtime;

grant select, insert on
  respiratory.reader_message,
  respiratory.sensor_reading,
  respiratory.processing_config,
  respiratory.processing_config_target,
  respiratory.virus_result,
  respiratory.clinical_note,
  respiratory.audit_event
to respiratory_runtime;

revoke delete on all tables in schema respiratory from respiratory_runtime;
revoke all on all tables in schema respiratory from public, anon, authenticated, service_role;
revoke all on all sequences in schema respiratory from public, anon, authenticated, service_role;
revoke all on all functions in schema respiratory from public, anon, authenticated, service_role;
