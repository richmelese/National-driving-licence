# National Driver Licensing & Window Tint Permit IMS

Implementation of the *Concept Note for the Integrated National Driver Licensing and Vehicle Window Tint Permit Information Management System* (Ministry of Logistics, Tahsas 2019 E.C.):
one national platform with a **shared core** and two modules, **Driver Licence** and **Window Tint Permit**.

## Repository layout

```
dms-platform/
├── apps/
│   ├── backend/          NestJS 11 API + Prisma 6 (PostgreSQL)
│   │   ├── prisma/       schema.prisma, migrations, seed.ts
│   │   └── src/
│   │       ├── common/        auth guard + roles, audit trail, numbering (NDIN, permit no.), encryption, notifications
│   │       ├── credentials/   Ed25519 signing, QR tokens, public key endpoint
│   │       ├── integrations/  Fayda, vehicle registration (ቦሎ), payments (telebirr / banks) adapters
│   │       ├── drivers/       national driver registry, NDIN, Fayda duplicate detection
│   │       ├── licences/      training, learner permits, tests, medical, issuance, renewal, replacement, suspension
│   │       ├── legacy/        legacy licence verification and Annex 3 conversion
│   │       ├── vehicles/      vehicle reference, transfer and ቦሎ clearance
│   │       ├── tint/          tint permit workflow, VLT measurement, certificates, violations, daily expiry job
│   │       ├── verification/  public and police QR / plate / licence verification
│   │       ├── penalties/     national penalty-point record, automatic suspension, novice re-test
│   │       ├── complaints/    three-level complaint handling with working-day deadlines
│   │       ├── foreign/       foreign licence conversion, visitor validity, international driving permits
│   │       ├── testing/       question bank and computer-based written test (CBT)
│   │       ├── master-data/   category rules and licence codes (Annex 1 & 2), editable by the Ministry
│   │       ├── institutions/  accreditation, test centres and examiner licences
│   │       ├── integration/   API keys for regional DMS / penalty system, category standardization
│   │       ├── reports/       dashboard, authority activity, tint six-monthly, data quality, alerts
│   │       ├── health/        liveness / readiness probes
│   │       └── admin/         users, organizations, notification outbox, audit log
│   └── frontend/         Next.js 15 (App Router) web portal
│       └── src/app/           dashboard, drivers, licences, training, testing, institutions, master-data, legacy, foreign, tint, vehicles, police,
│                              penalties, complaints, reports, integration, verify, account, admin
├── packages/
│   └── shared/           business rules used by both apps (categories, validity, VLT limits, SLAs, sanctions)
├── deploy/               production compose stack, nginx reverse proxy, env template
└── docker-compose.yml    PostgreSQL for development
```

## Getting started

Requirements: Node.js 20+, Docker (for PostgreSQL).

```bash
npm install
cp apps/backend/.env.example apps/backend/.env
cp apps/frontend/.env.example apps/frontend/.env.local
npm run db:up            # start PostgreSQL
npm run build:shared
npm run db:migrate       # apply migrations
npm run db:seed          # demo organizations, one user per role, sample vehicles

npm run dev:backend      # API      → http://localhost:4500/api/v1   (Swagger: /api/docs)
npm run dev:frontend     # web app  → http://localhost:3500
npm test                 # rule unit tests
```

Demo users (password `Password123!`, development only). Role codes follow the portal specification (§3):

