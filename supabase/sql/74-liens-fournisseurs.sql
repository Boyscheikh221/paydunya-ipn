-- =====================================================================
-- 74 — Liens fournisseurs (« où trouver la clé ») sur chaque produit (29/11/2026)
--   Pour les produits que nous traitons à la main (GTA VI, MS Project, antivirus…), Cheikh enregistre
--   dans l'admin > Produits un ou plusieurs liens vers ses fournisseurs, chacun avec un nom.
--   Dans l'admin > Commandes, chaque article de ce produit affiche ces liens (clic = nouvel onglet).
--   PRIVÉ : table lue seulement par la fonction admin (service_role). Jamais par le site public,
--   la fonction boutique, les emails ou les visiteurs (aucun droit pour anon / authenticated).
--   Aucun email n'est envoyé par ce fichier.
-- À coller dans Supabase > SQL Editor > Run. Peut être relancé sans risque.
-- =====================================================================
create table if not exists public.product_sources (
  id          uuid primary key default gen_random_uuid(),
  product_id  uuid not null references public.products(id) on delete cascade,
  label       text not null default '',
  url         text not null check (url ~* '^https?://[^\s]+$'),
  sort        int not null default 0,
  created_at  timestamptz not null default now()
);
create index if not exists product_sources_product_idx on public.product_sources (product_id, sort);
alter table public.product_sources enable row level security;
revoke all on public.product_sources from anon, authenticated;
grant all on public.product_sources to service_role;
