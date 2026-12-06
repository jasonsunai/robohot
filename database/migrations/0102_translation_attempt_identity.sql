CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS translation_attempts_identity_idx ON translation_attempts (task_kind, article_id, lang);
