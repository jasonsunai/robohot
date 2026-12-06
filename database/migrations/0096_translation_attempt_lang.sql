ALTER TABLE translation_attempts ADD COLUMN IF NOT EXISTS lang text NOT NULL DEFAULT 'zh';
