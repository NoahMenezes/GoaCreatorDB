# GoaConnect — Goa Creator & Local Brand Collaboration Marketplace

A full-stack DBMS & web platform built with **Next.js 16 (App Router, Turbopack)**, **React 19**, **Tailwind CSS v4**, and **PostgreSQL 16**. GoaConnect connects Goan hospitality, dining, retail, and wellness businesses with verified local creators across all **12 talukas of North & South Goa**, enforcing contractual collaboration agreements, deliverable verification, dispute resolution, and moderation sanctions directly at the database layer.

---

## Core Architecture & Features

- **Database-First Governance (PostgreSQL 16)**:
  - **17 Core Business ERD Tables + 3 Supporting System Tables** (`sessions`, `password_reset_tokens`, `audit_log`), **11 Views**, **20 Triggers**, **36 Custom PL/pgSQL Functions**, and **82 Indexes** (including 6 workflow partial unique indexes and 2 GIN trigram indexes via `pg_trgm`).
  - **Versioned Hash-Sealed Agreements**: Bookings create an immutable agreement `v1` + line items (`agreement_items`) + SHA-256 `content_hash` inside `fn_create_campaign_request`. Creators can sign (`fn_sign_agreement`) or request revisions (`fn_request_agreement_changes`), and businesses propose revised versions (`fn_revise_agreement`) with mirrored list-view summaries strictly guarded by `trg_collab_request_guard`.
  - **7-Stage Campaign Workflow**:
    1. `request_sent` (`pending`)
    2. `terms_proposed` (versioned agreements / revisions)
    3. `agreement_signed` (`accepted`)
    4. `deadline_set` (`Asia/Kolkata` end-of-day future date via `fn_set_campaign_deadline`)
    5. `work_submitted` (`deliverable_submissions` with HTTPS + platform host validation and partial unique active URL guard)
    6. `work_approved` (per-item approval or revision request via `fn_review_deliverable`)
    7. `completed` (`fn_complete_request`, unlocking mutual `1..5` reviews) or `disputed` / `rejected` / `cancelled`
  - **Dispute & Sanction Governance**:
    - Either party may escalate an active campaign to `disputed` (`fn_raise_dispute`) with `https://` evidence URLs.
    - Respondents have a **72-hour** window to reply (`fn_respond_to_dispute`). Admins can resolve early once the respondent replies, or immediately after 72 hours (`fn_resolve_dispute`), picking outcome `resume` (with optional `new_deadline`), `complete`, or `cancel`, and optionally assigning fault.
    - Guilty findings automatically issue escalating `warning` sanctions (`1..3`) and flag `needs_sanction_review = true` in `v_user_standing` upon a user's **4th+ unreviewed guilty finding**. Admins can impose `temporary_block`, `suspension`, or financial `penalty` (`unpaid | settled | waived`), lift active sanctions (`fn_lift_sanction`), and inspect everything in `/admin/disputes`, `/admin/sanctions`, and `/admin/audit-log`.
    - Active blocks/suspensions revoke active `sessions` via `trg_sanctions_revoke_sessions`, block login (`403`), and forbid new bookings (`fn_is_user_restricted`).
- **Role-Based Portals**:
  - **Public**: Showcase (`/`), Discovery Directory (`/portal/discover`, `/business/discover`), Collaboration Guidelines (`/guidelines`), Auth (`/login`, `/register`, `/register/business`, `/forgot-password`, `/reset-password`).
  - **Business (`/business/*`)**: Analytics Dashboard (`/business/dashboard`), Creator Discovery & Booking Brief Drawer (`/business/discover`, `/business/creators/[id]`), Campaign Requests (`/business/requests`, `/requests/[id]`), Shortlists (`/business/shortlist`), Reviews (`/business/reviews`), Profile (`/business/profile`).
  - **Creator (`/creator/*`)**: KPI Dashboard (`/creator/dashboard`), Campaign Requests & Deliverables (`/creator/requests`, `/requests/[id]`), Collaborations (`/creator/collaborations`), Social Accounts & Sync (`/creator/social`), Reviews (`/creator/reviews`), Profile (`/creator/profile`).
  - **Admin (`/admin/*`)**: Executive Dashboard (`/admin`), Dispute Resolution Queue & Detail (`/admin/disputes`, `/admin/disputes/[id]`), Moderation & Sanctions (`/admin/sanctions`), Audit Log Explorer (`/admin/audit-log`), User Standing Directory (`/admin/users`), Metric Verifications (`/admin/verifications`), Locations & Categories Taxonomy (`/admin/taxonomy`), Analytics & Exports (`/admin/reports`).

---

## System Architecture

