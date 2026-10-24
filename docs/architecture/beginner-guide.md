# Beginner guide

## What this project is

This project explores a possible respiratory-virus testing system. It is a university research prototype. It does not prove clinical accuracy or speed.

The simulated reader has eight channels. Each channel stands for one target group. The values are synthetic sensor responses. They are not viral loads, probabilities, concentrations, or confidence scores.

## What the device does

The current Wokwi/ESP32 setup produces eight simulated measurements. Potentiometers stand in for sensor channels. LEDs can show a local simulation state, but LED states are not official results.

A future physical reader could replace the simulator. The backend should not need new core logic when the transport changes.

## What the backend does

The backend runs the testing workflow. It:

1. Accepts a test order from an authorized doctor or hospital integration.
2. Links the order to an external patient reference without copying a full patient record.
3. Records the sample and each test attempt.
4. Checks the reader identity and submitted message.
5. Validates all eight channels.
6. Stores the original message and normalized readings separately.
7. Applies a named, immutable processing configuration.
8. Produces one interpretation for each target.
9. Publishes only an approved, usable processing run.
10. Keeps an audit history of important actions and failures.

## What the hospital owns

The hospital owns patient identity and demographic data. The platform stores only a local reference composed of the integration source and the hospital's patient ID. The same text ID from two hospitals does not mean the same patient.

The demonstration uses only synthetic patients in a separate mock hospital service and database.

## Why databases stay separate

The mock hospital is not part of the testing product. If the testing backend reads hospital tables directly, its core logic becomes tied to one hospital design. A small HTTP adapter keeps that dependency replaceable.

For local development, the mock hospital can use a separate PostgreSQL database and credential. The testing backend talks to the mock hospital service, never to its tables. A real hospital adapter can later replace the mock.

## Why orders, attempts, readings, and results differ

- An order means a clinician requested one respiratory panel.
- A sample means a physical specimen was associated with that order.
- An attempt means one execution of the test. A retry is a new attempt.
- A reading means what one channel supplied, including missing or invalid data.
- A result means how one version of the processing rules interpreted a reading.

Keeping them separate preserves history. A failed attempt does not erase the order. A retry does not overwrite old readings. A threshold change can create a new processing run without changing the original interpretation.

## What happens when a sensor fails

The backend still records an outcome for that channel. The channel can be marked missing, no-data, out-of-range, or otherwise invalid. A failed sensor must never silently become a negative result.

If seven channels are valid, the attempt is partial. If none are valid, the attempt fails. Valid channels may still have results, but the doctor must see that the panel is incomplete.

## Why duplicates and concurrency matter

Networks retry requests. Two staff members can press a button at nearly the same time. A delayed device message can arrive after a retry has begun.

The backend uses idempotency keys, message hashes, database constraints, and transactions to make these cases safe. The same message can be acknowledged again. The same message ID with different content is rejected. Only one active attempt can exist for an order. Cancellation and completion compete in one transaction so both cannot win.

## How the doctor gets a result

The doctor asks the backend for an order. The backend checks the doctor's role and allowed integration source. It returns the approved processing run, all eight target results, channel validity, attempt history, and warnings. It never calls an invalid channel negative. An all-negative valid panel means only that no targets were detected in this eight-target panel; it does not mean the patient is healthy.

