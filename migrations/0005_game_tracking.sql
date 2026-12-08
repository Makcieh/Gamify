UPDATE entries
SET data = json_set(data,
  '$.rating', json_extract(data, '$.rating'),
  '$.startDate', COALESCE(json_extract(data, '$.startDate'), ''),
  '$.finishDate', COALESCE(json_extract(data, '$.finishDate'), ''),
  '$.replayCount', COALESCE(json_extract(data, '$.replayCount'), 0)
)
WHERE json_extract(data, '$.category') = 'games';

UPDATE workspace SET schema_version = 4, revision = revision + 1 WHERE id = 1;
