CREATE TABLE source_files (
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  content TEXT NOT NULL,
  version TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (owner_id, name)
);
