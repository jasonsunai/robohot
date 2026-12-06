ALTER TABLE translation_attempts ADD COLUMN IF NOT EXISTS task_kind text NOT NULL DEFAULT 'body';
