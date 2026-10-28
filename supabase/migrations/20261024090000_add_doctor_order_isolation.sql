alter table respiratory.order_submission
  add column ordered_by_user_id uuid;

alter table respiratory.order_submission
  add constraint order_submission_ordered_by_fk foreign key (ordered_by_user_id)
    references respiratory.app_user (id) on delete restrict;

alter table respiratory.order_submission
  drop constraint order_submission_source_key_unique;

create unique index order_submission_source_owner_key_unique
  on respiratory.order_submission (integration_source_id, ordered_by_user_id, idempotency_key)
  where ordered_by_user_id is not null;

create unique index order_submission_legacy_source_key_unique
  on respiratory.order_submission (integration_source_id, idempotency_key)
  where ordered_by_user_id is null;

create index test_order_owner_ordered_idx
  on respiratory.test_order (ordered_by_user_id, ordered_at desc, id desc)
  where ordered_by_user_id is not null;

create index test_order_owner_status_ordered_idx
  on respiratory.test_order (ordered_by_user_id, status, ordered_at desc, id desc)
  where ordered_by_user_id is not null;
