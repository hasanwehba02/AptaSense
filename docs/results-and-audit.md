# Results, notes, and corrections

Chunk 9 adds four authenticated endpoints:

- `GET /v1/orders/{orderId}/results` returns attempt/run history, eight target results per finalized run, notes, current display selection, and warnings.
- `POST /v1/orders/{orderId}/notes` appends a clinical note.
- `GET /v1/orders/{orderId}/audit` returns source-scoped audit history to administrators.
- `POST /v1/processing-runs/{runId}/void` restricts a misattributed run and clears its display pointer.

Doctors and administrators may read results and append notes for their assigned sources. Doctors and administrators may void runs for assigned sources. Only administrators may read audit history. Operators cannot use these endpoints.

All-negative wording states only: “No targets detected in this eight-virus panel.” It makes no health or clinical-validity claim. During a retry, prior results remain history and are not returned as current. Voiding changes run usability only; readings, classifications, attempt linkage, and patient/order linkage remain unchanged.
