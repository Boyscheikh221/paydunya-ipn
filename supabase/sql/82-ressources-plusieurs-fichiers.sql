-- =====================================================================
-- 82 — Ressources gratuites : plusieurs fichiers ou liens par ressource (16/12/2026)
--   Une ressource peut être : un fichier (espace privé), un lien externe (Drive, GitHub…),
--   ou un « dossier » = plusieurs fichiers / liens (jusqu'à 10), chacun avec son nom.
--   items = [{ "label": "Guide PDF", "path": "guide.pdf" ou "https://..." }, ...]
--   file_path reste le 1er élément (compatibilité). Vide = on utilise file_path seul.
--   Aucun email envoyé. Peut être relancé sans risque.
--   À coller dans Supabase > SQL Editor > Run.
-- =====================================================================
alter table public.resources add column if not exists items jsonb not null default '[]'::jsonb;
select 'ok — ressources : plusieurs fichiers' as resultat;