| Code | Role | E-mail |
|---|---|---|
| P1/P2 | Applicant (self-service) | applicant@demo.et |
| L1 / L2 / L3 / L4 | Registration officer / Licensing approver / Card printer / Legacy records officer | licensing@aa.gov.et / approver@aa.gov.et / printer@aa.gov.et / legacy@aa.gov.et |
| L5 / L6 / L7 / L8 / L9 | Training institution / Test centre manager / Invigilator / Practical examiner / Health facility | school@demo.et / tcmanager@demo.et / invigilator@demo.et / examiner@demo.et / health@demo.et |
| L10 | Regional bureau supervisor | regional@aa.gov.et |
| T1–T7 | Tint screener / Medical board / Police commission / MoFA protocol / Appointing institution / Installer / Inspection station | screener@aa.gov.et / board@demo.et / commission@police.gov.et / protocol@mofa.gov.et / appointing@demo.et / installer@demo.et / station@demo.et |
| M1 / M2 / M3 | Tint reviewer / Lead Executive / Minister | reviewer@mol.gov.et / lead@mol.gov.et / minister@mol.gov.et |
| M4 / M5 | Licensing supervisor / Master data managers (two, for four-eyes approval) | supervisor@mol.gov.et / masterdata@mol.gov.et, masterdata2@mol.gov.et |
| M6 | Question author / Question reviewer | author@mol.gov.et / qreviewer@mol.gov.et |
| M7 / M8 | Auditor / Analyst | auditor@mol.gov.et / analyst@mol.gov.et |
| E1 / E2 | Traffic police (officer ID `AA-POL-0001`, PIN sign-in after setting a PIN) / Police supervisor | police@aa.gov.et / policesup@aa.gov.et |
| S1 / S2 | National administrator / Organization administrator (test centre) | admin@mol.gov.et / orgadmin@demo.et |

## What is implemented (by concept-note section)

| Concept note | Implementation |
|---|---|
| §5.1 Shared core | One national registry; driver record update with Fayda re-verification for identity changes; merge of duplicate records (history moved, audited); federated access — regional officers see their region, national roles see everything |
| §5.3 Identifiers | NDIN `ETH` + 9 digits + Luhn check digit (e.g. `ETH0000001024`); licence `DL-2019-0000001`; permit `ኢ.መ-2019-000123`; complaint `CMP-…`; IDP `IDP-…` (Ethiopian year) |
| §5.4.1 Categories & codes (Annex 1 & 2) | **Master data in the database**, maintained by the Ministry (Licence master data page): A1–D3 with hierarchy, prerequisites, minimum age, **minimum education**, **driving experience**, health group, minimum theory/practical training hours, E endorsement; code table (01/02, 10–44, 78, 79(…), 95, T, ADR, M, plus Ministry-added codes) — checked at learner permit, issuance and medical submission |
| Module 1 Institutions | **Accreditation** of training institutions, test centres and health facilities (number, validity, suspension with notification); test centre and **examiner licence management** with pass rates; training-institution quality (first-attempt practical pass rate of trainees); expiring accreditation/licence report. Unaccredited or suspended institutions cannot submit training, test or medical records |
| Module 1 Training | Trainee records with theory and practical hours, dates, instructor and certificate; progress against the category minimum; learner permit only after enrolment |
| §5.4.2 Lifecycle | Training, 6-month learner permit, **computer-based written test** from a national question bank (random questions, per-candidate option order, timer, automatic scoring — manual written scores are refused), practical test by an **independent licensed examiner** at a test centre, medical results, issuance checks, 2-year novice period with **re-test after a serious offence**, nightly validity job with 30-day reminders, renewal, replacement, suspension/revocation |
| §5.4.2 Penalties | National penalty record (police, tint violations, penalty system API), 24-month points window, automatic suspension at the threshold, SMS to the driver |
| §5.4.3 Legacy conversion | Verification (verified / suspicious / forged with e-mail alert), schedule year, appointments, grace extensions, deadlines from the directive date, progress per year and region, Annex 3 rules as master data |
| Module 1 Foreign licences | Conversion with category mapping and medical check, visitor validity check for police, international driving permit issue |
| §5.5 Tint permits | Five permit types each submitted by the right institution (MoFA, Police Commission, appointing institution, applicant), threat assessment encrypted, institution reference, Fayda re-check for special cases, medical board, screening, review, two-person decision, Minister-only special cases, payment, VLT with calibration check, e-certificate, renewal, termination, paper-permit migration, SLA due dates, unusual-volume alerts |
| §5.5.3 Enforcement | VLT limits with tolerance, 3-step sanction ladder, violation linked to the driver's penalty record, ቦሎ and transfer clearance, police-vehicle exemption by the Police Commission, daily expiry / reminder job |
| §5.6 Police | One roadside view by QR, licence number or plate; **offline QR verification** on the device with cached public keys (revoked keys rejected) |
| §5.7 Fayda | Adapter (mock in development, refused in production); Fayda numbers stored only as HMAC hash + last 4 digits; manual exception workflow |
| §5.8 Multilingual | Amharic, English, Afaan Oromoo, Afaraf, Af Soomaali, Tigrinya — the last four are machine-drafted and **must be reviewed by certified translators** |
| §5.9 / §5.10 QR & signing | Ed25519-signed QR tokens with key id, key ring with rotation and revocation, card versioning, role-based verification views |
| §5.11 Security | JWT + role guard, password policy (10+ chars, mixed), bcrypt cost 12, account lock after 5 failures, rate limits, helmet headers, AES-256-GCM for medical/security data, full audit trail, startup refusal of unsafe production configuration |
| §4 / §6 Complaints | Licensing authority → regional bureau → Ministry, each with a working-day deadline, escalation by the complainant, SMS updates |
| §6 Integration | API keys with scopes for regional DMS (Fayda check, driver status, issue/renew, change feed, legacy batch) and the national penalty system; regional category codes standardized via master data |
| §6 Reporting | Dashboard, authority activity by region, tint six-monthly, special cases, legacy progress, data quality (duplicates, manual identities, overdue work), alerts — with CSV export and print |

