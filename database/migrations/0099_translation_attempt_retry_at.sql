ALTER TABLE translation_attempts ADD COLUMN IF NOT EXISTS retry_at timestamptz;
