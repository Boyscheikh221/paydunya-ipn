-- ============================================================================
-- licenceoff.com : page CLIENT de l'application TV (/appareil)
-- À exécuter UNE fois dans Supabase > SQL Editor > New query > coller > Run,
-- APRÈS supabase_tv_setup.sql (déjà en place). Peut être relancé sans danger.
--
-- Ce qu'il ajoute :
--   1) tv_activation_codes : nos codes d'activation (durée en mois, ou « à vie »).
--      Visibles et modifiables seulement par nos comptes tv_admins (page privée /tv-test).
--   2) tv_client_attempts  : journal des essais ratés (anti-devinette, 10 essais / 15 min).
--   3) tv_client_*()       : les actions de la page client. Elles ne sont appelables
--      QUE par la fonction Edge « tv-client » (service_role), jamais directement
--      par un visiteur. Le visiteur ne voit et ne change que SON appareil
--      (identifiant + clé exacts), jamais la liste des appareils.
-- ============================================================================

-- Réglage : durée de l'essai gratuit offert à un nouvel appareil (en jours).
create or replace function public.tv_trial_days() returns int language sql immutable as $$ select 7 $$;

-- 1) Codes d'activation --------------------------------------------------------
create table if not exists public.tv_activation_codes (
  code        text primary key check (code ~ '^[A-Z0-9-]{8,40}$'),
  months      int check (months is null or months between 1 and 120), -- null = à vie
  note        text,
  created_at  timestamptz not null default now(),
  used_at     timestamptz,
  used_device text
);
alter table public.tv_activation_codes enable row level security;
revoke all on public.tv_activation_codes from anon, authenticated;
grant select, insert, update, delete on public.tv_activation_codes to authenticated;
grant all on public.tv_activation_codes to service_role;

drop policy if exists "tv_codes : lecture admins"      on public.tv_activation_codes;
drop policy if exists "tv_codes : ajout admins"        on public.tv_activation_codes;
drop policy if exists "tv_codes : modification admins" on public.tv_activation_codes;
drop policy if exists "tv_codes : suppression admins"  on public.tv_activation_codes;
create policy "tv_codes : lecture admins" on public.tv_activation_codes
  for select to authenticated using (public.tv_is_admin());
create policy "tv_codes : ajout admins" on public.tv_activation_codes
  for insert to authenticated with check (public.tv_is_admin());
create policy "tv_codes : modification admins" on public.tv_activation_codes
  for update to authenticated using (public.tv_is_admin()) with check (public.tv_is_admin());
create policy "tv_codes : suppression admins" on public.tv_activation_codes
  for delete to authenticated using (public.tv_is_admin());

-- Pour savoir qui a utilisé quoi côté appareil
alter table public.tv_devices add column if not exists activated_code text;
alter table public.tv_devices add column if not exists source text not null default 'admin';

-- 2) Anti-devinette ------------------------------------------------------------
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

-- Vue client d'un appareil (jamais la clé)
create or replace function public.tv_client_view(d public.tv_devices)
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'device_id', d.device_id,
    'playlist_name', d.playlist_name,
    'playlist_url', d.playlist_url,
    'epg_url', d.epg_url,
    'status', case when d.expires_at is not null and d.expires_at < now() then 'expired' else d.status end,
    'expires_at', d.expires_at);
$$;

-- 3) Actions de la page client ---------------------------------------------------
-- Toutes renvoient {ok:true, device:{…}} ou {ok:false, error:'…'}.
-- error : blocked | not_found | bad_input | exists | bad_code | used_code

