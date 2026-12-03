-- Test File: 09_triggers_reviews_and_metrics.sql
-- Description: Tests for review triggers (completed-only, disputed-blocked, party verification)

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
  v_u_third INT;
  v_biz INT;
  v_cr INT;
  v_loc INT;
  v_req collaboration_requests;
  v_item_id INT;
  v_sub deliverable_submissions;
  v_future_date DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date + 10;
BEGIN
  SELECT location_id INTO v_loc FROM locations LIMIT 1;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('biz_rev_party@test.com', 'h', 'business', now()) RETURNING user_id INTO v_u_biz;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('cr_rev_party@test.com', 'h', 'creator', now()) RETURNING user_id INTO v_u_cr;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('third_party@test.com', 'h', 'creator', now()) RETURNING user_id INTO v_u_third;

  INSERT INTO businesses (user_id, location_id, business_name) VALUES (v_u_biz, v_loc, 'Rev Party Biz') RETURNING business_id INTO v_biz;
  INSERT INTO creators (user_id, location_id, full_name) VALUES (v_u_cr, v_loc, 'Rev Party Creator') RETURNING creator_id INTO v_cr;

  v_req := fn_create_campaign_request(
    v_u_biz,
    v_cr,
    'paid',
    1000,
    'Review guard campaign',
    'Msg',
    'Standard terms',
    '2026-12-v1',
    '[{"item_type":"reel","platform":"instagram","description":"1 Reel"}]'::jsonb
  );

  -- 1. Negative: insert review on pending request
  BEGIN
    INSERT INTO reviews (request_id, reviewer_id, reviewee_id, rating, comment)
    VALUES (v_req.request_id, v_u_biz, v_u_cr, 5, 'Early review');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_reviews_guard: review on pending request', 'FAIL', 'Allowed review on pending request');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_reviews_guard: review on pending request', 'PASS', 'Blocked review on pending request: ' || SQLERRM);
  END;

  PERFORM fn_sign_agreement(v_req.request_id, v_u_cr);
  PERFORM fn_set_campaign_deadline(v_req.request_id, v_u_biz, v_future_date);

  -- 2. Negative: insert review on accepted request
  BEGIN
    INSERT INTO reviews (request_id, reviewer_id, reviewee_id, rating, comment)
    VALUES (v_req.request_id, v_u_biz, v_u_cr, 5, 'Review while in progress');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_reviews_guard: review on accepted request', 'FAIL', 'Allowed review on accepted request');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_reviews_guard: review on accepted request', 'PASS', 'Blocked review on accepted request: ' || SQLERRM);
  END;

  SELECT ai.item_id INTO v_item_id
  FROM agreement_items ai
  JOIN agreements a ON ai.agreement_id = a.agreement_id
  WHERE a.request_id = v_req.request_id AND a.status = 'signed'
  LIMIT 1;
  v_sub := fn_submit_deliverable(v_req.request_id, v_item_id, v_u_cr, 'https://instagram.com/p/rev_guard_1');
  PERFORM fn_review_deliverable(v_sub.submission_id, v_u_biz, 'approve', 'Good');
  PERFORM fn_complete_request(v_req.request_id, v_biz);

  -- 3. Negative: insert review with third-party reviewer
  BEGIN
    INSERT INTO reviews (request_id, reviewer_id, reviewee_id, rating, comment)
    VALUES (v_req.request_id, v_u_third, v_u_cr, 4, 'Intruder review');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_reviews_guard: third-party reviewer rejected', 'FAIL', 'Allowed review from third party');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_reviews_guard: third-party reviewer rejected', 'PASS', 'Blocked third-party reviewer: ' || SQLERRM);
  END;

  -- 4. Negative: insert review with third-party reviewee
  BEGIN
    INSERT INTO reviews (request_id, reviewer_id, reviewee_id, rating, comment)
    VALUES (v_req.request_id, v_u_biz, v_u_third, 4, 'Reviewing someone else');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_reviews_guard: third-party reviewee rejected', 'FAIL', 'Allowed review for third party reviewee');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_reviews_guard: third-party reviewee rejected', 'PASS', 'Blocked third-party reviewee: ' || SQLERRM);
  END;

  -- 5. Positive: valid review by business and valid review by creator
  BEGIN
    INSERT INTO reviews (request_id, reviewer_id, reviewee_id, rating, comment)
    VALUES (v_req.request_id, v_u_biz, v_u_cr, 5, 'Superb collaboration');

    INSERT INTO reviews (request_id, reviewer_id, reviewee_id, rating, comment)
    VALUES (v_req.request_id, v_u_cr, v_u_biz, 5, 'Prompt payment and great communication');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_reviews_guard: valid mutual reviews', 'PASS', 'Both parties successfully reviewed each other');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_reviews_guard: valid mutual reviews', 'FAIL', SQLERRM);
  END;
END $test$;

SELECT status, test_name, message FROM test_results ORDER BY id;
