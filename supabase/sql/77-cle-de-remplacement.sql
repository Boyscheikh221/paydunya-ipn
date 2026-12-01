-- =====================================================================
-- 77 — Clé de remplacement (01/12/2026)
--   Demande de Cheikh : quand un client revient après plusieurs mois (« Office n'est plus activé »),
--   l'admin envoie une NOUVELLE clé depuis la commande (bouton « 🔁 Nouvelle clé »).
--   - l'ancienne clé quitte la commande et passe « désactivée » (jamais renvoyée à personne) ;
--   - la nouvelle vient du stock, ou est collée (achetée chez le fournisseur) ;
--   - la page de commande du client n'affiche plus que la nouvelle clé ;
--   - cette table garde l'historique (date, raison, ancienne et nouvelle clé), visible dans l'admin.
--   Clients d'avant le site (sans commande) : même bouton dans l'onglet Clients ; la ligne garde l'email du client
--   (order_id vide) et la clé vient du stock ou est collée.
--   PRIVÉ : lu seulement par la fonction admin (service_role). Aucun email n'est envoyé par ce fichier.
-- À coller dans Supabase > SQL Editor > Run. Peut être relancé sans risque.
-- =====================================================================
create table if not exists public.key_replacements (
  id             uuid primary key default gen_random_uuid(),
  order_id       uuid references public.orders(id) on delete cascade,
  order_item_id  uuid references public.order_items(id) on delete cascade,
  product_id     uuid references public.products(id) on delete set null,
  old_key_id     uuid,                -- ancienne ligne de license_keys (désactivée)
  old_key_value  text,               -- vide si l'ancienne clé n'est pas connue (client d'avant le site)
  new_key_value  text not null,
  customer_email text,               -- client d'avant le site (sans commande)
  customer_name  text,
  source         text not null check (source in ('stock','paste')),
  reason         text,
  emailed        boolean not null default false,
  created_at     timestamptz not null default now()
);
create index if not exists key_replacements_item_idx on public.key_replacements (order_item_id, created_at);
create index if not exists key_replacements_email_idx on public.key_replacements (customer_email, created_at);
alter table public.key_replacements enable row level security;
revoke all on public.key_replacements from anon, authenticated;
grant all on public.key_replacements to service_role;

select 'key_replacements prête' as resultat;
