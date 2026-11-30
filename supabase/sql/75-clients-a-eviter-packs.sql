-- =====================================================================
-- 75 — Clients à surveiller / bloqués + clés de pack libérées une à une (30/11/2026)
--   1) customer_flags : Cheikh marque un client qui n'a pas respecté son engagement.
--        watch   = ⚠️ à surveiller (avertissement dans l'admin quand il recommande)
--        blocked = 🚫 bloqué : en plus, exclu des emails d'offres (export CSV « inscrits aux offres »)
--           et des demandes d'avis groupées.
--      PRIVÉ : lu seulement par la fonction admin (service_role), jamais par le site ni les emails.
--   2) Packs : la clé de chaque produit du pack est libérée par l'admin, une à une
--      (« 🔑 Libérer la clé … » dans la commande). Les packs existants passent en « clé envoyée à la main ».
--      Pour revenir à l'envoi automatique d'un pack : Produits > Modifier > décocher la case.
--   Aucun email n'est envoyé par ce fichier.
-- À coller dans Supabase > SQL Editor > Run. Peut être relancé sans risque.
-- =====================================================================
create table if not exists public.customer_flags (
  email       text primary key,                      -- en minuscules
  level       text not null check (level in ('watch','blocked')),
  reason      text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
alter table public.customer_flags enable row level security;
revoke all on public.customer_flags from anon, authenticated;
grant all on public.customer_flags to service_role;

update public.products set manual_key = true
 where id in (select bundle_id from public.product_bundle_items) and not manual_key;

select p.name, p.manual_key from public.products p where p.id in (select bundle_id from public.product_bundle_items);
