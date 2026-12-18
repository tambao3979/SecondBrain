-- Enable LOGIN and set a unique password out of band, never in a migration.
create role brain_server nologin noinherit nobypassrls;
grant brain_server to postgres;
grant brain_app to brain_server;
-- The connection role owns no tables. Normal data requires SET LOCAL ROLE
-- brain_app and the verified subject, scoped to the current transaction.
grant usage on schema brain_private to brain_server;
revoke all on brain_private.sessions from public, anon, authenticated, brain_app;
grant select, insert, update, delete on brain_private.sessions to brain_server;
create policy session_store on brain_private.sessions for all to brain_server
  using (true) with check (true);
