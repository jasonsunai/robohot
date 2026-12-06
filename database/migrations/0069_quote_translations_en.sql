CREATE TABLE IF NOT EXISTS quote_translations_en (
  tweet_id text NOT NULL,
  text_hash text NOT NULL,
  source_text text NOT NULL,
  text_en text NOT NULL,
  origin text NOT NULL CHECK (origin IN ('model', 'reused')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tweet_id, text_hash)
);
