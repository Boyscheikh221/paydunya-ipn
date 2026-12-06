-- ============================================================
-- 79 : Sous-catégorie « Montage vidéo » (dans Logiciels) + produit « Movavi Video Editor » (06/12/2026)
-- Demande de Cheikh. Texte réécrit avec « nous / notre », entités HTML nettoyées.
-- • La sous-catégorie et le produit sont créés MASQUÉS (active = false) : rien n'apparaît sur le site
--   tant que Cheikh n'a pas donné le prix et l'image et dit OK.
-- • Prix provisoire : 0 FCFA (à remplacer dans l'admin, Produits).
-- • Livraison : logiciel seul (fichier .msi, pas de clé), lien envoyé à la main par Cheikh
--   (delivery_type = 'file' + manual_link = true → la commande attend « 📎 Envoyer le lien »).
-- À coller dans Supabase > SQL Editor > Run. Peut être relancé sans risque (pas de doublon).
-- ============================================================
insert into public.categories (slug, name, sort, active, parent_id, description)
select 'montage-video', 'Montage vidéo', 5, false, (select id from public.categories where slug = 'logiciels'),
  'Logiciels de montage vidéo simples et complets pour créer, monter et partager vos vidéos. Paiement Wave ou Orange Money.'
where not exists (select 1 from public.categories where slug = 'montage-video');

insert into public.products (slug, name, category_id, delivery_type, manual_link, two_step, active, price_fcfa, sort, stock_qty,
                             description, seo_title, seo_description)
select 'movavi-video-editor', $q$Movavi Video Editor$q$,
  (select id from public.categories where slug = 'montage-video'), 'file', true, false, false, 0, 1, null,
$q$Faites des vidéos. Créez. Inspirez.

Movavi Video Editor est l'outil idéal pour donner vie à vos idées et les partager avec le monde entier. Sublimez vos vidéos avec des effets spéciaux, l'animation par images clés et des introductions toutes prêtes. Grâce à la chroma key (fond vert), changez facilement l'arrière-plan de vos clips. Son interface claire et soignée est si simple qu'il n'y a presque rien à apprendre.

Contrairement aux logiciels professionnels complexes, Movavi Video Editor ne cache pas ses nombreuses possibilités derrière des couches d'onglets et de menus : tout est à portée de main pour vous aider à créer.

Pourquoi nous vous le recommandons :
• Interface simple et commandes intuitives, là où les logiciels professionnels demandent des réglages compliqués
• Environ 20 minutes pour réaliser une vidéo de bout en bout, sans long apprentissage
• Un travail fluide qui vous laisse le plaisir de créer vos films

Plus qu'un simple éditeur vidéo, c'est un véritable atelier de création : une foule d'options de montage pour dynamiser vos vidéos (réseaux sociaux, souvenirs de famille, cérémonies, présentations d'entreprise).

Caractéristiques :
• Format : fichier d'installation .msi pour Windows
• Langues : multilingue (dont le français)

Configuration requise :
• Système : Windows 7, 8, 10 ou 11, 64 bits
• Processeur : Intel ou AMD 2 GHz ou plus
• Mémoire vive (RAM) : 4 Go ou plus
• Espace disque : 400 Mo libres ou plus
• Carte graphique : 1 Go de mémoire vidéo (VRAM) ou plus

Livraison :
Après la confirmation de votre paiement, nous vous envoyons par email le lien de téléchargement et le guide d'installation pas à pas.

Paiement : Wave ou Orange Money.
Assistance : besoin d'aide pour l'installation ? Écrivez-nous sur WhatsApp ou à contact@licenceoff.com, nous vous accompagnons.$q$,
$q$Movavi Video Editor – Logiciel de montage vidéo | licenceoff.com$q$,
$q$Movavi Video Editor pour Windows : montage vidéo simple, effets, chroma key, titres et transitions. Lien de téléchargement envoyé par email, paiement Wave ou Orange Money.$q$
where not exists (select 1 from public.products where slug = 'movavi-video-editor');

select p.slug, p.name, p.price_fcfa, p.active, p.delivery_type, p.manual_link, c.name as categorie, c.active as cat_active, pc.name as parent
  from public.products p left join public.categories c on c.id = p.category_id left join public.categories pc on pc.id = c.parent_id
 where p.slug = 'movavi-video-editor';
