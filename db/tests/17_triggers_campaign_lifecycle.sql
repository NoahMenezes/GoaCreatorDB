-- Test File: 17_triggers_campaign_lifecycle.sql
-- Description: Tests for campaign lifecycle triggers: signed agreement immutability,
--              deadline gating, disputed freeze rules, completion gate, and retention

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
  v_item1 INT;
  v_item2 INT;
  v_sub1 deliverable_submissions;
  v_future DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date + 10;
BEGIN
  SELECT location_id INTO v_loc FROM locations LIMIT 1;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('lc_biz@test.com', 'h', 'business', now()) RETURNING user_id INTO v_u_biz;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('lc_cr@test.com', 'h', 'creator', now()) RETURNING user_id INTO v_u_cr;
  INSERT INTO businesses (user_id, location_id, business_name) VALUES (v_u_biz, v_loc, 'LC Biz') RETURNING business_id INTO v_biz;
  INSERT INTO creators (user_id, location_id, full_name) VALUES (v_u_cr, v_loc, 'LC Creator') RETURNING creator_id INTO v_cr;

  -- Create and sign agreement with 2 items (no deadline yet)
  v_req := fn_create_campaign_request(
    v_u_biz, v_cr, 'paid', 12000, 'Lifecycle Test', 'Msg', 'Signed contract terms', '2026-12-v1',
    '[{"item_type":"reel","platform":"instagram","description":"Reel 1"},{"item_type":"story","platform":"instagram","description":"Story 2"}]'::jsonb
  );
  v_req := fn_sign_agreement(v_req.request_id, v_u_cr);

  SELECT agreement_id INTO v_ag_id FROM agreements WHERE request_id = v_req.request_id AND status = 'signed';
  SELECT item_id INTO v_item1 FROM agreement_items WHERE agreement_id = v_ag_id AND sort_order = 1;
  SELECT item_id INTO v_item2 FROM agreement_items WHERE agreement_id = v_ag_id AND sort_order = 2;

  -- 1. Negative: editing a signed agreement rejected
  BEGIN
    UPDATE agreements SET terms_text = 'Tampered terms' WHERE agreement_id = v_ag_id;

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_agreements_guard: edit signed agreement rejected', 'FAIL', 'Allowed editing signed agreement terms_text');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_agreements_guard: edit signed agreement rejected', 'PASS', 'Blocked editing signed agreement: ' || SQLERRM);
  END;

  -- 2. Negative: editing or adding items on a signed agreement rejected
  BEGIN
    UPDATE agreement_items SET description = 'Tampered item' WHERE item_id = v_item1;

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_agreement_items_guard: edit signed item rejected', 'FAIL', 'Allowed modifying agreement_items');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_agreement_items_guard: edit signed item rejected', 'PASS', 'Blocked editing agreement_items: ' || SQLERRM);
  END;

  -- 3. Negative: submitting deliverable without a deadline rejected
  BEGIN
    PERFORM fn_submit_deliverable(v_req.request_id, v_item1, v_u_cr, 'https://instagram.com/p/no_deadline');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('deliverable_submissions: submit without deadline rejected', 'FAIL', 'Allowed submission before deadline was set');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('deliverable_submissions: submit without deadline rejected', 'PASS', 'Blocked submission without deadline: ' || SQLERRM);
  END;

  -- Set deadline and submit 1 of 2 items
  PERFORM fn_set_campaign_deadline(v_req.request_id, v_u_biz, v_future);
  v_sub1 := fn_submit_deliverable(v_req.request_id, v_item1, v_u_cr, 'https://instagram.com/p/lc_item1');

  -- 4. Negative: completing with unapproved items rejected (item 1 not approved yet, item 2 not submitted)
  BEGIN
    PERFORM fn_complete_request(v_req.request_id, v_biz);

    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_complete_request: unapproved items rejected', 'FAIL', 'Allowed completion with unapproved items');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_complete_request: unapproved items rejected', 'PASS', 'Blocked completion until all items approved: ' || SQLERRM);
  END;

  -- Approve item 1, still missing item 2 -> still blocked
  PERFORM fn_review_deliverable(v_sub1.submission_id, v_u_biz, 'approve', 'Item 1 OK');
  BEGIN
    PERFORM fn_complete_request(v_req.request_id, v_biz);

    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_complete_request: partially approved items rejected', 'FAIL', 'Allowed completion with only 1 of 2 items approved');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_complete_request: partially approved items rejected', 'PASS', 'Blocked partial approval completion');
  END;

  -- 4b. Negative: cancelling after any deliverable_submissions row exists is refused (even with reason)
  BEGIN
    PERFORM fn_cancel_request(v_req.request_id, v_u_biz, 'Trying to cancel after work submitted');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_cancel_request: cancel after submission refused', 'FAIL', 'Allowed cancelling request after deliverable submission');
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM = 'work has been submitted, raise a dispute instead' THEN
      INSERT INTO test_results (test_name, status, message)
      VALUES ('fn_cancel_request: cancel after submission refused', 'PASS', 'Refused cancel after submission: ' || SQLERRM);
    ELSE
      INSERT INTO test_results (test_name, status, message)
      VALUES ('fn_cancel_request: cancel after submission refused', 'FAIL', 'Unexpected error: ' || SQLERRM);
    END IF;
  END;

  -- Submit item 2 (pending review), then raise dispute to freeze campaign
  PERFORM fn_submit_deliverable(v_req.request_id, v_item2, v_u_cr, 'https://instagram.com/p/lc_item2');
  PERFORM fn_raise_dispute(v_req.request_id, v_u_biz, 'Disputed item 2 quality');

  -- 5. Negative: submitting while disputed rejected
  BEGIN
    INSERT INTO deliverable_submissions (request_id, item_id, post_url)
    VALUES (v_req.request_id, v_item2, 'https://instagram.com/p/while_disputed');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_deliverable_submissions_guard: submit while disputed rejected', 'FAIL', 'Allowed submission while disputed');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_deliverable_submissions_guard: submit while disputed rejected', 'PASS', 'Blocked submission while disputed: ' || SQLERRM);
  END;

  -- 6. Negative: reviewing submission while disputed rejected
  BEGIN
    UPDATE deliverable_submissions SET status = 'approved', reviewed_at = now()
    WHERE request_id = v_req.request_id AND item_id = v_item2;

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_deliverable_submissions_guard: review while disputed rejected', 'FAIL', 'Allowed review while disputed');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_deliverable_submissions_guard: review while disputed rejected', 'PASS', 'Blocked review while disputed: ' || SQLERRM);
  END;

  -- 7. Negative: cancelling while disputed rejected
  BEGIN
    PERFORM fn_cancel_request(v_req.request_id, v_u_biz, 'Trying to cancel disputed campaign');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_cancel_request: cancel while disputed rejected', 'FAIL', 'Allowed cancelling disputed campaign');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('fn_cancel_request: cancel while disputed rejected', 'PASS', 'Blocked cancelling disputed campaign');
  END;

  -- 8. Negative: bypassing dispute trigger directly without resolved dispute row rejected
  BEGIN
    UPDATE collaboration_requests SET status = 'accepted' WHERE request_id = v_req.request_id;

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: disputed -> accepted without resolved dispute rejected', 'FAIL', 'Allowed disputed -> accepted without resolved dispute');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_collab_request_guard: disputed -> accepted without resolved dispute rejected', 'PASS', 'Blocked direct exit from disputed without resolved dispute');
  END;

  -- 9. Negative: ON DELETE RESTRICT on users with campaign history
  BEGIN
    DELETE FROM users WHERE user_id = v_u_biz;

    INSERT INTO test_results (test_name, status, message)
    VALUES ('ON DELETE RESTRICT: user with campaign history protected', 'FAIL', 'Deleted user with campaign history');
  EXCEPTION WHEN foreign_key_violation THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('ON DELETE RESTRICT: user with campaign history protected', 'PASS', 'Blocked deleting user with campaign history');
  END;
END $test$;

SELECT status, test_name, message FROM test_results ORDER BY id;
