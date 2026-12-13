-- ============================================================================
-- licenceoff.com : page CLIENT de l'application TV (/appareil), façon IBO Player
-- À exécuter UNE fois dans Supabase > SQL Editor > New query > coller > Run,
-- APRÈS supabase_tv_setup.sql (déjà en place). Peut être relancé sans danger.
--
-- Ce qu'il ajoute :
--   1) tv_settings   : nos réglages (prix de la licence, mode de paiement, essai gratuit, WhatsApp).
--   2) tv_playlists  : jusqu'à 5 playlists NOMMÉES par appareil.
--   3) tv_client_attempts : journal des essais ratés (anti-devinette, 10 essais / 15 min).
--   4) tv_client_*() : les actions de la page client, appelables SEULEMENT par la fonction Edge
--      « tv-client » (service_role). Un visiteur ne voit et ne change que SON appareil
--      (identifiant + clé exacts), jamais la liste des appareils.
--   5) get_device_config() : l'application TV reçoit maintenant toutes les playlists.
-- L'activation de la licence reste manuelle (nous, depuis /tv-test) tant que le paiement
-- en ligne n'est pas branché : le réglage payment_mode est déjà prévu.
-- ============================================================================

-- 1) Réglages ------------------------------------------------------------------
create table if not exists public.tv_settings (
  key   text primary key,
  value text
);
alter table public.tv_settings enable row level security;
revoke all on public.tv_settings from anon, authenticated;
grant select, insert, update, delete on public.tv_settings to authenticated;
grant all on public.tv_settings to service_role;
drop policy if exists "tv_settings : admins" on public.tv_settings;
create policy "tv_settings : admins" on public.tv_settings
  for all to authenticated using (public.tv_is_admin()) with check (public.tv_is_admin());

insert into public.tv_settings (key, value) values
  ('price_fcfa',   null),          -- prix de la licence (vide = « tarif communiqué sur WhatsApp »)
  ('license_label','Licence à vie'),-- texte affiché à côté du prix
  ('payment_mode', 'whatsapp'),    -- 'whatsapp' (activation par nous) ; 'online' sera branché plus tard
  ('trial_days',   '7'),           -- essai gratuit offert à un nouvel appareil (0 = aucun)
  ('whatsapp',     '221777860777')
on conflict (key) do nothing;

create or replace function public.tv_setting(p_key text) returns text
language sql stable security definer set search_path = public as $$
  select value from tv_settings where key = p_key;
$$;
revoke all on function public.tv_setting(text) from public, anon, authenticated;
grant execute on function public.tv_setting(text) to service_role;

-- 2) Playlists (5 maximum par appareil) ---------------------------------------------
create table if not exists public.tv_playlists (
  id         uuid primary key default gen_random_uuid(),
  device_id  uuid not null references public.tv_devices(id) on delete cascade,
  name       text not null check (char_length(name) between 1 and 80),
  url        text not null check (url ~* '^https?://' and char_length(url) <= 1000),
  epg_url    text check (epg_url is null or (epg_url ~* '^https?://' and char_length(epg_url) <= 1000)),
  position   int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists tv_playlists_device_idx on public.tv_playlists (device_id, position);

create or replace function public.tv_playlists_limit() returns trigger
language plpgsql as $$
begin
  if (select count(*) from public.tv_playlists where device_id = new.device_id) >= 5 then
    raise exception 'max_playlists' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
drop trigger if exists tv_playlists_limit on public.tv_playlists;
create trigger tv_playlists_limit before insert on public.tv_playlists
  for each row execute function public.tv_playlists_limit();

alter table public.tv_playlists enable row level security;
revoke all on public.tv_playlists from anon, authenticated;
grant select, insert, update, delete on public.tv_playlists to authenticated;
grant all on public.tv_playlists to service_role;
drop policy if exists "tv_playlists : admins" on public.tv_playlists;
create policy "tv_playlists : admins" on public.tv_playlists
  for all to authenticated using (public.tv_is_admin()) with check (public.tv_is_admin());

-- Reprise des playlists déjà saisies dans /tv-test (une seule fois)
insert into public.tv_playlists (device_id, name, url, epg_url)
select d.id, coalesce(nullif(d.playlist_name, ''), 'Playlist 1'), d.playlist_url, d.epg_url
  from public.tv_devices d
 where d.playlist_url ~* '^https?://'
   and not exists (select 1 from public.tv_playlists p where p.device_id = d.id);

-- Appareils inscrits par le client : on garde l'origine
alter table public.tv_devices add column if not exists source text not null default 'admin';

-- 3) Anti-devinette --------------------------------------------------------------
create table if not exists public.tv_client_attempts (
  id         bigserial primary key,
  ip         text not null,
  device_id  text,
  created_at timestamptz not null default now()
);
create index if not exists tv_client_attempts_ip_idx on public.tv_client_attempts (ip, created_at);
create index if not exists tv_client_attempts_dev_idx on public.tv_client_attempts (device_id, created_at);
alter table public.tv_client_attempts enable row level security;
revoke all on public.tv_client_attempts from anon, authenticated;
grant all on public.tv_client_attempts to service_role;
grant usage, select on sequence public.tv_client_attempts_id_seq to service_role;

