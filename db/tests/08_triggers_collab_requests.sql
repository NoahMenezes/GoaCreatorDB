-- Test File: 08_triggers_collab_requests.sql
-- Description: Tests for collaboration_requests trigger rules (nullable deadline, signed requirement, status machine, immutability)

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
  v_biz INT;
  v_cr INT;
  v_loc INT;
  v_req collaboration_requests;
  v_item_id INT;
  v_sub deliverable_submissions;
  v_future_date DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date + 10;
  v_future_date_2 DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date + 15;
  v_past_date DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date - 1;
  v_today_date DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  SELECT location_id INTO v_loc FROM locations LIMIT 1;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('trg_biz@test.com', 'h', 'business', now()) RETURNING user_id INTO v_u_biz;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('trg_cr@test.com', 'h', 'creator', now()) RETURNING user_id INTO v_u_cr;
  INSERT INTO businesses (user_id, location_id, business_name) VALUES (v_u_biz, v_loc, 'Trigger Biz') RETURNING business_id INTO v_biz;
  INSERT INTO creators (user_id, location_id, full_name) VALUES (v_u_cr, v_loc, 'Trigger Creator') RETURNING creator_id INTO v_cr;

  -- 1. Negative: insert with non-null deadline rejected
  BEGIN
    INSERT INTO collaboration_requests (business_id, creator_id, collab_type, offered_amount, deadline)
    VALUES (v_biz, v_cr, 'paid', 1000, v_future_date);

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: non-null deadline on insert', 'FAIL', 'Non-null deadline was allowed on insert');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: non-null deadline on insert', 'PASS', 'Rejected non-null deadline on insert: ' || SQLERRM);
  END;

  -- 2. Negative: insert with non-pending status rejected
  BEGIN
    INSERT INTO collaboration_requests (business_id, creator_id, collab_type, offered_amount, deadline, status)
    VALUES (v_biz, v_cr, 'paid', 1000, NULL, 'accepted');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: initial non-pending status', 'FAIL', 'Initial non-pending status allowed on insert');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: initial non-pending status', 'PASS', 'Rejected non-pending status on insert: ' || SQLERRM);
  END;

  -- Create valid managed request
  v_req := fn_create_campaign_request(
    v_u_biz,
    v_cr,
    'paid',
    3000,
    'Trigger test brief',
    'Msg',
    'Contract terms',
    '2026-12-v1',
    '[{"item_type":"reel","platform":"instagram","description":"1 Reel"}]'::jsonb
  );

  -- 3. Negative: illegal transition pending -> completed
  BEGIN
    UPDATE collaboration_requests SET status = 'completed' WHERE request_id = v_req.request_id;

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: pending -> completed invalid transition', 'FAIL', 'Allowed pending -> completed');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: pending -> completed invalid transition', 'PASS', 'Rejected illegal pending -> completed transition');
  END;

  -- 4. Negative: pending -> accepted blocked without signed agreement
  BEGIN
    UPDATE collaboration_requests SET status = 'accepted' WHERE request_id = v_req.request_id;

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: pending -> accepted without signature', 'FAIL', 'Allowed accepted without signed agreement');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: pending -> accepted without signature', 'PASS', 'Blocked accepting without signed agreement');
  END;

  -- 5. Negative: direct terms tampering while pending blocked
  BEGIN
    UPDATE collaboration_requests SET offered_amount = 9999 WHERE request_id = v_req.request_id;

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: direct offered_amount edit blocked', 'FAIL', 'Allowed direct offered_amount update without fn_revise_agreement');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: direct offered_amount edit blocked', 'PASS', 'Blocked direct offered_amount update outside fn_revise_agreement');
  END;

  -- Sign agreement
  v_req := fn_sign_agreement(v_req.request_id, v_u_cr);

  -- 6. Negative: deadline in past (Asia/Kolkata) rejected
  BEGIN
    PERFORM fn_set_campaign_deadline(v_req.request_id, v_u_biz, v_past_date);

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: past deadline rejected', 'FAIL', 'Allowed past deadline');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: past deadline rejected', 'PASS', 'Rejected past deadline: ' || SQLERRM);
  END;

  -- 7. Negative: today deadline (Asia/Kolkata) rejected
  BEGIN
    PERFORM fn_set_campaign_deadline(v_req.request_id, v_u_biz, v_today_date);

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: today deadline rejected', 'FAIL', 'Allowed today deadline');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: today deadline rejected', 'PASS', 'Rejected today deadline (strictly future IST date required)');
  END;

  -- Set valid future deadline
  v_req := fn_set_campaign_deadline(v_req.request_id, v_u_biz, v_future_date);

  -- 8. Negative: changing deadline once set is rejected
  BEGIN
    UPDATE collaboration_requests SET deadline = v_future_date_2 WHERE request_id = v_req.request_id;

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: deadline immutable once set', 'FAIL', 'Allowed changing deadline after it was set');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: deadline immutable once set', 'PASS', 'Blocked modifying deadline once set');
  END;

  -- 9. Negative: accepted -> disputed blocked without open dispute row
  BEGIN
    UPDATE collaboration_requests SET status = 'disputed' WHERE request_id = v_req.request_id;

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: accepted -> disputed without dispute row', 'FAIL', 'Allowed disputed status without dispute row');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: accepted -> disputed without dispute row', 'PASS', 'Blocked transitioning to disputed without an open dispute');
  END;

  -- 10. Negative: Terms immutability after leaving pending
  BEGIN
    UPDATE collaboration_requests SET deliverables = 'Tampered' WHERE request_id = v_req.request_id;

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: terms immutability (deliverables)', 'FAIL', 'Changed deliverables on accepted request');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: terms immutability (deliverables)', 'PASS', 'Blocked modifying deliverables on accepted request');
  END;

  -- Complete properly then verify terminal transition blocked
  SELECT ai.item_id INTO v_item_id
  FROM agreement_items ai
  JOIN agreements a ON ai.agreement_id = a.agreement_id
  WHERE a.request_id = v_req.request_id AND a.status = 'signed'
  LIMIT 1;
  v_sub := fn_submit_deliverable(v_req.request_id, v_item_id, v_u_cr, 'https://instagram.com/p/trg_ok_1');
  PERFORM fn_review_deliverable(v_sub.submission_id, v_u_biz, 'approve', 'Approved');
  PERFORM fn_complete_request(v_req.request_id, v_biz);

  -- 11. Negative: transition from terminal status completed to cancelled
  BEGIN
    UPDATE collaboration_requests SET status = 'cancelled' WHERE request_id = v_req.request_id;

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: terminal status transition', 'FAIL', 'Allowed transition from terminal status completed');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: terminal status transition', 'PASS', 'Blocked transition from completed status');
  END;
END $test$;

SELECT status, test_name, message FROM test_results ORDER BY id;
