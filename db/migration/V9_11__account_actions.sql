-- 9.2: account actions for support and for the person (docs/security/access-token-revocation.md item 4).
--
-- 1. A person can change their own phone number: the one-time code to the NEW number is a challenge of its own purpose
--    (a code asked for something else can never confirm a change), and the change is recorded with both numbers so
--    support can help someone whose number was changed by a thief, and so sensitive actions can be held for a day
--    after a change (iam.identifier_changes, read by Sessions.stepUp).
-- 2. Sessions ended by a phone change say so.
-- 3. The identity role writes the security notices (a notice is queued in the transaction of the change it reports,
--    like the audit entry). It already had INSERT on comms.notifications (V1_90) but not USAGE on the schema.

GRANT USAGE ON SCHEMA comms TO beavent_identity;

ALTER TABLE iam.auth_challenges DROP CONSTRAINT auth_challenges_purpose_check;
ALTER TABLE iam.auth_challenges ADD CONSTRAINT auth_challenges_purpose_check CHECK (purpose IN (
  'SIGN_IN','SIGN_UP','LOGIN','VERIFY_PHONE','VERIFY_EMAIL','RESET_PASSWORD','MFA','STEP_UP','CLAIM_GUEST_ORDERS',
  'CHANGE_PAYOUT_ACCOUNT','GUEST_CHECKOUT','CHANGE_PHONE'));

ALTER TABLE iam.sessions DROP CONSTRAINT sessions_revoke_reason_check;
ALTER TABLE iam.sessions ADD CONSTRAINT sessions_revoke_reason_check CHECK (revoke_reason IN (
  'LOGOUT','ROTATED','REUSE_DETECTED','ADMIN','PASSWORD_CHANGED','ACCOUNT_CLOSED','EXPIRED','IDENTIFIER_CHANGED'));

CREATE TABLE iam.identifier_changes (
  id                uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  user_id           uuid NOT NULL REFERENCES iam.users(id) ON DELETE CASCADE,
  kind              text NOT NULL CHECK (kind IN ('PHONE','EMAIL')),
  -- The full values stay here (identity and system roles only): support needs the old number to help the person who
  -- lost the account to a number swap. Everything the console shows is masked.
  old_value         text,
  new_value         text NOT NULL,
  changed_at        timestamptz NOT NULL DEFAULT now(),
  -- The session the person made the change from (kept signed in); the address it came from.
  session_family_id uuid,
  ip_address        inet
);
CREATE INDEX identifier_changes_user_idx ON iam.identifier_changes (user_id, changed_at DESC);
COMMENT ON TABLE iam.identifier_changes IS
  'A person changed the phone number (or email) that signs them in: old and new value, when, from which session. '
  'Sensitive actions are held for a day after a change (beavent.auth.phone-change-hold).';
GRANT SELECT, INSERT ON iam.identifier_changes TO beavent_identity;
GRANT ALL ON iam.identifier_changes TO beavent_system;
