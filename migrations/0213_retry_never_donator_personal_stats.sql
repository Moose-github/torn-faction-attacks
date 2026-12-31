-- Members who have never been donators were rejected for having no donator days,
-- so their days used up every retry. Give those days a fresh set of attempts.
UPDATE member_personal_stats_recent
SET expired_attempts = 0
WHERE status = 'retry_expired'
  AND personal_captured_at IS NULL
  AND error LIKE 'MISSING_DONATOR_DAYS%';

-- The first day of a donator lapse can now be dated, so allow one more attempt.
UPDATE member_personal_stats_recent
SET expired_attempts = 4
WHERE status = 'retry_expired'
  AND personal_captured_at IS NULL
  AND expired_attempts >= 5
  AND error LIKE 'PERSONALSTATS_BUCKET_MISMATCH%';
