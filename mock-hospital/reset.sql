-- DESTRUCTIVE: resets synthetic mock-hospital patients only.

begin;
truncate table mock_hospital.patient;
\ir seeds/synthetic_patients.sql
commit;
