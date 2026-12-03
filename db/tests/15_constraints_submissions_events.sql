-- Test File: 15_constraints_submissions_events.sql
-- Description: Tests for deliverable_submissions URL/domain/partial-unique rules and strictly append-only campaign_events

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
  v_req1 collaboration_requests;
  v_req2 collaboration_requests;
  v_ig_item1 INT;
  v_yt_item1 INT;
  v_ig_item2 INT;
  v_sub1 deliverable_submissions;
  v_ev_id INT;
  v_future DATE := (now() AT TIME ZONE 'Asia/Kolkata')::date + 10;
BEGIN
  SELECT location_id INTO v_loc FROM locations LIMIT 1;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('sub_biz@test.com', 'h', 'business', now()) RETURNING user_id INTO v_u_biz;
  INSERT INTO users (email, password_hash, role, terms_accepted_at) VALUES ('sub_cr@test.com', 'h', 'creator', now()) RETURNING user_id INTO v_u_cr;
  INSERT INTO businesses (user_id, location_id, business_name) VALUES (v_u_biz, v_loc, 'Sub Biz') RETURNING business_id INTO v_biz;
  INSERT INTO creators (user_id, location_id, full_name) VALUES (v_u_cr, v_loc, 'Sub Creator') RETURNING creator_id INTO v_cr;

  v_req1 := fn_create_campaign_request(
    v_u_biz, v_cr, 'paid', 10000, 'Sub Camp 1', 'Msg', 'Terms 1', '2026-12-v1',
    '[{"item_type":"reel","platform":"instagram","description":"IG Reel"},{"item_type":"video","platform":"youtube","description":"YT Video"}]'::jsonb
  );
  PERFORM fn_sign_agreement(v_req1.request_id, v_u_cr);
  PERFORM fn_set_campaign_deadline(v_req1.request_id, v_u_biz, v_future);

  SELECT ai.item_id INTO v_ig_item1 FROM agreement_items ai JOIN agreements a ON ai.agreement_id = a.agreement_id
  WHERE a.request_id = v_req1.request_id AND ai.platform = 'instagram';
  SELECT ai.item_id INTO v_yt_item1 FROM agreement_items ai JOIN agreements a ON ai.agreement_id = a.agreement_id
  WHERE a.request_id = v_req1.request_id AND ai.platform = 'youtube';

  v_req2 := fn_create_campaign_request(
    v_u_biz, v_cr, 'paid', 6000, 'Sub Camp 2', 'Msg', 'Terms 2', '2026-12-v1',
    '[{"item_type":"reel","platform":"instagram","description":"IG Reel 2"}]'::jsonb
  );
  PERFORM fn_sign_agreement(v_req2.request_id, v_u_cr);
  PERFORM fn_set_campaign_deadline(v_req2.request_id, v_u_biz, v_future);
  SELECT ai.item_id INTO v_ig_item2 FROM agreement_items ai JOIN agreements a ON ai.agreement_id = a.agreement_id
  WHERE a.request_id = v_req2.request_id AND ai.platform = 'instagram';

  -- 1. Negative: non-https URL rejected
  BEGIN
    PERFORM fn_submit_deliverable(v_req1.request_id, v_ig_item1, v_u_cr, 'http://instagram.com/p/insecure');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_submissions_post_url_https', 'FAIL', 'Allowed http:// URL');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_submissions_post_url_https', 'PASS', 'Rejected non-https URL: ' || SQLERRM);
  END;

  -- 2. Negative: wrong platform domain (youtube URL on instagram item)
  BEGIN
    PERFORM fn_submit_deliverable(v_req1.request_id, v_ig_item1, v_u_cr, 'https://youtube.com/watch?v=wrongplat');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('deliverable_submissions: wrong platform domain (YT on IG)', 'FAIL', 'Allowed YouTube URL for Instagram item');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('deliverable_submissions: wrong platform domain (YT on IG)', 'PASS', 'Rejected wrong platform URL: ' || SQLERRM);
  END;

  -- 3. Negative: wrong platform domain lookalike (instagram.com.evil.com)
  BEGIN
    PERFORM fn_submit_deliverable(v_req1.request_id, v_ig_item1, v_u_cr, 'https://instagram.com.evil.com/p/phish');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('deliverable_submissions: lookalike domain rejected', 'FAIL', 'Allowed spoofed instagram.com.evil.com domain');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('deliverable_submissions: lookalike domain rejected', 'PASS', 'Rejected spoofed domain');
  END;

  -- 4. Positive: valid IG submission + duplicate active post_url rejected across campaigns
  v_sub1 := fn_submit_deliverable(v_req1.request_id, v_ig_item1, v_u_cr, 'https://instagram.com/p/unique_active_1');

  BEGIN
    PERFORM fn_submit_deliverable(v_req2.request_id, v_ig_item2, v_u_cr, 'https://instagram.com/p/unique_active_1');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('uq_submissions_active_post_url (duplicate active URL)', 'FAIL', 'Allowed duplicate active post_url across campaigns');
  EXCEPTION WHEN unique_violation THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('uq_submissions_active_post_url (duplicate active URL)', 'PASS', 'Rejected duplicate active post_url');
  END;

  -- 5. Negative: duplicate active submission on same item rejected
  BEGIN
    PERFORM fn_submit_deliverable(v_req1.request_id, v_ig_item1, v_u_cr, 'https://instagram.com/p/second_for_same_item');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('uq_submissions_active_per_item', 'FAIL', 'Allowed second active submission for same item');
  EXCEPTION WHEN unique_violation THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('uq_submissions_active_per_item', 'PASS', 'Blocked second active submission on same item');
  END;

  -- 6. Negative: revision_requested requires non-empty reviewer_note
  BEGIN
    PERFORM fn_review_deliverable(v_sub1.submission_id, v_u_biz, 'revision_requested', '');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_submissions_revision_note', 'FAIL', 'Allowed revision_requested without note');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('ck_submissions_revision_note', 'PASS', 'Rejected revision_requested with empty note');
  END;

  -- 7. Positive: same post_url CAN be resubmitted after revision_requested (Q2 partial unique index)
  BEGIN
    PERFORM fn_review_deliverable(v_sub1.submission_id, v_u_biz, 'revision_requested', 'Please update caption tags');
    PERFORM fn_submit_deliverable(v_req1.request_id, v_ig_item1, v_u_cr, 'https://instagram.com/p/unique_active_1');

    INSERT INTO test_results (test_name, status, message)
    VALUES ('uq_submissions_active_post_url: same URL resubmitted after revision', 'PASS', 'Allowed resubmitting same post_url after revision_requested');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('uq_submissions_active_post_url: same URL resubmitted after revision', 'FAIL', SQLERRM);
  END;

  -- 8. Positive: YouTube youtu.be link accepted for youtube item
  BEGIN
    PERFORM fn_submit_deliverable(v_req1.request_id, v_yt_item1, v_u_cr, 'https://youtu.be/dQw4w9WgXcQ');
    INSERT INTO test_results (test_name, status, message)
    VALUES ('deliverable_submissions: youtu.be valid for youtube item', 'PASS', 'Accepted https://youtu.be URL for youtube item');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('deliverable_submissions: youtu.be valid for youtube item', 'FAIL', SQLERRM);
  END;

  -- 9. Negative: deleting a campaign_event is forbidden
  SELECT event_id INTO v_ev_id FROM campaign_events WHERE request_id = v_req1.request_id LIMIT 1;
  BEGIN
    DELETE FROM campaign_events WHERE event_id = v_ev_id;

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_campaign_events_append_only: DELETE rejected', 'FAIL', 'Allowed deleting campaign_events row');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_campaign_events_append_only: DELETE rejected', 'PASS', 'Blocked deleting event: ' || SQLERRM);
  END;

  -- 10. Negative: updating a campaign_event is forbidden
  BEGIN
    UPDATE campaign_events SET event_type = 'campaign_completed' WHERE event_id = v_ev_id;

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_campaign_events_append_only: UPDATE rejected', 'FAIL', 'Allowed updating campaign_events row');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_campaign_events_append_only: UPDATE rejected', 'PASS', 'Blocked updating event: ' || SQLERRM);
  END;

  -- 11. Negative: truncating campaign_events is forbidden
  BEGIN
    TRUNCATE TABLE campaign_events;

    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_campaign_events_no_truncate: TRUNCATE rejected', 'FAIL', 'Allowed truncating campaign_events');
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO test_results (test_name, status, message)
    VALUES ('trg_campaign_events_no_truncate: TRUNCATE rejected', 'PASS', 'Blocked truncating campaign_events: ' || SQLERRM);
  END;
END $test$;

SELECT status, test_name, message FROM test_results ORDER BY id;
