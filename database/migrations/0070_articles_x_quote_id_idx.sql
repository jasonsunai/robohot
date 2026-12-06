CREATE INDEX CONCURRENTLY IF NOT EXISTS articles_x_quote_id_idx ON articles ((substring(x_post->'quoted'->>'url' from '/status/([0-9]+)')));
