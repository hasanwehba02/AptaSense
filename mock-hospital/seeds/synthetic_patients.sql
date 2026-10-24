-- Synthetic demonstration records only. Never replace these with real people.

insert into mock_hospital.patient
  (external_patient_id, display_name, date_of_birth, status, synthetic)
values
  ('SYNTH-0001', 'Synthetic Patient ALPHA', date '1990-01-01', 'ACTIVE', true),
  ('SYNTH-0002', 'Synthetic Patient BETA', date '1985-06-15', 'ACTIVE', true),
  ('SYNTH-0003', 'Synthetic Patient GAMMA', date '2001-12-31', 'ACTIVE', true)
on conflict (external_patient_id) do update
set display_name = excluded.display_name,
    date_of_birth = excluded.date_of_birth,
    status = excluded.status,
    synthetic = true,
    updated_at = now();
