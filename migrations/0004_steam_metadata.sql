UPDATE entries
SET data = json_set(data, '$.steamAppId', CAST(CAST(json_extract(data, '$.external.id') AS INTEGER) AS TEXT))
WHERE json_extract(data, '$.category') = 'games'
  AND json_extract(data, '$.external.source') = 'steam';

UPDATE workspace SET schema_version = 3, revision = revision + 1 WHERE id = 1;
