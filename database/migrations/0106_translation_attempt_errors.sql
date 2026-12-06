ALTER TABLE translation_attempts ADD COLUMN IF NOT EXISTS error_count integer NOT NULL DEFAULT 0;
