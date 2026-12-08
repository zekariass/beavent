-- L10 (docs/ops/load-test-report.md §7): a ticket's door-manifest number is given when its transaction commits.
--
-- V7_03 gave the number in a BEFORE trigger: the first ticket a transaction issued (or voided, or moved) locked its
-- event's counter row until the transaction ended. The transaction that confirms a paid order issues the tickets and then
-- writes the inventory movement and the ledger postings, so every confirmation of one event waited for the one before it
-- to commit, whatever else it was doing. The rule of V7_03 is kept: numbers of one event commit in the order they were
-- given, because the counter row is still locked from the moment a number is taken until the transaction ends. What
-- changes is when the number is taken: in a deferred trigger, at commit, after all of the transaction's own work. Until
-- then the row carries a negative stand-in from a sequence (unique, never committed, never matched by the readers'
-- "manifest_seq > cursor").
--
-- Lock order: a deferred trigger runs after every statement of its transaction, so the counter is now the last lock any
-- transaction takes (after the inventory buckets and the ledger balances), and it cannot close a wait cycle with them.

CREATE SEQUENCE events.manifest_pending_seq;

-- A row that needs a number gets a stand-in; one that already waits for its number keeps it.
CREATE OR REPLACE FUNCTION events.stamp_ticket_manifest_seq() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = events, platform, pg_temp AS $$
BEGIN
  IF TG_OP = 'INSERT' OR OLD.manifest_seq >= 0 THEN
    NEW.manifest_seq := -nextval('events.manifest_pending_seq');
  END IF;
  RETURN NEW;
END $$;

-- At commit: the real number, under the counter's row lock (held until the commit ends).
CREATE FUNCTION events.number_ticket_for_manifest() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = events, platform, pg_temp AS $$
DECLARE
  v_current bigint;
  v_seq bigint;
BEGIN
  SELECT manifest_seq INTO v_current FROM events.tickets WHERE id = NEW.id;
  IF NOT FOUND THEN
    -- Like the inventory trigger: the owner sees every row, so a missing ticket is a fault, never a silent skip
    -- (a ticket left with its stand-in would never reach a door device).
    RAISE EXCEPTION 'ticket % to number for the manifest not found', NEW.id;
  END IF;
  IF v_current >= 0 THEN
    RETURN NULL; -- numbered already (a second change to the row in the same transaction)
  END IF;
  INSERT INTO events.manifest_counters (event_id, seq) VALUES (NEW.event_id, 1)
  ON CONFLICT (event_id) DO UPDATE SET seq = events.manifest_counters.seq + 1
  RETURNING seq INTO v_seq;
  UPDATE events.tickets SET manifest_seq = v_seq WHERE id = NEW.id;
  RETURN NULL;
END $$;

-- The update trigger keeps its condition (V7_03); the number itself moves to the deferred trigger below. Setting the
-- real number changes none of the columns in the condition, so it does not start the trigger again.
CREATE CONSTRAINT TRIGGER tickets_manifest_seq_number AFTER INSERT OR UPDATE ON events.tickets
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW WHEN (NEW.manifest_seq < 0)
  EXECUTE FUNCTION events.number_ticket_for_manifest();
