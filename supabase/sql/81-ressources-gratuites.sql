-- =====================================================================
-- 81 — Ressources gratuites à télécharger (11/12/2026)
--   • Page publique www.licenceoff.com/ressources (liste) et /ressources/<adresse> (fiche + formulaire).
--   • Le visiteur donne son nom + son email (+ case de consentement) : il reçoit par email un lien
--     de téléchargement personnel (même système que les logiciels : expiration, nombre de
--     téléchargements limité, révocable dans l'onglet Liens).
--   • Chaque demande est gardée dans resource_signups (onglet Ressources > Inscrits, et Clients
--     avec l'étiquette « 🎁 Ressource gratuite »).
--   • Les fichiers vont dans un espace de stockage PRIVÉ « ressources » (jamais d'adresse publique ;
--     le lien de téléchargement fabrique une adresse valable 10 minutes à chaque clic).
--   Aucun email n'est envoyé par ce fichier. Aucune ressource n'est créée (tout se fait dans l'admin).
--   À coller dans Supabase > SQL Editor > Run. Peut être relancé sans risque.
-- =====================================================================

create table if not exists public.resources (
  id              uuid primary key default gen_random_uuid(),
  slug            text unique not null,                  -- adresse : /ressources/<slug>
  title           text not null,
  short           text,                                  -- résumé (carte de la liste, Google)
  content         text,                                  -- texte de la fiche (petit Markdown, comme les pages)
  image_url       text,                                  -- image de couverture (espace public product-images)
  gallery         text[] not null default '{}',          -- jusqu'à 3 autres photos (comme une fiche produit)
  version         text,                                  -- ex. « 1.2 » (logiciel gratuit)
  platform        text,                                  -- ex. « Windows 10/11 », « Android », « Tous appareils »
  file_path       text,                                  -- fichier dans l'espace privé « ressources », ou lien https
  file_label      text,                                  -- ex. « PDF · 12 pages », affiché sur la fiche
  link_days       int  not null default 3  check (link_days between 1 and 30),       -- durée du lien envoyé
  max_downloads   int  not null default 3  check (max_downloads between 1 and 10),   -- téléchargements par lien
  published       boolean not null default false,
  sort            int not null default 0,
  seo_title       text,
  seo_description text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
alter table public.resources enable row level security;
revoke all on public.resources from anon, authenticated;
grant all on public.resources to service_role;

create table if not exists public.resource_signups (
  id             uuid primary key default gen_random_uuid(),
  resource_id    uuid references public.resources(id) on delete set null,
  resource_title text not null,
  name           text not null,
  email          text not null,
  offers_optin   boolean not null default false,          -- vrai : la case unique couvre aussi nos offres (désinscription / suppression en un clic)
  consent_text   text,                                    -- texte exact de la case cochée (preuve du consentement)
  status         text not null default 'sent' check (status in ('sent','failed','blocked')),
  download_id    uuid,
  erase_token    text unique not null default replace(gen_random_uuid()::text, '-', ''), -- bouton « Supprimer mes données » des emails
  ip             text,
  user_agent     text,
  created_at     timestamptz not null default now()
);
create index if not exists resource_signups_time_idx  on public.resource_signups (created_at desc);
create index if not exists resource_signups_email_idx on public.resource_signups (email, created_at desc);
create index if not exists resource_signups_ip_idx    on public.resource_signups (ip, created_at desc);
alter table public.resource_signups enable row level security;
revoke all on public.resource_signups from anon, authenticated;
grant all on public.resource_signups to service_role;

-- lien de téléchargement d'une ressource (pas de commande, pas de produit)
alter table public.downloads add column if not exists resource_id uuid references public.resources(id) on delete set null;
create index if not exists downloads_resource_idx on public.downloads (resource_id);

-- espace de stockage privé pour les fichiers des ressources (50 Mo max par fichier, offre gratuite)
insert into storage.buckets (id, name, public, file_size_limit)
values ('ressources', 'ressources', false, 52428800)
on conflict (id) do update set public = false;

select 'ok — ressources gratuites (tables, lien de téléchargement, stockage privé)' as resultat,
       (select public from storage.buckets where id = 'ressources') as ressources_public_doit_etre_false;
