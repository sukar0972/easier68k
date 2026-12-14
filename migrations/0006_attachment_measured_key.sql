-- The attachment set that attachment_bytes was measured for. An earlier Worker (after a
-- rollback, say) can change attachment_key without updating the size; the size then no
-- longer belongs to the current key, so it is not counted and the Worker measures the
-- set again. Replaces attachment_size_known, which such a write would leave set.
ALTER TABLE source_files ADD COLUMN attachment_measured_key TEXT;
UPDATE source_files SET attachment_measured_key = attachment_key
  WHERE attachment_size_known = 1 AND attachment_key IS NOT NULL;
