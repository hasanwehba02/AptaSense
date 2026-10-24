drop trigger if exists result_processing_run_valid_display on respiratory.result_processing_run;
drop function if exists respiratory.protect_displayed_processing_run();
drop trigger if exists test_order_valid_display_run on respiratory.test_order;
drop function if exists respiratory.validate_display_processing_run();
drop trigger if exists result_processing_run_exact_eight on respiratory.result_processing_run;
drop function if exists respiratory.validate_finalized_processing_run();
drop trigger if exists processing_config_target_immutable on respiratory.processing_config_target;
drop function if exists respiratory.protect_processing_config_target();
drop trigger if exists processing_config_immutable on respiratory.processing_config;
drop function if exists respiratory.protect_processing_config();
delete from respiratory.processing_config_target
where processing_config_id in (
  select id from respiratory.processing_config
  where panel_type = 'RESPIRATORY_8' and configuration_version = 1
    and purpose = 'SIMULATION_ONLY'
);
delete from respiratory.processing_config
where panel_type = 'RESPIRATORY_8' and configuration_version = 1
  and purpose = 'SIMULATION_ONLY';
drop index if exists respiratory.processing_config_one_active_per_panel_idx;
