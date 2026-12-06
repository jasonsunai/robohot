ALTER TABLE translation_attempts ADD COLUMN IF NOT EXISTS correction_count integer NOT NULL DEFAULT 0;
