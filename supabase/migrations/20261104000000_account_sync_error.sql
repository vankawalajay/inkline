-- SimpleFIN reports per-institution connection problems ("Connection to
-- Example Brokerage may need attention. Auth required") in a flat
-- errors array on every sync response — previously captured only in the
-- cron job's own HTTP response, which nothing ever reads (it's a scheduled
-- job, not a page someone's looking at), so a broken connection could sit
-- silently stale indefinitely. Persisting the message on the account
-- itself lets both Overview and Settings show it directly.
alter table accounts add column if not exists sync_error text;
