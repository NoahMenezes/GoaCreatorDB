# GoaConnect Screen-to-Table Mapping Reference

> **Complete Page, Endpoint, and Relational Database Matrix**  
> *Mapping every user interface screen to its API endpoints and database read/write dependencies.*

---

## 1. Summary Matrix

| Page Route | Primary API Endpoint(s) | Tables / Views Read | Tables Written | Operation Types |
|---|---|---|---|---|
| **`/` (Landing Page)** | `GET /api/stats/public`<br>`GET /api/creators/featured`<br>`GET /api/categories`<br>`GET /api/locations` | `v_creator_cards`<br>`v_collaborations`<br>`v_category_distribution`<br>`creators`, `businesses`, `locations` | None | Read-only |
| **`/guidelines` (Guidelines)** | Static / versioned guidelines (`2026-12-v1`) | None | None | Read-only |
| **`/login` (Sign In)** | `POST /api/auth/login`<br>`GET /api/auth/me` | `users`, `businesses`, `creators`, `sessions`, `v_user_standing` | `sessions`<br>`audit_log` | `INSERT` (sessions; blocked if `is_restricted`) |
| **`/register/business`** | `GET /api/taxonomy`<br>`POST /api/auth/register` | `locations`, `categories`, `users` | `users` (`terms_accepted_at`), `businesses`, `sessions`, `audit_log` | `INSERT` (in 1 transaction) |
| **`/register/creator` / `/join`** | `GET /api/taxonomy`<br>`POST /api/auth/register` | `locations`, `categories`, `users` | `users` (`terms_accepted_at`), `creators`, `creator_categories`, `social_accounts`, `creator_metrics`, `sessions`, `audit_log` | `INSERT` (in 1 transaction) |
| **`/forgot-password`** | `POST /api/auth/forgot-password` | `users`, `password_reset_tokens` | `password_reset_tokens` | `INSERT` (token hash) |
| **`/reset-password`** | `POST /api/auth/reset-password` | `password_reset_tokens`, `users` | `users`, `password_reset_tokens`, `sessions`, `audit_log` | `UPDATE` (password_hash, used_at)<br>`DELETE` (sessions) |
| **`/creators/[id]` (Public Creator)** | `GET /api/creators/[id]` | `v_creator_cards`, `creators`, `locations`, `creator_categories`, `categories`, `social_accounts`, `creator_metrics`, `reviews` | None | Read-only |
| **`/business/dashboard`** | `GET /api/dashboard/stats`<br>`GET /api/requests?limit=5`<br>`GET /api/shortlist`<br>`GET /api/account/standing`<br>`GET /api/notifications`<br>`GET /api/auth/me` | `businesses`, `v_collaborations`, `v_campaign_progress`, `collaboration_requests`, `shortlists`, `v_creator_cards`, `v_user_standing`, `sanctions`, `disputes`, `reviews` | None | Read-only |
| **`/business/discover`** | `GET /api/creators`<br>`GET /api/taxonomy`<br>`GET /api/shortlist`<br>`PUT /api/shortlist/[id]`<br>`DELETE /api/shortlist/[id]`<br>`POST /api/requests` | `v_creator_cards` (excludes restricted creators), `categories`, `locations`, `shortlists`, `v_user_standing` | `shortlists`, `collaboration_requests`, `agreements`, `agreement_items`, `campaign_events`, `audit_log` | `INSERT`, `DELETE` (shortlists)<br>`fn_create_campaign_request` |
| **`/business/shortlist`** | `GET /api/shortlist`<br>`DELETE /api/shortlist/[id]` | `shortlists`, `v_creator_cards`, `businesses` | `shortlists`, `audit_log` | `DELETE` (shortlists) |
| **`/business/requests`** | `GET /api/requests` | `collaboration_requests`, `v_campaign_progress`, `creators`, `businesses` | None | Read-only |
| **`/requests/[id]` / `/business/requests/[id]` / `/creator/requests/[id]`** | `GET /api/requests/[id]`<br>`PATCH /api/requests/[id]`<br>`GET`/`POST /api/requests/[id]/agreements`<br>`POST /api/requests/[id]/agreements/request-changes`<br>`POST /api/requests/[id]/deadline`<br>`GET`/`POST /api/requests/[id]/submissions`<br>`PATCH /api/requests/[id]/submissions/[submissionId]`<br>`GET /api/requests/[id]/timeline`<br>`GET`/`POST /api/requests/[id]/disputes`<br>`POST /api/disputes/[id]/respond` | `collaboration_requests`, `v_campaign_progress`, `agreements`, `agreement_items`, `deliverable_submissions`, `campaign_events`, `disputes`, `reviews`, `v_user_standing`, `businesses`, `creators`, `locations` | `collaboration_requests`, `agreements`, `agreement_items`, `deliverable_submissions`, `campaign_events`, `disputes`, `audit_log` | `fn_sign_agreement`, `fn_request_agreement_changes`, `fn_revise_agreement`, `fn_respond_to_request`, `fn_set_campaign_deadline`, `fn_submit_deliverable`, `fn_review_deliverable`, `fn_complete_request`, `fn_cancel_request`, `fn_cancel_blocked_campaign`, `fn_raise_dispute`, `fn_respond_to_dispute` |
| **`/business/reviews`** | `GET /api/reviews?filter=given`<br>`GET /api/requests?status=completed`<br>`POST /api/reviews` | `reviews`, `collaboration_requests`, `creators`, `businesses` | `reviews`, `audit_log` | `INSERT` (reviews) |
| **`/business/profile`** | `GET /api/profile`<br>`PUT /api/profile` | `businesses`, `locations`, `users` | `businesses`, `audit_log` | `UPDATE` (businesses) |
| **`/creator/dashboard`** | `GET /api/dashboard/stats`<br>`GET /api/requests?limit=5`<br>`GET /api/notifications`<br>`GET /api/account/standing`<br>`GET /api/auth/me` | `creators`, `v_collaborations`, `v_campaign_progress`, `collaboration_requests`, `creator_metrics`, `deliverable_submissions`, `disputes`, `sanctions`, `v_user_standing`, `reviews`, `users` | None | Read-only |
| **`/creator/requests`** | `GET /api/requests` | `collaboration_requests`, `v_campaign_progress`, `businesses`, `locations` | None | Read-only |
| **`/creator/collaborations`** | `GET /api/collaborations`<br>`GET /api/collaborations/[id]` | `v_collaborations`, `collaboration_requests`, `businesses`, `creators`, `reviews` | None | Read-only |
| **`/creator/reviews`** | `GET /api/reviews?filter=received` | `reviews`, `collaboration_requests`, `businesses` | None | Read-only |
| **`/creator/profile`** | `GET /api/profile`<br>`PUT /api/profile` | `creators`, `creator_categories`, `categories`, `locations`, `users` | `creators`, `creator_categories`, `audit_log` | `UPDATE` (creators)<br>`DELETE` & `INSERT` (creator_categories) |
| **`/creator/social`** | `GET`/`POST`/`DELETE /api/social/accounts`<br>`GET /api/social/metrics`<br>`POST /api/social/sync` | `social_accounts`, `creator_metrics`, `creators` | `social_accounts`, `creator_metrics`, `audit_log` | `INSERT`, `DELETE` (social_accounts)<br>`INSERT` (creator_metrics) |
| **`/admin` (Control Center)** | `GET /api/admin/dashboard`<br>`GET`/`POST /api/admin/verifications`<br>`GET`/`PATCH`/`DELETE /api/admin/users` | `v_admin_kpis`, `v_monthly_request_velocity`, `v_category_distribution`, `v_taluka_stats`, `v_top_creators`, `v_top_businesses`, `v_user_standing`, `users`, `creator_metrics`, `collaboration_requests`, `sanctions`, `audit_log` | `users`, `creator_metrics`, `audit_log` | `UPDATE` (`is_verified`, `data_source`)<br>`DELETE` (`users` only with 0 requests & 0 sanctions; `409` otherwise) |
| **`/admin/disputes` & `/admin/disputes/[id]`** | `GET /api/admin/disputes`<br>`GET /api/admin/disputes/[id]`<br>`POST /api/admin/disputes/[id]/resolve` | `disputes`, `collaboration_requests`, `v_campaign_progress`, `agreements`, `agreement_items`, `deliverable_submissions`, `campaign_events`, `v_user_standing`, `sanctions`, `businesses`, `creators`, `users` | `disputes`, `collaboration_requests`, `sanctions`, `campaign_events`, `audit_log` | `fn_resolve_dispute` |
| **`/admin/sanctions`** | `GET`/`POST /api/admin/sanctions`<br>`PATCH /api/admin/sanctions/[id]` | `v_user_standing`, `sanctions`, `users`, `creators`, `businesses` | `sanctions`, `sessions` (deleted on active block), `campaign_events`, `audit_log` | `fn_impose_sanction`, `fn_lift_sanction`, `fn_update_penalty_status` |

