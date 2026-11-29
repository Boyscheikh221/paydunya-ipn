-- =====================================================================
-- 73 — Services : textes au « nous » (comme le reste du site), au lieu de « je »
-- Remplace le texte des 4 pages services. À coller dans Supabase > SQL Editor > Run.
-- =====================================================================
update public.services set content = $c$Vos ventes, vos stocks et vos clients sont dans des fichiers Excel, un logiciel de caisse ou un cahier ? Nous les rassemblons, nous les nettoyons et nous les transformons en **tableaux de bord simples** qui répondent à vos vraies questions.

## Ce que nous pouvons faire pour vous
- **Tableau de bord de suivi** : chiffre d'affaires, ventes par produit, par mois, par vendeur, mis à jour facilement.
- **Nettoyage et organisation de vos fichiers** : doublons, erreurs de saisie, fichiers éparpillés réunis en un seul.
- **Analyse de vos clients** : qui achète, quoi, à quelle fréquence, quels clients vous perdez.
- **Rapport ponctuel** : une étude claire sur une question précise (rentabilité d'un produit, saison haute, etc.).

## Comment ça se passe
1. Vous remplissez le questionnaire ci-dessous (2 minutes).
2. Nous vous envoyons un devis gratuit par email, adapté à votre besoin.
3. Après votre accord, nous réalisons le travail et nous vous expliquons les résultats.

Vos données restent confidentielles : elles ne servent qu'à votre projet.$c$, updated_at = now() where slug = 'analyse-de-donnees';

update public.services set content = $c$Vous voulez plus d'appels, plus de messages WhatsApp ou plus de ventes ? Nous créons et gérons vos **publicités Google Ads**, pour que votre entreprise apparaisse quand vos futurs clients cherchent ce que vous vendez. Nous gérons aussi vos publicités **Facebook et Instagram**.

## Ce que nous faisons
- **Analyse de départ** : votre activité, vos concurrents, les mots que tapent vos clients.
- **Création des campagnes** : annonces, mots-clés, zone visée (Dakar, tout le Sénégal…), budget maîtrisé.
- **Suivi des résultats** : appels, messages, visites, ventes. Nous mesurons ce que rapporte chaque franc dépensé.
- **Optimisation chaque semaine** et un compte rendu clair, sans jargon.

## Comment ça se passe
1. Vous remplissez le questionnaire ci-dessous (2 minutes).
2. Nous vous envoyons un devis gratuit par email.
3. Après votre accord, nous lançons vos campagnes et nous vous tenons informé des résultats.

Le budget publicitaire (payé à Google ou à Meta) est séparé de notre prestation : nous vous conseillons le bon montant pour commencer.$c$, updated_at = now() where slug = 'google-ads';

update public.services set content = $c$Vous voulez être trouvé sur Google, présenter votre activité ou vendre en ligne ? Nous créons votre site **de A à Z**, comme celui sur lequel vous êtes : rapide, clair, et pensé d'abord pour le téléphone.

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
3. Après votre accord, nous vous montrons une première version, puis nous l'ajustons ensemble avant la mise en ligne.$c$, updated_at = now() where slug = 'creation-site-web';

update public.services set content = $c$Un site piraté, un compte Facebook volé ou des fichiers perdus coûtent cher. Nous vérifions les points faibles de votre entreprise **avant** qu'un problème arrive, et nous vous expliquons simplement comment les corriger.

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

Toutes les informations restent strictement confidentielles. Aucun test n'est fait sans votre autorisation.$c$, updated_at = now() where slug = 'audit-securite';

select slug, (content ~ '\m(Je|je) ') as reste_je from public.services order by sort;
