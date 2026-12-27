-- Twelve category colours instead of six (globals.css --cat-1 … --cat-12).
--
-- 1. Widens categories.color_slot's check from 1–6 to 1–12.
-- 2. Backs up every category's current colour to
--    category_color_backup_20261216 (id, owner_id, color_slot).
-- 3. Spreads duplicates: per owner, the first category holding a colour
--    keeps it (built-in categories first, then by name); every later one on
--    the same colour moves to the lowest colour nobody uses yet. Once all
--    twelve are taken, the rest keep the colour they had.
--
-- Rollback (restores every colour, then puts the 1–6 check back):
--   update categories c set color_slot = b.color_slot
--     from category_color_backup_20261216 b where b.id = c.id;
--   update categories set color_slot = 1 where color_slot > 6; -- categories created after this migration
--   alter table categories drop constraint if exists categories_color_slot_check;
--   alter table categories add constraint categories_color_slot_check check (color_slot between 1 and 6);
--   drop table if exists category_color_backup_20261216;

-- The original check was declared inline, so its name was generated
-- (normally categories_color_slot_check): drop whichever check mentions
-- color_slot rather than trusting the name.
do $$
declare
  k record;
begin
  for k in
    select conname
    from pg_constraint
    where conrelid = 'public.categories'::regclass
      and contype = 'c'
      and pg_get_constraintdef(oid) like '%color_slot%'
  loop
    execute format('alter table public.categories drop constraint %I', k.conname);
  end loop;
end $$;
alter table categories add constraint categories_color_slot_check check (color_slot between 1 and 12);

create table if not exists category_color_backup_20261216 as
  select id, owner_id, color_slot, now() as backed_up_at from categories;
-- Lives in public, so keep it out of the API: RLS on, no policies.
alter table category_color_backup_20261216 enable row level security;

do $$
declare
  o record;
  c record;
  used int[];
  free_slot int;
begin
  for o in select distinct owner_id from categories loop
    used := array[]::int[];
    for c in
      select id, color_slot
      from categories
      where owner_id = o.owner_id
      order by coalesce(is_system, false) desc, name
    loop
      if not (c.color_slot = any(used)) then
        used := used || c.color_slot;
      else
        select s into free_slot
        from generate_series(1, 12) s
        where not (s = any(used))
        order by s
        limit 1;
        if free_slot is not null then
          update categories set color_slot = free_slot where id = c.id;
          used := used || free_slot;
        end if;
      end if;
    end loop;
  end loop;
end $$;
