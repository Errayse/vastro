create table rooms (
  code text primary key check (code ~ '^[A-Z2-9]{5}$'),
  host_token_hash text not null,
  name text not null check (char_length(name) between 1 and 24),
  is_public boolean not null,
  players smallint not null check (players between 1 and 4),
  stage integer not null check (stage between 0 and 9999),
  in_run boolean not null,
  heartbeat_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index rooms_heartbeat_idx on rooms (heartbeat_at);

-- The slot bounds and uniqueness make the player cap hold under concurrent joins.
create table room_peers (
  room_code text not null references rooms (code) on delete cascade,
  peer_id text not null,
  token_hash text not null,
  slot smallint not null check (slot between 1 and 3),
  joined_at timestamptz not null default now(),
  primary key (room_code, peer_id),
  unique (room_code, slot)
);

create table room_signals (
  id bigint generated always as identity primary key,
  room_code text not null references rooms (code) on delete cascade,
  sender text not null,
  recipient text not null,
  body text not null check (octet_length(body) <= 16384),
  created_at timestamptz not null default now()
);
create index room_signals_inbox_idx on room_signals (room_code, recipient, id);

create table rate_salts (
  day date primary key,
  salt text not null
);

create table rate_hits (
  bucket text not null,
  window_start timestamptz not null,
  hits integer not null,
  primary key (bucket, window_start)
);
create index rate_hits_window_idx on rate_hits (window_start);
