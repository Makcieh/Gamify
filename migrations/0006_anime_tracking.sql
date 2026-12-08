UPDATE entries
SET data = json_insert(data,
  '$.favorite', json('false'),
  '$.season', '',
  '$.year', NULL,
  '$.studio', '',
  '$.genres', json('[]'),
  '$.rewatchCount', 0,
  '$.startDate', '',
  '$.finishDate', '',
  '$.lastWatchedDate', '',
  '$.airing', json('false'),
  '$.releaseWeekday', '',
  '$.rating', NULL
)
WHERE json_extract(data, '$.category') = 'anime';

UPDATE workspace SET schema_version = 5, revision = revision + 1 WHERE id = 1;
