-- =====================================================================
-- 72 — Services sur devis (Analyse de données, Google Ads)
--   • 4 services : Analyse de données, Google Ads et Facebook Ads, Création de site web, Audit de sécurité.
--   • certificat et réalisations (portfolio) : facultatifs, à remplir plus tard dans l'admin (cachés tant qu'ils sont vides).
--   • table services : une page par service (www.licenceoff.com/services/<adresse>), texte, certificat,
--     questionnaire (liste de questions) ; modifiable dans l'admin, onglet Services.
--   • table service_requests : les demandes de devis envoyées par le questionnaire.
--   • un produit caché « Prestation — … » par service, pour faire le devis (onglet Devis) puis la commande et la facture.
-- Pas de prix affiché : le client remplit le questionnaire, Cheikh envoie le devis par email.
-- À coller dans Supabase > SQL Editor > Run. Peut être relancé sans risque.
-- =====================================================================

create table if not exists public.services (
  id              uuid primary key default gen_random_uuid(),
  slug            text unique not null,                  -- adresse : /services/<slug>
  title           text not null,
  short           text,                                  -- résumé (carte de la page Services, Google)
  content         text,                                  -- texte de la page (petit Markdown, comme les pages)
  icon            text not null default 'chart',         -- chart | megaphone | code | shield
  image_url       text,
  cert_title      text,                                  -- ex. Certificat professionnel Google Ads
  cert_issuer     text,                                  -- ex. Google, sur Coursera
  cert_image_url  text,                                  -- photo du certificat
  cert_url        text,                                  -- lien de vérification (Coursera…)
  portfolio       text,                                  -- réalisations (petit Markdown : textes, liens, images)
  questions       jsonb not null default '[]',           -- [{label, type: text|long|one|many, options:[], required}]
  product_id      uuid references public.products(id) on delete set null, -- produit caché utilisé dans les devis
  published       boolean not null default false,
  sort            int not null default 0,
  seo_title       text,
  seo_description text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
alter table public.services enable row level security;
alter table public.services add column if not exists portfolio text;

create table if not exists public.service_requests (
  id            uuid primary key default gen_random_uuid(),
  ref           text unique not null,                    -- ex. SV-2611-7KQ3P (donné au client)
  service_id    uuid references public.services(id) on delete set null,
  service_title text not null,
  name          text not null,
  company       text,
  email         text not null,
  phone         text,
  deadline      text,
  answers       jsonb not null default '[]',             -- [{q, a}] : réponses au questionnaire
  message       text,
  status        text not null default 'new' check (status in ('new','talking','quoted','won','lost')),
  quote_id      uuid references public.quotes(id) on delete set null,
  admin_note    text,
  ip            text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists service_requests_time_idx on public.service_requests (created_at desc);
create index if not exists service_requests_status_idx on public.service_requests (status);
alter table public.service_requests enable row level security;

revoke all on table public.services, public.service_requests from anon, authenticated;
grant select, insert, update, delete on public.services, public.service_requests to service_role;

-- devis : lien vers la demande d'origine
alter table public.quotes add column if not exists request_id uuid references public.service_requests(id) on delete set null;

-- produits cachés (brouillons, jamais visibles dans la boutique) pour les lignes de devis
insert into public.products (name, slug, price_fcfa, delivery_type, active, description)
select 'Prestation — Analyse de données', 'prestation-analyse-de-donnees', 0, 'manual', false,
       'Produit interne pour les devis du service Analyse de données (ne pas publier).'
where not exists (select 1 from public.products where slug = 'prestation-analyse-de-donnees');
insert into public.products (name, slug, price_fcfa, delivery_type, active, description)
select 'Prestation — Site web', 'prestation-site-web', 0, 'manual', false,
       'Produit interne pour les devis du service Création de site web (ne pas publier).'
where not exists (select 1 from public.products where slug = 'prestation-site-web');
insert into public.products (name, slug, price_fcfa, delivery_type, active, description)
select 'Prestation — Audit de sécurité', 'prestation-audit-securite', 0, 'manual', false,
       'Produit interne pour les devis du service Audit de sécurité (ne pas publier).'
where not exists (select 1 from public.products where slug = 'prestation-audit-securite');
insert into public.products (name, slug, price_fcfa, delivery_type, active, description)
select 'Prestation — Campagnes Google Ads', 'prestation-google-ads', 0, 'manual', false,
       'Produit interne pour les devis du service Google Ads (ne pas publier).'
where not exists (select 1 from public.products where slug = 'prestation-google-ads');

-- ---------- Service 1 : Analyse de données ----------
insert into public.services (slug, title, short, icon, sort, published, cert_title, cert_issuer, product_id, seo_title, seo_description, content, questions)
select 'analyse-de-donnees', 'Analyse de données',
  'Transformez vos fichiers Excel et vos chiffres de ventes en tableaux de bord clairs, pour décider plus vite.',
  'chart', 1, true,
  'Certificat de Data Analyst', 'Formation universitaire',
  (select id from public.products where slug = 'prestation-analyse-de-donnees'),
  'Analyse de données et tableaux de bord à Dakar — licenceoff.com',
  'Tableaux de bord, nettoyage de fichiers Excel, analyse des ventes et des clients pour les entreprises au Sénégal. Devis gratuit par email.',
$c$Vos ventes, vos stocks et vos clients sont dans des fichiers Excel, un logiciel de caisse ou un cahier ? Nous les rassemblons, nous les nettoyons et nous les transformons en **tableaux de bord simples** qui répondent à vos vraies questions.

## Ce que nous pouvons faire pour vous
- **Tableau de bord de suivi** : chiffre d'affaires, ventes par produit, par mois, par vendeur, mis à jour facilement.
- **Nettoyage et organisation de vos fichiers** : doublons, erreurs de saisie, fichiers éparpillés réunis en un seul.
- **Analyse de vos clients** : qui achète, quoi, à quelle fréquence, quels clients vous perdez.
- **Rapport ponctuel** : une étude claire sur une question précise (rentabilité d'un produit, saison haute, etc.).

## Comment ça se passe
1. Vous remplissez le questionnaire ci-dessous (2 minutes).
2. Nous vous envoyons un devis gratuit par email, adapté à votre besoin.
3. Après votre accord, nous réalisons le travail et nous vous expliquons les résultats.

Vos données restent confidentielles : elles ne servent qu'à votre projet.$c$,
$q$[
 {"label":"Que voulez-vous faire ?","type":"many","required":true,"options":["Un tableau de bord de suivi","Nettoyer et organiser mes fichiers","Analyser mes clients","Un rapport sur une question précise","Autre"]},
 {"label":"Où sont vos données aujourd'hui ?","type":"many","required":true,"options":["Excel","Google Sheets","Logiciel de caisse ou de gestion","Base de données","Sur papier","Je ne sais pas"]},
 {"label":"Quelle quantité de données, environ ?","type":"one","required":false,"options":["Moins de 1 000 lignes","De 1 000 à 50 000 lignes","Plus de 50 000 lignes","Je ne sais pas"]},
 {"label":"Votre secteur d'activité","type":"text","required":false,"options":[]},
 {"label":"Budget prévu pour cette prestation","type":"one","required":false,"options":["Moins de 50 000 FCFA","50 000 à 150 000 FCFA","150 000 à 500 000 FCFA","Plus de 500 000 FCFA","Je ne sais pas encore"]}
]$q$::jsonb
where not exists (select 1 from public.services where slug = 'analyse-de-donnees');

-- ---------- Service 2 : Google Ads ----------
insert into public.services (slug, title, short, icon, sort, published, cert_title, cert_issuer, product_id, seo_title, seo_description, content, questions)
select 'google-ads', 'Campagnes Google Ads et Facebook Ads',
  'Des clients qui vous trouvent sur Google au moment où ils vous cherchent. Création et suivi de vos campagnes, aussi sur Facebook et Instagram.',
  'megaphone', 2, true,
  'Certificat professionnel Google Ads', 'Google, sur Coursera',
  (select id from public.products where slug = 'prestation-google-ads'),
  'Gestion de campagnes Google Ads au Sénégal — licenceoff.com',
  'Création et gestion de vos publicités Google Ads (et Facebook / Instagram) pour plus d''appels, de messages et de ventes. Certifié Google Ads. Devis gratuit.',
$c$Vous voulez plus d'appels, plus de messages WhatsApp ou plus de ventes ? Nous créons et gérons vos **publicités Google Ads**, pour que votre entreprise apparaisse quand vos futurs clients cherchent ce que vous vendez. Nous gérons aussi vos publicités **Facebook et Instagram**.

## Ce que nous faisons
- **Analyse de départ** : votre activité, vos concurrents, les mots que tapent vos clients.
- **Création des campagnes** : annonces, mots-clés, zone visée (Dakar, tout le Sénégal…), budget maîtrisé.
- **Suivi des résultats** : appels, messages, visites, ventes. Nous mesurons ce que rapporte chaque franc dépensé.
- **Optimisation chaque semaine** et un compte rendu clair, sans jargon.

## Comment ça se passe
1. Vous remplissez le questionnaire ci-dessous (2 minutes).
2. Nous vous envoyons un devis gratuit par email.
3. Après votre accord, nous lançons vos campagnes et nous vous tenons informé des résultats.

Le budget publicitaire (payé à Google ou à Meta) est séparé de notre prestation : nous vous conseillons le bon montant pour commencer.$c$,
$q$[
 {"label":"Sur quelles plateformes ?","type":"many","required":true,"options":["Google (recherche, YouTube, Maps)","Facebook et Instagram","Je ne sais pas, conseillez-moi"]},
 {"label":"Votre objectif principal","type":"one","required":true,"options":["Plus d'appels ou de messages WhatsApp","Plus de ventes sur mon site","Plus de visites dans ma boutique","Faire connaître ma marque","Autre"]},
 {"label":"Avez-vous un site internet ?","type":"one","required":true,"options":["Oui","Non","Seulement une page Facebook ou Instagram"]},
 {"label":"Avez-vous déjà fait de la publicité en ligne ?","type":"one","required":false,"options":["Non, jamais","Oui, moi-même","Oui, avec une agence ou un prestataire"]},
 {"label":"Zone visée","type":"text","required":false,"options":[]},
 {"label":"Budget publicitaire par mois (payé à Google ou Meta)","type":"one","required":false,"options":["Moins de 50 000 FCFA","50 000 à 150 000 FCFA","150 000 à 500 000 FCFA","Plus de 500 000 FCFA","Je ne sais pas encore"]}
]$q$::jsonb
where not exists (select 1 from public.services where slug = 'google-ads');

-- ---------- Service 3 : Création de site web ----------
insert into public.services (slug, title, short, icon, sort, published, product_id, seo_title, seo_description, content, questions)
select 'creation-site-web', 'Création de site web',
  'Un site rapide, beau sur téléphone et bien placé sur Google : site vitrine, boutique en ligne avec paiement Wave et Orange Money, ou refonte.',
  'code', 3, true,
  (select id from public.products where slug = 'prestation-site-web'),
  'Création de site web et boutique en ligne au Sénégal — licenceoff.com',
  'Site vitrine, boutique en ligne avec Wave et Orange Money, blog, référencement Google. Création ou refonte de site à Dakar. Devis gratuit par email.',
$c$Vous voulez être trouvé sur Google, présenter votre activité ou vendre en ligne ? Nous créons votre site **de A à Z**, comme celui sur lequel vous êtes : rapide, clair, et pensé d'abord pour le téléphone.

## Ce que nous pouvons créer
- **Site vitrine** : présentation de votre entreprise, vos services, vos contacts et un bouton WhatsApp.
- **Boutique en ligne** : catalogue, panier, paiement Wave et Orange Money, suivi des commandes.
- **Blog et pages faciles à modifier** : vous changez vos textes et vos photos vous-même.
- **Refonte** d'un site existant, plus moderne et plus rapide.

## Inclus dans chaque site
- Adapté aux téléphones, tablettes et ordinateurs.
- Bases du référencement Google : adresses lisibles, titres, plan du site.
- Mise en ligne sur votre nom de domaine, et explications pour vous en servir.

## Comment ça se passe
1. Vous remplissez le questionnaire ci-dessous (2 minutes).
2. Nous vous envoyons un devis gratuit par email.
3. Après votre accord, nous vous montrons une première version, puis nous l'ajustons ensemble avant la mise en ligne.$c$,
$q$[
 {"label":"Quel type de site ?","type":"one","required":true,"options":["Site vitrine (présentation)","Boutique en ligne","Blog ou site d'actualités","Site de réservation ou de rendez-vous","Refonte d'un site existant","Autre"]},
 {"label":"Fonctions souhaitées","type":"many","required":false,"options":["Paiement Wave / Orange Money","Bouton WhatsApp","Formulaire de contact","Blog","Espace client","Plusieurs langues","Je ne sais pas"]},
 {"label":"Combien de pages, environ ?","type":"one","required":false,"options":["1 à 5 pages","6 à 15 pages","Plus de 15 pages","Je ne sais pas"]},
 {"label":"Avez-vous déjà un nom de domaine (ex. monentreprise.com) ?","type":"one","required":true,"options":["Oui","Non","Je ne sais pas"]},
 {"label":"Avez-vous vos textes et vos photos ?","type":"one","required":false,"options":["Oui, tout est prêt","En partie","Non, j'ai besoin d'aide"]},
 {"label":"Un site que vous aimez (adresse), pour l'inspiration","type":"text","required":false,"options":[]},
 {"label":"Budget prévu pour le site","type":"one","required":false,"options":["Moins de 150 000 FCFA","150 000 à 300 000 FCFA","300 000 à 700 000 FCFA","Plus de 700 000 FCFA","Je ne sais pas encore"]}
]$q$::jsonb
where not exists (select 1 from public.services where slug = 'creation-site-web');

-- ---------- Service 4 : Audit de sécurité ----------
insert into public.services (slug, title, short, icon, sort, published, product_id, seo_title, seo_description, content, questions)
select 'audit-securite', 'Audit de sécurité',
  'Votre site, vos ordinateurs, votre Wi-Fi et vos comptes sont-ils bien protégés ? Un contrôle complet et un rapport clair avec les corrections à faire.',
  'shield', 4, true,
  (select id from public.products where slug = 'prestation-audit-securite'),
  'Audit de sécurité informatique à Dakar — licenceoff.com',
  'Audit de sécurité de votre site, de vos ordinateurs, de votre Wi-Fi et de vos comptes. Rapport clair et corrections. Entreprises au Sénégal. Devis gratuit.',
$c$Un site piraté, un compte Facebook volé ou des fichiers perdus coûtent cher. Nous vérifions les points faibles de votre entreprise **avant** qu'un problème arrive, et nous vous expliquons simplement comment les corriger.

## Ce que nous vérifions
- **Votre site internet** : mises à jour, mots de passe, sauvegardes, connexion sécurisée (https).
- **Vos ordinateurs et votre Wi-Fi** : antivirus, licences, comptes, mots de passe du réseau.
- **Vos comptes email et réseaux sociaux** : double authentification, accès partagés, récupération.
- **Vos sauvegardes** : existent-elles, et peut-on vraiment récupérer vos fichiers ?

## Ce que vous recevez
- Un **rapport clair**, classé par priorité : ce qui est urgent, ce qui peut attendre.
- Les corrections à faire, que nous pouvons réaliser pour vous si vous le souhaitez.

## Comment ça se passe
1. Vous remplissez le questionnaire ci-dessous (2 minutes).
2. Nous vous envoyons un devis gratuit par email.
3. Après votre accord **écrit**, nous réalisons l'audit (sur place à Dakar ou à distance) et nous vous remettons le rapport.

Toutes les informations restent strictement confidentielles. Aucun test n'est fait sans votre autorisation.$c$,
$q$[
 {"label":"Que faut-il vérifier ?","type":"many","required":true,"options":["Mon site internet","Ordinateurs et Wi-Fi du bureau","Comptes email et réseaux sociaux","Sauvegardes","Caméras de surveillance","Je ne sais pas, conseillez-moi"]},
 {"label":"Combien d'ordinateurs dans l'entreprise ?","type":"one","required":false,"options":["1 à 5","6 à 20","Plus de 20","Aucun"]},
 {"label":"Avez-vous eu un problème récemment ?","type":"one","required":true,"options":["Non, c'est de la prévention","Oui, piratage ou virus","Oui, perte de données","Oui, autre problème"]},
 {"label":"Où faire l'audit ?","type":"one","required":false,"options":["Sur place, à Dakar","À distance","Peu importe"]},
 {"label":"Adresse de votre site (s'il y en a un)","type":"text","required":false,"options":[]},
 {"label":"Budget prévu pour l'audit","type":"one","required":false,"options":["Moins de 50 000 FCFA","50 000 à 150 000 FCFA","150 000 à 500 000 FCFA","Plus de 500 000 FCFA","Je ne sais pas encore"]}
]$q$::jsonb
where not exists (select 1 from public.services where slug = 'audit-securite');

-- les produits cachés ne doivent jamais apparaître dans la boutique
update public.products set active = false where slug like 'prestation-%' and delivery_type = 'manual' and price_fcfa = 0 and active;

select slug, title, published, (product_id is not null) as produit_devis from public.services order by sort;