---

## 2. Detailed Workflow & Privacy Rules Mapped Across Screens

1. **Managed Booking & Negotiation (`/business/discover`, `/requests/[id]`)**:
   - `POST /api/requests` validates `guidelines_accepted = true`, forbids `deadline`, and invokes `fn_create_campaign_request` to create `collaboration_requests` (`pending`), `agreements` v1 (`proposed`), `agreement_items`, and initial `campaign_events` in one transaction.
   - `POST /api/requests/[id]/agreements/request-changes` and `POST /api/requests/[id]/agreements` execute `fn_request_agreement_changes` and `fn_revise_agreement` (supersede old -> insert `v+1` + items -> mirror commercial snapshot to `collaboration_requests` while `pending`).
2. **Signature Privacy & Contact Reveal (`/requests/[id]`, `GET /api/requests`, `GET /api/requests/[id]`)**:
   - `PATCH /api/requests/[id]` (`action: 'sign'`) invokes `fn_sign_agreement`, locking the agreement (`status = 'signed'`) and transitioning the request to `'accepted'`.
   - `businesses.contact_phone` is revealed to the creator **only** when `collaboration_requests.status IN ('accepted', 'disputed', 'completed')`. User emails are never leaked to counterparties.
3. **Post-Signature Deadlines & Deliverables (`/requests/[id]`)**:
   - `POST /api/requests/[id]/deadline` calls `fn_set_campaign_deadline` once with a strictly future `Asia/Kolkata` date (`YYYY-MM-DD`).
   - `POST /api/requests/[id]/submissions` (`fn_submit_deliverable`) requires `deadline IS NOT NULL` and validates `https://` platform domain + `uq_submissions_active_post_url` (allowing same-URL resubmission after `revision_requested`).
   - `PATCH /api/requests/[id]/submissions/[submissionId]` (`fn_review_deliverable`) records `'approved'` or `'revision_requested'` (requiring `reviewer_note`).
   - `PATCH /api/requests/[id]` (`action: 'cancel'`) requires a `reason` when `accepted` and is refused (`409`, `"work has been submitted, raise a dispute instead"`) if any row exists in `deliverable_submissions` (`action: 'cancel_due_to_block'` remains allowed when counterpart is restricted).
4. **Disputes, Repeat-Offender Policy & Enforcement (`/admin/disputes/[id]`, `/admin/sanctions`, `/login`, `requireAuth`)**:
   - `POST /api/requests/[id]/disputes` (`fn_raise_dispute`) freezes the campaign in `'disputed'`; `POST /api/disputes/[id]/respond` (`fn_respond_to_dispute`) enforces the 72-hour reply window (`409` after expiry).
   - `POST /api/admin/disputes/[id]/resolve` (`fn_resolve_dispute`) unlocks admin decision once respondent replies or 72h pass, updates `collaboration_requests`, optionally sets `new_deadline` on `'resume'`, auto-inserts warnings for guilty findings `1..3`, and leaves `4+` findings flagged in `v_user_standing.needs_sanction_review`.
   - `loginUser()`, `getSession()` / `requireAuth()`, and `proxy.ts` re-check `fn_is_user_restricted` / `v_user_standing` on login and every authenticated request; unpaid `penalty` sanctions do not block login or actions.
   - `DELETE /api/admin/users` enforces zero campaign history and zero sanctions (`409` `"has campaign history, use a block instead"`).
