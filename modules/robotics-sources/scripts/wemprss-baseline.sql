BEGIN READ ONLY;
SET LOCAL statement_timeout = '20s';
SET LOCAL TIME ZONE 'Asia/Shanghai';

WITH pilot AS (
  SELECT id, name, kind, interval_minutes, enabled, health, last_ok_at,
         coalesce(jsonb_array_length(cursor->'pendingPosts'), 0) AS pending_count
  FROM sources WHERE id IN ('robotics-v2-092-wechat', 'engineai-wechat')
), articles AS (
  SELECT p.id, sample.rows
  FROM pilot p CROSS JOIN LATERAL (
    SELECT coalesce(jsonb_agg(to_jsonb(a) ORDER BY a.published_at DESC), '[]'::jsonb) AS rows
    FROM (
      SELECT a.title, a.url, a.identity_key, a.published_at, a.discovered_at, a.body_status,
             length(a.body_text) AS text_length, regexp_count(a.body_html, '<img\s', 1, 'i') AS image_count
      FROM articles a WHERE a.source_id = p.id AND a.published_at IS NOT NULL
      ORDER BY a.published_at DESC LIMIT 150
    ) a
  ) sample
), recent_lists AS (
  SELECT r.subject AS id, max(r.created_at) AS latest,
         jsonb_agg(jsonb_build_object('title', entry->>'title', 'url', entry->>'url', 'post_time', entry->'post_time')) AS rows
  FROM receipts r JOIN pilot p ON r.subject = p.id
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(r.response->'data') = 'array' THEN r.response->'data' ELSE '[]'::jsonb END) AS entry
  WHERE r.purpose = 'mp_history' AND r.created_at >= now() - interval '7 days'
  GROUP BY 1
), spend AS (
  SELECT p.id, attempt.started_at::date AS day, r.purpose, count(*) AS attempts,
         count(*) FILTER (WHERE attempt.cost IS NULL) AS unpriced, sum(attempt.cost) AS cost
  FROM receipt_attempts attempt JOIN receipts r ON r.id = attempt.receipt_id
  JOIN pilot p ON split_part(r.subject, ':', 1) = p.id
  WHERE attempt.service = 'dajiala' AND attempt.origin = 'live' AND attempt.started_at >= current_date - 7
  GROUP BY 1,2,3
), polls AS (
  SELECT f.source_id, f.started_at::date AS day, f.status, count(*) AS polls,
         sum(found_count) AS found_count, sum(new_count) AS new_count, max(f.finished_at) AS latest
  FROM fetch_runs f JOIN pilot p ON p.id = f.source_id
  WHERE f.started_at >= current_date - 7 GROUP BY 1,2,3
)
SELECT jsonb_build_object(
  'capturedAt', now(),
  'sources', (SELECT jsonb_agg(to_jsonb(p) ORDER BY p.id) FROM pilot p),
  'articles', (SELECT jsonb_object_agg(id, rows) FROM articles),
  'lists', coalesce((SELECT jsonb_object_agg(id, to_jsonb(recent_lists)) FROM recent_lists), '{}'::jsonb),
  'spend', coalesce((SELECT jsonb_agg(to_jsonb(spend) ORDER BY day, id, purpose) FROM spend), '[]'::jsonb),
  'polls', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.day, p.source_id, p.status) FROM polls p), '[]'::jsonb)
);
COMMIT;
