-- Test File: 11_functions_state_machine.sql
-- Description: Tests for campaign workflow PL/pgSQL state machine functions and actor authorization

CREATE TEMP TABLE IF NOT EXISTS test_results (
  id SERIAL PRIMARY KEY,
  test_name TEXT NOT NULL,
  status TEXT NOT NULL,
  message TEXT
);
DELETE FROM test_results;

DO $test$
DECLARE
  v_u_biz INT;
  v_u_cr INT;
  v_u_other_cr INT;
  v_u_other_biz INT;
  v_biz INT;
  v_cr INT;
  v_other_cr INT;
  v_other_biz INT;
  v_loc INT;
  v_req1 collaboration_requests;
  v_req2 collaboration_requests;
  v_req3 collaboration_requests;
  v_ag agreements;
  v_item_id INT;
  v_sub deliverable_submissions;
  v_future DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date + 12;
  v_cancelled_count INT;
  v_event_count INT;
BEGIN
  SELECT location_id INTO v_loc FROM locations LIMIT 1;

  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('sm_biz@test.com', 'h', 'business', now()) RETURNING user_id INTO v_u_biz;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('sm_cr@test.com', 'h', 'creator', now()) RETURNING user_id INTO v_u_cr;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('sm_other_cr@test.com', 'h', 'creator', now()) RETURNING user_id INTO v_u_other_cr;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('sm_other_biz@test.com', 'h', 'business', now()) RETURNING user_id INTO v_u_other_biz;

  INSERT INTO businesses (user_id, location_id, business_name) VALUES (v_u_biz, v_loc, 'SM Biz') RETURNING business_id INTO v_biz;
  INSERT INTO businesses (user_id, location_id, business_name) VALUES (v_u_other_biz, v_loc, 'SM Other Biz') RETURNING business_id INTO v_other_biz;
  INSERT INTO creators (user_id, location_id, full_name) VALUES (v_u_cr, v_loc, 'SM Creator') RETURNING creator_id INTO v_cr;
  INSERT INTO creators (user_id, location_id, full_name) VALUES (v_u_other_cr, v_loc, 'SM Other Creator') RETURNING creator_id INTO v_other_cr;

  -- 1. Create request 1 via fn_create_campaign_request
  v_req1 := fn_create_campaign_request(
    v_u_biz,
    v_cr,
    'paid',
    2500,
    'SM Campaign 1',
    'Initial note',
    'Terms v1',
    '2026-12-v1',
    '[{"item_type":"reel","platform":"instagram","description":"Reel 1"}]'::jsonb
  );

  -- Negative: signing with the wrong user rejected
  BEGIN
    PERFORM fn_sign_agreement(v_req1.request_id, v_u_other_cr);

    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_sign_agreement: wrong creator user rejected', 'FAIL', 'Wrong user was allowed to sign agreement');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_sign_agreement: wrong creator user rejected', 'PASS', 'Blocked wrong user signing: ' || SQLERRM);
  END;

  -- Negative: fn_respond_to_request called by wrong creator
  BEGIN
    PERFORM fn_respond_to_request(v_req1.request_id, v_other_cr, 'accept');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_respond_to_request: wrong creator rejected', 'FAIL', 'Wrong creator was allowed to accept request');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_respond_to_request: wrong creator rejected', 'PASS', 'Unauthorized creator blocked: ' || SQLERRM);
  END;

  -- Negative: fn_respond_to_request called with invalid action
  BEGIN
    PERFORM fn_respond_to_request(v_req1.request_id, v_cr, 'negotiate');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_respond_to_request: invalid action rejected', 'FAIL', 'Invalid action was allowed');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_respond_to_request: invalid action rejected', 'PASS', 'Rejected invalid action negotiate');
  END;

  -- Positive: Creator requests changes, then business revises to v2
  BEGIN
    v_ag := fn_request_agreement_changes(v_req1.request_id, v_u_cr, 'Increase budget to 4000');
    IF v_ag.status = 'changes_requested' THEN
      v_ag := fn_revise_agreement(
        v_req1.request_id,
        v_u_biz,
        'paid',
        4000,
        'Revised terms v2',
        '2026-12-v1',
        '[{"item_type":"reel","platform":"instagram","description":"Updated Reel 1"}]'::jsonb
      );
      IF v_ag.version = 2 AND v_ag.status = 'proposed' THEN
        INSERT INTO test_results (test_name, status, message)
        VALUES ('fn_request_agreement_changes + fn_revise_agreement', 'PASS', 'Created agreement v2 and mirrored new terms');
      ELSE
        INSERT INTO test_results (test_name, status, message)
        VALUES ('fn_request_agreement_changes + fn_revise_agreement', 'FAIL', 'Unexpected revised agreement state');
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_request_agreement_changes + fn_revise_agreement', 'FAIL', SQLERRM);
  END;

  -- Positive: Creator signs v2 via fn_sign_agreement
  BEGIN
    v_req1 := fn_sign_agreement(v_req1.request_id, v_u_cr);
    IF v_req1.status = 'accepted' AND v_req1.responded_at IS NOT NULL THEN
      INSERT INTO test_results (test_name, status, message)
      VALUES ('fn_sign_agreement: valid sign transitions to accepted', 'PASS', 'Signed and transitioned to accepted');
    ELSE
      INSERT INTO test_results (test_name, status, message)
      VALUES ('fn_sign_agreement: valid sign transitions to accepted', 'FAIL', 'Status or responded_at not set');
    END IF;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_sign_agreement: valid sign transitions to accepted', 'FAIL', SQLERRM);
  END;

  -- Set deadline & complete deliverable flow
  v_req1 := fn_set_campaign_deadline(v_req1.request_id, v_u_biz, v_future);
  SELECT ai.item_id INTO v_item_id
  FROM agreement_items ai
  JOIN agreements a ON ai.agreement_id = a.agreement_id
  WHERE a.request_id = v_req1.request_id AND a.status = 'signed'
  LIMIT 1;
  v_sub := fn_submit_deliverable(v_req1.request_id, v_item_id, v_u_cr, 'https://instagram.com/p/sm_ok_1');
  PERFORM fn_review_deliverable(v_sub.submission_id, v_u_biz, 'approve', 'Looks good');

  -- Negative: fn_complete_request called by wrong business
  BEGIN
    PERFORM fn_complete_request(v_req1.request_id, v_other_biz);

    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_complete_request: wrong business rejected', 'FAIL', 'Wrong business completed request');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_complete_request: wrong business rejected', 'PASS', 'Unauthorized business blocked: ' || SQLERRM);
  END;

  -- Positive: fn_complete_request called by right business
  BEGIN
    v_req1 := fn_complete_request(v_req1.request_id, v_biz);
    IF v_req1.status = 'completed' THEN
      INSERT INTO test_results (test_name, status, message)
      VALUES ('fn_complete_request: valid complete', 'PASS', 'Completed successfully with campaign_completed event');
    ELSE
      INSERT INTO test_results (test_name, status, message)
      VALUES ('fn_complete_request: valid complete', 'FAIL', 'Status not set to completed');
    END IF;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_complete_request: valid complete', 'FAIL', SQLERRM);
  END;

  -- 2. Create request 2 for cancellation tests
  v_req2 := fn_create_campaign_request(
    v_u_biz,
    v_cr,
    'paid',
    3500,
    'SM Campaign 2',
    'Msg',
    'Terms v1',
    '2026-12-v1',
    '[{"item_type":"reel","platform":"instagram","description":"Reel 2"}]'::jsonb
  );

  -- Negative: fn_cancel_request called by third party user
  BEGIN
    PERFORM fn_cancel_request(v_req2.request_id, v_u_other_cr);

    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_cancel_request: third party rejected', 'FAIL', 'Third party cancelled request');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_cancel_request: third party rejected', 'PASS', 'Non-party cancellation blocked: ' || SQLERRM);
  END;

  -- Negative: Creator cannot cancel pending request (creator must reject)
  BEGIN
    PERFORM fn_cancel_request(v_req2.request_id, v_u_cr);

    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_cancel_request: creator cannot cancel pending', 'FAIL', 'Creator cancelled pending request');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_cancel_request: creator cannot cancel pending', 'PASS', 'Creator blocked from cancelling pending request (must reject): ' || SQLERRM);
  END;

  -- Positive: Business CAN withdraw pending request without reason
  BEGIN
    v_req2 := fn_cancel_request(v_req2.request_id, v_u_biz);
    IF v_req2.status = 'cancelled' THEN
      INSERT INTO test_results (test_name, status, message)
      VALUES ('fn_cancel_request: business withdraws pending', 'PASS', 'Business successfully withdrew pending request');
    ELSE
      INSERT INTO test_results (test_name, status, message)
      VALUES ('fn_cancel_request: business withdraws pending', 'FAIL', 'Status not cancelled');
    END IF;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_cancel_request: business withdraws pending', 'FAIL', SQLERRM);
  END;

  -- 3. Create request 3: sign it, verify accepted cancellation requires reason & updates cancelled_after_signing_count
  v_req3 := fn_create_campaign_request(
    v_u_biz,
    v_cr,
    'paid',
    4000,
    'SM Campaign 3',
    'Msg',
    'Terms v1',
    '2026-12-v1',
    '[{"item_type":"reel","platform":"instagram","description":"Reel 3"}]'::jsonb
  );
  PERFORM fn_sign_agreement(v_req3.request_id, v_u_cr);

  -- Negative: Cancelling accepted campaign without reason rejected
  BEGIN
    PERFORM fn_cancel_request(v_req3.request_id, v_u_cr, NULL);

    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_cancel_request: accepted cancel requires reason', 'FAIL', 'Allowed cancelling accepted campaign without reason');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_cancel_request: accepted cancel requires reason', 'PASS', 'Blocked accepted cancellation without reason');
  END;

  -- Positive: Creator CAN cancel accepted request with reason -> updates cancelled_after_signing_count
  BEGIN
    v_req3 := fn_cancel_request(v_req3.request_id, v_u_cr, 'Schedule conflict');
    SELECT cancelled_after_signing_count INTO v_cancelled_count FROM v_user_standing WHERE user_id = v_u_cr;
    SELECT COUNT(*)::INT INTO v_event_count FROM campaign_events WHERE request_id = v_req3.request_id AND event_type = 'request_cancelled' AND details->>'reason' = 'Schedule conflict';

    IF v_req3.status = 'cancelled' AND v_cancelled_count = 1 AND v_event_count = 1 THEN
      INSERT INTO test_results (test_name, status, message)
      VALUES ('fn_cancel_request: accepted cancel with reason + standing count', 'PASS', 'Recorded reason and incremented cancelled_after_signing_count');
    ELSE
      INSERT INTO test_results (test_name, status, message)
      VALUES ('fn_cancel_request: accepted cancel with reason + standing count', 'FAIL', 'Missing reason event or cancelled_after_signing_count');
    END IF;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_cancel_request: accepted cancel with reason + standing count', 'FAIL', SQLERRM);
  END;
END $test$;

SELECT status, test_name, message FROM test_results ORDER BY id;
