# Frontend redesign plan: Clinical Research Workstation

## Scope and guardrails

Redesign presentation and interaction affordances only. Preserve React 19, TypeScript, Vite, React Router, TanStack Query, generated OpenAPI types, API requests, query keys, polling, authorization guards, and state transitions. Do not add animation dependencies; use CSS for ordinary motion. This is synthetic research data, not a diagnostic product: retain visible research/simulation notices and never imply a diagnosis, probability, viral load, or clinical validity.

## A. Current frontend inventory

### Routes

| Route | Screen | Implementation |
| --- | --- | --- |
| `/sign-in` | Sign-in | `web/src/pages/sign-in-page.tsx` |
| `/select-workspace` | Workspace selection | `web/src/pages/select-workspace-page.tsx` |
| `/doctor` | Doctor dashboard | `web/src/pages/doctor-dashboard-page.tsx` |
| `/doctor/orders` | Doctor worklist | `web/src/pages/doctor-orders-page.tsx`, `web/src/features/doctor/worklist/doctor-orders-worklist.tsx` |
| `/doctor/orders/new` | New order | `web/src/pages/new-order-route-page.tsx`, `web/src/features/doctor/order-creation/new-order-page.tsx` |
| `/doctor/orders/:orderId` | Doctor order detail | `web/src/pages/doctor-order-detail-page.tsx` |
| `/doctor/orders/:orderId/results` | Respiratory results | `web/src/pages/doctor-order-detail-page.tsx` (`DoctorOrderResultsPage`) |
| `/station`, `/station/orders` | Testing-station worklist | `web/src/pages/station-dashboard-page.tsx`, `web/src/features/station/worklist/station-orders-worklist.tsx` |
| `/station/orders/:orderId` | Station order, verification, sample and attempt flow | `web/src/pages/station-order-detail-page.tsx` |

`web/src/app/router.tsx` redirects unknown routes to sign-in. `web/src/app/route-guards.tsx`, `web/src/auth/auth-provider.tsx`, and `web/src/workspace/workspace-provider.tsx` own restoration, selected workspace, role enforcement, redirects, and access denied behavior. Do not move that logic into components.

### Shared structure and styling

- Shell: `web/src/components/layout/app-layout.tsx`.
- Feedback: `web/src/components/feedback/loading-state.tsx`, `error-state.tsx`.
- Doctor actions: `web/src/features/doctor/actions/clinical-notes.tsx`, `doctor-order-actions.tsx`.
- API: `web/src/api/client.ts`, `api-provider.tsx`, `api/generated/schema.ts`.
- Styling is one intentionally sparse global stylesheet: `web/src/styles.css`; plain semantic HTML and local component classes are the appropriate continuation. Do not introduce Tailwind, CSS-in-JS, or a component library.

### Design issues to solve

The current screen treatment is a system-font, single-width page with baseline elements, little responsive composition, no semantic visual tokens, weak separation between operational and clinical-research information, and plain tables/forms/statuses. Keep the existing semantic elements and improve hierarchy rather than replacing working flows with card grids.

### Behaviors that must not change

- Auth restoration, sign-in return location, workspace selection, role redirects, and sign-out.
- Doctor and station source/status/date filtering, opaque cursor pagination, error/retry behavior, and existing query invalidation.
- Station worklist polling (15 seconds, bounded to five minutes), and active-order detail polling.
- Privacy boundaries: station queue must not expose patient demographics, results, notes, or identity data. Never display/log verification request values after submit.
- Identity verification expiry, sample single-use rules, state errors, simulator device configuration, and all API error messages/handling.
- The eight exact targets, current/historical result semantics, warnings, void status, and simulation-only disclaimer.

## B. Design system specification

### Direction

Use a calm laboratory workstation: warm white working surface, slate-ink type, a restrained teal only for actions/current state, and explicit warning/error colors. The visual rhythm should come from a persistent utility header, aligned content bands, tables, and precise separators—not floating cards, gradients, or decorative data art.