-- Ouvrir son appareil (identifiant + clé). Si l'appareil est inconnu ET que p_register est vrai,
-- il est créé en essai gratuit de tv_trial_days() jours.
create or replace function public.tv_client_open(p_ip text, p_device_id text, p_device_key text, p_register boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id  text := upper(trim(coalesce(p_device_id, '')));
  v_key text := trim(coalesce(p_device_key, ''));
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
  -- limite : 5 nouveaux appareils par adresse IP et par jour
  if (select count(*) from tv_devices t where t.source = 'client:' || p_ip and t.created_at > now() - interval '1 day') >= 5 then
    return jsonb_build_object('ok', false, 'error', 'blocked');
  end if;
  insert into tv_devices (device_id, device_key, status, expires_at, source)
  values (v_id, v_key, 'trial', now() + make_interval(days => tv_trial_days()), 'client:' || p_ip)
  returning * into d;
  return jsonb_build_object('ok', true, 'created', true, 'device', tv_client_view(d));
end;
$$;

-- Enregistrer / changer sa playlist
create or replace function public.tv_client_set_playlist(p_ip text, p_device_id text, p_device_key text,
  p_name text, p_url text, p_epg text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id  text := upper(trim(coalesce(p_device_id, '')));
  v_url text := nullif(trim(coalesce(p_url, '')), '');
  v_epg text := nullif(trim(coalesce(p_epg, '')), '');
  d     tv_devices;
begin
  if tv_client_blocked(p_ip, v_id) then return jsonb_build_object('ok', false, 'error', 'blocked'); end if;
  select * into d from tv_devices where device_id = v_id and device_key = trim(coalesce(p_device_key, ''));
  if not found then perform tv_client_fail(p_ip, v_id); return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  if (v_url is not null and (v_url !~* '^https?://' or char_length(v_url) > 1000))
     or (v_epg is not null and (v_epg !~* '^https?://' or char_length(v_epg) > 1000)) then
    return jsonb_build_object('ok', false, 'error', 'bad_input');
  end if;
  update tv_devices set playlist_name = nullif(left(trim(coalesce(p_name, '')), 80), ''),
                        playlist_url = v_url, epg_url = v_epg
   where id = d.id returning * into d;
  return jsonb_build_object('ok', true, 'device', tv_client_view(d));
end;
$$;

-- Activer la licence avec un code
create or replace function public.tv_client_activate(p_ip text, p_device_id text, p_device_key text, p_code text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_id   text := upper(trim(coalesce(p_device_id, '')));
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '\s', '', 'g'));
  d      tv_devices;
  c      tv_activation_codes;
  v_from timestamptz;
begin
  if tv_client_blocked(p_ip, v_id) then return jsonb_build_object('ok', false, 'error', 'blocked'); end if;
  select * into d from tv_devices where device_id = v_id and device_key = trim(coalesce(p_device_key, '')) for update;
  if not found then perform tv_client_fail(p_ip, v_id); return jsonb_build_object('ok', false, 'error', 'not_found'); end if;
  select * into c from tv_activation_codes where code = v_code for update;
  if not found then perform tv_client_fail(p_ip, v_id); return jsonb_build_object('ok', false, 'error', 'bad_code'); end if;
  if c.used_at is not null then return jsonb_build_object('ok', false, 'error', 'used_code'); end if;
  update tv_activation_codes set used_at = now(), used_device = d.device_id where code = c.code;
  if c.months is null then
    update tv_devices set status = 'active', expires_at = null, activated_code = c.code where id = d.id returning * into d;
  else
    -- on ajoute la durée à partir d'aujourd'hui, ou à la suite d'une licence encore valable
    v_from := case when d.status = 'active' and d.expires_at is not null and d.expires_at > now() then d.expires_at else now() end;
    update tv_devices set status = 'active', expires_at = v_from + make_interval(months => c.months), activated_code = c.code
     where id = d.id returning * into d;
  end if;
  return jsonb_build_object('ok', true, 'device', tv_client_view(d), 'months', c.months);
end;
$$;

-- Ces fonctions ne sont PAS ouvertes aux visiteurs : seule la fonction Edge (service_role) les appelle.
revoke all on function public.tv_client_blocked(text, text) from public, anon, authenticated;
revoke all on function public.tv_client_fail(text, text) from public, anon, authenticated;
revoke all on function public.tv_client_view(public.tv_devices) from public, anon, authenticated;
revoke all on function public.tv_client_open(text, text, text, boolean) from public, anon, authenticated;
revoke all on function public.tv_client_set_playlist(text, text, text, text, text, text) from public, anon, authenticated;
revoke all on function public.tv_client_activate(text, text, text, text) from public, anon, authenticated;
grant execute on function public.tv_client_blocked(text, text) to service_role;
grant execute on function public.tv_client_fail(text, text) to service_role;
grant execute on function public.tv_client_view(public.tv_devices) to service_role;
grant execute on function public.tv_client_open(text, text, text, boolean) to service_role;
grant execute on function public.tv_client_set_playlist(text, text, text, text, text, text) to service_role;
grant execute on function public.tv_client_activate(text, text, text, text) to service_role;
