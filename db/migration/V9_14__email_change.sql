-- 9.2: a person can add or change the email address that signs them in (docs/security/access-token-revocation.md,
-- section 9). Same pattern as the phone change (V9_11): the one-time code to the NEW address is a challenge of its own
-- purpose (a code asked for sign-in or for a phone change can never confirm an email change), and the change is
-- recorded in iam.identifier_changes (kind 'EMAIL', already allowed there) which also starts the sensitive-action hold.

ALTER TABLE iam.auth_challenges DROP CONSTRAINT auth_challenges_purpose_check;
ALTER TABLE iam.auth_challenges ADD CONSTRAINT auth_challenges_purpose_check CHECK (purpose IN (
  'SIGN_IN','SIGN_UP','LOGIN','VERIFY_PHONE','VERIFY_EMAIL','RESET_PASSWORD','MFA','STEP_UP','CLAIM_GUEST_ORDERS',
  'CHANGE_PAYOUT_ACCOUNT','GUEST_CHECKOUT','CHANGE_PHONE','CHANGE_EMAIL'));

-- "Is this address already on another account?" compares the address without a +tag (a+x@d and a@d are one inbox for
-- nearly every provider), so a plus-tag can never be used to put an address on two accounts. New addresses with a '+'
-- are refused by the API (EmailAddresses); older accounts may still carry one, and this index serves the check.
CREATE INDEX users_email_canonical_idx
  ON iam.users ((regexp_replace(lower(email::text), '\+[^@]*@', '@')))
  WHERE email IS NOT NULL;
