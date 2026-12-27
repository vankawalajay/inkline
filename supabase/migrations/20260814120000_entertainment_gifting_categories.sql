-- Two new categories: Entertainment (movies, shows, events — pattern-
-- detected below) and Gifting (no reliable merchant signal for "this
-- purchase was a gift," so this one is manual-only, same as e.g. "Other").
insert into categories (owner_id, name, color_slot, is_commitment)
select u.id, v.name, v.color_slot, false
from auth.users u
cross join (
  values
    ('Entertainment', 5),
    ('Gifting', 2)
) as v(name, color_slot)
on conflict (owner_id, name) do nothing;