```
Browser (Next.js App Router + Tailwind v4 UI)
  ├── Public & Shared Routes: /, /guidelines, /requests/[id], /login, /register*
  ├── Role Portals: /business/*, /creator/*, /admin/* (proxy.ts RBAC + session enforcement)
  └── REST API Route Handlers (app/api/**/route.ts, Zod validation, { data, error, meta })
         │
         ▼ (pg Pool + withTransaction(userId) setting app.user_id)
PostgreSQL 16 (Asia/Kolkata)
  ├── 17 Core Tables + 3 System Tables (audit_log, sessions, password_reset_tokens)
  ├── 36 fn_* PL/pgSQL Workflow, Validation & Standing Functions
  ├── 20 Triggers (State Guards, Append-Only campaign_events, Session Revocation, Audit Log)
  └── 11 Reporting & Governance Views (v_campaign_progress, v_user_standing, v_admin_kpis, ...)
```

---

## Documentation Index

| Document | Contents |
| --- | --- |
| [docs/schema.md](docs/schema.md) | Full data dictionary (17 core + 3 system tables), 1NF–3NF notes, triggers, functions, views, and indexes |
| [docs/campaign-workflow-design.md](docs/campaign-workflow-design.md) | Campaign state machine, agreement hashing, deadline/escalation rules, dispute & sanction policies |
| [docs/erd.eraser](docs/erd.eraser) & [docs/er-diagram.eraser](docs/er-diagram.eraser) | Canonical Eraser ERD source definitions synced via `bun run db:erd-check` |
| [docs/sql-demo.sql](docs/sql-demo.sql) | 35 executable PostgreSQL queries (joins, CTEs, window functions, governance views, `ROLLBACK` transactions, `EXPLAIN ANALYZE`) |
| [docs/demo-script.md](docs/demo-script.md) | Live presentation script including the 3-minute agreement, timeline, dispute, resolution, and warning walkthrough |
| [docs/openapi.yaml](docs/openapi.yaml) | OpenAPI specification for the REST API endpoints |

---

## Quick Start

### 1. Prerequisites
- **Docker** (PostgreSQL 16 service in `docker-compose.yml` on port `5433`)
- **Bun** (`bun@1.4+`) and **Node.js**

### 2. Environment Variables
Create `.env` (or `.env.local`) in the project root:

```env
DATABASE_URL=postgresql://goacreator:goacreator_secret_password@localhost:5433/goacreatordb
AUTH_SECRET=your-local-secret
```

### 3. Start PostgreSQL, Run Migrations & Seed
```bash
docker compose up -d
bun run db:migrate
bun run db:seed
```

To reset and re-seed at any time:
```bash
bun run demo:reset
```

### 4. Start the Application
```bash
npm run dev
# Opens on http://localhost:3000 (uses Next.js 16 Turbopack; do not pass --webpack with Tailwind v4)
```

---

## Seeded Demo Accounts

All accounts below are deterministically created by [scripts/seed.ts](scripts/seed.ts):

| Role | Email | Password | Seeded Purpose / Standing |
| --- | --- | --- | --- |
| Admin | `admin@goaconnect.in` | `admin123` | Platform administrator (`/admin`, disputes, sanctions, audit log) |
| Business | `palmeira@goaconnect.in` | `business123` | Café Palmeira (Calangute); rich showcase campaign stages |
| Creator | `rahul@goaconnect.in` | `creator123` | Rahul Naik; verified creator with multi-stage deliverables |
| Showcase Parties | `zoya@goaconnect.in`, `ananya@goaconnect.in`, `villaterra@goaconnect.in`, `solmirage@goaconnect.in` | `password123` | Participants in Open Dispute `#1` (~4h left) and `#2` (past 72h) |
| Flagged Business | `biz_6_aliya_armstrong@example.com` | `password123` | 4 guilty dispute findings (`needs_sanction_review = true`) |
| Blocked Creator | `creator_6_howell.huel60@example.com` | `password123` | Active 14-day `temporary_block` (`is_restricted = true`) |

---

## Testing & Verification

```bash
# Lint check (ESLint 9 / Next config)
npm run lint

# ERD synchronization + Unit + API + Database trigger/function tests
# Note: test:api and E2E use the isolated goa_test database
bun run test

# Individual suites
bun run db:erd-check
bun run test:unit
bun run test:api
bun run test:db

# Playwright End-to-End tests across all 8 browser specs (requires app server on :3000)
npx playwright test
```

Playwright E2E coverage in [e2e/](e2e):
- `01-business-request.spec.ts` — Booking brief drawer, guideline acceptance, agreement v1 creation
- `02-creator-accept.spec.ts` — Creator review & initial acceptance flow
- `03-business-complete-review.spec.ts` — Completion and mutual rating workflow
- `04-admin-verify.spec.ts` — Admin dashboard and creator metric verification
- `05-flow-a-full-campaign.spec.ts` — Full 7-stage Flow A (create brief -> sign agreement -> set deadline -> submit deliverable -> approve -> complete)
- `06-flow-b-changes-loop.spec.ts` — Flow B contract negotiation loop (request changes -> revise v2 -> verify content hash -> sign -> set deadline)
- `07-flow-c-dispute-fault-warning.spec.ts` — Flow C governance loop (raise dispute -> respondent reply -> admin resolve with fault -> verify warning banner)
- `08-flow-d-flagged-block-and-lift.spec.ts` — Flow D moderation loop (flagged 4th-strike user -> impose temporary block -> verify login 403 -> lift restriction -> verify login restored)
