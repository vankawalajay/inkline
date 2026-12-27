-- cron_runs.job's check constraint only ever listed the original 5 jobs —
-- daily_splitwise (added when the Splitwise connection got its own "last
-- synced" tracking, see the ConnectionsStatus feature) was silently
-- rejected by this constraint on every single sync, since recordCronRun()
-- doesn't check/surface that failure. The sync itself always succeeded;
-- only this last bookkeeping step was failing, so the connection's status
-- dot could never turn green no matter how recently it actually synced.
alter table cron_runs drop constraint cron_runs_job_check;
alter table cron_runs add constraint cron_runs_job_check check (job in (
  'daily_accounts', 'daily_prices', 'daily_splitwise', 'weekly_fx', 'weekly_insights', 'weekly_investment_insights'
));
