CREATE TABLE mal_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  account_name TEXT NOT NULL,
  access_token TEXT NOT NULL,
  refresh_token TEXT NOT NULL,
  token_expires INTEGER NOT NULL,
  session_expires INTEGER NOT NULL
);
