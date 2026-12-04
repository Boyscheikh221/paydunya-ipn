-- ============================================================================
-- licenceoff.com : portail privé de test IPTV (/tv-test)
-- À exécuter UNE fois dans Supabase > SQL Editor > New query > coller > Run.
-- Le script peut être relancé sans danger (il ne supprime aucune donnée).
--
-- Ce qu'il crée :
--   1) tv_admins       : la liste des comptes autorisés à gérer les appareils (nous seulement).
--   2) tv_devices      : les appareils TV (identifiant, clé, playlist, EPG, statut, expiration).
--   3) RLS             : lecture/écriture réservées aux comptes connectés ET présents dans tv_admins.
--                        Aucun accès direct pour « anon » : personne ne peut lister les appareils.
--   4) get_device_config(p_device_id, p_device_key) : appelable par « anon » (l'application TV),
--                        renvoie uniquement l'appareil dont l'identifiant ET la clé correspondent exactement.
-- ============================================================================

-- 1) Comptes autorisés --------------------------------------------------------
create table if not exists public.tv_admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.tv_admins enable row level security;
revoke all on public.tv_admins from anon, authenticated;
grant select on public.tv_admins to authenticated;
grant all on public.tv_admins to service_role;

drop policy if exists "tv_admins : voir sa propre ligne" on public.tv_admins;
create policy "tv_admins : voir sa propre ligne" on public.tv_admins
  for select to authenticated
  using (user_id = auth.uid());

-- Petite fonction utilisée par les règles : « le compte connecté fait-il partie de nos administrateurs TV ? »
create or replace function public.tv_is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.tv_admins where user_id = auth.uid());
$$;
revoke all on function public.tv_is_admin() from public, anon;
grant execute on function public.tv_is_admin() to authenticated;

-- 2) Appareils TV ---------------------------------------------------------------
create table if not exists public.tv_devices (
  id            uuid primary key default gen_random_uuid(),
  device_id     text not null unique,
  device_key    text not null,
  playlist_name text,
  playlist_url  text,
  epg_url       text,
  status        text not null default 'trial' check (status in ('trial', 'active', 'expired')),
  expires_at    timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint tv_devices_device_id_len  check (char_length(device_id) between 4 and 64),
  constraint tv_devices_device_key_len check (char_length(device_key) between 8 and 128)
);

create or replace function public.tv_devices_touch()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
drop trigger if exists tv_devices_touch on public.tv_devices;
create trigger tv_devices_touch before update on public.tv_devices
  for each row execute function public.tv_devices_touch();

-- 3) Sécurité (RLS) ------------------------------------------------------------
alter table public.tv_devices enable row level security;
revoke all on public.tv_devices from anon, authenticated;
grant select, insert, update, delete on public.tv_devices to authenticated;
grant all on public.tv_devices to service_role;

drop policy if exists "tv_devices : lecture admins"      on public.tv_devices;
drop policy if exists "tv_devices : ajout admins"        on public.tv_devices;
drop policy if exists "tv_devices : modification admins" on public.tv_devices;
drop policy if exists "tv_devices : suppression admins"  on public.tv_devices;

create policy "tv_devices : lecture admins" on public.tv_devices
  for select to authenticated using (public.tv_is_admin());
create policy "tv_devices : ajout admins" on public.tv_devices
  for insert to authenticated with check (public.tv_is_admin());
create policy "tv_devices : modification admins" on public.tv_devices
  for update to authenticated using (public.tv_is_admin()) with check (public.tv_is_admin());
create policy "tv_devices : suppression admins" on public.tv_devices
  for delete to authenticated using (public.tv_is_admin());

-- 4) Fonction pour l'application TV ------------------------------------------
-- Renvoie 0 ou 1 ligne. La clé n'est jamais renvoyée. Si la date d'expiration est passée,
-- le statut renvoyé est « expired » même si la ligne dit encore « trial » ou « active ».
create or replace function public.get_device_config(p_device_id text, p_device_key text)
returns table (
  device_id     text,
  playlist_name text,
  playlist_url  text,
  epg_url       text,
  status        text,
  expires_at    timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select d.device_id,
         d.playlist_name,
         d.playlist_url,
         d.epg_url,
         case when d.expires_at is not null and d.expires_at < now() then 'expired' else d.status end,
         d.expires_at
    from public.tv_devices d
   where p_device_id is not null
     and p_device_key is not null
     and d.device_id  = upper(trim(p_device_id))
     and d.device_key = p_device_key
   limit 1;
$$;
revoke all on function public.get_device_config(text, text) from public;
grant execute on function public.get_device_config(text, text) to anon, authenticated;

-- Fin. Étape suivante (à faire APRÈS avoir créé votre compte dans Authentication > Users) :
--   insert into public.tv_admins (user_id)
--   select id from auth.users where email = 'VOTRE-EMAIL-ICI'
--   on conflict do nothing;