create or replace function public.tv_client_blocked(p_ip text, p_device_id text)
returns boolean language sql stable security definer set search_path = public as $$
  select (select count(*) from tv_client_attempts where ip = p_ip and created_at > now() - interval '15 minutes') >= 10
      or (select count(*) from tv_client_attempts where device_id = upper(trim(p_device_id)) and created_at > now() - interval '15 minutes') >= 10;
$$;
create or replace function public.tv_client_fail(p_ip text, p_device_id text)
returns void language sql security definer set search_path = public as $$
  delete from tv_client_attempts where created_at < now() - interval '1 day';
  insert into tv_client_attempts (ip, device_id) values (p_ip, upper(trim(p_device_id)));
$$;

-- Vue client d'un appareil : jamais la clé. Contient les playlists, le prix et le mode de paiement.
create or replace function public.tv_client_view(d public.tv_devices)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'device_id', d.device_id,
    'status', case when d.expires_at is not null and d.expires_at < now() then 'expired' else d.status end,
    'expires_at', d.expires_at,
    'playlists', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'url', p.url, 'epg_url', p.epg_url)
                                           order by p.position, p.created_at)
                             from tv_playlists p where p.device_id = d.id), '[]'::jsonb),
    'max_playlists', 5,
    'price_fcfa', nullif(tv_setting('price_fcfa'), '')::int,
    'license_label', coalesce(nullif(tv_setting('license_label'), ''), 'Licence'),
    'payment_mode', coalesce(nullif(tv_setting('payment_mode'), ''), 'whatsapp'),
    'whatsapp', coalesce(nullif(tv_setting('whatsapp'), ''), '221777860777'));
$$;

-- 4) Actions de la page client -----------------------------------------------------
-- Réponse : {ok:true, device:{…}} ou {ok:false, error:'…'}
-- error : blocked | not_found | bad_input | max_playlists

