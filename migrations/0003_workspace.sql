CREATE TABLE workspace (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  schema_version INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  saved_lists TEXT NOT NULL CHECK (json_valid(saved_lists))
);

INSERT INTO workspace VALUES (1, 2, 0, '[]');

UPDATE entries SET data = json_set(data, '$.tags', json('[]'))
WHERE json_type(data, '$.tags') IS NULL;

CREATE TRIGGER workspace_entry_insert AFTER INSERT ON entries
BEGIN
  UPDATE workspace SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER workspace_entry_update AFTER UPDATE ON entries
BEGIN
  UPDATE workspace SET revision = revision + 1 WHERE id = 1;
END;

CREATE TRIGGER workspace_entry_delete AFTER DELETE ON entries
BEGIN
  UPDATE workspace SET revision = revision + 1 WHERE id = 1;
END;
