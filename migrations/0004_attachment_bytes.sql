-- Decoded size of each source file's attachments, for the per-account attachment limit.
-- Rows saved before this migration count as 0 until their attachments are next saved.
ALTER TABLE source_files ADD COLUMN attachment_bytes INTEGER NOT NULL DEFAULT 0;
