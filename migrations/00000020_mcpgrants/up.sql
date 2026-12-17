-- Connected AI apps: an hour's access token, a refresh token that changes on
-- every use, and apps that registered themselves rather than publishing a
-- client document.
ALTER TABLE agent_keys ADD COLUMN hashed_refresh TEXT;

ALTER TABLE agent_keys ADD COLUMN client_id TEXT;

ALTER TABLE agent_keys ADD COLUMN renewed_at TEXT;

CREATE INDEX IF NOT EXISTS agent_keys_refresh ON agent_keys (hashed_refresh);

CREATE TABLE IF NOT EXISTS mcp_oauth_clients (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL,
  redirect_uris  TEXT NOT NULL,
  created_at     TEXT NOT NULL
);
