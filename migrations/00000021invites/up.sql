CREATE TABLE user_invites (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL,
  hashed_token TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL
);
