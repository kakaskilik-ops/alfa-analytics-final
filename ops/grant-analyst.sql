-- Execute only on ALFA ANALYTICS after selecting an existing, verified Supabase Auth user.
-- Replace the placeholder UUID; never give the analyst the owner's access key.
do $$
declare analyst_id uuid := '00000000-0000-0000-0000-000000000000';
begin
  if (select decrypted_secret from vault.decrypted_secrets where name='alfa_analytics_project_url') is distinct from 'https://vlfzjvwgrvyllvshwmzr.supabase.co' then
    raise exception 'Wrong project';
  end if;
  if not exists(select 1 from auth.users where id=analyst_id and email_confirmed_at is not null) then
    raise exception 'Select an existing verified Auth account';
  end if;
  if exists(select 1 from analytics_internal.smm_owner_access where user_id=analyst_id) then
    raise exception 'Owner cannot be provisioned as analyst';
  end if;
  insert into analytics_internal.site_members(user_id,role) values(analyst_id,'analyst')
    on conflict(user_id) do nothing;
end $$;
