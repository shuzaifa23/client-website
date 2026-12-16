-- PIN Enterprises SSI Plant Manager — Cloudflare D1 Schema
-- Run once (optional — the Worker also auto-creates this table on first request):
--   npx wrangler d1 execute pin-plant-db --remote --file=./schema.sql

CREATE TABLE IF NOT EXISTS plant_states (
    room TEXT PRIMARY KEY,
    state_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL DEFAULT 0,
    updated_iso TEXT NOT NULL DEFAULT '',
    prev_state_json TEXT,
    prev_updated_at INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_plant_states_updated_at
    ON plant_states (updated_at);
