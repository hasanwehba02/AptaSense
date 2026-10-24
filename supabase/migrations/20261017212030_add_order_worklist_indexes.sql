create index test_order_source_ordered_idx
on respiratory.test_order (integration_source_id, ordered_at desc, id desc);

create index test_order_source_status_ordered_idx
on respiratory.test_order (integration_source_id, status, ordered_at desc, id desc);