### Tokens

Define these custom properties in `web/src/styles.css` (or a dedicated imported token file only if it reduces duplication):

| Token | Value | Use |
| --- | --- | --- |
| `--color-canvas` | `#F4F6F5` | app background |
| `--color-surface` | `#FFFFFF` | page/table/form surface |
| `--color-surface-subtle` | `#EDF1EF` | grouped filters, muted rows |
| `--color-ink` | `#16211F` | primary text |
| `--color-ink-muted` | `#566560` | secondary text |
| `--color-line` | `#D6DEDA` | rules and inputs |
| `--color-accent` | `#0D6B5F` | primary actions, current run |
| `--color-accent-hover` | `#095548` | hover/active action |
| `--color-positive` | `#8C2D2D` | positive target classification (never “good”) |
| `--color-negative` | `#2B6354` | negative classification |
| `--color-warning` | `#9A6514` | indeterminate/partial/warning |
| `--color-danger` | `#A33636` | failed/destructive/error |
| `--color-focus` | `#0C7A6B` | 2px visible focus ring |

Use `ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif`; no fetched fonts. Apply `font-smoothing: antialiased` and tabular numerals to codes, IDs, times, readings, and statuses. Type scale: 12/16 metadata; 14/20 body; 16/24 emphasized body; 20/28 section heading; 28/36 page heading. Weights: 400 body, 500 labels/buttons, 600 headings. Never use all-caps as a default label treatment.

Use a 4px spacing base: `4, 8, 12, 16, 24, 32, 48, 64`. Content width is 1200px with 24px desktop gutters; 960px for forms/detail prose. Breakpoints: compact `<= 767px`, tablet `768–1023px`, desktop `>= 1024px`. At compact width, stack header/actions/filter groups; tables retain horizontal scrolling with a visible hint/accessible label. Do not hide workflow-critical columns without an alternative.

### Shell, navigation, and components

- Fixed-height (64px) top shell, white with a bottom rule. Product name is a text link; role-aware navigation uses one current-page indicator and a separate sign-out control. On tablet/compact, wrap links below the product name rather than using a hidden menu.
- Main uses a page title band: title, short operational context, primary action right aligned on desktop and below title on compact. A thin divider starts the working region.
- Buttons: 36px default height; primary teal fill; secondary white with line; destructive outline/red only for irreversible actions. Links remain text links with underline on focus/hover. Never rely on color alone.
- Forms: labels above fields, required/format help directly below, `aria-describedby` for error text, `aria-invalid` for invalid fields. Inputs have 40px height, 4px radius, neutral border, and a 2px offset focus ring.
- Tables: sticky header only where it does not create a nested-scroll trap; 44px rows; left-align text and right-align numeric/time status where useful; use row links/actions with clear targets. Cursor controls live below, with “previous”/“next”, disabled semantics, and a concise result range.
- Status: compact text-plus-dot/border badges with exact status words. Positive is not success-green; it is a research classification in muted red. Use icon/text or text alone, never a dot alone.
- Feedback: loading uses structure-matched skeletons with text alternative; empty state explains next action; error gives a retry when the existing flow supports it; success uses `role=status` and does not steal focus.

### Result visualization and states

Present targets as a dense, accessible table: Target, classification, validity, signal (when available), and a current/historical label outside the target row. Use a summary strip containing run state, panel summary, warnings count, and simulation-only notice. Do not invent charts or clinical scales.

Every interactive element has `:hover`, `:active`, `:focus-visible`, and `:disabled` treatments. `:focus-visible` is a high-contrast 2px ring with 2px offset. Disabled controls lower opacity but remain readable and use `not-allowed`; explain prerequisite state adjacent to the control.

Motion: `120ms` for button/field color, `180ms cubic-bezier(.2,0,0,1)` for small reveal, `220ms cubic-bezier(.2,0,0,1)` for panel/skeleton swap. Use no continuous decorative motion. `@media (prefers-reduced-motion: reduce)` must remove transforms/animation and preserve immediate state changes.

