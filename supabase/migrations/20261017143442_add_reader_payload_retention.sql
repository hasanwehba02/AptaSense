alter table respiratory.reader_message
  add column raw_payload_expires_at timestamptz,
  add constraint reader_message_raw_payload_retention_consistent check (
    (raw_payload is null and raw_payload_expires_at is null)
    or (raw_payload is not null and raw_payload_expires_at > received_at)
  );

create index reader_message_raw_payload_expiry_idx
on respiratory.reader_message (raw_payload_expires_at)
where raw_payload is not null;
