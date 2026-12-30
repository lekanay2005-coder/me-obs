-- LumaCast Studio backend schema (Cloudflare D1 / SQLite).

CREATE TABLE IF NOT EXISTS accounts (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_salt TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS members (
  workspace_id TEXT NOT NULL,
  account_id TEXT NOT NULL,
  roles TEXT NOT NULL, -- JSON array of role ids
  joined_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, account_id)
);

CREATE TABLE IF NOT EXISTS invitations (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  email TEXT NOT NULL,
  roles TEXT NOT NULL, -- JSON array of role ids, never contains "owner"
  code_hash TEXT NOT NULL, -- SHA-256 of the invitation code (the code itself is never stored)
  code_hint TEXT NOT NULL, -- last 4 characters, shown in lists
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' -- pending | accepted | revoked
);
CREATE INDEX IF NOT EXISTS idx_invitations_code ON invitations (code_hash);
CREATE INDEX IF NOT EXISTS idx_invitations_workspace ON invitations (workspace_id);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL, -- desktop | camera | audio
  owner_account_id TEXT,
  registered_at TEXT NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_devices_workspace ON devices (workspace_id);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL,
  data TEXT NOT NULL, -- JSON event configuration
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_workspace ON events (workspace_id);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT,
  account_id TEXT,
  action TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_workspace ON audit_logs (workspace_id, created_at);