## C. Page blueprints

### 1. Sign-in

`web/src/pages/sign-in-page.tsx`, `web/src/auth/auth-provider.tsx`, `web/src/styles.css`: a narrow 420px authentication surface inside the normal canvas, product/research notice first, then heading, concise explanation, form, error, and sign-in action. Preserve redirect-after-sign-in. On compact it is edge-to-edge with 16px gutters. Label fields, associate errors, and retain keyboard submit/loading state.

### 2. Doctor dashboard

`web/src/pages/doctor-dashboard-page.tsx`, `app-layout.tsx`: turn the existing entry screen into an operational launch point: page title, simulation notice, primary “View orders” and “Create order” actions, and a compact explanation of the worklist. Do not introduce new API calls. Maintain a useful empty/loading-free static screen.

### 3. Doctor orders worklist

`web/src/pages/doctor-orders-page.tsx`, `web/src/features/doctor/worklist/doctor-orders-worklist.tsx`: title band with “New order”; filters in a labeled horizontal row; table is the primary surface; priority/status/result availability use text badges. Preserve source/status/date filters and cursor semantics. Loading replaces table body, empty result keeps filters visible, error retains retry. On tablet filters wrap and table scrolls.

### 4. New order

`web/src/pages/new-order-route-page.tsx`, `web/src/features/doctor/order-creation/new-order-page.tsx`: 640px form column with a side/inline research-data note. Group source and external identifiers; priority follows. Preserve validation, idempotency, source selection, and post-create navigation. Focus the first invalid field; never reveal unavailable patient information.

### 5. Doctor order detail

`web/src/pages/doctor-order-detail-page.tsx`, doctor action components: breadcrumb/back link, title with external order ID, status/priority line, then a two-column desktop layout—workflow summary left, clinical notes/actions right—collapsing to one column. Keep samples, attempt history, notes, retry/cancel/close semantics, polling, and invalidations unchanged. Destructive actions require the existing reason field and clear consequence language.

### 6. Respiratory results

`web/src/pages/doctor-order-detail-page.tsx`: share detail header and place results first for results-only route. Implement the result design below. Current run is visibly selected; historical/void runs are still readable and never presented as current. Loading/error states preserve navigation and announce status.

### 7. Testing-station worklist

`web/src/pages/station-dashboard-page.tsx`, `web/src/features/station/worklist/station-orders-worklist.tsx`: queue-first layout with concise polling indicator (“Updates every 15 seconds while active”), source/status/date filters, and operational columns only. Keep the privacy-minimal data set. Emphasize next operational step and active attempt status; do not show patient demographics/results/notes.

### 8. Station order detail and identity verification

`web/src/pages/station-order-detail-page.tsx`: workflow header, then numbered visual grouping only because it is a true sequence: 1 Verify identity, 2 Register/verify sample, 3 Create/start attempt. Preserve the rule that selected order is not verification. Inputs clear on submit as now; errors must not echo identifiers/DOB. Expiry notice states the time and gates follow-up actions without masking why.

### 9. Sample and attempt workflow

`web/src/pages/station-order-detail-page.tsx`: keep within the same screen using structured sections, not a wizard. Show sample list and attempt state as operational ledgers. Buttons follow eligibility and retain existing disabled/error reasons. Simulator configuration is plainly marked local/simulation-only. Loading detail query, terminal outcomes, and retry requirements remain explicit.

### 10. Workspace selection and access denied

`web/src/pages/select-workspace-page.tsx`, `web/src/app/route-guards.tsx`, feedback components: selection is a labeled list with role/source context and clear selected/focus state. Access denied explains that the workspace/role lacks access and supplies a route back to workspace selection or sign-out; do not expose authorization internals.

## D. Eight-channel result design

