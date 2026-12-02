-- =====================================================================
-- 78 — Boîte de réception « comme dans Gmail » (02/12/2026)
--   Demande de Cheikh : dans l'admin (onglet Messages), voir les emails reçus avec leurs vrais
--   boutons, couleurs et logos, au lieu de longs liens en texte.
--   Ajoute la colonne body_html (version HTML de l'email). Seuls les emails reçus APRÈS
--   la mise en ligne l'auront ; les anciens restent en texte.
--   PRIVÉ : lue seulement par la fonction admin (service_role). Aucun email n'est envoyé par ce fichier.
-- À coller dans Supabase > SQL Editor > Run. Peut être relancé sans risque.
-- =====================================================================
alter table public.inbox_messages add column if not exists body_html text;
grant all on table public.inbox_messages to service_role;
