create index clinical_note_author_idx
on respiratory.clinical_note (author_id);

create index device_credential_device_idx
on respiratory.device_credential (device_id);

create index order_submission_order_source_idx
on respiratory.order_submission (test_order_id, integration_source_id);

create index processing_config_created_by_idx
on respiratory.processing_config (created_by_user_id);

create index processing_config_target_panel_target_idx
on respiratory.processing_config_target (panel_target_id);

create index reader_message_attempt_device_idx
on respiratory.reader_message (attempt_id, device_id);

create index result_processing_run_approved_by_idx
on respiratory.result_processing_run (approved_by_user_id);

create index result_processing_run_config_idx
on respiratory.result_processing_run (processing_config_id);

create index result_processing_run_initiated_by_idx
on respiratory.result_processing_run (initiated_by_user_id);

create index result_processing_run_voided_by_idx
on respiratory.result_processing_run (voided_by_user_id);

create index sensor_reading_target_idx
on respiratory.sensor_reading (panel_target_id);

create index test_attempt_device_idx
on respiratory.test_attempt (device_id);

create index test_attempt_sample_order_idx
on respiratory.test_attempt (sample_id, test_order_id);

create index test_attempt_started_by_idx
on respiratory.test_attempt (started_by_user_id);

create index test_order_cancelled_by_idx
on respiratory.test_order (cancelled_by_user_id);

create index test_order_closed_by_idx
on respiratory.test_order (closed_by_user_id);

create index test_order_display_attempt_idx
on respiratory.test_order (display_attempt_id, id);

create index test_order_display_run_idx
on respiratory.test_order (display_processing_run_id, display_attempt_id);

create index test_order_ordered_by_idx
on respiratory.test_order (ordered_by_user_id);

create index test_order_patient_source_idx
on respiratory.test_order (patient_reference_id, integration_source_id);

create index test_sample_order_source_idx
on respiratory.test_sample (test_order_id, integration_source_id);

create index user_integration_access_source_idx
on respiratory.user_integration_access (integration_source_id);

create index virus_result_reading_evidence_idx
on respiratory.virus_result (sensor_reading_id, attempt_id, panel_target_id);

create index virus_result_run_attempt_idx
on respiratory.virus_result (processing_run_id, attempt_id);

create index virus_result_target_idx
on respiratory.virus_result (panel_target_id);
