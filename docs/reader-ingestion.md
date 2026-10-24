# Reader JSON ingestion

Chunk 7 accepts authenticated JSON imports at `POST /v1/reader/messages`. Use the
`Device` authorization scheme with a device credential. Request bodies larger than
64 KiB are rejected before JSON parsing.

```json
{
  "messageId": "wokwi-run-001",
  "attemptId": "00000000-0000-4000-8000-000000000000",
  "channels": [
    { "targetCode": "INFLUENZA_A", "value": 42.5 },
    { "targetCode": "INFLUENZA_B", "value": null }
  ]
}
```

Omitted targets become `MISSING_FROM_PAYLOAD`; explicit nulls become
`SENSOR_NO_DATA`; values outside 0–100 become `OUT_OF_RANGE`. Accepted messages
always create eight normalized reading rows. Duplicate and unknown target codes,
malformed envelopes, and non-numeric values are rejected.

The server hashes a canonical payload with SHA-256. Replaying the same device
message ID and content is idempotent; changed content returns
`MESSAGE_ID_CONFLICT`. Raw JSON retention defaults to 30 days through
`READER_RAW_PAYLOAD_RETENTION_DAYS`; expired raw JSON is cleared during later
ingestion while message audit metadata remains.

Wokwi values are synthetic signals only. They are not clinically validated
measurements, probabilities, concentrations, or diagnostic results. Direct Wokwi
networking remains optional.
