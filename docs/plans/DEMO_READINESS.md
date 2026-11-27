# AptaSense improvement plan

AptaSense has a working Doctor and Testing Station workflow with patient lookup, sequential test IDs, test history, shared notes, and result review. The main presentation gap is a verified live run from the browser-based Wokwi project to the Doctor’s results page.

| Order | Improvement | Done when |
| --- | --- | --- |
| 1 | Rehearse the end-to-end demo | An Admin can sign in on a fresh browser session, create a test for the demo patient, switch to Testing Station, verify the patient, and show the result in the Doctor workspace. Record the click path and capture screenshots from that run. |
| 2 | Connect Wokwi to the existing reader API | The simulator can reach the local API, one synthetic submission reaches its assigned test, and an identical retry produces no duplicate. Keep the existing JSON simulator available for the presentation if browser networking fails. |
| 3 | Improve daily navigation and follow-up | Staff can find a test by its ID in the Doctor worklist and Station queue. Review whether the Doctor dashboard should prioritize available results or failed and partial tests that need follow-up. Add a review state only if that workflow needs it. |
| 4 | Make account setup repeatable | A maintainer can provision a Doctor, Test Operator, or Admin from a short runbook. A signed-in user awaiting access sees what to do next instead of being returned silently to sign-in. |
| 5 | Make release checks repeatable | A clean checkout can run the builds, unit tests, and a disposable PostgreSQL rehearsal. Review the existing draft quality checks separately and measure their baseline before making findings block a release. |

## Wokwi and the presentation

- Use the [shared ESP32 browser project](https://wokwi.com/projects/477087889177125889) for the live path if its [Private Gateway](https://docs.wokwi.com/guides/esp32-wifi#the-private-gateway) is available. Start with a reachability check from the simulator, then verify the existing [reader API contract](../reader-ingestion.md) against a test attempt. Wokwi for VS Code is a fallback for the local network connection. Keep device credentials out of shared project files and screenshots.
- Follow the [demo workflow](../demo.md) to rehearse a first visit and a return visit. Check that the same patient identifier appears, the next test gets a distinct ID, the completed test is visible in Station queue, and a shared note appears in both workspaces.
- Capture the Doctor dashboard, returning patient history, Testing Station verification, and the result view. Use the seeded demo details from the runbook.

## Decisions to make together

1. Is a live Wokwi run required for the presentation, or is the JSON simulator sufficient if the gateway is unavailable?
2. Should the Doctor dashboard prioritize results ready to open or tests that need follow-up?
3. Will accounts be provisioned often enough to justify an in-app Admin screen, or will a maintainer runbook cover the next release?
