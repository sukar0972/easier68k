-- Whether attachment_bytes has been measured. Works after either form of 0004 that was
-- ever committed (NOT NULL DEFAULT 0, or nullable): rows with attachments start unknown
-- and the Worker measures them from storage the next time the account is listed or saves
-- attachments. Rows without attachments are known to use 0 bytes.
ALTER TABLE source_files ADD COLUMN attachment_size_known INTEGER NOT NULL DEFAULT 0;
UPDATE source_files SET attachment_bytes = 0, attachment_size_known = 1 WHERE attachment_key IS NULL;
