-- ============================================================
-- 71 : Catégorie « Jeux vidéo » > « PlayStation 5 » + produit « Grand Theft Auto VI - Jeu PS5 » (29/11/2026)
-- Demande de Cheikh. Texte de l'annonce repris tel qu'il l'a donné.
-- • Les 2 catégories et le produit sont créés MASQUÉS (active = false) : rien n'apparaît sur le site
--   tant que Cheikh n'a pas donné le prix et l'image et dit OK.
-- • Prix provisoire : 0 FCFA (à remplacer dans l'admin, Produits).
-- • Livraison « manuelle » : Cheikh remet lui-même le code (1 code par jeu vendu).
-- À coller dans Supabase > SQL Editor > Run. Peut être relancé sans risque (pas de doublon).
-- ============================================================
insert into public.categories (slug, name, sort, active, parent_id, description)
select 'jeux-video', 'Jeux vidéo', 6, false, null,
  'Jeux vidéo PlayStation 5 en code officiel, à activer sur le PlayStation Store. Paiement Wave ou Orange Money.'
where not exists (select 1 from public.categories where slug = 'jeux-video');

insert into public.categories (slug, name, sort, active, parent_id, description)
select 'jeux-ps5', 'PlayStation 5', 1, false, (select id from public.categories where slug = 'jeux-video'),
  'Jeux PS5 en code de téléchargement officiel, à activer sur le PlayStation Store.'
where not exists (select 1 from public.categories where slug = 'jeux-ps5');

insert into public.products (slug, name, category_id, delivery_type, active, price_fcfa, sku, sort, stock_qty, description, seo_title, seo_description)
select 'gta-6-ps5', $q$Grand Theft Auto VI - Jeu PS5$q$,
  (select id from public.categories where slug = 'jeux-ps5'), 'manual', false, 0, 'PS5GTAVISTD', 1, null,
$q$Vice City, États-Unis.

Jason et Lucia ont toujours su que la vie ne leur ferait pas de cadeau. Mais lorsque les choses tournent mal, ils découvrent le côté obscur de la région la plus ensoleillée d'Amérique, et se retrouvent au cœur d'un complot criminel qui s'étend dans tout l'État de Leonida. Ils devront plus que jamais compter l'un sur l'autre pour espérer s'en sortir vivants.

La boîte de ce produit ne contiendra qu'un code de téléchargement. Aucun disque ne sera inclus dans la boîte. Grand Theft Auto VI sera jouable à partir du 19 novembre 2026.

Caractéristiques :
• Plateforme : PlayStation 5
• Format : Code dans la boîte
• Code à activer sur : PlayStation Store
• Genre : Action / Aventure
• Nombre de joueurs : 1 joueur
• Date de sortie : 19 novembre 2026
• PEGI : 18
• Développeur : Rockstar Games
• Éditeur : Rockstar Games

Informations produit :
• Marque : ROCKSTAR GAMES
• Licence : GTA
• Nom du produit : Grand Theft Auto VI - Jeu PS5
• Catégorie : JEU PLAYSTATION 5
• M-PID : PS5GTAVISTD$q$,
$q$GTA 6 PS5 (Grand Theft Auto VI) – Code officiel | licenceoff.com$q$,
$q$Grand Theft Auto VI pour PS5 : code de téléchargement officiel à activer sur le PlayStation Store. PEGI 18, Rockstar Games. Paiement Wave ou Orange Money.$q$
where not exists (select 1 from public.products where slug = 'gta-6-ps5');

select p.slug, p.name, p.price_fcfa, p.active, p.delivery_type, p.sku, c.name as categorie, c.active as cat_active, pc.name as parent
  from public.products p left join public.categories c on c.id = p.category_id left join public.categories pc on pc.id = c.parent_id
 where p.slug = 'gta-6-ps5';
