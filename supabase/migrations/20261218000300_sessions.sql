create schema brain_private;
revoke all on schema brain_private from public,anon,authenticated,brain_app;
create table brain_private.sessions(
 token_hash text primary key, owner uuid not null references auth.users on delete cascade,
 email text not null, access_token text, refresh_token text, refresh_after timestamptz,
 valid_until timestamptz not null default now()+interval '14 days'
);
create index expiry on brain_private.sessions(valid_until);
alter table brain_private.sessions enable row level security;
