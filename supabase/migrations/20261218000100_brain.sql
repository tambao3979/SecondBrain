create schema if not exists extensions;
create extension if not exists btree_gist with schema extensions;
set search_path=public,extensions;
-- A server-only role. Neither anon nor authenticated can bypass the application API.
create role brain_app nologin noinherit nobypassrls;
grant brain_app to postgres;
grant usage on schema public,auth,extensions to brain_app;
grant execute on function auth.uid() to brain_app;

create table profiles (
 user_id uuid primary key default auth.uid() references auth.users on delete cascade,
 timezone text not null default 'Asia/Ho_Chi_Minh' check(timezone='Asia/Ho_Chi_Minh'),
 work_hours jsonb not null default '[[["08:30","12:00"],["13:30","17:30"]],[["08:30","12:00"],["13:30","17:30"]],[["08:30","12:00"],["13:30","17:30"]],[["08:30","12:00"],["13:30","17:30"]],[["08:30","12:00"],["13:30","17:30"]],[],[]]' check (jsonb_typeof(work_hours)='array' and jsonb_array_length(work_hours)=7),
 reminder_min int not null default 10 check(reminder_min between 0 and 1440), ai_enabled boolean not null default false
);
create table notes (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users on delete cascade, unique(user_id,id),
 title text not null check(length(title) between 1 and 250), body_md text not null default '', source_url text not null default '',
 tags text[] not null default '{}', state text not null default 'inbox' check(state in ('inbox','library')), pinned boolean not null default false, search_text text not null default '', deleted_at timestamptz
);
create table note_links (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid(),
 from_note_id uuid not null,to_note_id uuid not null,unique(user_id,from_note_id,to_note_id), check(from_note_id<>to_note_id),
 foreign key(user_id,from_note_id) references notes(user_id,id) on delete cascade,
 foreign key(user_id,to_note_id) references notes(user_id,id) on delete cascade
);
create index links_reverse on note_links(user_id,to_note_id);
create table tasks (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users on delete cascade,unique(user_id,id),
 title text not null check(length(title) between 1 and 250), note_id uuid, duration_min int not null default 30 check(duration_min between 15 and 480 and duration_min%15=0),
 priority int not null default 2 check(priority between 1 and 3),due_at timestamptz,status text not null default 'open' check(status in ('open','done','cancelled')),completed_at timestamptz,
 foreign key(user_id,note_id) references notes(user_id,id) on delete set null (note_id)
);
create index tasks_due on tasks(user_id,status,due_at);
create table calendar_entries (
 id uuid primary key default gen_random_uuid(), user_id uuid not null default auth.uid() references auth.users on delete cascade,
 kind text not null check(kind in ('event','block')),title text not null check(length(title) between 1 and 250),
 starts_at timestamptz not null, ends_at timestamptz not null, task_id uuid,note_id uuid,locked boolean not null default false,cancelled_at timestamptz,dismissed_at timestamptz,
 check(ends_at>starts_at), check((kind='block')=(task_id is not null)),
 foreign key(user_id,note_id) references notes(user_id,id) on delete set null (note_id),
 foreign key(user_id,task_id) references tasks(user_id,id) on delete cascade,
 exclude using gist (user_id with =,tstzrange(starts_at,ends_at,'[)') with &&) where (cancelled_at is null)
);
create unique index single_task_block on calendar_entries(user_id,task_id) where task_id is not null and cancelled_at is null;
create index calendar_by_start on calendar_entries(user_id,starts_at);
create function check_block() returns trigger language plpgsql set search_path = '' as $$
begin
 if new.kind='block' and new.cancelled_at is null and not exists (
   select 1 from public.tasks where user_id=new.user_id and id=new.task_id and status='open'
    and (due_at is null or new.ends_at<=due_at) and new.ends_at-new.starts_at=make_interval(mins=>duration_min)
 ) then raise check_violation using message='invalid task interval'; end if;
 return new;
end $$;
create trigger valid_block before insert or update of starts_at,ends_at,task_id on calendar_entries for each row execute function check_block();
create table attachments(
 id uuid primary key default gen_random_uuid(),user_id uuid not null default auth.uid(),unique(user_id,id),note_id uuid not null,
 object_path text not null unique, check(object_path=user_id::text||'/'||id::text), mime text not null check(mime in ('image/jpeg','image/png','image/webp')),
 byte_size int not null check(byte_size>0),sha256 text not null,unique(user_id,sha256),state text not null check(state in ('pending','ready','deleting')),
 foreign key(user_id,note_id) references notes(user_id,id) on delete cascade
);
create table analysis_runs(
 id uuid primary key default gen_random_uuid(),user_id uuid not null default auth.uid(),attachment_id uuid not null,request_id uuid not null,unique(user_id,request_id),
 status text not null check(status in ('running','failed','draft','applied','dismissed')),result_json jsonb,model text not null,prompt_version text not null,error_code text,applied_at timestamptz,result_ids jsonb,
 foreign key(user_id,attachment_id) references attachments(user_id,id) on delete cascade
);
create unique index one_analysis on analysis_runs(user_id,attachment_id) where status='running';
create table operations(
 id uuid primary key default gen_random_uuid(),user_id uuid not null default auth.uid() references auth.users on delete cascade,
 request_id uuid not null,unique(user_id,request_id),action text not null,input_hash text not null,result_ids jsonb not null
);
create function version_row() returns trigger language plpgsql set search_path='' as $$
begin
 new.version:=old.version+1;new.updated_at:=clock_timestamp();return new;
end $$;

do $$ declare t text;begin
 foreach t in array array['profiles','notes','note_links','tasks','calendar_entries','attachments','analysis_runs','operations'] loop
 execute format('alter table public.%I add version integer not null default 1,add created_at timestamptz not null default now(), add updated_at timestamptz not null default now()',t);
 execute format('create trigger bump_version before update on public.%I for each row execute function public.version_row()',t);
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on table public.%I from public,anon,authenticated',t);
 execute format('grant select,insert,update,delete on public.%I to brain_app',t);
 execute format('create policy own on public.%I for all to brain_app using (user_id=(select auth.uid())) with check (user_id=(select auth.uid()))',t);
 end loop;
end $$;
create index runs_by_date on analysis_runs(user_id,created_at);
create index notes_recent on notes(user_id,updated_at desc);
revoke execute on function version_row(),check_block() from public,anon,authenticated;
