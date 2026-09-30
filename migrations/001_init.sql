CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('admin', 'requester')),
  created_at    TEXT NOT NULL
);
-- At most one administrator, enforced by the database.
CREATE UNIQUE INDEX one_admin ON users (role) WHERE role = 'admin';

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);

CREATE TABLE requests (
  id             TEXT PRIMARY KEY,
  user_id        TEXT NOT NULL REFERENCES users (id),
  submission_key TEXT NOT NULL,
  name           TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 100),
  requested_date TEXT NOT NULL CHECK (requested_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
  reason         TEXT NOT NULL CHECK (length(trim(reason)) BETWEEN 1 AND 2000),
  status         TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'declined')),
  created_at     TEXT NOT NULL,
  reviewed_by    TEXT REFERENCES users (id),
  reviewed_at    TEXT,
  decline_reason TEXT CHECK (decline_reason IS NULL OR length(decline_reason) <= 500),
  -- Retried/double-clicked submissions carry the same key and collapse into one row.
  UNIQUE (user_id, submission_key),
  CHECK (
    (status = 'pending' AND reviewed_by IS NULL AND reviewed_at IS NULL)
    OR (status <> 'pending' AND reviewed_by IS NOT NULL AND reviewed_at IS NOT NULL)
  ),
  CHECK (decline_reason IS NULL OR status = 'declined')
);
CREATE INDEX requests_status_date ON requests (status, requested_date);
CREATE INDEX requests_user ON requests (user_id, created_at);

-- Singleton row: the administrator's Google connection and chosen calendar.
CREATE TABLE google_connection (
  id                INTEGER PRIMARY KEY CHECK (id = 1),
  user_id           TEXT NOT NULL REFERENCES users (id),
  account_email     TEXT,
  status            TEXT NOT NULL CHECK (status IN ('connected', 'needs_reconnect')),
  refresh_token_enc TEXT,
  access_token_enc  TEXT,
  access_expires_at TEXT,
  scope             TEXT,
  calendar_id       TEXT,
  calendar_summary  TEXT,
  connected_at      TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);

CREATE TABLE oauth_states (
  state_hash    TEXT PRIMARY KEY,
  user_id       TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  verifier_enc  TEXT NOT NULL,
  expires_at    TEXT NOT NULL
);

-- One durable sync task per accepted request, created in the same transaction as the acceptance.
CREATE TABLE calendar_sync (
  request_id         TEXT PRIMARY KEY REFERENCES requests (id),
  calendar_id        TEXT NOT NULL,
  calendar_summary   TEXT,
  event_id           TEXT NOT NULL,
  status             TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'synced', 'failed')),
  attempts           INTEGER NOT NULL DEFAULT 0,
  last_error_code    TEXT,
  last_error_message TEXT,
  next_attempt_at    TEXT,
  lease_until        TEXT,
  synced_at          TEXT,
  created_at         TEXT NOT NULL,
  updated_at         TEXT NOT NULL,
  UNIQUE (calendar_id, event_id)
);
CREATE INDEX calendar_sync_due ON calendar_sync (status, next_attempt_at);
