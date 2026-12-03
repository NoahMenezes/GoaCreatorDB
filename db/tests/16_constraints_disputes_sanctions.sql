-- Test File: 16_constraints_disputes_sanctions.sql
-- Description: Tests for disputes and sanctions CHECK, FK, and partial unique constraints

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
  v_u_third INT;
  v_biz INT;
  v_cr INT;
  v_loc INT;
  v_req collaboration_requests;
  v_disp disputes;
  v_future DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date + 10;
BEGIN
  SELECT location_id INTO v_loc FROM locations LIMIT 1;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('ds_admin@test.com', 'h', 'admin', now()) RETURNING user_id INTO v_u_admin;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('ds_biz@test.com', 'h', 'business', now()) RETURNING user_id INTO v_u_biz;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('ds_cr@test.com', 'h', 'creator', now()) RETURNING user_id INTO v_u_cr;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('ds_third@test.com', 'h', 'creator', now()) RETURNING user_id INTO v_u_third;
  INSERT INTO businesses (user_id, location_id, business_name) VALUES (v_u_biz, v_loc, 'DS Biz') RETURNING business_id INTO v_biz;
  INSERT INTO creators (user_id, location_id, full_name) VALUES (v_u_cr, v_loc, 'DS Creator') RETURNING creator_id INTO v_cr;

  v_req := fn_create_campaign_request(
    v_u_biz, v_cr, 'paid', 8000, 'DS Camp', 'Msg', 'Terms', '2026-12-v1',
    '[{"item_type":"reel","platform":"instagram","description":"Reel"}]'::jsonb
  );
  PERFORM fn_sign_agreement(v_req.request_id, v_u_cr);
  PERFORM fn_set_campaign_deadline(v_req.request_id, v_u_biz, v_future);

  -- 1. Negative: evidence_urls must all be https
  BEGIN
    PERFORM fn_raise_dispute(v_req.request_id, v_u_biz, 'Bad evidence URL', ARRAY['http://insecure.com/proof']);

    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_disputes_evidence_urls', 'FAIL', 'Allowed http:// evidence URL');
  EXCEPTION WHEN check_violation THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_disputes_evidence_urls', 'PASS', 'Rejected non-https evidence URL');
  END;

  -- Raise valid open dispute
  v_disp := fn_raise_dispute(v_req.request_id, v_u_biz, 'Creator unresponsive', ARRAY['https://instagram.com/p/proof1']);

  -- 2. Negative: uq_disputes_one_open_per_request (second open dispute on same request rejected)
  BEGIN
    INSERT INTO disputes (request_id, raised_by, respondent_id, reason, status)
    VALUES (v_req.request_id, v_u_cr, v_u_biz, 'Counter dispute', 'open');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('uq_disputes_one_open_per_request', 'FAIL', 'Allowed two open disputes on one request');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('uq_disputes_one_open_per_request', 'PASS', 'Rejected second open dispute: ' || SQLERRM);
  END;

  -- 3. Negative: ck_disputes_faulty_party (third party user as faulty_user_id)
  BEGIN
    PERFORM fn_respond_to_dispute(v_disp.dispute_id, v_u_cr, 'I replied');
    PERFORM fn_resolve_dispute(v_disp.dispute_id, v_u_admin, 'cancel', v_u_third, 'Invalid faulty party');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_disputes_faulty_party', 'FAIL', 'Allowed non-party as faulty_user_id');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_disputes_faulty_party', 'PASS', 'Rejected non-party faulty_user_id: ' || SQLERRM);
  END;

  -- 4. Negative: sanctions temporary_block requires ends_at
  BEGIN
    PERFORM fn_impose_sanction(v_u_cr, v_u_admin, 'temporary_block', 'Missing end date', NULL, NULL, NULL);

    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_sanctions_temp_block_end', 'FAIL', 'Allowed temporary_block without ends_at');
  EXCEPTION WHEN check_violation THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_sanctions_temp_block_end', 'PASS', 'Rejected temporary_block without ends_at');
  END;

  -- 5. Negative: sanctions ends_at must be > starts_at
  BEGIN
    PERFORM fn_impose_sanction(v_u_cr, v_u_admin, 'temporary_block', 'Past end date', NULL, now() - interval '1 hour', NULL);

    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_sanctions_ends_after_starts', 'FAIL', 'Allowed temporary_block with ends_at <= starts_at');
  EXCEPTION WHEN check_violation THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_sanctions_ends_after_starts', 'PASS', 'Rejected ends_at <= starts_at');
  END;

  -- 6. Negative: sanctions penalty requires amount > 0
  BEGIN
    PERFORM fn_impose_sanction(v_u_cr, v_u_admin, 'penalty', 'Zero penalty', NULL, NULL, 0);

    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_sanctions_penalty_fields (amount > 0)', 'FAIL', 'Allowed penalty with amount = 0');
  EXCEPTION WHEN check_violation THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_sanctions_penalty_fields (amount > 0)', 'PASS', 'Rejected penalty without amount > 0');
  END;

  -- 7. Negative: sanctions warning cannot have ends_at
  BEGIN
    INSERT INTO sanctions (user_id, sanction_type, reason, ends_at, imposed_by)
    VALUES (v_u_cr, 'warning', 'Invalid warning end', now() + interval '1 day', v_u_admin);

    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_sanctions_warning_no_end', 'FAIL', 'Allowed warning with ends_at');
  EXCEPTION WHEN check_violation THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_sanctions_warning_no_end', 'PASS', 'Rejected warning with ends_at');
  END;

  -- 8. Negative: non-admin cannot impose sanction
  BEGIN
    PERFORM fn_impose_sanction(v_u_cr, v_u_biz, 'suspension', 'Unauthorized block', NULL, NULL, NULL);

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_sanctions_guard: non-admin rejected', 'FAIL', 'Allowed non-admin to impose sanction');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_sanctions_guard: non-admin rejected', 'PASS', 'Rejected non-admin imposing sanction');
  END;

  -- 9. Negative: cannot sanction an admin
  BEGIN
    PERFORM fn_impose_sanction(v_u_admin, v_u_admin, 'suspension', 'Self block', NULL, NULL, NULL);

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_sanctions_guard: admin user cannot be sanctioned', 'FAIL', 'Allowed sanction on admin');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_sanctions_guard: admin user cannot be sanctioned', 'PASS', 'Blocked sanctioning admin user');
  END;
END $test$;

SELECT status, test_name, message FROM test_results ORDER BY id;
