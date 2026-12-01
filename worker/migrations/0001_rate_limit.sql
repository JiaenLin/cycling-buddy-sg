-- Migration 0001: rate-limit counters for POST /api/feedback and POST /api/feedback/:id/vote.
-- Idempotent. Apply once to an existing database (fresh installs get it from schema.sql). From worker/:
--   wrangler d1 execute cbsg-feedback --remote --file=migrations/0001_rate_limit.sql
--
-- `bucket` is '<scope>:<16 hex chars>': the first 64 bits of an HMAC-SHA256 of the client network
-- (IPv4 address or IPv6 /64) keyed with a Worker secret and re-keyed every UTC day. The raw IP is
-- never stored. The hourly cron trigger deletes rows whose expires_at has passed.
CREATE TABLE IF NOT EXISTS rate_limit (
  bucket      TEXT PRIMARY KEY,
  expires_at  INTEGER NOT NULL,        -- epoch ms: end of the current fixed window
  count       INTEGER NOT NULL
);
