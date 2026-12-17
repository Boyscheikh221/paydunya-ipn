-- SQL 83 : avis laissés depuis le QR code de notre application (page /avis?device_id=...)
-- À exécuter UNE fois dans Supabase > SQL Editor. Peut être relancé sans danger.
-- Un avis arrive « À valider » ; il n'est publié qu'après validation dans l'admin (onglet Avis).
create table if not exists public.app_reviews (
  id         uuid primary key default gen_random_uuid(),
  device_id  text,                       -- identifiant de l'appareil lu dans le QR code (facultatif, non vérifié)
  name       text,
  rating     int not null check (rating between 1 and 5),
  comment    text,
  reply      text,
  status     text not null default 'pending' check (status in ('pending','approved','hidden')),
  ip         text,
  created_at timestamptz not null default now()
);
create index if not exists app_reviews_status on public.app_reviews (status, created_at desc);
alter table public.app_reviews enable row level security;
revoke all on public.app_reviews from anon, authenticated;
grant all on public.app_reviews to service_role;

-- Enregistre un avis (appelée seulement par la fonction Edge « tv-client »).
-- Limites : 3 avis / jour / adresse IP, 1 avis / jour / appareil.
create or replace function public.app_review_submit(p_ip text, p_device_id text, p_rating int, p_name text, p_comment text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_dev text := nullif(left(upper(regexp_replace(trim(coalesce(p_device_id,'')), '[^A-Za-z0-9_-]', '', 'g')), 40), '');
begin
  if p_rating is null or p_rating < 1 or p_rating > 5 then return jsonb_build_object('ok', false, 'error', 'note_invalide'); end if;
  if (select count(*) from app_reviews where ip = p_ip and created_at > now() - interval '1 day') >= 3
     or (v_dev is not null and exists (select 1 from app_reviews where device_id = v_dev and created_at > now() - interval '1 day')) then
    return jsonb_build_object('ok', false, 'error', 'trop_d_avis');
  end if;
  insert into app_reviews (device_id, name, rating, comment, ip)
  values (v_dev, nullif(left(trim(coalesce(p_name,'')), 40), ''), p_rating, nullif(left(trim(coalesce(p_comment,'')), 1000), ''), left(p_ip, 64));
  return jsonb_build_object('ok', true);
end $$;
revoke all on function public.app_review_submit(text, text, int, text, text) from public, anon, authenticated;
grant execute on function public.app_review_submit(text, text, int, text, text) to service_role;