### Portal specification (roles, modules and workflows)

| Area | Implementation |
|---|---|
| Public landing page | National emblem, animated sample card, service tiles, QR verification and staff sign-in (`/`) |
| Sign-in and sessions | Staff one-time code by e-mail after the password (on by default in production, `AUTH_STAFF_OTP`), 15-minute idle timeout for staff, staff accounts unused for 90 days disabled nightly, police officer ID + PIN for the roadside app, expired sessions return to sign-in with the reason |
| Roles and duties | One person may hold several roles; conflicting pairs (e.g. opener and approver, author and reviewer) are refused; S2 organization administrators grant only the roles of their own organization type |
| Applicant self-service (`/my`) | Link the account with Fayda number + date of birth; licence, applications, test bookings, conversion appointments, penalty points and complaints; renewal and replacement requests; test booking and cancellation |
| Licence applications | APPLIED → ELIGIBLE → paid → APPROVED (L2, never the opener) → PRINTED (L3, never the approver) → COLLECTED (identity confirmed); signed decision, payment gateway callback with HMAC signature, SMS at each step |
| Test centre and CBT | Sessions with seats and rooms, booking with readiness checks, check-in by NDIN/Fayda, invigilator-started CBT in the session language, examiner assignment (independence and Ministry approval enforced), practical results with GPS/camera evidence, centre reports |
| Question bank | Draft → review → approved → retired; reviewer never the author; all six languages before approval; test blueprints per category checked against the live pool; item statistics |
| Master data change control | Every change to categories, codes, fees and Annex 3 is a proposal approved by a second person and applied from its effective date; versioned category rules |
| Examiner approval | Licensing supervisor approves each examiner; a changed professional licence needs fresh approval |
| Tint additions | Return for correction (30-day deadline), VLT meter register with calibration, overdue alerts to the responsible role and its supervisor, reasoned and audited access to medical and security data, medical board membership |
| Police | Offline capture queue with exactly-once sync, supervisor report by area, type and sanction step |
| Reporting | Role-scoped reports (regional and national), auditor's read-only audit trail, S1 system health (integrations, API calls, failed sign-ins, locked accounts) |
| Fayda registration | Driver registration starts from the Fayda FIN: one-time code to the holder's phone, then name, date of birth, sex, address and photo fill in automatically |
| Exam rules | Written test pass mark 80 % by default (set per licence category), practical test 70 % with no critical fault, separation of duties (staff cannot proctor or grade their own test), passed candidates locked, attempt numbers, INCOMPLETE practical outcome with remarks, kiosk liveness watchdog and key blocking, question suspend/reinstate, Assessments overview (`/assessments`) |
| Licence card printing (DL5) | Readiness check (identity, training, test, medical, photo and signature), print queue, CR80 card PDF with ISO/IEC 18013-1 numbered fields and signed QR, blank-card stock batches with serial check, supervisor-authorised reprint with a reason (print defect, printer jam, faulty card stock, damaged before handover, data correction, version changed) that marks the old card spoiled and makes its QR verify as "card replaced", handover with identity confirmation and SMS |
| Tint certificate and sticker (TP6) | A5 e-certificate with the permitted VLT table, authorised drivers and verification QR; 85 × 85 mm windscreen sticker with QR, plate, permit number and expiry, for printing on tamper-evident (void-if-removed) film |
| Admin and lists | Tabbed admin console; every list is paged (server-side paging for drivers, licences and applications, with search) |

