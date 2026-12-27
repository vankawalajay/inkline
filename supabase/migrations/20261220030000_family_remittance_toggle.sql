-- "Track family remittances" is a per-user switch in Settings now, off for new
-- accounts. Everyone who already has the tile keeps it.
update auth.users
set raw_user_meta_data = coalesce(raw_user_meta_data, '{}'::jsonb) || '{"track_family_remittances": true}'::jsonb
where not coalesce(raw_user_meta_data, '{}'::jsonb) ? 'track_family_remittances';
