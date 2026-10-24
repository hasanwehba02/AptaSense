drop index if exists respiratory.reader_message_raw_payload_expiry_idx;

alter table respiratory.reader_message
  drop constraint if exists reader_message_raw_payload_retention_consistent,
  drop column if exists raw_payload_expires_at;