## Assumptions to confirm

These values are not fixed by the concept note. Each sits in one place (`packages/shared/src/enforcement.ts` unless noted) and should be confirmed by the Ministry:

- Minimum education, driving experience and training hours per category (seeded defaults in `packages/shared/src/licence.ts`; edit them on the Licence master data page once Annex 1 & 2 are confirmed).
- Suspension threshold **30 points** in 24 months; offence points catalogue.
- Complaint deadlines **10 / 15 / 15 working days**.
- Visitors may drive on a foreign licence for **3 months** after entry.
- CBT: **20 questions, 45 minutes**, pass mark 80% (`apps/backend/src/testing/testing.module.ts`).
- Unusual-volume alerts: **20 medical / 5 special-case** applications in 30 days.
- Late-renewal re-test rules (`apps/backend/src/licences/licences.service.ts`).
- Staff one-time code valid **5 minutes**, **5** wrong codes void it; staff idle timeout **15 minutes**; accounts disabled after **90 days** unused (`packages/shared/src/index.ts`).
- All fees are seeded at **0 ETB** (`DEFAULT_FEES`); set the real fees through master-data change control.
- Tint applications returned for correction close after **30 days** without resubmission; VLT meter calibration valid **12 months**.
- Offline police records are accepted up to **7 days** after capture.
- The seeded Annex 3 conversion rules and question bank are **placeholders** — replace them with the official tables and the official question bank.

## Production deployment

Topology: nginx reverse proxy → Next.js web app and NestJS API on one origin → PostgreSQL. TLS terminates at the data-centre load balancer.

```bash
cp deploy/.env.prod.example deploy/.env.prod     # fill every secret from the secret store
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod up -d --build
# first install only — create the national administrator (the demo seed must never run in production):
docker compose -f deploy/docker-compose.prod.yml --env-file deploy/.env.prod run --rm \
  -e ADMIN_EMAIL=... -e ADMIN_NAME="..." -e ADMIN_PASSWORD=... backend node scripts/create-admin.js
```

- The `migrate` service applies pending migrations (`prisma migrate deploy`) before the API starts.
- With `NODE_ENV=production` the API **refuses to start** with weak secrets, `FAYDA_MODE=mock`, or file-based signing keys.
- Probes: `GET /api/v1/health/live`, `GET /api/v1/health/ready` (database + signing key).
- Containers run as non-root; the API container is read-only; the database is not published.
- Back up the `pg_data` volume (e.g. nightly `pg_dump` to off-site storage) and keep `FAYDA_HASH_SECRET` and `DATA_ENCRYPTION_KEY` in escrow — losing them makes duplicate detection and encrypted records unrecoverable.
- Scheduled jobs (licence validity, tint expiry) run inside the API at 02:00; run one API replica, or move them to a single scheduler before scaling out.

## Still needed from outside the project before go-live

- **Fayda / NIDP live adapter** — `FaydaService.verifyLive` fails closed until the NIDP partner spec and credentials are issued.
- **Live integrations** — vehicle registration / ቦሎ, telebirr and banks, SMS gateway and e-mail relay (messages are currently stored in the notification outbox, visible under Administration).
- **HSM** for the QR signing key; document storage for uploads.
- **Official content** — Annex 3 tables, the question bank, the tint permit fee (`TINT_PERMIT_FEE`), certified translations.
- **Native police mobile app** — the web police page already verifies offline; a packaged app would add camera QR scanning.
