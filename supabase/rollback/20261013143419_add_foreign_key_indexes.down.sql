-- Development rollback for the foreign-key index migration.

drop index if exists respiratory.clinical_note_author_idx;
drop index if exists respiratory.device_credential_device_idx;
drop index if exists respiratory.order_submission_order_source_idx;
drop index if exists respiratory.processing_config_created_by_idx;
drop index if exists respiratory.processing_config_target_panel_target_idx;
drop index if exists respiratory.reader_message_attempt_device_idx;
drop index if exists respiratory.result_processing_run_approved_by_idx;
drop index if exists respiratory.result_processing_run_config_idx;
drop index if exists respiratory.result_processing_run_initiated_by_idx;
drop index if exists respiratory.result_processing_run_voided_by_idx;
drop index if exists respiratory.sensor_reading_target_idx;
drop index if exists respiratory.test_attempt_device_idx;
drop index if exists respiratory.test_attempt_sample_order_idx;
drop index if exists respiratory.test_attempt_started_by_idx;
drop index if exists respiratory.test_order_cancelled_by_idx;
drop index if exists respiratory.test_order_closed_by_idx;
drop index if exists respiratory.test_order_display_attempt_idx;
drop index if exists respiratory.test_order_display_run_idx;
drop index if exists respiratory.test_order_ordered_by_idx;
drop index if exists respiratory.test_order_patient_source_idx;
drop index if exists respiratory.test_sample_order_source_idx;
drop index if exists respiratory.user_integration_access_source_idx;
drop index if exists respiratory.virus_result_reading_evidence_idx;
drop index if exists respiratory.virus_result_run_attempt_idx;
drop index if exists respiratory.virus_result_target_idx;
