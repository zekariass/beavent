-- 6.7: the business may refund a whole series pass. It gives back only the dates still to come (not started, not
-- attended); each of those dates is settled with the reason BUSINESS_REFUND so a later cancellation, a repeat or the
-- sweep never gives its share back twice.
ALTER TABLE events.pass_dates DROP CONSTRAINT pass_dates_settled_reason_check;
ALTER TABLE events.pass_dates
  ADD CONSTRAINT pass_dates_settled_reason_check
  CHECK (settled_reason IN ('EVENT_CANCELLED','EVENT_POSTPONED','BUSINESS_REFUND'));
