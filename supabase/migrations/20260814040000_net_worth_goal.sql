-- Long-term net-worth target goal (an amount by a date), kept quiet by
-- design: only the target amount + date are stored, never a locked-in
-- forecast. The required pace is recomputed live against *current* net
-- worth every time the page loads (see goals/page.tsx) rather than
-- projected once from a starting point — so market moves, raises, or a
-- rough month never leave a stale plan behind, they just show up in next
-- load's "current net worth" and the pace adjusts itself.

alter table goals drop constraint if exists goals_kind_check;
alter table goals add constraint goals_kind_check
  check (kind in ('savings_rate', 'monthly_investing', 'custom', 'emergency_buffer', 'net_worth_target'));

alter table goals add column if not exists target_date date;
