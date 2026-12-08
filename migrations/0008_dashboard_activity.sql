UPDATE entries SET data = json_insert(data, '$.playSecondsByMonth', json('{}'))
WHERE json_extract(data, '$.category') = 'games';

UPDATE entries SET data = json_insert(data, '$.episodesByDate', json('{}'))
WHERE json_extract(data, '$.category') = 'anime';

UPDATE workspace SET schema_version = 7, revision = revision + 1 WHERE id = 1;
