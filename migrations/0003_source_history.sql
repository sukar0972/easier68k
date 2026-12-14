-- Earlier contents of a source file, so a replaced account copy can be recovered.
-- The Worker keeps the newest few per file and removes them when the file is deleted.
CREATE TABLE source_file_history (
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  version TEXT NOT NULL,
  content TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  replaced_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, name, version)
);
