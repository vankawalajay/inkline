-- A loan given is cash converted to a receivable, not spending — same
-- economic treatment as Transfers/Reimbursement (excluded from cash flow).
insert into categories (owner_id, name, color_slot, is_commitment, excludes_from_cashflow)
select id, 'Loan', 4, false, true
from auth.users
on conflict (owner_id, name) do nothing;
