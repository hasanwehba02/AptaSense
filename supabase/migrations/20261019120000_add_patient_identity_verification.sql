create table respiratory.patient_identity_verification (
  id uuid primary key default gen_random_uuid(),
  test_order_id uuid not null,
  patient_reference_id uuid not null,
  integration_source_id uuid not null,
  verified_by_user_id uuid not null,
  outcome text not null,
  verified_at timestamptz not null default now(),
  expires_at timestamptz,
  constraint patient_identity_verification_outcome_valid
    check (outcome in ('VERIFIED', 'MISMATCH', 'UNAVAILABLE')),
  constraint patient_identity_verification_expiry_valid
    check (
      (outcome = 'VERIFIED' and expires_at is not null and expires_at > verified_at)
      or (outcome <> 'VERIFIED' and expires_at is null)
    ),
  constraint patient_identity_verification_order_source_fk
    foreign key (test_order_id, integration_source_id)
    references respiratory.test_order (id, integration_source_id) on delete restrict,
  constraint patient_identity_verification_patient_source_fk
    foreign key (patient_reference_id, integration_source_id)
    references respiratory.patient_reference (id, integration_source_id) on delete restrict,
  constraint patient_identity_verification_user_fk
    foreign key (verified_by_user_id)
    references respiratory.app_user (id) on delete restrict
);

create index patient_identity_verification_order_time_idx
on respiratory.patient_identity_verification (test_order_id, verified_at desc);

create trigger patient_identity_verification_append_only
before update or delete on respiratory.patient_identity_verification
for each row execute function respiratory.reject_mutation();

grant select, insert on respiratory.patient_identity_verification to respiratory_runtime;
revoke all on respiratory.patient_identity_verification from public, anon, authenticated, service_role;
