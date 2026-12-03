-- Test File: 14_constraints_agreements_items.sql
-- Description: Tests for agreements and agreement_items constraints, partial unique indexes, and snapshot mirroring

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
  v_ag_id INT;
  v_ag2 agreements;
  v_hash CHAR(64);
BEGIN
  SELECT location_id INTO v_loc FROM locations LIMIT 1;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('ag_biz@test.com', 'h', 'business', now()) RETURNING user_id INTO v_u_biz;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('ag_cr@test.com', 'h', 'creator', now()) RETURNING user_id INTO v_u_cr;
  INSERT INTO businesses (user_id, location_id, business_name) VALUES (v_u_biz, v_loc, 'Ag Biz') RETURNING business_id INTO v_biz;
  INSERT INTO creators (user_id, location_id, full_name) VALUES (v_u_cr, v_loc, 'Ag Creator') RETURNING creator_id INTO v_cr;

  v_req := fn_create_campaign_request(
    v_u_biz,
    v_cr,
    'paid',
    5000,
    'Ag Test',
    'Msg',
    'Terms v1',
    '2026-12-v1',
    '[{"item_type":"reel","platform":"instagram","description":"Reel 1"}]'::jsonb
  );
  SELECT agreement_id, content_hash INTO v_ag_id, v_hash
  FROM agreements WHERE request_id = v_req.request_id AND version = 1;

  -- 1. Negative: uq_agreements_request_version (duplicate version for same request)
  BEGIN
    INSERT INTO agreements (
      request_id, version, proposed_by, collab_type, offered_amount,
      terms_text, guidelines_version, status, content_hash
    ) VALUES (
      v_req.request_id, 1, v_u_biz, 'paid', 5000,
      'Dup v1', '2026-12-v1', 'proposed', v_hash
    );

    INSERT INTO test_results (test_name, status, message)
    VALUES ('uq_agreements_request_version', 'FAIL', 'Duplicate (request_id, version) was allowed');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('uq_agreements_request_version', 'PASS', 'Rejected duplicate (request_id, version): ' || SQLERRM);
  END;

  -- 2. Negative: uq_agreements_active_per_request (second non-superseded agreement)
  BEGIN
    INSERT INTO agreements (
      request_id, version, proposed_by, collab_type, offered_amount,
      terms_text, guidelines_version, status, content_hash
    ) VALUES (
      v_req.request_id, 2, v_u_biz, 'paid', 5000,
      'Active v2 without superseding v1', '2026-12-v1', 'proposed', v_hash
    );

    INSERT INTO test_results (test_name, status, message)
    VALUES ('uq_agreements_active_per_request', 'FAIL', 'Allowed two non-superseded agreements on one request');
  EXCEPTION WHEN unique_violation THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('uq_agreements_active_per_request', 'PASS', 'Enforced at most one non-superseded agreement per request');
  END;

  -- 3. Negative: ck_agreements_amount (paid with 0 amount rejected)
  BEGIN
    INSERT INTO agreements (
      request_id, version, proposed_by, collab_type, offered_amount,
      terms_text, guidelines_version, status, content_hash
    ) VALUES (
      v_req.request_id, 2, v_u_biz, 'paid', 0,
      'Zero paid', '2026-12-v1', 'proposed', v_hash
    );

    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_agreements_amount', 'FAIL', 'Allowed paid agreement with 0 offered_amount');
  EXCEPTION WHEN check_violation THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_agreements_amount', 'PASS', 'Rejected paid agreement with 0 offered_amount');
  END;

  -- 4. Negative: ck_agreements_change_note (changes_requested without note)
  BEGIN
    UPDATE agreements SET status = 'changes_requested', change_note = '   ' WHERE agreement_id = v_ag_id;

    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_agreements_change_note', 'FAIL', 'Allowed changes_requested with empty note');
  EXCEPTION WHEN check_violation THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_agreements_change_note', 'PASS', 'Rejected changes_requested without non-empty note');
  END;

  -- 5. Negative: ck_agreements_creator_signed (proposed status with non-null creator_signed_at)
  BEGIN
    INSERT INTO agreements (
      request_id, version, proposed_by, collab_type, offered_amount,
      terms_text, guidelines_version, status, creator_signed_at, content_hash
    ) VALUES (
      v_req.request_id, 2, v_u_biz, 'barter', 0,
      'Premature timestamp', '2026-12-v1', 'proposed', now(), v_hash
    );

    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_agreements_creator_signed', 'FAIL', 'Allowed proposed status with creator_signed_at');
  EXCEPTION WHEN check_violation THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_agreements_creator_signed', 'PASS', 'Enforced creator_signed_at paired with signed status');
  END;

  -- 5b. Negative: trg_agreements_guard blocks inserting directly in signed status
  BEGIN
    INSERT INTO agreements (
      request_id, version, proposed_by, collab_type, offered_amount,
      terms_text, guidelines_version, status, creator_signed_at, content_hash
    ) VALUES (
      v_req.request_id, 2, v_u_biz, 'barter', 0,
      'Fake signed', '2026-12-v1', 'signed', now(), v_hash
    );

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_agreements_guard: insert must start proposed', 'FAIL', 'Allowed inserting agreement directly as signed');
  EXCEPTION WHEN raise_exception THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_agreements_guard: insert must start proposed', 'PASS', 'Blocked inserting agreement directly in signed status');
  END;

  -- 6. Negative: agreement_items invalid item_type
  BEGIN
    INSERT INTO agreement_items (agreement_id, item_type, platform, description, sort_order)
    VALUES (v_ag_id, 'tweet', 'instagram', 'Invalid type', 2);

    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_agreement_items_type', 'FAIL', 'Allowed invalid item_type tweet');
  EXCEPTION WHEN check_violation THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_agreement_items_type', 'PASS', 'Rejected invalid agreement item_type');
  END;

  -- 7. Negative: agreement_items invalid platform
  BEGIN
    INSERT INTO agreement_items (agreement_id, item_type, platform, description, sort_order)
    VALUES (v_ag_id, 'video', 'tiktok', 'Invalid platform', 2);

    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_agreement_items_platform', 'FAIL', 'Allowed invalid platform tiktok');
  EXCEPTION WHEN check_violation THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_agreement_items_platform', 'PASS', 'Rejected invalid agreement platform');
  END;

  -- 8. Negative: uq_agreement_items_sort_order
  BEGIN
    INSERT INTO agreement_items (agreement_id, item_type, platform, description, sort_order)
    VALUES (v_ag_id, 'story', 'instagram', 'Duplicate sort_order 1', 1);

    INSERT INTO test_results (test_name, status, message)
    VALUES ('uq_agreement_items_sort_order', 'FAIL', 'Allowed duplicate sort_order in same agreement');
  EXCEPTION WHEN unique_violation THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('uq_agreement_items_sort_order', 'PASS', 'Rejected duplicate sort_order within agreement');
  END;

  -- 9. Positive: fn_revise_agreement updates collaboration_requests snapshot columns while pending
  BEGIN
    PERFORM fn_request_agreement_changes(v_req.request_id, v_u_cr, 'Switch to hybrid 7500 with 2 items');
    v_ag2 := fn_revise_agreement(
      v_req.request_id,
      v_u_biz,
      'hybrid',
      7500,
      'Terms v2 hybrid',
      '2026-12-v1',
      '[{"item_type":"reel","platform":"instagram","description":"Reel"},{"item_type":"video","platform":"youtube","description":"Short"}]'::jsonb
    );
    SELECT * INTO v_req FROM collaboration_requests WHERE request_id = v_req.request_id;
    IF v_ag2.version = 2 AND v_req.collab_type = 'hybrid' AND v_req.offered_amount = 7500 AND v_req.deliverables LIKE '%Instagram Reel%' THEN
      INSERT INTO test_results (test_name, status, message)
      VALUES ('fn_revise_agreement: mirrors commercial snapshot to collaboration_requests', 'PASS', 'Mirrored collab_type, offered_amount, and deliverables summary');
    ELSE
      INSERT INTO test_results (test_name, status, message)
      VALUES ('fn_revise_agreement: mirrors commercial snapshot to collaboration_requests', 'FAIL', 'Mirrored fields did not match v2');
    END IF;
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_revise_agreement: mirrors commercial snapshot to collaboration_requests', 'FAIL', SQLERRM);
  END;

  -- 10. Negative: request mirror mismatch refused while pending (offered_amount / deliverables / collab_type)
  BEGIN
    UPDATE collaboration_requests SET offered_amount = 99999 WHERE request_id = v_req.request_id;

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: mirror mismatch (offered_amount) refused', 'FAIL', 'Allowed offered_amount not matching active agreement');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: mirror mismatch (offered_amount) refused', 'PASS', 'Rejected mirror mismatch: ' || SQLERRM);
  END;

  BEGIN
    UPDATE collaboration_requests SET deliverables = 'Tampered summary' WHERE request_id = v_req.request_id;

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: mirror mismatch (deliverables) refused', 'FAIL', 'Allowed deliverables not matching active agreement');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: mirror mismatch (deliverables) refused', 'PASS', 'Rejected mirror mismatch: ' || SQLERRM);
  END;

  BEGIN
    UPDATE collaboration_requests SET collab_type = 'paid' WHERE request_id = v_req.request_id;

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: mirror mismatch (collab_type) refused', 'FAIL', 'Allowed collab_type not matching active agreement');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: mirror mismatch (collab_type) refused', 'PASS', 'Rejected mirror mismatch: ' || SQLERRM);
  END;
END $test$;

SELECT status, test_name, message FROM test_results ORDER BY id;
