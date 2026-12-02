-- =============================================================================
-- 8.4: in-app inbox
--      Every notification a person receives is also kept as an inbox item they can read in the app. The table already
--      has show_in_app and read_at; this adds "dismissed" (the person removed the item from the list) and the
--      indexes the list and the unread count use. A notification reaches a person either directly
--      (recipient_user_id) or through their client record (recipient_customer_id -> crm.customers.user_id).
-- =============================================================================

ALTER TABLE comms.notifications ADD COLUMN dismissed_at timestamptz;

-- Items the person can see, newest first (the list pages on send_after, id).
DROP INDEX comms.notifications_inbox_idx;
CREATE INDEX notifications_inbox_user_idx ON comms.notifications (recipient_user_id, send_after DESC, id DESC)
  WHERE show_in_app AND dismissed_at IS NULL;
CREATE INDEX notifications_inbox_customer_idx ON comms.notifications (recipient_customer_id, send_after DESC, id DESC)
  WHERE show_in_app AND dismissed_at IS NULL AND recipient_customer_id IS NOT NULL;

-- Marketing is by text message only, to people who agreed; it is not inbox material.
UPDATE comms.notifications SET show_in_app = false WHERE category = 'MARKETING' OR template_code LIKE 'MARKETING\_%';

-- Messages that never applied (a reminder for a visit that moved, a request already answered) were suppressed with a
-- reason; the inbox shows what a person was actually told, so hide those too.
UPDATE comms.notifications n SET show_in_app = false
 WHERE show_in_app
   AND EXISTS (SELECT 1 FROM comms.deliveries d WHERE d.notification_id = n.id AND d.status = 'SUPPRESSED'
                  AND d.error NOT IN ('turned off by the person', 'no phone or email'))
   AND NOT EXISTS (SELECT 1 FROM comms.deliveries d WHERE d.notification_id = n.id AND d.status <> 'SUPPRESSED');

COMMENT ON COLUMN comms.notifications.dismissed_at IS
  'The person removed this item from their inbox (the notification itself and its deliveries stay as the record).';
