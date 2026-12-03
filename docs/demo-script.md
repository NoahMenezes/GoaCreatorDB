# GoaConnect Live Demo Script

**Total Runtime**: ~12 minutes (including a dedicated **3-minute Campaign & Dispute Governance Segment**).  
**Pre-Demo Reset**:

```bash
bun run demo:reset
npm run dev
# Verify app is running at http://localhost:3000
```

**Primary Demo Logins**:
- **Business**: `palmeira@goaconnect.in` / `business123` (`Café Palmeira`)
- **Creator**: `rahul@goaconnect.in` / `creator123` (`Rahul Naik`)
- **Admin**: `admin@goaconnect.in` / `admin123` (`Platform Admin`)
- **Governance Accounts**: `zoya@goaconnect.in` / `password123`, `villaterra@goaconnect.in` / `password123`, `solmirage@goaconnect.in` / `password123`, `ananya@goaconnect.in` / `password123`, `biz_6_aliya_armstrong@example.com` / `password123`

---

## Segment 1: Schema Architecture & Discovery (3 minutes)

1. Open `/` in the browser (light theme, toggle dark theme briefly to showcase token parity).
2. Log in as **Café Palmeira** (`palmeira@goaconnect.in` / `business123`) and open `/business/discover`.
3. Filter by **North Goa**, search creators using trigram-backed matching (`idx_creators_full_name_trgm`, `idx_social_accounts_handle_trgm`), and inspect verified metrics from `v_creator_cards`.
4. Click **Send Booking Brief** on a creator without an active pending request:
   - Point out the repeatable deliverables builder (`reel`, `story`, `post`, `video`, `other` across `instagram` / `youtube`), contract terms, and mandatory **"I accept the Collaboration Guidelines"** consent checkbox.
   - Submit (`POST /api/requests` -> `fn_create_campaign_request`) creating `collaboration_requests` + `agreements` (`v1`, SHA-256 `content_hash`) + `agreement_items` + immutable `campaign_events`.

---

## Segment 2: 3-Minute Governance Spotlight — Sign Agreement, Timeline, Dispute, Resolution & Warning

> **Goal**: Demonstrate the full end-to-end contractual & dispute enforcement loop backed by PostgreSQL PL/pgSQL functions and triggers.

### Minute 0:00 – 0:50 · Sign the Agreement & Inspect the Timeline
1. Log in as **Rahul Naik** (`rahul@goaconnect.in` / `creator123`) and navigate to `/creator/requests`.
2. Open the newly created `pending` request at `/requests/[id]`.
3. Show the **7-Stage Progress Stepper** (`Request Sent` -> `Terms Proposed` -> `Agreement Signed` -> ...), the **Agreement Card** with version `v1`, `guidelines_version`, and SHA-256 **Content Hash**, and the item list.
4. Click **Sign & Accept Agreement** (`PATCH /api/requests/[id] { action: "sign" }` -> `fn_sign_agreement`).
   - Point out that both `business_signed_at` and `creator_signed_at` are now stamped, contact details unlock strictly for `accepted` status, and `agreement_signed` + `request_accepted` append directly to the **Event Timeline** (`campaign_events`).

### Minute 0:50 – 1:35 · Set Deadline & Raise a Dispute
1. Switch back to **Café Palmeira** (`palmeira@goaconnect.in`) on the same `/requests/[id]` campaign page.
2. Set the one-time `Asia/Kolkata` delivery **Deadline** (`POST /api/requests/[id]/deadline` -> `fn_set_campaign_deadline`). Show that the deadline card locks immediately afterward (`Deadline locked`).
3. Click **Raise Dispute** (`POST /api/requests/[id]/disputes` -> `fn_raise_dispute`), enter a concrete reason (e.g. `"Creator unavailable on confirmed shoot date"`), attach an `https://` evidence link, and submit.
4. Show the campaign header switching to **Disputed**, the **Dispute Panel** showing the **72-hour response countdown**, and the `dispute_raised` entry on the timeline.

### Minute 1:35 – 2:30 · Respondent Statement & Admin Resolution
1. Briefly demonstrate the **72-Hour Protection Guard**: open `/admin/disputes` as `admin@goaconnect.in` (`admin123`), inspect **Dispute #1** (only ~4h left, no response yet) to show the decision form disabled (`409` enforced in SQL + UI) with remaining-hour explanation.
2. Switch back to **Rahul Naik** on `/requests/[id]` and submit a **Respondent Statement** (`POST /api/disputes/[id]/respond` -> `fn_respond_to_dispute`). Notice `dispute_response_submitted` appears in the timeline and unlocks immediate admin adjudication.
3. Log back in as **Admin** (`admin@goaconnect.in`), open `/admin/disputes`, and select the dispute:
   - Point out the locked agreement SHA-256 hash, deliverable items, timeline, raiser's evidence, and respondent statement.
   - Choose Outcome **`Cancel`**, Faulty Party **`Creator`**, enter **Admin Notes**, and click **Resolve Dispute** (`POST /api/admin/disputes/[id]/resolve` -> `fn_resolve_dispute`).

### Minute 2:30 – 3:00 · Verify Automatic Escalation Warning & Audit Ledger
1. Point out in `/admin/sanctions` and `/admin/audit-log` (filtered to `disputes` and `sanctions`) that resolving with fault automatically inserted a **`warning`** sanction and recorded `dispute_resolved` + `sanction_applied` in `campaign_events`.
2. Switch back to **Rahul Naik** (`rahul@goaconnect.in`) on `/creator/dashboard` (or `/requests/[id]`):
   - Point out the **Account Standing Warning Banner** displaying `warnings: 1/3`, the exact dispute reference, and the admin's warning reason (`GET /api/account/standing` -> `v_user_standing`).

---

## Segment 3: Repeat Offenders, Blocks & Database Proof (6 minutes)

1. **Flagged 4th-Strike Account & Instant Session Revocation** (`/admin/sanctions`):
   - In `/admin/sanctions`, point out `biz_6_aliya_armstrong@example.com` pinned at the top under **Flagged for Sanction Review** (`guilty_count = 4`, `needs_sanction_review = true`).
   - Impose a 7-day **Temporary Block** (`POST /api/admin/sanctions` -> `fn_impose_sanction`) requiring a written reason.
   - Show that `trg_sanctions_revoke_sessions` immediately deletes active sessions and login attempts fail with `403` until an admin clicks **Lift** (`POST /api/admin/sanctions/[id]` -> `fn_lift_sanction`).
2. **Analytics Views & Database Guarantees**:
   - Open `/admin` overview (KPI cards: `Disputes Open`, `Users Flagged`, `Audit Entries`, Taluka distribution, Monthly Request Velocity) and `/admin/users` (`Guilty` & `Restriction` columns).
   - Run selected queries from [docs/sql-demo.sql](docs/sql-demo.sql) in `psql`:
     - **Query 30**: Full `campaign_events` ledger timeline
     - **Query 31 & 32**: Repeat offenders (`HAVING`) & `v_user_standing` flagged queue
     - **Query 33 & 34**: Average time-to-signature (`ROLLUP`) & on-time vs late window functions
     - **Query 35**: Live `fn_resolve_dispute` transaction followed by `ROLLBACK` demonstrating zero persisted side effects
     - **Trigger check**: Show `campaign_events` rejecting `UPDATE`/`DELETE`/`TRUNCATE` unconditionally.
