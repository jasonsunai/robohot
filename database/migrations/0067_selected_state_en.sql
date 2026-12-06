CREATE TABLE IF NOT EXISTS selected_state_en (article_id text PRIMARY KEY, in_set boolean NOT NULL, payload_hash text, last_seq bigint NOT NULL);
