-- Test File: 07_constraints_reviews_shortlists.sql
-- Description: Tests for reviews and shortlists constraints using managed campaign workflow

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
BEGIN
  SELECT location_id INTO v_loc FROM locations LIMIT 1;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('biz_rev@test.com', 'h', 'business', now()) RETURNING user_id INTO v_u_biz;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('cr_rev@test.com', 'h', 'creator', now()) RETURNING user_id INTO v_u_cr;
  INSERT INTO businesses (user_id, location_id, business_name) VALUES (v_u_biz, v_loc, 'Rev Biz') RETURNING business_id INTO v_biz;
  INSERT INTO creators (user_id, location_id, full_name) VALUES (v_u_cr, v_loc, 'Rev Creator') RETURNING creator_id INTO v_cr;

  -- Advance request through managed workflow to completed
  v_req := fn_create_campaign_request(
    v_u_biz,
    v_cr,
    'paid',
    2000,
    'Review test campaign',
    'Please publish 1 Reel',
    'Standard review test terms',
    '2026-12-v1',
    '[{"item_type":"reel","platform":"instagram","description":"1 Instagram Reel"}]'::jsonb
  );
  PERFORM fn_sign_agreement(v_req.request_id, v_u_cr);
  PERFORM fn_set_campaign_deadline(v_req.request_id, v_u_biz, v_future_date);
  SELECT ai.item_id INTO v_item_id
  FROM agreement_items ai
  JOIN agreements a ON ai.agreement_id = a.agreement_id
  WHERE a.request_id = v_req.request_id AND a.status = 'signed'
  LIMIT 1;
  v_sub := fn_submit_deliverable(v_req.request_id, v_item_id, v_u_cr, 'https://instagram.com/p/rev_test_1');
  PERFORM fn_review_deliverable(v_sub.submission_id, v_u_biz, 'approve', 'Great');
  PERFORM fn_complete_request(v_req.request_id, v_biz);

  -- 1. Negative: ck_reviews_rating (rating < 1)
  BEGIN
    INSERT INTO reviews (request_id, reviewer_id, reviewee_id, rating, comment)
    VALUES (v_req.request_id, v_u_biz, v_u_cr, 0, 'Terrible');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_reviews_rating (rating < 1)', 'FAIL', 'Rating 0 was allowed');
  EXCEPTION WHEN check_violation THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_reviews_rating (rating < 1)', 'PASS', 'Rejected rating below 1');
  END;

  -- 2. Negative: ck_reviews_rating (rating > 5)
  BEGIN
    INSERT INTO reviews (request_id, reviewer_id, reviewee_id, rating, comment)
    VALUES (v_req.request_id, v_u_biz, v_u_cr, 6, 'Over the moon');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_reviews_rating (rating > 5)', 'FAIL', 'Rating 6 was allowed');
  EXCEPTION WHEN check_violation THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_reviews_rating (rating > 5)', 'PASS', 'Rejected rating above 5');
  END;

  -- 3. Negative: ck_reviews_different_parties (reviewer_id = reviewee_id)
  BEGIN
    INSERT INTO reviews (request_id, reviewer_id, reviewee_id, rating, comment)
    VALUES (v_req.request_id, v_u_biz, v_u_biz, 5, 'Self review');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_reviews_different_parties', 'FAIL', 'Self review was allowed');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_reviews_different_parties', 'PASS', 'Rejected self review (reviewer_id = reviewee_id): ' || SQLERRM);
  END;

  -- Insert valid review from business to creator
  INSERT INTO reviews (request_id, reviewer_id, reviewee_id, rating, comment)
  VALUES (v_req.request_id, v_u_biz, v_u_cr, 5, 'Great work');

  -- 4. Negative: uq_reviews_request_reviewer (duplicate review by same reviewer)
  BEGIN
    INSERT INTO reviews (request_id, reviewer_id, reviewee_id, rating, comment)
    VALUES (v_req.request_id, v_u_biz, v_u_cr, 4, 'Second review attempt');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('uq_reviews_request_reviewer', 'FAIL', 'Duplicate review by same reviewer was allowed');
  EXCEPTION WHEN unique_violation THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('uq_reviews_request_reviewer', 'PASS', 'Rejected duplicate review for same request by same reviewer');
  END;

  -- 5. Shortlists composite PK tests
  INSERT INTO shortlists (business_id, creator_id, note)
  VALUES (v_biz, v_cr, 'Consider for campaign');

  -- 6. Negative: pk_shortlists duplicate
  BEGIN
    INSERT INTO shortlists (business_id, creator_id, note)
    VALUES (v_biz, v_cr, 'Duplicate shortlist');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('pk_shortlists (composite PK)', 'FAIL', 'Duplicate shortlist entry allowed');
  EXCEPTION WHEN unique_violation THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('pk_shortlists (composite PK)', 'PASS', 'Rejected duplicate shortlist primary key');
  END;
END $test$;

SELECT status, test_name, message FROM test_results ORDER BY id;
