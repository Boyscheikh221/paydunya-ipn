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
-- Stratégie « massification » : tout nouvel appareil est ACTIF d'office (sans date de fin), à condition
-- que le client donne son adresse e-mail (conservée dans notre base, avec son accord).
-- Les réglages de prix / payment_mode restent là pour plus tard (si nous repassons en licence payante).
-- Verrouillage : un code PIN à 4 chiffres par appareil ; une playlist « verrouillée » demande ce code
-- pour être ouverte sur la télé, modifiée ou supprimée sur la page client.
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
  ('payment_mode', 'whatsapp'),    -- 'whatsapp' (activation par nous) ; 'online' sera branché plus tard (inutilisé tant que tout est actif)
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
alter table public.tv_devices add column if not exists email text;
alter table public.tv_devices add column if not exists consent_at timestamptz;
alter table public.tv_devices add column if not exists lock_pin_hash text;  -- sha256(IDENTIFIANT ':' PIN), jamais le PIN lui-même
alter table public.tv_playlists add column if not exists locked boolean not null default false;
create index if not exists tv_devices_email_idx on public.tv_devices (lower(email));

-- Clé comparée sans tenir compte des majuscules, des espaces et des tirets (facilite la saisie à la main)
create or replace function public.tv_key_norm(p text) returns text language sql immutable as $$
  select lower(regexp_replace(coalesce(p, ''), '[\s-]', '', 'g'));
$$;

-- Contrôle d'adresse e-mail et empreinte du PIN
create or replace function public.tv_email_ok(p text) returns boolean language sql immutable as $$
  select p ~ '^[^@\s]+@[^@\s]+\.[^@\s]{2,}$' and char_length(p) <= 254;
$$;
create or replace function public.tv_pin_hash(p_device_id text, p_pin text) returns text language sql immutable as $$
  select encode(sha256(convert_to(upper(trim(p_device_id)) || ':' || p_pin, 'UTF8')), 'hex');
$$;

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

-- Vue client d'un appareil : jamais la clé, jamais le PIN. Les adresses des playlists verrouillées sont cachées.
create or replace function public.tv_client_view(d public.tv_devices)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'device_id', d.device_id,
    'status', case when d.expires_at is not null and d.expires_at < now() then 'expired' else d.status end,
    'expires_at', d.expires_at,
    'email_hint', case when d.email is null then null
                       else left(split_part(d.email, '@', 1), 1) || '***@' || split_part(d.email, '@', 2) end,
    'has_pin', d.lock_pin_hash is not null,
    'playlists', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'locked', p.locked,
                                  'url', case when p.locked then null else p.url end,
                                  'host', substring(p.url from '^https?://([^/:?#]+)'),
                                  'epg_url', case when p.locked then null else p.epg_url end,
                                  'has_epg', p.epg_url is not null)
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
-- error : blocked | not_found | bad_input | bad_email | consent | max_playlists | pin_required | bad_pin

