-- Set while somebody in the room reads the relay; also names the only reader still being served.
alter table rooms add column relay_at timestamptz, add column relay_reader text;
alter table room_peers add column relay_reader text;
create index rooms_relay_idx on rooms (relay_at) where relay_at is not null;

-- Game traffic of players who cannot connect directly. Rows live for seconds, so no WAL.
create unlogged table relay_frames (
  id bigint generated always as identity primary key,
  room_code text not null references rooms (code) on delete cascade,
  sender text not null,
  recipient text not null,
  body text not null check (octet_length(body) <= 65536),
  created_at timestamptz not null default now()
);
create index relay_frames_inbox_idx on relay_frames (room_code, recipient, id);