Use the API’s target ordering: Influenza A, Influenza B, RSV, SARS-CoV-2, Rhinovirus/Enterovirus, HMPV, Adenovirus, Parainfluenza. Render all eight rows per finalized run in API order.

- Classification is explicitly `POSITIVE`, `NEGATIVE`, or `INDETERMINATE`, using status text plus color. Multiple positives are independent rows and a factual panel summary; do not collapse them into a diagnosis.
- Invalid signals show `INVALID` and the supplied validity reason. Missing payload channels and `SENSOR_NO_DATA` show “Unavailable” signal; never render a zero or infer a classification.
- Partial/failed processing appears at run/attempt level before targets. A missing finalized run gets an empty state, not a placeholder panel.
- Run selector/order is “Current run” first, then attempt/run-number ordered history. Historical and voided runs receive a visible label; void reason remains text. `currentRunId` alone controls the current designation.
- Warnings appear immediately below the summary in a labeled non-dismissible region. Research/simulation disclaimer remains at the top of every results surface and near any signal value.

## E. Motion guidelines

Activate `transitions-dev` only for a specific, user-visible interaction: skeleton-to-data reveal, inline form error shake, and small status confirmation are candidates. Use its reduced-motion guard unchanged. Activate `make-interfaces-feel-better` for final focus/hover/press, icon, shadow, typographic, and motion restraint refinements. Consult `gsap-core` only if a concrete interaction needs an interruptible timeline; do not add GSAP for routine transitions. CSS remains the default. No animation may delay navigation, mutation feedback, focus, or an error.

## F. Delivery chunks

### D1 — Tokens, primitives, typography, navigation shell

- Files: `web/src/styles.css`; `web/src/components/layout/app-layout.tsx`; `web/src/components/feedback/loading-state.tsx`; `web/src/components/feedback/error-state.tsx`; `web/src/pages/sign-in-page.tsx`; `web/src/pages/select-workspace-page.tsx`. Inspect only `web/src/app/router.tsx`, `web/src/app/route-guards.tsx`, `web/src/auth/auth-provider.tsx`, and `web/src/workspace/workspace-provider.tsx` for behavior preservation.
- Implement: tokens, shared control/table/status/feedback classes, responsive shell, page-title pattern, focus and reduced-motion foundation.
- Skills: `impeccable` (direction/audit), `frontend-design` (design-system choices), `web-design-guidelines` (review); no animation skill needed yet.
- Accept: all existing routes render; keyboard focus is obvious; role-aware nav/sign-out unchanged; no new dependency; desktop/tablet shell has no horizontal page overflow.
- Test: `pnpm typecheck && pnpm lint && pnpm test && pnpm build` from `web/`; manually inspect sign-in, workspace, doctor, and station widths at 1440px/768px.
- Visual checklist: no gradients/glass cards; typography and rules align; controls retain contrast; notices remain legible.
- Depends on: none. Out of scope: worklist/detail layout and API behavior.

### D2 — Doctor worklist, creation, detail, results

- Files: `web/src/pages/doctor-dashboard-page.tsx`; `web/src/pages/doctor-orders-page.tsx`; `web/src/pages/new-order-route-page.tsx`; `web/src/pages/doctor-order-detail-page.tsx`; `web/src/features/doctor/worklist/doctor-orders-worklist.tsx`; `web/src/features/doctor/order-creation/new-order-page.tsx`; `web/src/features/doctor/actions/clinical-notes.tsx`; `web/src/features/doctor/actions/doctor-order-actions.tsx`; `web/src/styles.css`; and their existing `*.test.tsx` files.
- Implement: doctor table/filter hierarchy, creation form, detail composition, results table/current-history treatment.
- Skills: `frontend-design`, `make-interfaces-feel-better`, `web-design-guidelines`; `transitions-dev` only for skeleton/error/success if implemented.
- Accept: filters, cursor links, mutations, polling, invalidation, notes, retry/cancel/close all pass existing tests; eight target states and warnings are presented without clinical claims.
- Test: D1 commands plus focused `doctor-orders-worklist`, `new-order-page`, `doctor-order-detail-page` tests.
- Visual checklist: results current/history unmistakable, dense table readable at tablet width, destructive controls explicit.
- Depends on: D1. Out of scope: station screens and backend/OpenAPI edits.