-- Ouvrir son appareil. Appareil inconnu + p_register : création (ACTIF d'office) avec e-mail + accord obligatoires.
create or replace function public.tv_client_open(p_ip text, p_device_id text, p_device_key text,
  p_register boolean default false, p_email text default null, p_consent boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id  text := upper(trim(coalesce(p_device_id, '')));
  v_key text := trim(coalesce(p_device_key, ''));
  v_mail text := lower(trim(coalesce(p_email, '')));
  d     tv_devices;
begin
  if tv_client_blocked(p_ip, v_id) then return jsonb_build_object('ok', false, 'error', 'blocked'); end if;
  if v_id !~ '^[A-Z0-9:._-]{4,64}$' or char_length(v_key) not between 8 and 128 then
    return jsonb_build_object('ok', false, 'error', 'bad_input');
  end if;
  select * into d from tv_devices where device_id = v_id;
  if found then
    if tv_key_norm(d.device_key) = tv_key_norm(v_key) then return jsonb_build_object('ok', true, 'device', tv_client_view(d)); end if;
    perform tv_client_fail(p_ip, v_id);
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if not coalesce(p_register, false) then
    perform tv_client_fail(p_ip, v_id);
    return jsonb_build_object('ok', false, 'error', 'not_found');
  end if;
  if not tv_email_ok(v_mail) then return jsonb_build_object('ok', false, 'error', 'bad_email'); end if;
  if not coalesce(p_consent, false) then return jsonb_build_object('ok', false, 'error', 'consent'); end if;
  if (select count(*) from tv_devices t where t.source = 'client:' || p_ip and t.created_at > now() - interval '1 day') >= 20 then
    return jsonb_build_object('ok', false, 'error', 'blocked');
  end if;
  insert into tv_devices (device_id, device_key, status, expires_at, source, email, consent_at)
  values (v_id, v_key, 'active', null, 'client:' || p_ip, v_mail, now())
  returning * into d;
  return jsonb_build_object('ok', true, 'created', true, 'device', tv_client_view(d));
end;
$$;

-- Appareil déjà connu mais sans e-mail (créé avant) : le client le renseigne
create or replace function public.tv_client_set_email(p_ip text, p_device_id text, p_device_key text, p_email text, p_consent boolean)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id   text := upper(trim(coalesce(p_device_id, '')));
  v_mail text := lower(trim(coalesce(p_email, '')));
  d      tv_devices;
begin
  if tv_client_blocked(p_ip, v_id) then return jsonb_build_object('ok', false, 'error', 'blocked'); end if;
  select * into d from tv_devices where device_id = v_id and tv_key_norm(device_key) = tv_key_norm(p_device_key) for update;
  if not found then perform tv_client_fail(p_ip, v_id); return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if not tv_email_ok(v_mail) then return jsonb_build_object('ok', false, 'error', 'bad_email'); end if;
  if not coalesce(p_consent, false) then return jsonb_build_object('ok', false, 'error', 'consent'); end if;
  update tv_devices set email = v_mail, consent_at = now() where id = d.id returning * into d;
  return jsonb_build_object('ok', true, 'device', tv_client_view(d));
end;
$$;

-- Outil interne : vérifie le PIN (compte un échec si faux)
create or replace function public.tv_client_pin_ok(p_ip text, d public.tv_devices, p_pin text)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if d.lock_pin_hash is not null and p_pin is not null and d.lock_pin_hash = tv_pin_hash(d.device_id, trim(p_pin)) then return true; end if;
  perform tv_client_fail(p_ip, d.device_id);
  return false;
end;
$$;

-- Ajouter (p_playlist_id null) ou modifier une playlist nommée, avec verrouillage éventuel.
--  - playlist déjà verrouillée : le PIN est exigé pour la modifier ou la déverrouiller ;
--  - verrouiller : si l'appareil n'a pas encore de PIN, p_pin (4 chiffres) le crée ; sinon p_pin doit être le bon.
create or replace function public.tv_client_playlist_save(p_ip text, p_device_id text, p_device_key text,
  p_playlist_id uuid, p_name text, p_url text, p_epg text, p_locked boolean default false, p_pin text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id   text := upper(trim(coalesce(p_device_id, '')));
  v_name text := left(trim(coalesce(p_name, '')), 80);
  v_url  text := trim(coalesce(p_url, ''));
  v_epg  text := nullif(trim(coalesce(p_epg, '')), '');
  v_pin  text := trim(coalesce(p_pin, ''));
  v_lock boolean := coalesce(p_locked, false);
  d      tv_devices;
  old    tv_playlists;
begin
  if tv_client_blocked(p_ip, v_id) then return jsonb_build_object('ok', false, 'error', 'blocked'); end if;
  select * into d from tv_devices where device_id = v_id and tv_key_norm(device_key) = tv_key_norm(p_device_key) for update;
  if not found then perform tv_client_fail(p_ip, v_id); return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if v_name = '' or v_url !~* '^https?://' or char_length(v_url) > 1000
     or (v_epg is not null and (v_epg !~* '^https?://' or char_length(v_epg) > 1000)) then
    return jsonb_build_object('ok', false, 'error', 'bad_input');
  end if;
  if p_playlist_id is not null then
    select * into old from tv_playlists where id = p_playlist_id and device_id = d.id for update;
    if not found then return jsonb_build_object('ok', false, 'error', 'bad_input'); end if;
  end if;
  -- PIN nécessaire ?
  if v_lock or (old.id is not null and old.locked) then
    if d.lock_pin_hash is null then
      if v_pin !~ '^[0-9]{4}$' then return jsonb_build_object('ok', false, 'error', 'pin_required'); end if;
      update tv_devices set lock_pin_hash = tv_pin_hash(d.device_id, v_pin) where id = d.id returning * into d;
    else
      if v_pin = '' then return jsonb_build_object('ok', false, 'error', 'pin_required'); end if;
      if not tv_client_pin_ok(p_ip, d, v_pin) then return jsonb_build_object('ok', false, 'error', 'bad_pin'); end if;
    end if;
  end if;
  if p_playlist_id is null then
    if (select count(*) from tv_playlists where device_id = d.id) >= 5 then
      return jsonb_build_object('ok', false, 'error', 'max_playlists');
    end if;
    insert into tv_playlists (device_id, name, url, epg_url, locked, position)
    values (d.id, v_name, v_url, v_epg, v_lock, coalesce((select max(position) + 1 from tv_playlists where device_id = d.id), 0));
  else
    update tv_playlists set name = v_name, url = v_url, epg_url = v_epg, locked = v_lock where id = old.id;
  end if;
  return jsonb_build_object('ok', true, 'device', tv_client_view(d));
end;
$$;

-- Voir l'adresse d'une playlist verrouillée (pour la modifier) : PIN exigé
create or replace function public.tv_client_playlist_reveal(p_ip text, p_device_id text, p_device_key text, p_playlist_id uuid, p_pin text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id text := upper(trim(coalesce(p_device_id, '')));
  d    tv_devices;
  p    tv_playlists;
begin
  if tv_client_blocked(p_ip, v_id) then return jsonb_build_object('ok', false, 'error', 'blocked'); end if;
  select * into d from tv_devices where device_id = v_id and tv_key_norm(device_key) = tv_key_norm(p_device_key);
  if not found then perform tv_client_fail(p_ip, v_id); return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into p from tv_playlists where id = p_playlist_id and device_id = d.id;
  if not found then return jsonb_build_object('ok', false, 'error', 'bad_input'); end if;
  if p.locked and not tv_client_pin_ok(p_ip, d, trim(coalesce(p_pin, ''))) then return jsonb_build_object('ok', false, 'error', 'bad_pin'); end if;
  return jsonb_build_object('ok', true, 'playlist', jsonb_build_object('id', p.id, 'name', p.name, 'url', p.url, 'epg_url', p.epg_url, 'locked', p.locked));
end;
$$;

create or replace function public.tv_client_playlist_delete(p_ip text, p_device_id text, p_device_key text, p_playlist_id uuid, p_pin text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id text := upper(trim(coalesce(p_device_id, '')));
  d    tv_devices;
  p    tv_playlists;
begin
  if tv_client_blocked(p_ip, v_id) then return jsonb_build_object('ok', false, 'error', 'blocked'); end if;
  select * into d from tv_devices where device_id = v_id and tv_key_norm(device_key) = tv_key_norm(p_device_key) for update;
  if not found then perform tv_client_fail(p_ip, v_id); return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into p from tv_playlists where id = p_playlist_id and device_id = d.id;
  if found and p.locked then
    if trim(coalesce(p_pin, '')) = '' then return jsonb_build_object('ok', false, 'error', 'pin_required'); end if;
    if not tv_client_pin_ok(p_ip, d, trim(p_pin)) then return jsonb_build_object('ok', false, 'error', 'bad_pin'); end if;
  end if;
  delete from tv_playlists where id = p_playlist_id and device_id = d.id;
  return jsonb_build_object('ok', true, 'device', tv_client_view(d));
end;
$$;

-- Fonctions réservées à la fonction Edge (service_role)
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig from pg_proc p join pg_namespace n on n.oid = p.pronamespace
            where n.nspname = 'public' and p.proname in ('tv_client_blocked','tv_client_fail','tv_client_view','tv_client_open','tv_client_set_email',
                  'tv_client_pin_ok','tv_client_playlist_save','tv_client_playlist_reveal','tv_client_playlist_delete')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    execute format('grant execute on function %s to service_role', f.sig);
  end loop;
end $$;

-- 5) Pour l'application TV : toutes les playlists --------------------------------
-- Nouvelle fonction get_device_playlists (appelable par « anon », comme get_device_config).
-- Renvoie 1 ligne : statut, expiration, pin_sha256 (null si aucun PIN) et la liste des playlists (avec locked). Jamais la clé.
-- Pour ouvrir une playlist verrouillée, l'application demande le PIN et compare sha256(IDENTIFIANT_MAJUSCULES || ':' || PIN) à pin_sha256.
-- get_device_config reste telle quelle (1re playlist) pour ne rien casser.
drop function if exists public.get_device_playlists(text, text);
create or replace function public.get_device_playlists(p_device_id text, p_device_key text)
returns table (device_id text, status text, expires_at timestamptz, pin_sha256 text, playlists jsonb)
language sql stable security definer set search_path = public as $$
  select d.device_id,
         case when d.expires_at is not null and d.expires_at < now() then 'expired' else d.status end,
         d.expires_at,
         d.lock_pin_hash,
         coalesce((select jsonb_agg(jsonb_build_object('name', p.name, 'url', p.url, 'epg_url', p.epg_url, 'locked', p.locked) order by p.position, p.created_at)
                     from tv_playlists p where p.device_id = d.id), '[]'::jsonb)
    from tv_devices d
   where p_device_id is not null and p_device_key is not null
     and d.device_id = upper(trim(p_device_id)) and tv_key_norm(d.device_key) = tv_key_norm(p_device_key)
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
     and d.device_id = upper(trim(p_device_id)) and tv_key_norm(d.device_key) = tv_key_norm(p_device_key)
   limit 1;
$$;
