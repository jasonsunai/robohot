ALTER TABLE sources ADD CONSTRAINT sources_interval_minutes_72h_check CHECK (interval_minutes BETWEEN 1 AND 4320) NOT VALID;
