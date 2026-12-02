-- 6.4: guest checkout by phone, and claiming guest orders after sign-in.
--
-- A person who is not signed in buys event tickets with a phone number proved by a one-time code (purpose
-- GUEST_CHECKOUT). The order is kept against that phone (events.guest_orders); the buyer reaches it again with a
-- random key given once, held only as a hash. After sign-in the person proves the same number with a second code
-- (purpose CLAIM_GUEST_ORDERS) and the orders of that number become theirs.

ALTER TABLE iam.auth_challenges DROP CONSTRAINT auth_challenges_purpose_check;
ALTER TABLE iam.auth_challenges ADD CONSTRAINT auth_challenges_purpose_check CHECK (purpose IN (
  'SIGN_IN','SIGN_UP','LOGIN','VERIFY_PHONE','VERIFY_EMAIL','RESET_PASSWORD','MFA','STEP_UP','CLAIM_GUEST_ORDERS',
  'CHANGE_PAYOUT_ACCOUNT','GUEST_CHECKOUT'));

CREATE TABLE events.guest_orders (
  order_id           uuid PRIMARY KEY,
  org_id             uuid NOT NULL,
  phone_e164         text NOT NULL CHECK (phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  buyer_name         text NOT NULL CHECK (char_length(buyer_name) BETWEEN 1 AND 120),
  -- SHA-256 (hex) of the random key the buyer holds; cleared when the order is claimed.
  access_hash        text CHECK (access_hash ~ '^[0-9a-f]{64}$'),
  claimed_by_user_id uuid REFERENCES iam.users(id),
  claimed_at         timestamptz,
  created_at         timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (org_id, order_id) REFERENCES commerce.orders (org_id, id),
  CHECK ((claimed_at IS NULL) = (claimed_by_user_id IS NULL)),
  CHECK (claimed_at IS NULL OR access_hash IS NULL)
);
COMMENT ON TABLE events.guest_orders IS
  'An order of tickets bought without an account, kept against the phone that proved it (plan 6.4).';

CREATE UNIQUE INDEX guest_orders_access_uniq ON events.guest_orders (access_hash) WHERE access_hash IS NOT NULL;
CREATE INDEX guest_orders_phone_idx ON events.guest_orders (phone_e164) WHERE claimed_at IS NULL;
CREATE INDEX guest_orders_claimed_idx ON events.guest_orders (claimed_by_user_id) WHERE claimed_by_user_id IS NOT NULL;

SELECT platform.apply_tenant_rls('events.guest_orders'::regclass);

GRANT SELECT, INSERT, UPDATE ON events.guest_orders TO beavent_app;
GRANT ALL ON events.guest_orders TO beavent_system;
