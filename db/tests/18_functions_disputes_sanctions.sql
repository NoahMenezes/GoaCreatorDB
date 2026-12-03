-- Test File: 18_functions_disputes_sanctions.sql
-- Description: Tests for 72h dispute window, guilty-count 1..3 warnings vs 4+ review flag,
--              unpaid penalty non-restriction, restriction enforcement, and no-fault blocked cancel

CREATE TEMP TABLE IF NOT EXISTS test_results (
  id SERIAL PRIMARY KEY,
  test_name TEXT NOT NULL,
  status TEXT NOT NULL,
  message TEXT
);
DELETE FROM test_results;

DO $test$
DECLARE
  v_u_admin INT;
  v_u_biz INT;
  v_u_cr INT;
  v_u_cr2 INT;
  v_biz INT;
  v_cr INT;
  v_cr2 INT;
  v_loc INT;
  v_future DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date + 14;
  v_future2 DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date + 21;
  v_req collaboration_requests;
  v_req_open collaboration_requests;
  v_req_disp collaboration_requests;
  v_disp disputes;
  v_standing RECORD;
  v_sanc sanctions;
  v_visible_count INT;
BEGIN
  SELECT location_id INTO v_loc FROM locations LIMIT 1;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('dsf_admin@test.com', 'h', 'admin', now()) RETURNING user_id INTO v_u_admin;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('dsf_biz@test.com', 'h', 'business', now()) RETURNING user_id INTO v_u_biz;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('dsf_cr@test.com', 'h', 'creator', now()) RETURNING user_id INTO v_u_cr;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('dsf_cr2@test.com', 'h', 'creator', now()) RETURNING user_id INTO v_u_cr2;
  INSERT INTO businesses (user_id, location_id, business_name) VALUES (v_u_biz, v_loc, 'DSF Biz') RETURNING business_id INTO v_biz;
  INSERT INTO creators (user_id, location_id, full_name) VALUES (v_u_cr, v_loc, 'DSF Creator 1') RETURNING creator_id INTO v_cr;
  INSERT INTO creators (user_id, location_id, full_name) VALUES (v_u_cr2, v_loc, 'DSF Creator 2') RETURNING creator_id INTO v_cr2;

  -- =========================================================================
  -- 1. 72-hour window: resolving too early rejected; late response rejected; resolve after 72h succeeds
  -- =========================================================================
  v_req := fn_create_campaign_request(
    v_u_biz, v_cr, 'paid', 5000, '72h Test', 'Msg', 'Terms', '2026-12-v1',
    '[{"item_type":"reel","platform":"instagram","description":"Reel"}]'::jsonb
  );
  PERFORM fn_sign_agreement(v_req.request_id, v_u_cr);
  PERFORM fn_set_campaign_deadline(v_req.request_id, v_u_biz, v_future);
  v_disp := fn_raise_dispute(v_req.request_id, v_u_biz, 'Missed shoot');

  -- Negative: resolving too early (no reply and < 72 hours)
  BEGIN
    PERFORM fn_resolve_dispute(v_disp.dispute_id, v_u_admin, 'cancel', v_u_cr, 'Too early');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_resolve_dispute: resolving too early rejected', 'FAIL', 'Allowed resolving before response or 72h');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_resolve_dispute: resolving too early rejected', 'PASS', 'Blocked early resolution: ' || SQLERRM);
  END;

  -- Backdate raised_at by 73 hours inside test script using session_replication_role = replica
  SET LOCAL session_replication_role = 'replica';
  UPDATE disputes SET raised_at = now() - interval '73 hours' WHERE dispute_id = v_disp.dispute_id;
  SET LOCAL session_replication_role = 'origin';

  -- Negative: respondent reply after 72 hours rejected
  BEGIN
    PERFORM fn_respond_to_dispute(v_disp.dispute_id, v_u_cr, 'Late statement after 72h');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_respond_to_dispute: late response after 72h rejected', 'FAIL', 'Allowed respondent reply after 72h');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_respond_to_dispute: late response after 72h rejected', 'PASS', 'Rejected late response after 72h: ' || SQLERRM);
  END;

  -- Positive: Admin resolves with outcome=resume + new_deadline after 72h elapsed (and sets finding 1)
  BEGIN
    PERFORM fn_resolve_dispute(v_disp.dispute_id, v_u_admin, 'resume', v_u_cr, 'Resumed with extended deadline', v_future2);
    SELECT * INTO v_req FROM collaboration_requests WHERE request_id = v_req.request_id;
    IF v_req.status = 'accepted' AND v_req.deadline = v_future2 AND EXISTS (
      SELECT 1 FROM campaign_events WHERE request_id = v_req.request_id AND event_type = 'deadline_set_by_admin'
    ) THEN
      INSERT INTO test_results (test_name, status, message)
      VALUES ('fn_resolve_dispute: resume with new_deadline + deadline_set_by_admin', 'PASS', 'Resumed campaign with admin deadline and event');
    ELSE
      INSERT INTO test_results (test_name, status, message)
      VALUES ('fn_resolve_dispute: resume with new_deadline + deadline_set_by_admin', 'FAIL', 'Status or deadline_set_by_admin missing');
    END IF;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_resolve_dispute: resume with new_deadline + deadline_set_by_admin', 'FAIL', SQLERRM);
  END;

  -- =========================================================================
  -- 2. Guilty findings 2 & 3 -> auto-warnings, needs_sanction_review stays false
  -- =========================================================================
  FOR i IN 2..3 LOOP
    v_req := fn_create_campaign_request(
      v_u_biz, v_cr, 'paid', 6000, 'Strike ' || i, 'Msg', 'Terms', '2026-12-v1',
      '[{"item_type":"reel","platform":"instagram","description":"Reel"}]'::jsonb
    );
    PERFORM fn_sign_agreement(v_req.request_id, v_u_cr);
    PERFORM fn_set_campaign_deadline(v_req.request_id, v_u_biz, v_future);
    v_disp := fn_raise_dispute(v_req.request_id, v_u_biz, 'Dispute #' || i);
    PERFORM fn_respond_to_dispute(v_disp.dispute_id, v_u_cr, 'Response #' || i);
    PERFORM fn_resolve_dispute(v_disp.dispute_id, v_u_admin, 'cancel', v_u_cr, 'Guilty finding #' || i);
  END LOOP;

  SELECT * INTO v_standing FROM v_user_standing WHERE user_id = v_u_cr;
  IF v_standing.guilty_count = 3 AND v_standing.warning_count = 3 AND v_standing.needs_sanction_review = false AND v_standing.is_restricted = false THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('guilty_count at 3: 3 warnings, not flagged, not restricted', 'PASS', 'guilty_count=3, warning_count=3, needs_sanction_review=false');
  ELSE
    INSERT INTO test_results (test_name, status, message)
    VALUES ('guilty_count at 3: 3 warnings, not flagged, not restricted', 'FAIL', format('Got guilty=%s warn=%s flag=%s rest=%s', v_standing.guilty_count, v_standing.warning_count, v_standing.needs_sanction_review, v_standing.is_restricted));
  END IF;

  -- =========================================================================
  -- 3. Guilty finding 4 -> no auto-warning, needs_sanction_review = true; linked sanction clears flag
  -- =========================================================================
  v_req := fn_create_campaign_request(
    v_u_biz, v_cr, 'paid', 7000, 'Strike 4', 'Msg', 'Terms', '2026-12-v1',
    '[{"item_type":"reel","platform":"instagram","description":"Reel"}]'::jsonb
  );
  PERFORM fn_sign_agreement(v_req.request_id, v_u_cr);
  PERFORM fn_set_campaign_deadline(v_req.request_id, v_u_biz, v_future);
  v_disp := fn_raise_dispute(v_req.request_id, v_u_biz, 'Dispute #4');
  PERFORM fn_respond_to_dispute(v_disp.dispute_id, v_u_cr, 'Response #4');
  PERFORM fn_resolve_dispute(v_disp.dispute_id, v_u_admin, 'cancel', v_u_cr, 'Guilty finding #4');

  SELECT * INTO v_standing FROM v_user_standing WHERE user_id = v_u_cr;
  IF v_standing.guilty_count = 4 AND v_standing.warning_count = 3 AND v_standing.needs_sanction_review = true AND v_standing.pending_review_dispute_count = 1 THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('guilty_count at 4: flagged for sanction review with 3 warnings', 'PASS', 'guilty_count=4, warning_count=3, needs_sanction_review=true');
  ELSE
    INSERT INTO test_results (test_name, status, message)
    VALUES ('guilty_count at 4: flagged for sanction review with 3 warnings', 'FAIL', format('Got guilty=%s warn=%s flag=%s pending=%s', v_standing.guilty_count, v_standing.warning_count, v_standing.needs_sanction_review, v_standing.pending_review_dispute_count));
  END IF;

  -- Unpaid penalty linked to dispute #4 clears needs_sanction_review and does NOT restrict user
  v_sanc := fn_impose_sanction(v_u_cr, v_u_admin, 'penalty', 'Late delivery fee', v_disp.dispute_id, NULL, 2500);
  SELECT * INTO v_standing FROM v_user_standing WHERE user_id = v_u_cr;
  IF v_standing.needs_sanction_review = false AND v_standing.is_restricted = false AND v_standing.unpaid_penalty_total = 2500 THEN
    -- Also confirm user with unpaid penalty can still sign new campaign bookings (not restricted)
    v_req := fn_create_campaign_request(
      v_u_biz, v_cr, 'paid', 5500, 'Booking During Unpaid Penalty', 'Msg', 'Terms', '2026-12-v1',
      '[{"item_type":"reel","platform":"instagram","description":"Reel"}]'::jsonb
    );
    v_req := fn_sign_agreement(v_req.request_id, v_u_cr);
    IF v_req.status = 'accepted' AND NOT fn_is_user_restricted(v_u_cr) THEN
      INSERT INTO test_results (test_name, status, message)
      VALUES ('unpaid penalty: clears review flag and does not restrict user', 'PASS', 'needs_sanction_review=false, is_restricted=false, unpaid_penalty_total=2500; signing permitted');
    ELSE
      INSERT INTO test_results (test_name, status, message)
      VALUES ('unpaid penalty: clears review flag and does not restrict user', 'FAIL', 'Unpaid penalty blocked request acceptance');
    END IF;
  ELSE
    INSERT INTO test_results (test_name, status, message)
    VALUES ('unpaid penalty: clears review flag and does not restrict user', 'FAIL', format('flag=%s rest=%s pen=%s', v_standing.needs_sanction_review, v_standing.is_restricted, v_standing.unpaid_penalty_total));
  END IF;

  -- =========================================================================
  -- 4. Restriction enforcement: temporary_block blocks booking, signing, discovery, revokes sessions
  -- =========================================================================
  -- First create an accepted campaign WITH a deliverable submission AND a disputed campaign for creator 2 before blocking
  v_req_open := fn_create_campaign_request(
    v_u_biz, v_cr2, 'paid', 4500, 'Open Before Block', 'Msg', 'Terms', '2026-12-v1',
    '[{"item_type":"reel","platform":"instagram","description":"Reel"}]'::jsonb
  );
  PERFORM fn_sign_agreement(v_req_open.request_id, v_u_cr2);
  PERFORM fn_set_campaign_deadline(v_req_open.request_id, v_u_biz, v_future);
  PERFORM fn_submit_deliverable(
    v_req_open.request_id,
    (SELECT item_id FROM agreement_items WHERE agreement_id = (SELECT agreement_id FROM agreements WHERE request_id = v_req_open.request_id AND status = 'signed') LIMIT 1),
    v_u_cr2,
    'https://instagram.com/p/before_block_submission'
  );

  v_req_disp := fn_create_campaign_request(
    v_u_biz, v_cr2, 'paid', 4600, 'Disputed Before Block', 'Msg', 'Terms', '2026-12-v1',
    '[{"item_type":"reel","platform":"instagram","description":"Reel"}]'::jsonb
  );
  PERFORM fn_sign_agreement(v_req_disp.request_id, v_u_cr2);
  PERFORM fn_raise_dispute(v_req_disp.request_id, v_u_biz, 'Open dispute before block');

  -- Insert active session for creator 2, then apply temporary_block
  INSERT INTO sessions (token, user_id, expires_at) VALUES ('tok_cr2_test', v_u_cr2, now() + interval '1 day');
  v_sanc := fn_impose_sanction(v_u_cr2, v_u_admin, 'temporary_block', 'Policy breach', NULL, now() + interval '7 days', NULL);

  -- Verify session revoked & hidden from v_creator_cards
  SELECT COUNT(*)::INT INTO v_visible_count FROM v_creator_cards WHERE creator_id = v_cr2;
  IF v_visible_count = 0 AND NOT EXISTS (SELECT 1 FROM sessions WHERE user_id = v_u_cr2) AND fn_is_user_restricted(v_u_cr2) THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('temporary_block: revokes sessions and hides from v_creator_cards', 'PASS', 'Session deleted and creator hidden from discovery');
  ELSE
    INSERT INTO test_results (test_name, status, message)
    VALUES ('temporary_block: revokes sessions and hides from v_creator_cards', 'FAIL', 'Restricted user still visible or session active');
  END IF;

  -- Negative: restricted business cannot create a booking
  PERFORM fn_impose_sanction(v_u_biz, v_u_admin, 'suspension', 'Business suspended', NULL, NULL, NULL);
  BEGIN
    PERFORM fn_create_campaign_request(
      v_u_biz, v_cr, 'paid', 5000, 'Blocked Biz Booking', 'Msg', 'Terms', '2026-12-v1',
      '[{"item_type":"reel","platform":"instagram","description":"Reel"}]'::jsonb
    );

    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_create_campaign_request: restricted user creating booking rejected', 'FAIL', 'Allowed restricted business to create booking');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_create_campaign_request: restricted user creating booking rejected', 'PASS', 'Blocked restricted user creating booking: ' || SQLERRM);
  END;

  -- Lift business suspension so business can test restricted creator booking & cancel_blocked_campaign
  PERFORM fn_lift_sanction((SELECT sanction_id FROM sanctions WHERE user_id = v_u_biz AND sanction_type = 'suspension'), v_u_admin, 'Cleared');

  -- Negative: booking a restricted creator rejected
  BEGIN
    PERFORM fn_create_campaign_request(
      v_u_biz, v_cr2, 'paid', 5000, 'Book Blocked Creator', 'Msg', 'Terms', '2026-12-v1',
      '[{"item_type":"reel","platform":"instagram","description":"Reel"}]'::jsonb
    );

    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_create_campaign_request: booking restricted creator rejected', 'FAIL', 'Allowed booking a restricted creator');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_create_campaign_request: booking restricted creator rejected', 'PASS', 'Blocked booking a restricted creator: ' || SQLERRM);
  END;

  -- Negative: cannot cancel_due_to_block on disputed campaign
  BEGIN
    PERFORM fn_cancel_blocked_campaign(v_req_disp.request_id, v_u_biz);

    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_cancel_blocked_campaign: forbidden on disputed campaign', 'FAIL', 'Allowed cancel_due_to_block on disputed campaign');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_cancel_blocked_campaign: forbidden on disputed campaign', 'PASS', 'Disputed campaign kept under admin resolution');
  END;

  -- Positive: non-blocked business cancels open accepted campaign WITH deliverable submission without fault
  BEGIN
    v_req_open := fn_cancel_blocked_campaign(v_req_open.request_id, v_u_biz);
    IF v_req_open.status = 'cancelled' THEN
      INSERT INTO test_results (test_name, status, message)
      VALUES ('fn_cancel_blocked_campaign: accepted campaign cancelled without fault', 'PASS', 'Cancelled open campaign (with submission) against blocked creator');
    ELSE
      INSERT INTO test_results (test_name, status, message)
      VALUES ('fn_cancel_blocked_campaign: accepted campaign cancelled without fault', 'FAIL', 'Status not cancelled');
    END IF;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_cancel_blocked_campaign: accepted campaign cancelled without fault', 'FAIL', SQLERRM);
  END;
END $test$;

SELECT status, test_name, message FROM test_results ORDER BY id;
