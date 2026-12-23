-- a Foreman handoff must not recreate a removed account on the next visit
CREATE TABLE foreman_revocations (
  email_hash TEXT PRIMARY KEY
);
