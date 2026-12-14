-- Decoded size of each source file's attachments, for the per-account attachment limit.
-- NULL means not measured yet: rows that already had attachments before this migration.
-- The Worker measures those from storage the next time the account is listed or saves
-- attachments, and reports the total as incomplete until it can.
ALTER TABLE source_files ADD COLUMN attachment_bytes INTEGER;
UPDATE source_files SET attachment_bytes = 0 WHERE attachment_key IS NULL;
