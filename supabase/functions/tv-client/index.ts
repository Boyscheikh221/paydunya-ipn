// ============================================================
// Fonction "tv-client" (PUBLIQUE) : page client /appareil de
// notre application TV. Le client ouvre SON appareil avec
// l'identifiant + la clé affichés dans l'application (ou via le QR code),
// donne son e-mail, gère jusqu'à 5 playlists nommées et peut les verrouiller (PIN).
// Supabase > Edge Functions > nom : tv-client — "Verify JWT" désactivé.
// Toute la sécurité (clé exacte, PIN, anti-devinette, limite de 5 playlists)
// est dans les fonctions SQL tv_client_* (supabase_tv_public.sql),
// appelables seulement avec la clé service_role de cette fonction.
// ============================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, authorization, apikey",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const str = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);

function clientIp(req: Request): string {
  const h = req.headers;
  const ip = h.get("cf-connecting-ip") || (h.get("x-forwarded-for") || "").split(",")[0] || h.get("x-real-ip") || "inconnue";
  return ip.trim().slice(0, 64);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ ok: false, error: "bad_input" }, 405);
  let b: Record<string, unknown>;
  try { b = await req.json(); } catch (_) { return json({ ok: false, error: "bad_input" }, 400); }

  const ip = clientIp(req);
  const id = str(b.device_id, 64);
  const key = str(b.device_key, 128);
  let rpc: string, args: Record<string, unknown>;

  const pid = b.playlist_id ? str(b.playlist_id, 64) : null;
  const pin = str(b.pin, 8);
  switch (b.action) {
    case "open":
      rpc = "tv_client_open";
      args = { p_ip: ip, p_device_id: id, p_device_key: key, p_register: b.register === true, p_email: str(b.email, 254), p_consent: b.consent === true };
      break;
    case "set_email":
      rpc = "tv_client_set_email";
      args = { p_ip: ip, p_device_id: id, p_device_key: key, p_email: str(b.email, 254), p_consent: b.consent === true };
      break;
    case "playlist_save":
      rpc = "tv_client_playlist_save";
      args = { p_ip: ip, p_device_id: id, p_device_key: key, p_playlist_id: pid, p_name: str(b.name, 80), p_url: str(b.url, 1000), p_epg: str(b.epg, 1000), p_locked: b.locked === true, p_pin: pin };
      break;
    case "playlist_reveal":
      rpc = "tv_client_playlist_reveal";
      args = { p_ip: ip, p_device_id: id, p_device_key: key, p_playlist_id: pid, p_pin: pin };
      break;
    case "playlist_delete":
      rpc = "tv_client_playlist_delete";
      args = { p_ip: ip, p_device_id: id, p_device_key: key, p_playlist_id: pid, p_pin: pin };
      break;
    case "latest_apk": { // adresse de la dernière version de l'application (utilisée par licenceoff.com/app)
      const { data: rel } = await db.rpc("get_latest_app_release");
      const row = Array.isArray(rel) ? rel[0] : rel;
      const url = String(row?.apk_url ?? "");
      if (!/^https:\/\/\S+$/.test(url)) return json({ ok: false, error: "none" }, 404);
      return json({ ok: true, url, version: row?.version_name ?? null });
    }
    case "review": // avis laissé depuis le QR code /avis?device_id=… (publié seulement après validation dans l'admin)
      if (str(b.website, 100)) return json({ ok: true }); // champ piège pour les robots
      rpc = "app_review_submit";
      args = { p_ip: ip, p_device_id: id, p_rating: Math.round(Number(b.rating)), p_name: str(b.name, 40), p_comment: str(b.comment, 1000) };
      break;
    default:
      return json({ ok: false, error: "bad_input" }, 400);
  }

  const { data, error } = await db.rpc(rpc, args);
  if (error) {
    console.error("tv-client", rpc, error.message);
    return json({ ok: false, error: "server" }, 500);
  }
  return json(data);
});
