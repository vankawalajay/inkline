-- Some expense categories are real but genuinely lumpy month to month
-- (Gifting, Travel, and often Family remittance) — a single month's
-- overspend on one of these isn't a signal anything's wrong, it's just
-- when the expense happened to land. `is_irregular` lets the Budget tab
-- average these over a longer trailing window and soften the per-category
-- over/under display, while the pool-level totals (balance bar, ring,
-- expense-budget KPI) already net everything together regardless.
alter table categories add column if not exists is_irregular boolean not null default false;

update categories set is_irregular = true where name in ('Gifting', 'Travel & other', 'Family remittance');