create or replace function public.tv_client_open(p_ip text, p_device_id text, p_device_key text, p_register boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id  text := upper(trim(coalesce(p_device_id, '')));
  v_key text := trim(coalesce(p_device_key, ''));
  v_trial int := greatest(0, least(60, coalesce(nullif(tv_setting('trial_days'), '')::int, 7)));
  d     tv_devices;
begin
  if tv_client_blocked(p_ip, v_id) then return jsonb_build_object('ok', false, 'error', 'blocked'); end if;
  if v_id !~ '^[A-Z0-9:._-]{4,64}$' or char_length(v_key) not between 8 and 128 then
    return jsonb_build_object('ok', false, 'error', 'bad_input');
  end if;
  select * into d from tv_devices where device_id = v_id;
  if found then
    if d.device_key = v_key then return jsonb_build_object('ok', true, 'device', tv_client_view(d)); end if;
    perform tv_client_fail(p_ip, v_id);
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if not coalesce(p_register, false) then
    perform tv_client_fail(p_ip, v_id);
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if (select count(*) from tv_devices t where t.source = 'client:' || p_ip and t.created_at > now() - interval '1 day') >= 5 then
    return jsonb_build_object('ok', false, 'error', 'blocked');
  end if;
  insert into tv_devices (device_id, device_key, status, expires_at, source)
  values (v_id, v_key, case when v_trial > 0 then 'trial' else 'expired' end, now() + make_interval(days => v_trial), 'client:' || p_ip)
  returning * into d;
  return jsonb_build_object('ok', true, 'created', true, 'device', tv_client_view(d));
end;
$$;

-- Ajouter (p_playlist_id null) ou modifier une playlist nommée
create or replace function public.tv_client_playlist_save(p_ip text, p_device_id text, p_device_key text,
  p_playlist_id uuid, p_name text, p_url text, p_epg text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id   text := upper(trim(coalesce(p_device_id, '')));
  v_name text := left(trim(coalesce(p_name, '')), 80);
  v_url  text := trim(coalesce(p_url, ''));
  v_epg  text := nullif(trim(coalesce(p_epg, '')), '');
  d      tv_devices;
begin
  if tv_client_blocked(p_ip, v_id) then return jsonb_build_object('ok', false, 'error', 'blocked'); end if;
  select * into d from tv_devices where device_id = v_id and device_key = trim(coalesce(p_device_key, '')) for update;
  if not found then perform tv_client_fail(p_ip, v_id); return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if v_name = '' or v_url !~* '^https?://' or char_length(v_url) > 1000
     or (v_epg is not null and (v_epg !~* '^https?://' or char_length(v_epg) > 1000)) then
    return jsonb_build_object('ok', false, 'error', 'bad_input');
  end if;
  if p_playlist_id is null then
    if (select count(*) from tv_playlists where device_id = d.id) >= 5 then
      return jsonb_build_object('ok', false, 'error', 'max_playlists');
    end if;
    insert into tv_playlists (device_id, name, url, epg_url, position)
    values (d.id, v_name, v_url, v_epg, coalesce((select max(position) + 1 from tv_playlists where device_id = d.id), 0));
  else
    update tv_playlists set name = v_name, url = v_url, epg_url = v_epg where id = p_playlist_id and device_id = d.id;
    if not found then return jsonb_build_object('ok', false, 'error', 'bad_input'); end if;
  end if;
  return jsonb_build_object('ok', true, 'device', tv_client_view(d));
end;
$$;

create or replace function public.tv_client_playlist_delete(p_ip text, p_device_id text, p_device_key text, p_playlist_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id text := upper(trim(coalesce(p_device_id, '')));
  d    tv_devices;
begin
  if tv_client_blocked(p_ip, v_id) then return jsonb_build_object('ok', false, 'error', 'blocked'); end if;
  select * into d from tv_devices where device_id = v_id and device_key = trim(coalesce(p_device_key, '')) for update;
  if not found then perform tv_client_fail(p_ip, v_id); return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  delete from tv_playlists where id = p_playlist_id and device_id = d.id;
  return jsonb_build_object('ok', true, 'device', tv_client_view(d));
end;
$$;

-- Fonctions réservées à la fonction Edge (service_role)
revoke all on function public.tv_client_blocked(text, text) from public, anon, authenticated;
revoke all on function public.tv_client_fail(text, text) from public, anon, authenticated;
revoke all on function public.tv_client_view(public.tv_devices) from public, anon, authenticated;
revoke all on function public.tv_client_open(text, text, text, boolean) from public, anon, authenticated;
revoke all on function public.tv_client_playlist_save(text, text, text, uuid, text, text, text) from public, anon, authenticated;
revoke all on function public.tv_client_playlist_delete(text, text, text, uuid) from public, anon, authenticated;
grant execute on function public.tv_client_blocked(text, text) to service_role;
grant execute on function public.tv_client_fail(text, text) to service_role;
grant execute on function public.tv_client_view(public.tv_devices) to service_role;
grant execute on function public.tv_client_open(text, text, text, boolean) to service_role;
grant execute on function public.tv_client_playlist_save(text, text, text, uuid, text, text, text) to service_role;
grant execute on function public.tv_client_playlist_delete(text, text, text, uuid) to service_role;

-- 5) Pour l'application TV : toutes les playlists --------------------------------
-- Nouvelle fonction get_device_playlists (appelable par « anon », comme get_device_config).
-- Renvoie 1 ligne : statut, expiration et la liste des playlists. Jamais la clé.
-- get_device_config reste telle quelle (1re playlist) pour ne rien casser.
create or replace function public.get_device_playlists(p_device_id text, p_device_key text)
returns table (device_id text, status text, expires_at timestamptz, playlists jsonb)
language sql stable security definer set search_path = public as $$
  select d.device_id,
         case when d.expires_at is not null and d.expires_at < now() then 'expired' else d.status end,
         d.expires_at,
         coalesce((select jsonb_agg(jsonb_build_object('name', p.name, 'url', p.url, 'epg_url', p.epg_url) order by p.position, p.created_at)
                     from tv_playlists p where p.device_id = d.id), '[]'::jsonb)
    from tv_devices d
   where p_device_id is not null and p_device_key is not null
     and d.device_id = upper(trim(p_device_id)) and d.device_key = p_device_key
   limit 1;
$$;
revoke all on function public.get_device_playlists(text, text) from public;
grant execute on function public.get_device_playlists(text, text) to anon, authenticated;

create or replace function public.get_device_config(p_device_id text, p_device_key text)
returns table (device_id text, playlist_name text, playlist_url text, epg_url text, status text, expires_at timestamptz)
language sql stable security definer set search_path = public as $$
  select d.device_id,
         coalesce(p.name, d.playlist_name),
         coalesce(p.url, d.playlist_url),
         coalesce(p.epg_url, d.epg_url),
         case when d.expires_at is not null and d.expires_at < now() then 'expired' else d.status end,
         d.expires_at
    from tv_devices d
    left join lateral (select * from tv_playlists x where x.device_id = d.id order by x.position, x.created_at limit 1) p on true
   where p_device_id is not null and p_device_key is not null
     and d.device_id = upper(trim(p_device_id)) and d.device_key = p_device_key
   limit 1;
$$;
