UPDATE entries
SET data = json_insert(data,
  '$.tasks', json('[]'),
  '$.manualProgress', json('true'),
  '$.priority', 'medium',
  '$.links', json('{}'),
  '$.blocker', '',
  '$.archived', json('false'),
  '$.activity', json('[]')
)
WHERE json_extract(data, '$.category') = 'projects';

UPDATE workspace SET schema_version = 6, revision = revision + 1 WHERE id = 1;
