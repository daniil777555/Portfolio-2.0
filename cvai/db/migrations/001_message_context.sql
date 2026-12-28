ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS include_in_context boolean NOT NULL DEFAULT true;
