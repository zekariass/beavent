-- 9.5: the market-readiness view. Most activation gates (doc 06 section 4) are computed from the data and the
-- configuration; the ones that only a person can judge (translation review, backup drill, edge rule SEC-07, store
-- accounts, the risk figures) are confirmed by staff here. One row per market and gate; clearing a confirmation deletes the
-- row (every record and clear is also written to platform.audit_log, which keeps the history).
--
-- Lives in ref with the market configuration it belongs to. Written and read only by the admin console backend
-- (beavent_system); no tenant data, so no org_id.

CREATE TABLE ref.market_gate_checks (
  market_id  uuid NOT NULL REFERENCES ref.markets(id),
  gate_code  text NOT NULL CHECK (gate_code ~ '^[A-Z][A-Z0-9_]{2,63}$'),
  checked_by uuid NOT NULL REFERENCES iam.users(id),
  checked_at timestamptz NOT NULL DEFAULT now(),
  note       text NOT NULL CHECK (char_length(note) BETWEEN 3 AND 500),
  PRIMARY KEY (market_id, gate_code)
);
COMMENT ON TABLE ref.market_gate_checks IS
  'A staff member''s confirmation that a manual market activation gate is met (plan 9.5). Deleted when cleared; the audit log keeps the history.';

GRANT ALL ON ref.market_gate_checks TO beavent_system;