### D3 — Testing station, verification, samples, attempts

- Files: `web/src/pages/station-dashboard-page.tsx`; `web/src/pages/station-order-detail-page.tsx`; `web/src/features/station/worklist/station-orders-worklist.tsx`; `web/src/styles.css`; `web/src/pages/station-order-detail-page.test.tsx`; `web/src/features/station/worklist/station-orders-worklist.test.tsx`.
- Implement: privacy-minimal queue, sequence grouping, identity verification form, sample/attempt ledger, simulator note.
- Skills: `frontend-design`, `make-interfaces-feel-better`, `web-design-guidelines`; `transitions-dev` only for real state-change feedback.
- Accept: no demographic/results/notes leak; identifier/DOB never persists in UI after submit; expired verification gates follow-ups; all role/error/polling behavior preserved.
- Test: D1 commands plus focused `station-orders-worklist`, `station-order-detail-page` tests.
- Visual checklist: next action clear without color alone; long codes/timestamps wrap or scroll safely; keyboard order follows the workflow.
- Depends on: D1. Out of scope: doctor redesign changes and API/state changes.

### D4 — Responsive refinement, motion, accessibility, visual QA

- Files: only the files changed in D1–D3: `web/src/styles.css`, `web/src/components/layout/app-layout.tsx`, the feedback components, the ten route pages, the two worklists, the new-order component, and doctor action components, plus their existing tests. Do not add a new visual-test framework in this chunk.
- Implement: breakpoint fixes, reduced-motion behavior, loading/empty/error parity, keyboard/screen-reader repair, visual cleanup.
- Skills: `web-design-guidelines`, `make-interfaces-feel-better`, `transitions-dev`; use `gsap-core` only if a documented timeline remains necessary.
- Accept: every screen works at 1440px and 768px; no critical horizontal overflow; focus order/visible focus/labels/live regions verified; reduced-motion removes nonessential transforms; screenshots actually reviewed.
- Test: full `web/` suite/typecheck/lint/build; run only existing browser/screenshot tooling if available.
- Visual checklist: compare all states against tokens; no accidental card sprawl; warnings/simulation labels remain prominent.
- Depends on: D1–D3. Out of scope: new features, dependencies, API contracts, and production clinical claims.

## G. Gemini execution protocol

1. Read this plan and `docs/frontend-api-handoff.md`; then read only files relevant to the current chunk.
2. Confirm the requested shared skills exist in `~/.agents/skills/`; activate only the skills named for that chunk.
3. Implement exactly one chunk. Preserve generated types, contracts, query behavior, role/privacy boundaries, and research-only wording.
4. Do not add dependencies without an explicit reason and approval. CSS is preferred; do not add GSAP unless a specific timeline requires it.
5. Run `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build` in `web/`. State actual pass/fail/skip results.
6. When a browser is available, capture/review desktop (1440px) and tablet (768px) screenshots; do not claim visual verification otherwise.
7. Report changed files, user-visible effects, checks, screenshot evidence, and any remaining risk. Stop and request approval before the next chunk.

## H. Definition of done

- A single token system and shared primitives are used consistently; screens no longer look like unrelated plain HTML.
- Every planned route has clear hierarchy at desktop/tablet dimensions with usable overflow behavior.
- Keyboard focus, label/error relationships, live feedback, contrast, disabled explanation, and reduced motion are present and verified.
- Existing frontend tests and the full typecheck/lint/build pass; preserved workflows are not replaced or weakened.
- Station privacy/data-minimization and identity verification behavior remain intact.
- Every result screen preserves eight-channel truth, current/history/void distinctions, warnings, and clear synthetic-research/non-clinical disclaimers.
