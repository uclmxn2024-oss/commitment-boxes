-- Commitment Boxes: tables, row-level security and helper functions.
-- Every row belongs to one signed-in user. Nobody else can read or write it.

create table if not exists public.items   (id text primary key, user_id uuid not null default auth.uid() references auth.users on delete cascade, data jsonb not null default '{}'::jsonb, updated_at timestamptz not null default now());
create table if not exists public.events  (id text primary key, user_id uuid not null default auth.uid() references auth.users on delete cascade, data jsonb not null default '{}'::jsonb, updated_at timestamptz not null default now());
create table if not exists public.imports (id text primary key, user_id uuid not null default auth.uid() references auth.users on delete cascade, data jsonb not null default '{}'::jsonb, updated_at timestamptz not null default now());
create table if not exists public.grades  (id text primary key, user_id uuid not null default auth.uid() references auth.users on delete cascade, data jsonb not null default '{}'::jsonb, updated_at timestamptz not null default now());
create index if not exists items_user on public.items (user_id);
create index if not exists events_user on public.events (user_id);
create index if not exists imports_user on public.imports (user_id);
create index if not exists grades_user on public.grades (user_id);

create or replace function public.touch() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end $$;

do $$
declare t text;
begin
  foreach t in array array['items', 'events', 'imports', 'grades'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists own on public.%I', t);
    execute format('create policy own on public.%I for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
    execute format('drop trigger if exists touch on public.%I', t);
    execute format('create trigger touch before update on public.%I for each row execute function public.touch()', t);
  end loop;
end $$;

-- One row of preferences per user (notification times, layout, and so on).
create table if not exists public.prefs (user_id uuid primary key default auth.uid() references auth.users on delete cascade, data jsonb not null default '{}'::jsonb);
alter table public.prefs enable row level security;
drop policy if exists own on public.prefs;
create policy own on public.prefs for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- One row per device that has switched notifications on.
create table if not exists public.push_subscriptions (endpoint text primary key, user_id uuid not null default auth.uid() references auth.users on delete cascade, sub jsonb not null, ua text, created_at timestamptz not null default now());
alter table public.push_subscriptions enable row level security;
drop policy if exists own on public.push_subscriptions;
create policy own on public.push_subscriptions for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Secrets. Row-level security is on and there are NO policies, so the app can never read this
-- table directly. Only the server functions (service role) and the two functions below can.
create table if not exists public.private_settings (
  user_id uuid primary key references auth.users on delete cascade,
  moodle_url text,
  feed_token text not null default replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''),
  moodle_last_sync timestamptz,
  moodle_last_result jsonb,
  moodle_seen jsonb not null default '[]'::jsonb
);
alter table public.private_settings enable row level security;

create table if not exists public.sent_log (user_id uuid not null, key text not null, at timestamptz not null default now(), primary key (user_id, key));
alter table public.sent_log enable row level security;

-- Save the Moodle calendar link. The app can write it but never read it back.
create or replace function public.save_moodle_url(u text) returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  insert into public.private_settings (user_id, moodle_url) values (auth.uid(), nullif(trim(u), ''))
  on conflict (user_id) do update set moodle_url = nullif(trim(u), '');
end $$;

-- What the app may know: whether a link is saved, the calendar-feed token, and the last sync result.
create or replace function public.private_status() returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.private_settings;
begin
  if auth.uid() is null then raise exception 'not signed in'; end if;
  insert into public.private_settings (user_id) values (auth.uid()) on conflict (user_id) do nothing;
  select * into r from public.private_settings where user_id = auth.uid();
  return jsonb_build_object('has_moodle', r.moodle_url is not null, 'feed_token', r.feed_token, 'last_sync', r.moodle_last_sync, 'last_result', r.moodle_last_result);
end $$;

revoke all on function public.save_moodle_url(text) from public, anon;
revoke all on function public.private_status() from public, anon;
grant execute on function public.save_moodle_url(text) to authenticated;
grant execute on function public.private_status() to authenticated;

-- Supabase grants broad table permissions by default. Take away what the app should never use, so the
-- row-level rules above are not the only thing standing between a visitor and your data.
revoke all on public.private_settings, public.sent_log from anon, authenticated;
revoke all on public.items, public.events, public.imports, public.grades, public.prefs, public.push_subscriptions from anon;

-- Live updates between your phone and your computer.
do $$
declare t text;
begin
  foreach t in array array['items', 'events', 'imports', 'grades'] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;
