-- Generic Excel (.xlsx) statement import — same manual-import family as csv/pdf.
alter table transactions drop constraint if exists transactions_source_check;
alter table transactions add constraint transactions_source_check
  check (source in ('simplefin', 'csv', 'splitwise', 'manual', 'pdf', 'xlsx'));
