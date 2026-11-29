-- This is a personal app: the first account to sign up is the only account there will ever be.
-- (Delete that user in the Supabase dashboard if you ever need to start over.)
create or replace function public.only_one_user() returns trigger language plpgsql security definer set search_path = public, auth as $$
begin
  if exists (select 1 from auth.users) then raise exception 'This app is private: sign-ups are closed.'; end if;
  return new;
end $$;

drop trigger if exists only_one_user on auth.users;
create trigger only_one_user before insert on auth.users for each row execute function public.only_one_user();
