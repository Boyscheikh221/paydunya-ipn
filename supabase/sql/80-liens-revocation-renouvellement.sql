-- =====================================================================
-- 80 — Liens de téléchargement : révoquer, prolonger, renouveler (11/12/2026)
--   Règles (vérifiées côté serveur) :
--     • un lien dure 7 jours et permet 1 téléchargement (+ 30 min de reprise si ça coupe) — inchangé ;
--     • l'admin peut révoquer / réactiver / prolonger (jours + téléchargements en plus) depuis Commandes ;
--     • le client dont le lien est expiré ou utilisé peut en redemander un lui-même, 2 fois au maximum
--       par logiciel, seulement si la commande est payée, le lien n'a pas été révoqué ni verrouillé par
--       l'admin, le client n'est pas « bloqué » et la commande n'est pas une vente manuelle ;
--       au-delà, il doit nous écrire.
--   Aucun email n'est envoyé par ce fichier. Peut être relancé sans risque.
--   À coller dans Supabase > SQL Editor > Run.
-- =====================================================================
alter table public.downloads add column if not exists revoked_at     timestamptz;
alter table public.downloads add column if not exists revoked_reason text;   -- 'admin' | 'renewed'
alter table public.downloads add column if not exists created_by     text not null default 'system'; -- 'system' | 'admin' | 'client'

update public.downloads set revoked_at = coalesce(revoked_at, created_at), revoked_reason = coalesce(revoked_reason, 'admin')
 where status = 'revoked' and revoked_reason is null;

-- Renouvellement par l'admin (remplace la version de la migration 37 : même usage + produit du pack + nombre de téléchargements)
drop function if exists public.new_item_link(uuid, text, int);
create or replace function public.new_item_link(p_item_id uuid, p_token text, p_days int default 7, p_product_id uuid default null, p_max int default 1)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare it public.order_items; o public.orders; p public.products; pid uuid;
begin
  select * into it from public.order_items where id = p_item_id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  if it.status not in ('delivered', 'awaiting_install') then return jsonb_build_object('ok', false, 'reason', 'not_delivered'); end if;
  pid := coalesce(p_product_id, it.product_id);
  select * into p from public.products where id = pid;
  if coalesce(p.installer_path, '') = '' then return jsonb_build_object('ok', false, 'reason', 'no_installer'); end if;
  select * into o from public.orders where id = it.order_id;
  if o.status = 'cancelled' then return jsonb_build_object('ok', false, 'reason', 'cancelled'); end if;
  update public.downloads set status = 'revoked', revoked_at = now(), revoked_reason = 'renewed'
   where order_item_id = it.id and product_id = pid and status <> 'revoked' and download_count < max_downloads;
  insert into public.downloads (token, email, note, status, max_downloads, expires_at, activated_at, order_id, order_item_id, product_id, created_by)
  values (p_token, o.email, o.ref, 'active', greatest(1, least(coalesce(p_max, 1), 5)), now() + make_interval(days => greatest(1, least(p_days, 90))), now(), o.id, it.id, pid, 'admin');
  return jsonb_build_object('ok', true);
end;
$$;
revoke all on function public.new_item_link(uuid, text, int, uuid, int) from public, anon, authenticated;
grant execute on function public.new_item_link(uuid, text, int, uuid, int) to service_role;

-- Renouvellement demandé par le client depuis sa page de commande
create or replace function public.client_renew_link(p_order_token text, p_item_id uuid, p_product_id uuid, p_new_token text, p_days int default 7)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare o public.orders; it public.order_items; p public.products; d public.downloads; pid uuid; grace boolean; n int;
begin
  select * into o from public.orders where public_token = p_order_token;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  if o.status not in ('paid', 'processing', 'installing', 'delivered') then return jsonb_build_object('ok', false, 'reason', 'not_paid'); end if;
  -- vente manuelle ou client bloqué : c'est l'équipe qui décide
  if o.source = 'admin' or exists (select 1 from public.customer_flags f where f.email = lower(o.email) and f.level = 'blocked') then
    return jsonb_build_object('ok', false, 'reason', 'by_team');
  end if;
  select * into it from public.order_items where id = p_item_id and order_id = o.id for update;
  if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
  if it.status not in ('delivered', 'awaiting_install') then return jsonb_build_object('ok', false, 'reason', 'not_delivered'); end if;
  pid := coalesce(p_product_id, it.product_id);
  select * into p from public.products where id = pid;
  if coalesce(p.installer_path, '') = '' then return jsonb_build_object('ok', false, 'reason', 'by_team'); end if;
  select * into d from public.downloads where order_item_id = it.id and product_id = pid order by created_at desc limit 1;
  if not found or d.status <> 'active' then return jsonb_build_object('ok', false, 'reason', 'by_team'); end if; -- verrouillé ou révoqué par l'équipe
  grace := d.last_download_at is not null and d.last_download_at > now() - interval '30 minutes';
  if d.expires_at >= now() and (d.download_count < d.max_downloads or grace) then return jsonb_build_object('ok', false, 'reason', 'still_valid'); end if;
  select count(*) into n from public.downloads where order_item_id = it.id and product_id = pid and created_by = 'client';
  if n >= 2 then return jsonb_build_object('ok', false, 'reason', 'limit'); end if;
  update public.downloads set status = 'revoked', revoked_at = now(), revoked_reason = 'renewed'
   where order_item_id = it.id and product_id = pid and status <> 'revoked';
  insert into public.downloads (token, email, note, status, max_downloads, expires_at, activated_at, order_id, order_item_id, product_id, created_by)
  values (p_new_token, o.email, o.ref, 'active', 1, now() + make_interval(days => greatest(1, least(p_days, 30))), now(), o.id, it.id, pid, 'client');
  return jsonb_build_object('ok', true, 'left', 1 - n);
end;
$$;
revoke all on function public.client_renew_link(text, uuid, uuid, text, int) from public, anon, authenticated;
grant execute on function public.client_renew_link(text, uuid, uuid, text, int) to service_role;

select 'ok — liens : révoquer / prolonger / renouveler' as resultat;
