DROP TABLE IF EXISTS mcp_oauth_clients;
DROP INDEX IF EXISTS agent_keys_refresh;
ALTER TABLE agent_keys DROP COLUMN renewed_at;
ALTER TABLE agent_keys DROP COLUMN client_id;
ALTER TABLE agent_keys DROP COLUMN hashed_refresh;
