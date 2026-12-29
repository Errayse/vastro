-- Lighthouse battles: how many play on each side, such as '5x5'; null for a co-op crew.
alter table rooms add column arena text check (arena ~ '^[1-5]x[1-5]$');
-- A battle seats up to ten; the server still holds a crew to four.
alter table rooms drop constraint rooms_players_check, add constraint rooms_players_check check (players between 1 and 10);
alter table room_peers drop constraint room_peers_slot_check, add constraint room_peers_slot_check check (slot between 1 and 9);
