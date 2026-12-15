-- CLEAN-UP: remove six legacy Season 1 serial claims for MonQue and keep the
-- lucky kyousuke 25/149 claim.
--
-- DO NOT RUN AUTOMATICALLY. Review the preview query, then run this whole file
-- by hand in Supabase -> SQL Editor. It is idempotent: running it again deletes
-- 0 extra rows.
--
-- These six numbers were backfilled from an old save by `registerExistingSerials`
-- during the migration. They were not won as lucky rolls. The kyousuke 25/149
-- claim was won through the new serial system and must stay.
--
-- Only these six rows are deleted (season 1, user MonQue, card key and serial):
--   nafany   player-72   133/149
--   susp     player-82    16/149
--   ropz     player-12    64/75
--   jottAAA  player-121   65/149
--   molodoy  player-2     44/75
--   mezii    player-14    97/99
-- Every other claim for every other manager, season and card is untouched.
-- In particular kyousuke 25/149 (player-23) stays.
--
-- Read-only preview BEFORE running:
--   select card_key, card_name, serial
--     from public.card_serial_claims
--    where season = 1
--      and user_id = '435f631b-d2ab-499a-a278-ba2d77a50b65'
--    order by card_key, serial;
--   Expected: 7 rows (the six listed above plus player-23 / 25/149).

begin;

delete from public.card_serial_claims c
using (
  values
    ('player-72', '133/149'),
    ('player-82', '16/149'),
    ('player-12', '64/75'),
    ('player-121', '65/149'),
    ('player-2', '44/75'),
    ('player-14', '97/99')
) as removed(card_key, serial)
where c.season = 1
  and c.user_id = '435f631b-d2ab-499a-a278-ba2d77a50b65'::uuid
  and c.card_key = removed.card_key
  and c.serial = removed.serial;

commit;

-- Verification AFTER running (read-only):
--   * MonQue has exactly 1 claim left:
--       select count(*) as remaining
--         from public.card_serial_claims
--        where season = 1
--          and user_id = '435f631b-d2ab-499a-a278-ba2d77a50b65';
--     Expected: 1.
--   * The one remaining row is kyousuke 25/149:
--       select card_key, card_name, serial
--         from public.card_serial_claims
--        where season = 1
--          and user_id = '435f631b-d2ab-499a-a278-ba2d77a50b65';
--     Expected: player-23, kyousuke, 25/149.
--   * None of the six deleted numbers remain for MonQue:
--       select card_key, serial
--         from public.card_serial_claims
--        where season = 1
--          and user_id = '435f631b-d2ab-499a-a278-ba2d77a50b65'
--          and (card_key, serial) in (
--            ('player-72', '133/149'), ('player-82', '16/149'),
--            ('player-12', '64/75'), ('player-121', '65/149'),
--            ('player-2', '44/75'), ('player-14', '97/99')
--          );
--     Expected: 0 rows.
