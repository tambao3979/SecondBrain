-- Pending actions only. No bot credentials or message bodies in operation history.
create table public.telegram_drafts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  bot_id bigint not null, chat_id bigint not null,
  note_id uuid, note_version int,
  payload jsonb not null check(jsonb_typeof(payload) = 'object'),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  check ((note_id is null) = (note_version is null)),
  foreign key (user_id,note_id) references public.notes(user_id,id) on delete cascade
);
create index telegram_expiry on public.telegram_drafts(user_id,expires_at);
alter table public.telegram_drafts enable row level security;
revoke all on public.telegram_drafts from public,anon,authenticated;
grant select,insert,delete on public.telegram_drafts to brain_app;
create policy own on public.telegram_drafts for all to brain_app
  using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()));
