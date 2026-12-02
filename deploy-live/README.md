# Copies exactes de ce qui est en ligne (quand en ligne ≠ un commit de site/ ou supabase/)

La « fête » (commit 54ded8f : feux d'artifice à l'arrivée d'une clé) n'est PAS en ligne.
- `boutique-index.ts` = fonction boutique en ligne = 78bb15e + clé verrouillée + ventes manuelles (lien/clé libérés par l'admin), sans la fête.
  Depuis le 02/12/2026 : + emails reçus en HTML (SQL 78, boîte de réception « comme dans Gmail »).
- `commande.html` = page commande en ligne = site/commande.html sans le diff de 54ded8f.

Quand Cheikh valide la fête : déployer supabase/functions/boutique/index.ts et site/commande.html de la branche, puis supprimer ce dossier.
