-- 8.4: push notifications done properly.
--
-- 1. A phone registers its Expo push token for one of the two apps, so a customer's message goes to the consumer
--    app and a business notice to the business app (each app is its own Expo project, so tokens never mix).
--    Devices registered before this column existed belong to the consumer app.
-- 2. Expo accepts a push and only later says whether it could be delivered: the "ticket" it returns at once holds an id,
--    and the "receipt" for that id (available about 15 minutes later, kept for 24 hours) carries the errors that
--    matter most (DeviceNotRegistered, InvalidCredentials, MessageTooBig, MessageRateExceeded). One row per accepted
--    push to one token; a sweep fetches the receipts and forgets tokens that are gone.

ALTER TABLE iam.devices
  ADD COLUMN app text NOT NULL DEFAULT 'CONSUMER' CHECK (app IN ('CONSUMER','BUSINESS'));
CREATE INDEX devices_user_app_idx ON iam.devices (user_id, app) WHERE push_token IS NOT NULL AND disabled_at IS NULL;

CREATE TABLE comms.push_receipts (
  id          uuid PRIMARY KEY DEFAULT platform.uuid_v7(),
  ticket_id   text NOT NULL UNIQUE,                 -- Expo's id for the accepted push
  push_token  text NOT NULL,
  delivery_id uuid REFERENCES comms.deliveries(id) ON DELETE SET NULL,
  status      text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','OK','ERROR','EXPIRED')),
  error       text,                                 -- Expo's error code when the receipt says it failed
  check_after timestamptz NOT NULL,                 -- not before this (Expo asks for about 15 minutes)
  checked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX push_receipts_due_idx ON comms.push_receipts (check_after) WHERE status = 'PENDING';

GRANT ALL ON comms.push_receipts TO beavent_system;
