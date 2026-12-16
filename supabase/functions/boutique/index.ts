// ============================================================
// Fonction "boutique" (PUBLIQUE) : catalogue, fiche produit,
// commande (panier à plusieurs articles), suivi de commande,
// blog, FAQ et statistiques de visites.
// Supabase > Edge Functions > nom : boutique — "Verify JWT" désactivé.
// Les clés / identifiants ne sortent ici QUE pour le client qui
// possède le lien secret de SA commande payée.
// ============================================================
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type, authorization, apikey",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

// ================= Journal (table app_logs, onglet « Journal » de l'admin) =================
// Jamais de clé ni de secret : les champs sensibles sont masqués avant l'écriture.
const SECRET_RE = /key|token|secret|password|passwd|authorization|cle|serial|apikey/i;
function cleanDetail(v: unknown, depth = 0): unknown {
  if (v == null) return v;
  if (typeof v === "string") return v.replace(/Bearer\s+\S+/gi, "Bearer ***").replace(/\b(re|sk|pk|live|test)_[A-Za-z0-9_-]{8,}/g, "***").slice(0, 800);
  if (typeof v !== "object") return v;
  if (depth > 3) return "…";
  if (Array.isArray(v)) return v.slice(0, 20).map((x) => cleanDetail(x, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, 30)) out[k] = SECRET_RE.test(k) ? "***" : cleanDetail(x, depth + 1);
  return out;
}
async function logEvent(level: "info" | "warn" | "error", source: string, message: string, detail?: unknown, orderRef?: string | null) {
  if (level === "error") console.error(source, message);
  try {
    const d = detail instanceof Error ? { erreur: detail.message, pile: String(detail.stack ?? "").slice(0, 800) } : detail;
    await db.from("app_logs").insert({ level, source, message: String(message).slice(0, 300), detail: d === undefined ? null : cleanDetail(d), order_ref: orderRef ?? null });
  } catch (_) { /* le journal ne doit jamais bloquer la boutique */ }
}

function newToken(n = 24): string {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
// Référence lisible : LO-2611-7KQ3P (sans 0/O/1/I)
function newRef(): string {
  const abc = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const b = new Uint8Array(5);
  crypto.getRandomValues(b);
  const d = new Date();
  const dm = String(d.getUTCDate()).padStart(2, "0") + String(d.getUTCMonth() + 1).padStart(2, "0");
  return "LO-" + dm + "-" + Array.from(b, (x) => abc[x % abc.length]).join("");
}
const str = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max);
const STOCK_TYPES = ["key", "key_file", "stock"];
const PRODUCT_FIELDS = "id, slug, name, description, image_url, gallery, image_alts, price_fcfa, compare_price_fcfa, delivery_type, featured, sort, category_id, stock_qty, sku, seo_title, seo_description";

// ================= Origine de la commande (pub Facebook, Google Ads, WhatsApp…) =================
const SITE_CHANNELS = ["google_ads", "facebook_ads", "facebook", "google", "whatsapp", "direct", "autre"];
// deno-lint-ignore no-explicit-any
function originOf(o: any) {
  const clean = (v: unknown, n: number) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, n) || null;
  const ch = SITE_CHANNELS.includes(String(o?.ch)) ? String(o.ch) : "direct";
  return { channel: ch, campaign: clean(o?.camp, 80), utm_source: clean(o?.src, 60), utm_medium: clean(o?.med, 30) };
}

// ================= Email automatique de livraison (Resend) =================
// Secrets : RESEND_API_KEY (obligatoire pour envoyer), RESEND_FROM (facultatif,
// ex. « licenceoff <commandes@licenceoff.com> »), SITE_URL, WHATSAPP_NUMBER (facultatif).
// Sans RESEND_API_KEY, rien n'est envoyé et la boutique marche normalement.
// Modèles : table email_templates (un modèle par produit, sinon le modèle par défaut).
// Variables utilisables dans un modèle :
//   {prenom} {nom} {commande} {total} {produits} {cles} {bouton} {lien_commande} {whatsapp}
//   + pour l'email d'installation (livraison en 2 temps) : {bouton_installation} {lien_installation}
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const fcfaTxt = (n: number) => new Intl.NumberFormat("fr-FR").format(n).replace(/[\s\u202f]/g, "\u00a0") + "\u00a0FCFA"; // espaces insécables : « 15 000 FCFA » ne se coupe jamais
// prénom pour « Bonjour Moussa, » ; nom absent ou par défaut (« Client », « Client WhatsApp »…) → « Bonjour, »
const firstName = (n: unknown) => { const t = String(n ?? "").trim(); return /^(client( (whatsapp|facebook|wa|fb))?|inconnu|n\/a)?$/i.test(t) ? "" : t.split(/\s+/)[0]; };
const hello = (n: unknown) => { const f = firstName(n); return "Bonjour" + (f ? " " + f : "") + ","; };
const SLOGAN = "licenceoff.com — Solutions numériques rapides et fiables";
// Windows 10 / 11 (pas Server) : déjà installé sur la plupart des PC → le bouton dit « recevoir ma clé », pas « j'ai fini l'installation »
const isWindowsDesktop = (items: { product_name?: string }[]) => items.length > 0 && items.every((i) => /windows\s*(10|11)\b/i.test(String(i.product_name ?? "")) && !/server|office|pack/i.test(String(i.product_name ?? "")));
const EM = { B: "#1E4FB8", N: "#0F2A6B", O: "#F5A21B", C: "#FBF7EE" };

type Tpl = { id: string | null; subject: string; body: string };
// durée réelle du lien de téléchargement (LINK_DAYS = 7 ; nouvel essai possible 30 min si le téléchargement coupe)
const LINK_TXT = "Le lien est valable 7 jours, pour un seul téléchargement (s'il coupe, recliquez dans les 30 minutes).";
const BUILTIN_TPL: Tpl = {
  id: null,
  subject: "Votre commande {commande} est prête",
  body: "Bonjour {prenom},\n\nMerci pour votre commande **{commande}** ({total}). Elle est prête !\n\n{produits}\n\n{cles}\n\n{bouton}\n\nGardez cet email : votre page de commande regroupe vos clés et vos téléchargements.\n\nBesoin d'aide pour installer ou activer ? Écrivez-nous sur WhatsApp.",
};

const BUILTIN_INSTALL_TPL: Tpl = {
  id: null,
  subject: "Installez votre logiciel — commande {commande}",
  body: "Bonjour {prenom},\n\nMerci pour votre commande **{commande}** ({total}). Votre paiement est bien reçu.\n\n**Étape 1 : téléchargez et installez le logiciel.** " + LINK_TXT + "\n\n{bouton}\n\n**Étape 2 : recevez votre clé de licence.** Une fois l'installation terminée, cliquez sur ce bouton. Il ne fonctionne qu'une fois.\n\n{bouton_installation}\n\nUn souci ? Écrivez-nous sur WhatsApp.",
};

// deno-lint-ignore no-explicit-any
type Item = any;
// deno-lint-ignore no-explicit-any
type Ctx = { o: any; items: Item[]; link: string; wa: string; install?: string };

// Compte (Office 365…) rangé dans le stock sous la forme « Identifiant : x | Mot de passe : y »
const acctParts = (v: string) => { const m = String(v ?? "").match(/^Identifiant : (.+?) \| Mot de passe : (.+)$/); return m ? [m[1], m[2]] : null; };
const keyBox = (v: string) => `<div style="font-family:Consolas,Menlo,monospace;font-weight:700;font-size:15px;background:#eff5ff;border:2px dashed ${EM.B};border-radius:8px;padding:10px 12px;margin:6px 0;word-break:break-all;color:${EM.N};-webkit-user-select:all;user-select:all">${esc(v)}</div>`;
// pack : chaque clé porte le nom du produit dont elle vient (ex. « Windows 11 Professionnel »)
// deno-lint-ignore no-explicit-any
const keyLabel = (i: Item, k: any) => k?.products?.name && k.products.name !== i.product_name ? String(k.products.name) : "";
function keysHtml(items: Item[]) {
  return items.map((i) => {
    const ks = (i.license_keys ?? []) as { key_value: string }[];
    if (!ks.length) return "";
    const label = i.delivery_type === "stock" ? "Vos identifiants" : ks.length > 1 ? "Vos clés d'activation" : "Votre clé d'activation";
    return `<div style="margin:10px 0"><div style="font-size:13px;color:#5b6b86">${label} — ${esc(i.product_name)} :</div>` +
      ks.map((k) => {
        const a = acctParts(k.key_value);
        const lbl = keyLabel(i, k);
        return (lbl ? `<div style="font-size:13px;color:#5b6b86;margin-top:8px;font-weight:700">${esc(lbl)}</div>` : "") +
          (a ? `<div style="font-size:13px;color:#5b6b86;margin-top:6px">Identifiant (adresse de connexion)</div>${keyBox(a[0])}<div style="font-size:13px;color:#5b6b86">Mot de passe</div>${keyBox(a[1])}` : keyBox(k.key_value));
      }).join("") + "</div>";
  }).join("");
}
function keysText(items: Item[]) {
  return items.filter((i) => (i.license_keys ?? []).length).map((i) => i.product_name + " :\n" + i.license_keys.map((k: { key_value: string }) => { const a = acctParts(k.key_value), lbl = keyLabel(i, k); return (lbl ? "  " + lbl + " :\n" : "") + (a ? "  Identifiant : " + a[0] + "\n  Mot de passe : " + a[1] : "  " + k.key_value); }).join("\n")).join("\n");
}
const productsHtml = (items: Item[]) => "<ul style=\"margin:6px 0;padding-left:20px\">" + items.map((i) => `<li><b>${i.quantity > 1 ? i.quantity + " × " : ""}${esc(i.product_name)}</b>${["key_file", "file"].includes(i.delivery_type) ? " — logiciel à télécharger depuis votre page de commande" : ""}${i.status === "to_process" ? " — notre équipe vous contacte sur WhatsApp" : ""}</li>`).join("") + "</ul>";
const productsText = (items: Item[]) => items.map((i) => "- " + (i.quantity > 1 ? i.quantity + " x " : "") + i.product_name).join("\n");
const installButtonHtml = (link: string, windows = false) => `<p style="text-align:center;margin:22px 0 6px"><a href="${esc(link)}" style="display:inline-block;background:#15803d;color:#fff;font-weight:800;text-decoration:none;padding:14px 22px;border-radius:10px">${windows ? "✅ Recevoir ma clé Windows" : "✅ J'ai fini l'installation : recevoir ma clé"}</a></p><p style="text-align:center;margin:0 0 14px;font-size:12px;color:#5b6b86">Bouton à usage unique</p>`;
// bouton « Assistance WhatsApp » (remplace le numéro de téléphone dans les signatures)
const waButtonHtml = (wa: string) => `<p style="margin:18px 0 12px"><a href="https://wa.me/${esc(wa)}" style="display:inline-block;background:#25D366;color:#fff;font-weight:800;text-decoration:none;padding:11px 18px;border-radius:10px">💬 Assistance WhatsApp</a></p>`;
// produits livrés par compte : le bouton mène à la page de commande où chaque identifiant a son bouton « Copier »
const buttonLabel = (items: Item[]) => items.length && items.every((i) => i.delivery_type === "stock") ? "Ouvrir ma commande" : "Voir ma commande et télécharger";
const buttonHtml = (link: string, label = "Voir ma commande et télécharger") => `<p style="text-align:center;margin:22px 0"><a href="${esc(link)}" style="display:inline-block;background:${EM.O};color:#fff;font-weight:800;text-decoration:none;padding:14px 22px;border-radius:10px">${esc(label)}</a></p>`;

function vars(c: Ctx) {
  // nom pas encore donné (« Client », « Client WhatsApp »…) : « Bonjour, » plutôt que « Bonjour Client, »
  const real = !/^(client( (whatsapp|facebook|wa|fb))?|inconnu|n\/a)?$/i.test(String(c.o.customer_name ?? "").trim());
  const parts = real ? String(c.o.customer_name ?? "").trim().split(/\s+/) : [];
  return { prenom: parts[0] || "", nom: real ? String(c.o.customer_name ?? "") : "", commande: String(c.o.ref), total: fcfaTxt(c.o.amount_fcfa), lien_commande: c.link, lien_installation: c.install ?? c.link, whatsapp: "https://wa.me/" + c.wa,
    // {version} : 2024, 2021, 2019, 2016, 365… lue dans le nom du produit ; {produit} : nom(s) du produit
    version: (c.items.map((i) => String(i.product_name ?? "").match(/\b(20(?:07|10|13|16|19|21|24|25|26)|365)\b/)).find(Boolean) ?? [""])[0],
    produit: c.items.map((i) => String(i.product_name ?? "")).filter(Boolean).join(", ") };
}
// Texte simple → HTML : paragraphes, **gras**, listes « - », [lien](url), et les blocs {produits} {cles} {bouton}
function renderBody(body: string, c: Ctx) {
  const v = vars(c) as Record<string, string>;
  let b = String(body ?? "");
  const hasKeys = c.items.some((i) => (i.license_keys ?? []).length);
  if (hasKeys && !b.includes("{cles}")) b += "\n\n{cles}";
  if (!b.includes("{bouton}") && !b.includes("{lien_commande}")) b += "\n\n{bouton}";
  if (c.install && !b.includes("{bouton_installation}") && !b.includes("{lien_installation}")) b += "\n\n{bouton_installation}";
  if (!c.install) b = b.replace(/\{bouton_installation\}/g, "");
  if (!b.includes("{bouton_whatsapp}")) b += "\n\n{bouton_whatsapp}"; // toujours un bouton d'assistance
  b = b.replace(/\[([^\]]+)\]\(\{whatsapp\}\)/g, "$1"); // le bouton suffit : pas de lien WhatsApp en double
  const sub = (s: string) => s.replace(/\{(prenom|nom|commande|total|lien_commande|lien_installation|whatsapp|version|produit)\}/g, (_, k) => v[k]).replace(/ {2,}/g, " ").replace(/(Bonjour|Rebonjour|Merci) ([,!.])/g, "$1$2");
  // HTML
  const blocks = b.replace(/\r/g, "").split(/\n{2,}/).map((para) => {
    const t = para.trim();
    if (t === "{produits}") return productsHtml(c.items);
    if (t === "{cles}") return keysHtml(c.items);
    if (t === "{bouton}") return buttonHtml(c.link, buttonLabel(c.items));
    if (t === "{bouton_installation}") return installButtonHtml(c.install ?? c.link, isWindowsDesktop(c.items));
    if (t === "{bouton_whatsapp}") return waButtonHtml(c.wa);
    // bouton lien libre dans un modèle : {bouton_lien:Texte du bouton|https://…} (seul sur sa ligne)
    const bl = t.match(/^\{bouton_lien:([^|}]{1,80})\|(https:\/\/[^\s}]+)\}$/);
    if (bl) return `<p style="text-align:center;margin:14px 0"><a href="${esc(bl[2])}" style="display:inline-block;background:${EM.B};color:#fff;font-weight:800;text-decoration:none;padding:12px 20px;border-radius:10px">${esc(bl[1])}</a></p>`;
    const inline = (s: string) => esc(sub(s))
      .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
      .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, `<a href="$2" style="color:${EM.B};font-weight:700">$1</a>`);
    const lines = t.split("\n");
    if (lines.every((l) => /^\s*-\s+/.test(l))) return "<ul style=\"margin:6px 0;padding-left:20px\">" + lines.map((l) => "<li>" + inline(l.replace(/^\s*-\s+/, "")) + "</li>").join("") + "</ul>";
    return `<p style="margin:0 0 12px;line-height:1.6">${lines.map(inline).join("<br>")}</p>`;
  }).join("");
  const html = blocks.replace(/\{produits\}/g, productsHtml(c.items)).replace(/\{cles\}/g, keysHtml(c.items)).replace(/\{bouton\}/g, buttonHtml(c.link, buttonLabel(c.items))).replace(/\{bouton_installation\}/g, installButtonHtml(c.install ?? c.link, isWindowsDesktop(c.items))).replace(/\{bouton_whatsapp\}/g, waButtonHtml(c.wa));
  // Texte
  const text = sub(b).replace(/\*\*(.+?)\*\*/g, "$1").replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, "$1 : $2")
    .replace(/\{produits\}/g, productsText(c.items)).replace(/\{cles\}/g, keysText(c.items)).replace(/\{bouton\}/g, "Votre commande : " + c.link)
    .replace(/\{bouton_installation\}/g, (isWindowsDesktop(c.items) ? "Recevoir ma clé Windows" : "Installation terminée ? Recevez votre clé") + " (bouton à usage unique) : " + (c.install ?? c.link))
    .replace(/\{bouton_whatsapp\}/g, "Assistance WhatsApp : https://wa.me/" + c.wa)
    .replace(/\{bouton_lien:([^|}]{1,80})\|(https:\/\/[^\s}]+)\}/g, "$1 : $2");
  return { html, text };
}
// Email « transactionnel » sobre (fond blanc, peu d'images, pas de slogan) : Gmail le classe
// plus souvent dans « Principal » que dans « Promotions ».
function wrapHtml(inner: string, ref?: string, invoiceUrl?: string, tip = false) {
  const { B, N, O } = EM;
  const why = ref ? `Commande <b>${esc(ref)}</b> · ` : "";
  return `<!doctype html><html lang="fr"><body style="margin:0;background:#ffffff;font-family:Segoe UI,Arial,sans-serif;color:${N}">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:20px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">
<tr><td style="padding:0 0 12px;border-bottom:2px solid ${O}"><table role="presentation" cellpadding="0" cellspacing="0"><tr>
  <td style="padding-right:10px;vertical-align:middle"><img src="https://www.licenceoff.com/img/profil-64.png" width="40" height="40" alt="" style="display:block;border:0;width:40px;height:40px"></td>
  <td style="vertical-align:middle;font-size:20px;font-weight:800;color:${B}">licence<span style="color:${O}">off</span><span style="font-size:14px;font-weight:700">.com</span></td></tr></table></td></tr>
<tr><td style="padding:20px 0;font-size:15px;line-height:1.5">${inner}</td></tr>
<tr><td style="border-top:1px solid #e3e8f0;padding:12px 0;color:#6b7690;font-size:12px;line-height:1.6">
  ${why}Une question ? Répondez simplement à cet email.<br>
  ${invoiceUrl ? `Votre facture : <a href="${esc(invoiceUrl)}" style="color:${B}">voir et télécharger</a><br>` : ""}${tip ? "Ajoutez commandes@licenceoff.com à vos contacts pour bien recevoir nos emails.<br>" : ""}
  ${esc(SLOGAN)} · Dakar, Sénégal</td></tr>
</table></td></tr></table></body></html>`;
}
// même pied de page, version texte
function footerText(ref?: string, invoiceUrl?: string, tip = false) {
  return "\n\n" + (ref ? "Commande " + ref + " · " : "") + "Une question ? Répondez simplement à cet email." +
    (invoiceUrl ? "\nVotre facture : " + invoiceUrl : "") + (tip ? "\nAjoutez commandes@licenceoff.com à vos contacts pour bien recevoir nos emails." : "") + "\n" + SLOGAN + " · Dakar, Sénégal";
}
function renderEmail(tpl: Tpl, c: Ctx) {
  const { html, text } = renderBody(tpl.body, c);
  const v = vars(c) as Record<string, string>;
  const subject = String(tpl.subject || BUILTIN_TPL.subject).replace(/\{(prenom|nom|commande|total|version|produit)\}/g, (_, k) => v[k]).replace(/ {2,}/g, " ").replace(/(Bonjour|Rebonjour|Merci) ([,!.])/g, "$1$2")
    .replace(/\s*[—–-]\s*licenceoff(\.com)?\s*$/i, "").trim().slice(0, 200); // l'expéditeur s'appelle déjà « licenceoff.com »
  const ref = String(c.o.ref || "");
  const hasRef = ref && ref !== "—";
  // lien vers la facture (commande payée avec un numéro de facture)
  const inv = c.o.invoice_no && c.o.public_token ? siteCtx().site + "/facture.html?o=" + encodeURIComponent(c.o.public_token) : undefined;
  const subj = hasRef && !subject.includes(ref) ? (subject + " — commande " + ref).slice(0, 200) : subject;
  return {
    subject: subj, html: wrapHtml(html, hasRef ? ref : undefined, inv, true),
    text: text + footerText(hasRef ? ref : undefined, inv, true),
    headers: hasRef ? { "X-Entity-Ref-ID": ref } : undefined,
  };
}
// Modèle d'email → instructions « neutres » pour un client final de revendeur :
// on retire tout ce qui parle de la commande, du prix, de la page de commande, du site ou de l'assistance licenceoff.
function neutralInstructions(body: string, product: string) {
  const version = (product.match(/\b(20(?:07|10|13|16|19|21|24|25|26)|365)\b/) ?? [""])[0];
  const drop = /\{(commande|total|bouton|lien_commande|whatsapp|bouton_whatsapp|bouton_installation|lien_installation|produits)\}|licenceoff|commande|wa\.me|whatsapp/i;
  return body.replace(/\r/g, "").split(/\n{2,}/)
    .filter((p) => p.trim() && !drop.test(p) && !/^\s*(\{cles\}|Bonjour\b[^\n]*)\s*$/i.test(p))
    .map((p) => p.trim()
      .replace(/\{prenom\}|\{nom\}/g, "").replace(/Bonjour\s*,/, "Bonjour,")
      .replace(/\{version\}/g, version).replace(/\{produit\}/g, product)
      .replace(/^\{bouton_lien:([^|}]+)\|(https:\/\/[^\s}]+)\}$/, "[[$1]]($2)"))
    .join("\n\n");
}
function siteCtx() {
  return {
    site: (Deno.env.get("SITE_URL") ?? "https://www.licenceoff.com").trim().replace(/\/$/, ""),
    wa: (Deno.env.get("WHATSAPP_NUMBER") ?? "221777860777").replace(/\D/g, ""),
  };
}
async function resendSend(to: string, mail: { subject: string; html: string; text: string; headers?: Record<string, string>; attachments?: { filename: string; content: string }[] }, replyTo?: string, from?: string) {
  const key = (Deno.env.get("RESEND_API_KEY") ?? "").trim();
  if (!key) { await logEvent("warn", "email", "Email non envoyé : clé Resend absente dans Supabase (secret RESEND_API_KEY)", { destinataire: to }); return { ok: false, reason: "resend_non_configure" }; }
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: (from ?? (Deno.env.get("RESEND_FROM") ?? "licenceoff.com <commandes@licenceoff.com>")).trim().replace(/^"?licenceoff"?\s*</i, "licenceoff.com <"),
      // les réponses des clients arrivent dans l'admin (onglet Messages) via contact@licenceoff.com
      to: [to], reply_to: replyTo ?? ((Deno.env.get("RESEND_REPLY_TO") ?? "").trim() || "contact@licenceoff.com"),
      subject: mail.subject, html: mail.html, text: mail.text, headers: mail.headers, attachments: mail.attachments,
    }),
  }).catch(() => null);
  if (!r || !r.ok) {
    const rep = r ? (await r.text().catch(() => "")).slice(0, 500) : "pas de réponse (réseau)";
    await logEvent("error", "email", "Email non envoyé à " + to + " : « " + mail.subject + " »", { statut_http: r?.status ?? null, reponse_resend: rep });
    return { ok: false, reason: "envoi_echoue" };
  }
  await logEvent("info", "email", "Email envoyé à " + to + " : « " + mail.subject + " »");
  // compteur des emails envoyés (gardé sans limite de durée)
  try { await db.from("email_sends").insert({ to_email: to.toLowerCase(), subject: mail.subject.slice(0, 200) }); } catch (_) { /* le compteur ne bloque jamais l'envoi */ }
  return { ok: true };
}

// Envoie l'email de livraison UNE fois (force = renvoi manuel depuis l'admin).
// Si la commande contient des produits avec des modèles différents : un email par modèle.
async function sendDeliveryEmail(orderId: string, force = false, templateId?: string): Promise<{ sent: boolean; count?: number; reason?: string }> {
  if (!(Deno.env.get("RESEND_API_KEY") ?? "").trim()) return { sent: false, reason: "resend_non_configure" };
  const { data: o } = await db.from("orders")
    .select("id, ref, public_token, invoice_no, customer_name, email, amount_fcfa, status, emailed_at, order_items(id, product_name, delivery_type, quantity, status, created_at, license_keys(key_value, products(name)), products(email_template_id))")
    .eq("id", orderId).maybeSingle();
  if (!o || !o.email) return { sent: false, reason: "commande_introuvable" };
  if (!force && o.status !== "delivered") return { sent: false, reason: "pas_encore_livree" };
  if (!force && o.emailed_at) return { sent: false, reason: "deja_envoye" };
  if (!force) { // réserve l'envoi (évite les doublons si PayDunya prévient 2 fois)
    const { data: claim } = await db.from("orders").update({ emailed_at: new Date().toISOString() }).eq("id", o.id).is("emailed_at", null).select("id");
    if (!claim?.length) return { sent: false, reason: "deja_envoye" };
  }
  const items: Item[] = ((o.order_items ?? []) as Item[]).filter((i) => i.status !== "cancelled")
    .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const { data: tpls } = await db.from("email_templates").select("id, subject, body, is_default, kind");
  const byId = Object.fromEntries((tpls ?? []).map((t) => [t.id, t]));
  const def: Tpl = (tpls ?? []).find((t) => t.is_default && t.kind !== "install") ?? BUILTIN_TPL;
  const groups = new Map<string, { tpl: Tpl; items: Item[] }>();
  for (const i of items) {
    const t: Tpl = (templateId && byId[templateId]) || byId[i.products?.email_template_id] || def;
    const k = t.id ?? "builtin";
    if (!groups.has(k)) groups.set(k, { tpl: t, items: [] });
    groups.get(k)!.items.push(i);
  }
  const { site, wa } = siteCtx();
  const link = site + "/commande.html?o=" + encodeURIComponent(o.public_token);
  let sent = 0;
  for (const g of groups.values()) {
    const r = await resendSend(o.email, renderEmail(g.tpl, { o, items: g.items, link, wa }));
    if (r.ok) sent++;
  }
  if (!sent) {
    if (!force) await db.from("orders").update({ emailed_at: null }).eq("id", o.id);
    return { sent: false, reason: "envoi_echoue" };
  }
  if (force) await db.from("orders").update({ emailed_at: new Date().toISOString() }).eq("id", o.id);
  return { sent: true, count: sent };
}

// Livraison en 2 temps, étape 1 : email d'installation (lien de téléchargement + bouton
// à usage unique « J'ai fini l'installation »). Une fois par article (force = renvoi admin).
async function sendInstallEmail(orderId: string, force = false): Promise<{ sent: boolean; count?: number; reason?: string }> {
  if (!(Deno.env.get("RESEND_API_KEY") ?? "").trim()) return { sent: false, reason: "resend_non_configure" };
  const { data: o } = await db.from("orders")
    .select("id, ref, public_token, invoice_no, customer_name, email, amount_fcfa, status, source, order_items(id, product_name, delivery_type, quantity, status, created_at, install_emailed_at, products(install_template_id, manual_key, manual_link, installer_path))")
    .eq("id", orderId).maybeSingle();
  if (!o || !o.email) return { sent: false, reason: "commande_introuvable" };
  let items: Item[] = ((o.order_items ?? []) as Item[]).filter((i) => i.status === "awaiting_install" && (force || !i.install_emailed_at));
  if (!items.length) return { sent: false, reason: "rien_a_envoyer" };
  if (!force) { // réserve l'envoi (pas de doublon)
    const { data: claim } = await db.from("order_items").update({ install_emailed_at: new Date().toISOString() })
      .in("id", items.map((i) => i.id)).is("install_emailed_at", null).select("id");
    const ok = new Set((claim ?? []).map((r) => r.id));
    items = items.filter((i) => ok.has(i.id));
    if (!items.length) return { sent: false, reason: "deja_envoye" };
  }
  items.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  const { site: site0, wa: wa0 } = siteCtx();
  const link0 = site0 + "/commande.html?o=" + encodeURIComponent(o.public_token);
  // clé envoyée à la main : pas de bouton « J'ai fini l'installation », on annonce que la clé arrive
  // deno-lint-ignore no-explicit-any
  const manualKey = items.filter((i) => (i as any).products?.manual_key || (o as any).source === "admin"); // vente manuelle : clé toujours envoyée par l'admin
  let sent0 = 0;
  if (manualKey.length) {
    // deno-lint-ignore no-explicit-any
    // vente manuelle : lien créé verrouillé (pending), l'admin l'active quand il le décide
    const { count: nLocked } = await db.from("downloads").select("token", { count: "exact", head: true }).eq("order_id", o.id).eq("status", "pending");
    const dlLocked = (nLocked ?? 0) > 0;
    const withDl = manualKey.some((i) => (i as any).products?.installer_path && !(i as any).products?.manual_link);
    const names = manualKey.map((i) => (Number(i.quantity) > 1 ? i.quantity + " × " : "") + i.product_name);
    const P = (t: string) => `<p style="margin:0 0 12px;line-height:1.6">${t}</p>`;
    const html = P(esc(hello(o.customer_name))) +
      P(`Merci pour votre commande <b>${esc(o.ref)}</b> (${esc(fcfaTxt(o.amount_fcfa))}). Votre paiement est bien reçu.`) +
      `<ul style="margin:0 0 12px;padding-left:20px;line-height:1.6">${names.map((x) => "<li>" + esc(x) + "</li>").join("")}</ul>` +
      (withDl ? P(dlLocked ? "<b>Étape 1 :</b> le lien de téléchargement du logiciel est sur votre page de commande. Il est activé par notre équipe très vite : nous vous prévenons par email." : "<b>Étape 1 :</b> téléchargez et installez le logiciel depuis votre page de commande (bouton ci-dessous). " + LINK_TXT) : "") +
      P(`🔑 <b>Votre clé d'activation vous est envoyée par notre équipe</b>, par email et sur votre page de commande, dans les plus brefs délais (jours ouvrés). Vous n'avez rien à faire.`) +
      `<p style="text-align:center;margin:22px 0"><a href="${esc(link0)}" style="display:inline-block;background:${EM.O};color:#fff;font-weight:800;text-decoration:none;padding:14px 22px;border-radius:10px">Voir ma commande</a></p>` +
      P("Une question ? Répondez à cet email ou écrivez-nous sur WhatsApp.") + waButtonHtml(wa0);
    const text = hello(o.customer_name) + "\n\nMerci pour votre commande " + o.ref + " (" + fcfaTxt(o.amount_fcfa) + "). Votre paiement est bien reçu.\n\n" + names.join("\n") +
      (withDl ? (dlLocked ? "\n\nÉtape 1 : le lien de téléchargement du logiciel est sur votre page de commande. Il est activé par notre équipe très vite : nous vous prévenons par email." : "\n\nÉtape 1 : téléchargez et installez le logiciel depuis votre page de commande.") : "") +
      "\n\nVotre clé d'activation vous est envoyée par notre équipe, par email et sur votre page de commande, dans les plus brefs délais.\n\nVoir ma commande : " + link0 + "\n\nAssistance WhatsApp : https://wa.me/" + wa0 + footerText(o.ref, undefined, true);
    const r = await resendSend(o.email, { subject: "Paiement reçu, votre clé arrive — commande " + o.ref, html: wrapHtml(html, o.ref, undefined, true), text, headers: { "X-Entity-Ref-ID": o.ref + "-cle-manuelle" } });
    if (r.ok) sent0++;
    else if (!force) await db.from("order_items").update({ install_emailed_at: null }).in("id", manualKey.map((i) => i.id));
    items = items.filter((i) => !manualKey.includes(i));
    if (!items.length) return sent0 ? { sent: true, count: sent0 } : { sent: false, reason: "envoi_echoue" };
  }
  const { data: tpls } = await db.from("email_templates").select("id, subject, body, is_default, kind").eq("kind", "install");
  const byId = Object.fromEntries((tpls ?? []).map((t) => [t.id, t]));
  const def: Tpl = (tpls ?? []).find((t) => t.is_default) ?? BUILTIN_INSTALL_TPL;
  const groups = new Map<string, { tpl: Tpl; items: Item[] }>();
  for (const i of items) {
    const t: Tpl = byId[i.products?.install_template_id] || def;
    const k = t.id ?? "builtin";
    if (!groups.has(k)) groups.set(k, { tpl: t, items: [] });
    groups.get(k)!.items.push(i);
  }
  const { site, wa } = siteCtx();
  const link = site + "/commande.html?o=" + encodeURIComponent(o.public_token);
  let sent = 0;
  for (const g of groups.values()) {
    const r = await resendSend(o.email, renderEmail(g.tpl, { o, items: g.items, link, wa, install: link + "&installe=1" }));
    if (r.ok) sent++;
  }
  if (!sent) {
    if (!force) await db.from("order_items").update({ install_emailed_at: null }).in("id", items.map((i) => i.id));
    return { sent: false, reason: "envoi_echoue" };
  }
  if (force) await db.from("order_items").update({ install_emailed_at: new Date().toISOString() }).in("id", items.map((i) => i.id));
  return { sent: true, count: sent };
}

// Parrainage : un parrain a atteint le seuil → email à l'admin (réglage « admin_email »), une fois par demande
async function notifyPayouts() {
  const { data: ps } = await db.from("payouts").select("id, amount_fcfa, parrains(name, phone, payout_info)").eq("status", "to_pay").is("notified_at", null).limit(20);
  if (!ps?.length) return;
  const { data: st } = await db.from("settings").select("value").eq("key", "admin_email").maybeSingle();
  const to = String(st?.value ?? "").replace(/"/g, "").trim();
  if (!to.includes("@")) return; // pas d'adresse : l'alerte reste visible dans l'admin
  const { site } = siteCtx();
  for (const p of ps) {
    // deno-lint-ignore no-explicit-any
    const pr = (p as any).parrains ?? {};
    const { data: claim } = await db.from("payouts").update({ notified_at: new Date().toISOString() }).eq("id", p.id).is("notified_at", null).select("id");
    if (!claim?.length) continue;
    const r = await resendSend(to, {
      subject: `Parrainage : ${fcfaTxt(p.amount_fcfa)} à verser à ${pr.name ?? "un parrain"}`,
      html: wrapHtml(`<p style="margin:0 0 12px">Le parrain <b>${esc(pr.name)}</b> a atteint le seuil de versement.</p><p style="margin:0 0 12px">Montant à lui verser : <b>${esc(fcfaTxt(p.amount_fcfa))}</b><br>Versement sur : ${esc(pr.payout_info || "non indiqué")}${pr.phone ? "<br>Téléphone : " + esc(pr.phone) : ""}</p><p style="margin:0 0 12px">Une fois payé, cliquez « Marquer payé » dans l'admin, onglet Parrains : ${esc(site)}/admin</p>`),
      text: `Le parrain ${pr.name} a atteint le seuil. À verser : ${fcfaTxt(p.amount_fcfa)} sur ${pr.payout_info || "?"}. Admin : ${site}/admin`,
    });
    if (!r.ok) await db.from("payouts").update({ notified_at: null }).eq("id", p.id);
  }
}

// Après chaque livraison : email d'installation (étape 1) et/ou email de la clé (commande livrée), alerte parrainage
async function orderRefOf(orderId: string) {
  const { data } = await db.from("orders").select("ref").eq("id", orderId).maybeSingle();
  return data?.ref ?? null;
}
const DELIVERY_LOG: Record<string, ["info" | "warn", string]> = {
  delivered: ["info", "Commande livrée au client"],
  out_of_stock: ["warn", "Commande payée mais stock vide : elle attend des clés (ajoutez du stock)"],
  to_process: ["info", "Commande payée : des articles sont à traiter par vous"],
  awaiting_install: ["info", "Lien de téléchargement envoyé, le client installe"],
};
async function sendOrderEmails(orderId: string, reason?: string) {
  const lg = reason ? DELIVERY_LOG[reason] : undefined;
  if (lg) await logEvent(lg[0], "livraison", lg[1], { etape: reason }, await orderRefOf(orderId));
  await sendInstallEmail(orderId).catch((e) => logEvent("error", "email", "Erreur pendant l'email d'installation", e));
  if (reason === "delivered") await sendDeliveryEmail(orderId).catch((e) => logEvent("error", "email", "Erreur pendant l'email de livraison", e));
  await notifyPayouts().catch((e) => logEvent("error", "parrainage", "Erreur pendant l'alerte de versement parrain", e));
}

// Consentement aux offres par email (newsletter) : on garde la date et l'origine
// nom par défaut des ventes manuelles (« Client WhatsApp ») ou vide : le vrai nom n'est pas connu
// ---------- mode de paiement du site (page « Paiements » de l'admin) ----------
async function payMode(): Promise<string> {
  const { data } = await db.from("settings").select("value").eq("key", "payment_mode").maybeSingle();
  const v = typeof data?.value === "string" ? data.value : "whatsapp";
  return ["whatsapp", "paydunya", "wave", "paytech", "orange_money"].includes(v) ? v : "whatsapp";
}
// lien WhatsApp vers la boutique avec un message déjà écrit pour la commande
// deno-lint-ignore no-explicit-any
function waOrderLink(ref: string, items: any[], total: number) {
  const list = items.map((i) => (Number(i.quantity) > 1 ? i.quantity + " x " : "") + i.product_name).join(", ");
  const msg = "Bonjour, je viens de commander sur licenceoff.com. Commande " + ref + " : " + list + ", " + fcfaTxt(total) + ". Comment on procède ?";
  return "https://wa.me/" + siteCtx().wa + "?text=" + encodeURIComponent(msg);
}

// Email « Commande reçue » (commande passée sur le site, paiement par WhatsApp) : récapitulatif, montant,
// comment payer (Wave / Orange Money sur WhatsApp) et lien de la page de commande.
// deno-lint-ignore no-explicit-any
async function sendOrderReceivedEmail(c: { ref: string; token: string; name: string; email: string; total: number; shipping: number; discount: number; items: any[] }) {
  const { site } = siteCtx();
  const link = site + "/commande.html?o=" + encodeURIComponent(c.token);
  const pay = waOrderLink(c.ref, c.items, c.total);
  const phys = c.items.some((i) => i.delivery_type === "physical"), digi = c.items.some((i) => i.delivery_type !== "physical");
  const next = phys && digi ? "vous recevez vos logiciels par email et nous préparons la livraison du reste"
    : phys ? "nous préparons votre livraison (48 h, jours ouvrés) et vous tenons informé par email" : "vous recevez votre commande par email";
  const list = c.items.map((i) => (Number(i.quantity) > 1 ? i.quantity + " × " : "") + i.product_name);
  const extra = [c.shipping ? "livraison " + fcfaTxt(c.shipping) + " incluse" : "", c.discount ? "réduction fidélité de " + fcfaTxt(c.discount) + " déduite" : ""].filter(Boolean).join(", ");
  const P = (t: string) => `<p style="margin:0 0 12px;line-height:1.6">${t}</p>`;
  const html = P(esc(hello(c.name))) + P(`Merci ! Nous avons bien reçu votre commande <b>${esc(c.ref)}</b> :`) +
    `<ul style="margin:0 0 12px;padding-left:20px;line-height:1.6">${list.map((x) => "<li>" + esc(x) + "</li>").join("")}</ul>` +
    P(`Total à régler : <b>${esc(fcfaTxt(c.total))}</b>${extra ? " (" + esc(extra) + ")" : ""}.`) +
    P(`<b>Comment payer :</b> par Wave ou Orange Money. Écrivez-nous sur WhatsApp avec le bouton vert ci-dessous : nous vous donnons le numéro et nous confirmons votre paiement. Ensuite, ${esc(next)}.`) +
    `<p style="text-align:center;margin:22px 0 10px"><a href="${esc(pay)}" style="display:inline-block;background:#25D366;color:#fff;font-weight:800;text-decoration:none;padding:14px 22px;border-radius:10px">💬 Régler sur WhatsApp</a></p>` +
    `<p style="text-align:center;margin:0 0 22px"><a href="${esc(link)}" style="display:inline-block;background:${EM.O};color:#fff;font-weight:800;text-decoration:none;padding:12px 20px;border-radius:10px">Voir ma commande</a></p>` +
    P("Gardez cet email : votre page de commande affichera vos clés, vos liens et le suivi de livraison.");
  const text = hello(c.name) + "\n\nMerci ! Nous avons bien reçu votre commande " + c.ref + " :\n" + list.map((x) => "- " + x).join("\n") +
    "\n\nTotal à régler : " + fcfaTxt(c.total) + (extra ? " (" + extra + ")" : "") + ".\n\nComment payer : par Wave ou Orange Money. Écrivez-nous sur WhatsApp : nous vous donnons le numéro et nous confirmons votre paiement. Ensuite, " + next + "." +
    "\n\nRégler sur WhatsApp : " + pay + "\nVoir ma commande : " + link + "\n\nGardez cet email : votre page de commande affichera vos clés, vos liens et le suivi de livraison." + footerText(c.ref, undefined, true);
  return await resendSend(c.email, { subject: "Commande reçue : il reste à la régler — commande " + c.ref, html: wrapHtml(html, c.ref, undefined, true), text, headers: { "X-Entity-Ref-ID": c.ref + "-recue" } });
}

// numéro sénégalais : 77 123 45 67, +221 77…, 00221 77… → +22177…, sinon null (mobiles 70/75/76/77/78, fixes 33)
function snPhone(raw: string) {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 9) d = "221" + d;
  return /^221(7[05678]|3[03])\d{7}$/.test(d) ? "+" + d : null;
}
// nom déjà connu pour cet email (fiche client, sinon dernière commande avec un vrai nom)
async function knownName(email: string) {
  const e = String(email ?? "").toLowerCase();
  if (!e) return null;
  const { data: c } = await db.from("customers").select("name").eq("email", e).maybeSingle();
  if (c?.name && !isPlaceholderName(c.name)) return String(c.name);
  const { data: os } = await db.from("orders").select("customer_name").eq("email", e).order("created_at", { ascending: false }).limit(20);
  const hit = (os ?? []).find((o) => !isPlaceholderName(o.customer_name));
  return hit ? String(hit.customer_name) : null;
}
function isPlaceholderName(n?: string | null) {
  const t = String(n ?? "").trim();
  return t.length < 2 || /^client( (whatsapp|facebook|wa|fb))?$/i.test(t) || /^(inconnu|n\/a)$/i.test(t);
}
function maskEmail(e?: string | null) {
  const [u, d] = String(e ?? "").split("@");
  return u && d ? u.slice(0, 2) + "•••@" + d : "";
}
async function setMarketing(email: string, optin: boolean, source: string) {
  const e = String(email ?? "").trim().toLowerCase();
  if (!e.includes("@")) return;
  const now = new Date().toISOString();
  const { data: cur } = await db.from("marketing_contacts").select("optin").eq("email", e).maybeSingle();
  if (cur && cur.optin === optin) return;
  if (!cur && !optin) return;
  await db.from("marketing_contacts").upsert({ email: e, optin, source, updated_at: now, ...(optin ? { optin_at: now, unsub_at: null } : { unsub_at: now }) });
}

// Nombre d'unités disponibles par produit (seulement pour les produits à stock)
// Unités de stock par produit : clés à usage unique + activations restantes des clés multi-postes.
// Une clé réutilisable sans limite rend le produit « illimité » (unlimited).
async function keyUnitsRaw(ids: string[]) {
  const out: Record<string, { units: number; unlimited: boolean }> = {};
  if (!ids.length) return out;
  const { data } = await db.from("license_keys").select("id, product_id, reusable, max_uses")
    .in("product_id", ids).eq("status", "available").is("source_key_id", null).limit(20000);
  const multi = (data ?? []).filter((k) => k.reusable && k.max_uses);
  const used: Record<string, number> = {};
  if (multi.length) {
    const { data: cp } = await db.from("license_keys").select("source_key_id").in("source_key_id", multi.map((k) => k.id)).limit(100000);
    for (const c of cp ?? []) used[c.source_key_id] = (used[c.source_key_id] ?? 0) + 1;
  }
  for (const k of data ?? []) {
    const o = out[k.product_id] ??= { units: 0, unlimited: false };
    if (!k.reusable) o.units += 1;
    else if (k.max_uses) o.units += Math.max(0, k.max_uses - (used[k.id] ?? 0));
    else o.unlimited = true;
  }
  return out;
}

// Packs : un produit « pack » regroupe plusieurs produits (table product_bundle_items).
// Unités d'un pack = le plus petit stock de ses produits (divisé par la quantité de chacun).
async function keyUnits(ids: string[]) {
  const out: Record<string, { units: number; unlimited: boolean; pack?: boolean }> = {};
  if (!ids.length) return out;
  const { data: b } = await db.from("product_bundle_items").select("bundle_id, component_id, qty").in("bundle_id", ids);
  const packs: Record<string, { component_id: string; qty: number }[]> = {};
  for (const r of b ?? []) (packs[r.bundle_id] ??= []).push(r);
  // stock commun : un produit peut prendre ses clés dans le stock d'un autre (products.key_source_id)
  const need = [...new Set([...ids.filter((id) => !packs[id]), ...(b ?? []).map((r) => r.component_id)])];
  const { data: srcRows } = need.length ? await db.from("products").select("id, key_source_id").in("id", need) : { data: [] };
  const srcOf: Record<string, string> = Object.fromEntries((srcRows ?? []).map((p) => [p.id, p.key_source_id || p.id]));
  const raw0 = await keyUnitsRaw([...new Set(need.map((id) => srcOf[id] ?? id))]);
  const raw: Record<string, { units: number; unlimited: boolean }> = {};
  for (const id of need) if (raw0[srcOf[id] ?? id]) raw[id] = raw0[srcOf[id] ?? id];
  for (const id of ids) {
    if (packs[id]) {
      let units = Infinity, unlimited = true;
      for (const r of packs[id]) {
        const u = raw[r.component_id] ?? { units: 0, unlimited: false };
        if (!u.unlimited) { unlimited = false; units = Math.min(units, Math.floor(u.units / Math.max(1, r.qty))); }
      }
      out[id] = { units: unlimited ? 0 : units, unlimited, pack: true };
    } else if (raw[id]) out[id] = raw[id];
  }
  return out;
}
async function stockCounts(ids: string[]) {
  const out: Record<string, number> = {};
  for (const [id, u] of Object.entries(await keyUnits(ids))) out[id] = u.unlimited ? 9999 : u.units;
  return out;
}
// deno-lint-ignore no-explicit-any
function publicProduct(p: any, counts: Record<string, number>, cats: Record<string, any>) {
  // produit physique : quantité saisie par l'admin (vide = illimitée)
  const physical = p.delivery_type === "physical" && p.stock_qty != null;
  const needsStock = STOCK_TYPES.includes(p.delivery_type) || physical;
  const left = physical ? p.stock_qty : counts[p.id] ?? 0;
  return {
    slug: p.slug, name: p.name, description: p.description ?? "", image_url: p.image_url ?? "",
    gallery: Array.isArray(p.gallery) ? p.gallery.filter((u: string) => /^https:\/\//.test(String(u))).slice(0, 3) : [],
    // description de chaque photo (texte alternatif), même ordre que [image_url, ...gallery] ; vide = nom du produit
    image_alts: Array.isArray(p.image_alts) ? p.image_alts.slice(0, 4).map((t: unknown) => String(t ?? "").slice(0, 200)) : [],
    price_fcfa: p.price_fcfa, compare_price_fcfa: p.compare_price_fcfa ?? null,
    promo_name: p.promo_name ?? null, promo_ends_at: p.promo_ends_at ?? null,
    sku: p.sku ?? null, seo_title: p.seo_title ?? null, seo_description: p.seo_description ?? null,
    delivery_type: p.delivery_type, featured: p.featured,
    category: cats[p.category_id]?.slug ?? null,
    in_stock: needsStock ? left > 0 : true,
    max_qty: needsStock ? Math.min(left, 20) : 20,
  };
}

// ================= Promos programmées (table promotions, onglet « Promos » de l'admin) =================
// Le prix normal (products.price_fcfa) ne change jamais : ici on calcule le prix promo à la volée.
// L'ancien prix devient le prix barré. Jamais sous le prix de gros ni sous 100 FCFA. Plusieurs promos : la moins chère gagne.
// deno-lint-ignore no-explicit-any
let promoCache: { at: number; promos: any[]; info: Record<string, { cat: string | null; wholesale: number | null }> } = { at: 0, promos: [], info: {} };
async function promoData() {
  if (Date.now() - promoCache.at < 30_000) return promoCache;
  const now = new Date().toISOString();
  const [{ data: promos }, { data: prods }] = await Promise.all([
    db.from("promotions").select("id, name, kind, value, scope, category_ids, product_ids, ends_at").eq("active", true)
      .lte("starts_at", now).or(`ends_at.is.null,ends_at.gt."${now}"`),
    db.from("products").select("id, category_id, wholesale_price_fcfa"),
  ]);
  const info = Object.fromEntries((prods ?? []).map((p) => [p.id, { cat: p.category_id ?? null, wholesale: p.wholesale_price_fcfa ?? null }]));
  promoCache = { at: Date.now(), promos: promos ?? [], info };
  return promoCache;
}
// Applique les promos en cours à une liste de produits (chaque ligne doit avoir id et price_fcfa). Modifie les lignes.
// deno-lint-ignore no-explicit-any
async function applyPromos<T extends Record<string, any>>(rows: T[]): Promise<T[]> {
  if (!rows.length) return rows;
  const { promos, info } = await promoData();
  if (!promos.length) return rows;
  // catégorie principale : une promo sur « Windows » couvre aussi Windows 10 / 11 / Server
  const { data: cats } = await db.from("categories").select("id, parent_id");
  const parentOf = Object.fromEntries((cats ?? []).map((c) => [c.id, c.parent_id]));
  for (const p of rows) {
    const base = Number(p.price_fcfa);
    if (!p.id || !(base > 0)) continue;
    const cat = p.category_id ?? info[p.id]?.cat ?? null;
    const floor = Math.max(100, Number(info[p.id]?.wholesale ?? p.wholesale_price_fcfa ?? 0) || 0);
    // deno-lint-ignore no-explicit-any
    let best = base, bestPromo: any = null;
    for (const pr of promos) {
      const hit = pr.scope === "all" || (pr.scope === "products" && (pr.product_ids ?? []).includes(p.id))
        || (pr.scope === "categories" && cat && ((pr.category_ids ?? []).includes(cat) || (pr.category_ids ?? []).includes(parentOf[cat])));
      if (!hit) continue;
      const v = Number(pr.value);
      const price = pr.kind === "percent" ? Math.round(base * (1 - v / 100)) : pr.kind === "amount" ? base - v : v;
      const final = Math.max(floor, Math.round(price));
      if (final < best) { best = final; bestPromo = pr; }
    }
    if (bestPromo) {
      (p as Record<string, unknown>).compare_price_fcfa = Math.max(base, Number(p.compare_price_fcfa) || 0);
      (p as Record<string, unknown>).price_fcfa = best;
      (p as Record<string, unknown>).promo_name = bestPromo.name;
      (p as Record<string, unknown>).promo_ends_at = bestPromo.ends_at ?? null;
    }
  }
  return rows;
}

// ================= Parrainage =================
// Prix client avec le code d'un parrain : remise en %, jamais sous le prix de gros.
// Sans prix de gros, le produit n'a ni remise ni gain parrain.
// deno-lint-ignore no-explicit-any
function referralPrice(p: any, pct: number) {
  const list = p.price_fcfa;
  const w = p.wholesale_price_fcfa;
  if (w == null || w >= list || pct <= 0) return { unit: list, wholesale: w ?? null, gain: 0 };
  const unit = Math.max(w, Math.round(list * (1 - pct / 100)));
  return { unit, wholesale: w, gain: unit - w };
}
const normCode = (c: unknown) => str(c, 30).toUpperCase().replace(/[^A-Z0-9-]/g, "");
async function findCode(code: string) {
  if (!code) return null;
  const { data } = await db.from("referral_codes").select("id, code, discount_pct, active, parrain_id, parrains(name, status)").eq("code", code).maybeSingle();
  // deno-lint-ignore no-explicit-any
  const d = data as any;
  if (!d || !d.active || d.parrains?.status !== "active") return null;
  return d;
}
async function sha256(t: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}
async function parrainFromSession(token: unknown) {
  const t = str(token, 100);
  if (!t) return null;
  const { data } = await db.from("parrain_sessions").select("parrain_id, expires_at, parrains(*)").eq("token_hash", await sha256(t)).eq("kind", "session").maybeSingle();
  // deno-lint-ignore no-explicit-any
  const d = data as any;
  if (!d || new Date(d.expires_at) < new Date() || d.parrains?.status !== "active") return null;
  return d.parrains;
}
// ---------- comptes clients ----------
async function customerFromSession(token: unknown) {
  const t = str(token, 100);
  if (!t) return null;
  const { data } = await db.from("customer_sessions").select("customer_id, expires_at, customers(*)").eq("token_hash", await sha256(t)).eq("kind", "session").maybeSingle();
  // deno-lint-ignore no-explicit-any
  const d = data as any;
  if (!d || new Date(d.expires_at) < new Date()) return null;
  return d.customers;
}
// ================= Programme de fidélité (SQL 59) =================
// 1 point par 1 000 F payés (crédité à la livraison), 50 points par avis validé ; 1 point = 10 F,
// utilisable dès 200 points, réduction max 20 % des produits, jamais sous le prix de gros. Points valables 12 mois.
const PTS = { review: 50, value: 10, min: 200, capPct: 20 };
async function loyaltyBalance(email: string) {
  if (!email) return 0;
  const { data } = await db.rpc("loyalty_balance", { p_email: email.toLowerCase() });
  return Math.max(0, Number(data) || 0);
}
const pointsEarned = (amount: number) => Math.max(0, Math.floor(amount / 1000));
// deno-lint-ignore no-explicit-any
function pointsDiscount(priced: any[], total: number, balance: number) {
  if (balance < PTS.min) return { points: 0, discount: 0 };
  // marge disponible par article : jusqu'au prix de gros s'il existe
  const room = priced.reduce((s, x) => s + (x.wholesale != null ? Math.max(0, x.unit - x.wholesale) : x.unit) * x.q, 0);
  const discount = Math.floor(Math.min(balance * PTS.value, total * PTS.capPct / 100, room) / PTS.value) * PTS.value;
  return discount > 0 ? { points: discount / PTS.value, discount } : { points: 0, discount: 0 };
}
async function setting(key: string, def: number) {
  const { data } = await db.from("settings").select("value").eq("key", key).maybeSingle();
  const n = Number(data?.value);
  return Number.isFinite(n) ? n : def;
}

// Plan du site pour Google (toujours à jour) : …/functions/v1/boutique?sitemap=1 (cité dans robots.txt)
// ================= Flux produits (Meta / Google) =================
// boutique?feed=meta (ou google) : RSS 2.0 avec l'espace g: ; boutique?feed=csv : même contenu en CSV.
// Seulement les produits publiés qui ont une photo. id = code produit (le même que dans le pixel Meta).
async function productFeed(kind: string) {
  const site = (Deno.env.get("SITE_URL") ?? "https://www.licenceoff.com").trim().replace(/\/$/, "");
  const [{ data: prods }, { data: cats }] = await Promise.all([
    db.from("products").select("id, slug, name, description, image_url, gallery, price_fcfa, compare_price_fcfa, delivery_type, stock_qty, category_id, sku, seo_description").eq("active", true).order("sort").order("name"),
    db.from("categories").select("id, name, parent_id"),
  ]);
  const catById = Object.fromEntries((cats ?? []).map((c) => [c.id, c]));
  const list = await applyPromos((prods ?? []).filter((p) => String(p.image_url ?? "").trim()));
  const counts = await stockCounts(list.filter((p) => STOCK_TYPES.includes(p.delivery_type)).map((p) => p.id));
  const plain = (s: string) => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_#>`]+/g, "").replace(/&nbsp;/g, " ").replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n").trim().slice(0, 5000);
  const rows = list.map((p) => {
    const c = catById[p.category_id];
    const parent = c?.parent_id ? catById[c.parent_id] : null;
    const type = [parent?.name, c?.name].filter(Boolean).join(" > ");
    const pub = publicProduct(p, counts, {});
    const img = String(p.image_url).startsWith("http") ? String(p.image_url) : site + "/" + String(p.image_url).replace(/^\//, "");
    const promo = p.compare_price_fcfa && p.compare_price_fcfa > p.price_fcfa;
    const brand = /cam[ée]ra|surveillance/i.test(p.name + " " + type) ? (String(p.name).match(/\b(Hikvision|Dahua|Ezviz|Imou|TP-?Link|Tapo|Xiaomi|Reolink|Uniview|Ring|Arlo)\b/i)?.[1] ?? "Licenceoff")
      : /windows|office|microsoft|365|visio|project|outlook|word|excel/i.test(p.name + " " + type) ? "Microsoft" : "Licenceoff";
    return {
      id: p.slug, title: String(p.name).slice(0, 150), description: plain(p.description || p.seo_description || p.name) || p.name,
      availability: pub.in_stock ? "in stock" : "out of stock", condition: "new",
      price: (promo ? p.compare_price_fcfa : p.price_fcfa) + " XOF", sale_price: promo ? p.price_fcfa + " XOF" : "",
      link: site + "/produit/" + encodeURIComponent(p.slug), image_link: img,
      // photos supplémentaires de la galerie (Google et Meta acceptent une liste séparée par des virgules)
      additional_image_link: (Array.isArray(p.gallery) ? p.gallery : []).filter((u: string) => /^https:\/\//.test(String(u))).slice(0, 3).join(","), brand, product_type: type,
      // logiciels : 313 ; caméras : chemin texte de la taxonomie Google (accepté par Google et Meta)
      google_product_category: /cam[ée]ra|surveillance/i.test(p.name + " " + type) ? "Cameras & Optics > Cameras > Surveillance Cameras" : p.delivery_type === "physical" ? "" : "313",
      mpn: p.sku ?? "", identifier_exists: "no",
    };
  });
  const headers = { ...cors, "Cache-Control": "public, max-age=3600" };
  if (kind === "csv") {
    const cols = ["id", "title", "description", "availability", "condition", "price", "sale_price", "link", "image_link", "additional_image_link", "brand", "product_type", "google_product_category", "mpn", "identifier_exists"];
    const q = (v: string) => '"' + String(v ?? "").replace(/"/g, '""') + '"';
    // deno-lint-ignore no-explicit-any
    const body = [cols.join(","), ...rows.map((r: any) => cols.map((k) => q(r[k])).join(","))].join("\n") + "\n";
    return new Response(body, { headers: { ...headers, "Content-Type": "text/csv; charset=utf-8" } });
  }
  const x = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const items = rows.map((r) => "<item>" + Object.entries(r).filter(([, v]) => v !== "").map(([k, v]) => `<g:${k}>${x(String(v))}</g:${k}>`).join("") + "</item>").join("\n");
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">\n<channel>\n<title>licenceoff.com</title>\n<link>${site}</link>\n<description>Catalogue licenceoff.com</description>\n${items}\n</channel>\n</rss>\n`,
    { headers: { ...headers, "Content-Type": "application/xml; charset=utf-8" } });
}

// Flux RSS du blog (pour Facebook / IFTTT / lecteurs RSS) : …/functions/v1/boutique?blog_rss=1
async function blogRss() {
  const site = (Deno.env.get("SITE_URL") ?? "https://www.licenceoff.com").trim().replace(/\/$/, "");
  const { data: posts } = await db.from("posts").select("title, slug, excerpt, cover_url, published_at").eq("published", true).order("published_at", { ascending: false }).limit(30);
  const x = (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const items = (posts ?? []).map((p) => {
    const link = `${site}/blog/${encodeURIComponent(p.slug)}`;
    return `<item><title>${x(p.title)}</title><link>${x(link)}</link><guid isPermaLink="true">${x(link)}</guid>` +
      (p.published_at ? `<pubDate>${new Date(p.published_at).toUTCString()}</pubDate>` : "") +
      `<description>${x(p.excerpt ?? "")}</description>` + (p.cover_url ? `<enclosure url="${x(p.cover_url)}" type="image/jpeg" length="0"/>` : "") + `</item>`;
  }).join("\n");
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0">\n<channel>\n<title>Blog licenceoff.com</title>\n<link>${site}/blog</link>\n<description>Conseils, guides et nouveautés : licences Windows, Office et solutions PC au Sénégal.</description>\n<language>fr</language>\n${items}\n</channel>\n</rss>\n`,
    { headers: { ...cors, "Content-Type": "application/rss+xml; charset=utf-8", "Cache-Control": "public, max-age=600" } });
}

async function sitemap() {
  const site = (Deno.env.get("SITE_URL") ?? "https://www.licenceoff.com").trim().replace(/\/$/, "");
  const [{ data: cats }, { data: prods }, { data: posts }, { data: pages }] = await Promise.all([
    db.from("categories").select("id, slug, parent_id").eq("active", true),
    db.from("products").select("slug, category_id").eq("active", true),
    db.from("posts").select("slug, published_at").eq("published", true),
    db.from("pages").select("slug, updated_at").eq("published", true),
  ]);
  const { data: rubs } = await db.from("rubriques").select("slug").eq("active", true);
  const { data: servs } = await db.from("services").select("slug, updated_at").eq("published", true);
  const { data: ress } = await db.from("resources").select("slug, updated_at").eq("published", true).not("file_path", "is", null);
  const catById = Object.fromEntries((cats ?? []).map((c) => [c.id, c]));
  const used = new Set((prods ?? []).map((p) => p.category_id));
  for (const id of [...used]) { const par = catById[id as string]?.parent_id; if (par) used.add(par); }
  const catPath = (c: { slug: string; parent_id: string | null }) => (c.parent_id && catById[c.parent_id] ? encodeURIComponent(catById[c.parent_id].slug) + "/" : "") + encodeURIComponent(c.slug);
  const x = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const day = (d?: string | null) => d ? `<lastmod>${String(d).slice(0, 10)}</lastmod>` : "";
  const urls = [
    `<url><loc>${site}/</loc></url>`, `<url><loc>${site}/boutique</loc></url>`, `<url><loc>${site}/blog</loc></url>`, `<url><loc>${site}/faq</loc></url>`,
    ...(cats ?? []).filter((c) => used.has(c.id)).map((c) => `<url><loc>${site}/categorie/${x(catPath(c))}</loc></url>`),
    // deno-lint-ignore no-explicit-any
    ...(prods ?? []).map((p: any) => `<url><loc>${site}/produit/${x(encodeURIComponent(p.slug))}</loc></url>`),
    ...(posts ?? []).map((p) => `<url><loc>${site}/blog/${x(encodeURIComponent(p.slug))}</loc>${day(p.published_at)}</url>`),
    ...(rubs ?? []).map((r) => `<url><loc>${site}/blog/rubrique/${x(encodeURIComponent(r.slug))}</loc></url>`),
    ...(pages ?? []).map((p) => `<url><loc>${site}/page/${x(encodeURIComponent(p.slug))}</loc>${day(p.updated_at)}</url>`),
    ...((servs ?? []).length ? [`<url><loc>${site}/services</loc></url>`] : []),
    ...(servs ?? []).map((p) => `<url><loc>${site}/services/${x(encodeURIComponent(p.slug))}</loc>${day(p.updated_at)}</url>`),
    ...((ress ?? []).length ? [`<url><loc>${site}/ressources</loc></url>`] : []),
    ...(ress ?? []).map((p) => `<url><loc>${site}/ressources/${x(encodeURIComponent(p.slug))}</loc>${day(p.updated_at)}</url>`),
  ];
  return new Response(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`,
    { headers: { ...cors, "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" } });
}

// ================= Services sur devis : demande envoyée par le questionnaire =================
const SERVICE_LIST_FIELDS = "id, slug, title, short, icon, image_url, sort";
const DEADLINES = ["Dès que possible", "Dans le mois", "Dans 1 à 3 mois", "Pas pressé"];
function newServiceRef(): string { return newRef().replace(/^LO-/, "SV-"); }
// deno-lint-ignore no-explicit-any
async function serviceRequest(req: Request, body: any): Promise<Response> {
  // piège à robots : champ caché que seuls les robots remplissent
  if (str(body.website, 200)) return json({ ok: true, ref: "SV-0000-OK" });
  const ip = (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "").trim().slice(0, 64) || null;
  const hourAgo = new Date(Date.now() - 3600_000).toISOString();
  // anti-abus : 5 demandes par heure et par adresse IP, 40 par heure pour tout le site (protège le quota d'emails)
  const { count: all } = await db.from("service_requests").select("id", { count: "exact", head: true }).gte("created_at", hourAgo);
  if ((all ?? 0) >= 40) { await logEvent("warn", "services", "Plus de 40 demandes de devis en une heure : les suivantes sont refusées pour l'instant"); return json({ error: "trop_de_demandes" }, 429); }
  if (ip) {
    const { count } = await db.from("service_requests").select("id", { count: "exact", head: true }).eq("ip", ip).gte("created_at", hourAgo);
    if ((count ?? 0) >= 5) return json({ error: "trop_de_demandes" }, 429);
  }
  const { data: sv } = await db.from("services").select("id, slug, title, questions").eq("slug", str(body.service, 80)).eq("published", true).maybeSingle();
  if (!sv) return json({ error: "service_introuvable" }, 404);
  const name = str(body.name, 100), email = str(body.email, 200).toLowerCase();
  const phone = str(body.phone, 30).replace(/[^\d+ ]/g, "").trim();
  const errors: Record<string, string> = {};
  if (name.length < 2) errors.name = "Indiquez votre nom.";
  if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email)) errors.email = "Adresse email invalide.";
  if (phone.replace(/\D/g, "").length < 8) errors.phone = "Numéro WhatsApp invalide.";
  const deadline = DEADLINES.includes(str(body.deadline, 40)) ? str(body.deadline, 40) : null;
  const message = str(body.message, 3000);
  if (message.length < 10) errors.message = "Décrivez votre besoin en quelques mots.";
  // réponses : seulement les questions du service, et seulement les choix proposés
  // deno-lint-ignore no-explicit-any
  const qs = (Array.isArray(sv.questions) ? sv.questions : []) as any[];
  const raw = Array.isArray(body.answers) ? body.answers : [];
  const answers: { q: string; a: string }[] = [];
  qs.forEach((q, i) => {
    const v = raw[i];
    let a = "";
    if (q.type === "one") a = (q.options ?? []).includes(String(v ?? "")) ? String(v) : "";
    else if (q.type === "many") a = (Array.isArray(v) ? v : []).map(String).filter((x: string) => (q.options ?? []).includes(x)).join(", ");
    else a = str(v, q.type === "long" ? 2000 : 300);
    if (q.required && !a) errors["q" + i] = "Réponse obligatoire.";
    if (a) answers.push({ q: String(q.label).slice(0, 200), a });
  });
  if (body.consent !== true) errors.consent = "Cochez la case pour envoyer votre demande.";
  if (Object.keys(errors).length) return json({ error: "champs_invalides", fields: errors }, 400);

  const row = { ref: newServiceRef(), service_id: sv.id, service_title: sv.title, name, company: str(body.company, 120) || null,
    email, phone: phone || null, deadline, answers, message, ip };
  const { data: r, error } = await db.from("service_requests").insert(row).select("id, ref").single();
  if (error) { await logEvent("error", "services", "Demande de devis non enregistrée", { erreur: error.message }); return json({ error: "error" }, 500); }
  await logEvent("info", "services", "Nouvelle demande de devis " + r.ref + " : " + sv.title + " — " + name + " <" + email + ">");
  // fiche client (CRM) : créée si l'email est nouveau
  try {
    const { data: c } = await db.from("customers").select("id, name, phone").eq("email", email).maybeSingle();
    if (!c) await db.from("customers").insert({ email, name, phone: phone || null });
    else if (!c.phone && phone) await db.from("customers").update({ phone }).eq("id", c.id);
  } catch (_) { /* la fiche client ne bloque jamais la demande */ }

  const { site } = siteCtx();
  const recapHtml = `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:14px">${
    [["Service", sv.title], ...(row.company ? [["Entreprise", row.company]] : []), ["WhatsApp", phone], ...(deadline ? [["Délai souhaité", deadline]] : []), ...answers.map((x) => [x.q, x.a])]
      .map(([k, v]) => `<tr><td style="padding:6px 10px 6px 0;color:#5b6b86;vertical-align:top;width:42%">${esc(k)}</td><td style="padding:6px 0;vertical-align:top"><b>${esc(v)}</b></td></tr>`).join("")
  }</table><div style="white-space:pre-wrap;background:#f6f8fc;border-radius:10px;padding:12px;margin-top:10px;font-size:14px">${esc(message)}</div>`;
  const recapText = ["Service : " + sv.title, ...(row.company ? ["Entreprise : " + row.company] : []), "WhatsApp : " + phone, ...(deadline ? ["Délai souhaité : " + deadline] : []),
    ...answers.map((x) => x.q + " : " + x.a), "", message].join("\n");
  // 1) accusé de réception au client
  const first = name.split(/\s+/)[0];
  await resendSend(email, {
    subject: "Demande de devis reçue : " + sv.title + " — " + r.ref,
    html: wrapHtml(`<p style="margin:0 0 12px">Bonjour ${esc(first)},</p>
<p style="margin:0 0 12px">Merci, nous avons bien reçu votre demande de devis <b>${esc(r.ref)}</b> pour le service <b>${esc(sv.title)}</b>.</p>
<p style="margin:0 0 12px">Nous l'étudions et vous envoyons votre devis gratuit <b>par email sous 48 heures</b> (jours ouvrés). Si une précision est nécessaire, nous vous écrirons sur WhatsApp ou par email.</p>
<p style="margin:16px 0 6px;font-weight:700">Récapitulatif de votre demande</p>${recapHtml}`),
    text: "Bonjour " + first + ",\n\nMerci, nous avons bien reçu votre demande de devis " + r.ref + " pour le service " + sv.title + ".\nNous vous envoyons votre devis gratuit par email sous 48 heures (jours ouvrés).\n\nRécapitulatif :\n" + recapText + footerText(),
    headers: { "X-Entity-Ref-ID": r.ref },
  }).catch(() => null);
  // 2) alerte à l'admin (email d'alerte des Réglages) ; « Répondre » dans Gmail écrit directement au client
  const { data: st } = await db.from("settings").select("value").eq("key", "admin_email").maybeSingle();
  const to = String(st?.value ?? "").trim();
  if (to) {
    await resendSend(to, {
      subject: "📝 Demande de devis " + sv.title + " — " + name,
      html: wrapHtml(`<p style="margin:0 0 6px"><b>${esc(name)}</b> &lt;${esc(email)}&gt; · ${esc(r.ref)}</p>${recapHtml}
<p style="text-align:center;margin:20px 0 0"><a href="${esc(site)}/admin#services" style="display:inline-block;background:${EM.O};color:#fff;font-weight:800;text-decoration:none;padding:12px 20px;border-radius:10px">Préparer le devis dans l'admin</a></p>`),
      text: "Demande de devis " + r.ref + " de " + name + " <" + email + ">\n\n" + recapText + "\n\nPréparer le devis : " + site + "/admin#services",
    }, email).catch(() => null);
  }
  return json({ ok: true, ref: r.ref });
}

// ================= Ressources gratuites (SQL 81) : nom + email → lien de téléchargement par email =================
// Le lien est un lien de téléchargement comme ceux des logiciels (table downloads, page /dl) :
// personnel, limité dans le temps et en nombre de téléchargements, révocable dans l'admin (onglet Liens).
const RESOURCE_LIST_FIELDS = "id, slug, title, short, image_url, gallery, version, platform, file_label, sort";
const RES_CONSENT = "J'accepte que licenceoff.com utilise mon nom et mon email pour m'envoyer cette ressource, puis me recontacter et m'envoyer ses offres et nouveautés. Je peux me désinscrire ou demander la suppression de mes données à tout moment, en un clic depuis chaque email.";
// deno-lint-ignore no-explicit-any
async function resourceRequest(req: Request, body: any): Promise<Response> {
  // piège à robots : champ caché que seuls les robots remplissent
  if (str(body.website, 200)) return json({ ok: true });
  const ip = (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "").trim().slice(0, 64) || null;
  const hourAgo = new Date(Date.now() - 3600_000).toISOString(), dayAgo = new Date(Date.now() - 86_400_000).toISOString();
  // anti-abus : 60 demandes par heure pour tout le site (protège le quota d'emails), 5 par heure et par adresse IP
  const { count: all } = await db.from("resource_signups").select("id", { count: "exact", head: true }).gte("created_at", hourAgo);
  if ((all ?? 0) >= 60) { await logEvent("warn", "ressources", "Plus de 60 demandes de ressources en une heure : les suivantes sont refusées pour l'instant"); return json({ error: "trop_de_demandes" }, 429); }
  if (ip) {
    const { count } = await db.from("resource_signups").select("id", { count: "exact", head: true }).eq("ip", ip).gte("created_at", hourAgo);
    if ((count ?? 0) >= 5) return json({ error: "trop_de_demandes" }, 429);
  }
  const { data: rs } = await db.from("resources").select("id, slug, title, file_path, items, link_days, max_downloads").eq("slug", str(body.resource, 80)).eq("published", true).maybeSingle();
  if (!rs || !rs.file_path) return json({ error: "ressource_introuvable" }, 404);
  const name = str(body.name, 100).replace(/[\u0000-\u001f<>]/g, ""), email = str(body.email, 200).toLowerCase();
  const errors: Record<string, string> = {};
  if (name.length < 2) errors.name = "Indiquez votre prénom et votre nom.";
  if (!/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(email)) errors.email = "Adresse email invalide.";
  if (body.consent !== true) errors.consent = "Cochez la case pour recevoir la ressource.";
  if (Object.keys(errors).length) return json({ error: "champs_invalides", fields: errors }, 400);
  // anti-abus par email : 5 demandes par jour en tout, 2 par jour pour la même ressource
  const { data: mine } = await db.from("resource_signups").select("resource_id").eq("email", email).gte("created_at", dayAgo).limit(20);
  if ((mine ?? []).length >= 5) return json({ error: "trop_de_demandes" }, 429);
  if ((mine ?? []).filter((m) => m.resource_id === rs.id).length >= 2) return json({ error: "deja_envoye" }, 429);
  const offers = true; // case unique : le consentement couvre l'envoi de la ressource, le recontact et nos offres
  const base = { resource_id: rs.id, resource_title: rs.title, name, email, offers_optin: offers, consent_text: RES_CONSENT, ip, user_agent: str(req.headers.get("user-agent"), 300) || null };
  // client bloqué (Clients > 🚩) : rien n'est envoyé automatiquement, c'est l'équipe qui décide
  const { data: flag } = await db.from("customer_flags").select("level").eq("email", email).maybeSingle();
  if (flag?.level === "blocked") {
    await db.from("resource_signups").insert({ ...base, status: "blocked" });
    await logEvent("warn", "ressources", "Ressource « " + rs.title + " » demandée par un client bloqué : rien n'a été envoyé", { email });
    return json({ error: "by_team" }, 403);
  }
  // nouveau lien ; les liens précédents de la même personne pour cette ressource sont désactivés
  await db.from("downloads").update({ status: "revoked", revoked_at: new Date().toISOString(), revoked_reason: "renewed" })
    .eq("resource_id", rs.id).eq("email", email).neq("status", "revoked");
  const token = newToken(24);
  const nFiles = Math.max(1, Array.isArray(rs.items) ? rs.items.length : 1); // « dossier » : le lien compte les téléchargements fichier par fichier
  const days = Math.max(1, Math.min(30, Number(rs.link_days) || 3)), perFile = Math.max(1, Math.min(10, Number(rs.max_downloads) || 3)), max = perFile * nFiles;
  const { data: dl, error: e1 } = await db.from("downloads").insert({ token, email, note: "ressource:" + rs.slug, status: "active", max_downloads: max,
    expires_at: new Date(Date.now() + days * 86_400_000).toISOString(), activated_at: new Date().toISOString(), resource_id: rs.id, created_by: "client" }).select("id").single();
  if (e1 || !dl) { await logEvent("error", "ressources", "Lien de ressource non créé", { erreur: e1?.message ?? null }); return json({ error: "error" }, 500); }
  const { site, wa } = siteCtx();
  const link = site + "/dl?t=" + encodeURIComponent(token);
  const validity = "Ce lien est personnel : il est valable " + days + " jour" + (days > 1 ? "s" : "") + ", pour " + perFile + " téléchargement" + (perFile > 1 ? "s" : "") + (nFiles > 1 ? " de chaque fichier" : "") + ".";
  const { data: su } = await db.from("resource_signups").insert({ ...base, status: "sent", download_id: dl.id }).select("id, erase_token").single();
  const eraseLink = su ? site + "/supprimer-mes-donnees?t=" + encodeURIComponent(su.erase_token) : "";
  const sent = await resendSend(email, {
    subject: "Votre ressource gratuite : " + rs.title,
    html: wrapHtml(`<p style="margin:0 0 12px">${esc(hello(name))}</p>
<p style="margin:0 0 12px">Merci pour votre intérêt. Voici votre ressource gratuite <b>${esc(rs.title)}</b>${nFiles > 1 ? " (" + nFiles + " fichiers)" : ""}.</p>
${buttonHtml(link, "Télécharger la ressource")}
<p style="margin:0 0 12px;font-size:13px;color:#5b6b86;text-align:center">${esc(validity)} Après ce délai, vous pouvez la redemander sur <a href="${esc(site)}/ressources/${esc(encodeURIComponent(rs.slug))}" style="color:${EM.B}">notre site</a>.</p>
<p style="margin:16px 0 12px">Une question, ou besoin d'une licence Windows ou Office ? Nous vous répondons sur WhatsApp.</p>${waButtonHtml(wa)}
<p style="margin:12px 0 0;font-size:12px;color:#8a97ad">Vous recevez cet email parce que vous avez demandé cette ressource sur licenceoff.com. Si ce n'est pas vous, ignorez simplement cet email.</p>${eraseLink ? `<p style="margin:10px 0 0;font-size:12px;color:#8a97ad"><a href="${esc(eraseLink)}" style="color:#8a97ad">Supprimer mes données</a> (nous supprimons votre contact de notre base, sur confirmation).</p>` : ""}`),
    text: hello(name) + "\n\nMerci pour votre intérêt. Voici votre ressource gratuite : " + rs.title + "\n\nTélécharger : " + link + "\n" + validity +
      "\n\nUne question ? WhatsApp : https://wa.me/" + wa + "\n\nVous recevez cet email parce que vous avez demandé cette ressource sur licenceoff.com." + (eraseLink ? "\nSupprimer mes données : " + eraseLink : "") + footerText(),
    headers: { "X-Entity-Ref-ID": "RES-" + String(dl.id).slice(0, 8) },
  }).catch(() => ({ ok: false }));
  if (su && !sent?.ok) await db.from("resource_signups").update({ status: "failed" }).eq("id", su.id);
  if (offers) await setMarketing(email, true, "ressource").catch(() => null);
  await logEvent(sent?.ok ? "info" : "error", "ressources", "Ressource « " + rs.title + " » demandée par " + name + " <" + email + ">" + (sent?.ok ? "" : " — email NON envoyé"));
  if (!sent?.ok) return json({ error: "email_non_envoye" }, 502);
  return json({ ok: true });
}

Deno.serve(async (req) => {
  try { return await handle(req); } catch (e) {
    await logEvent("error", "boutique", "Erreur inattendue dans la fonction boutique", e);
    return json({ error: "erreur_serveur" }, 500);
  }
});
// ================= Messages reçus (Cloudflare Email Routing → Worker → ici) =================
// Le Worker envoie l'email brut. Un email n'est jamais une preuve d'identité : on le traite comme
// un simple message (taille limitée, nombre limité par heure, texte seulement, aucun lien exécuté).
// Comparaison à temps constant (le secret ne se devine pas caractère par caractère)
function safeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a), y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
// Version « comme dans Gmail » de l'email (boutons, couleurs, logos). Gardée telle quelle : elle n'est
// JAMAIS affichée directement, l'admin la nettoie et l'ouvre dans un cadre isolé (sans scripts, sans formulaires).
// Les images intégrées à l'email (cid:) sont recopiées dedans (petites seulement), les pièces jointes ne sont pas gardées.
function b64(u: Uint8Array): string {
  let s = "";
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(s);
}
// deno-lint-ignore no-explicit-any
function inboundHtml(m: any): string | null {
  let html = String(m.html ?? "");
  if (!html.trim()) return null;
  const MAX = 1_500_000;
  let budget = 1_000_000;
  // deno-lint-ignore no-explicit-any
  for (const a of (m.attachments ?? []) as any[]) {
    const cid = String(a.contentId ?? "").replace(/^<|>$/g, "").trim();
    const type = String(a.mimeType ?? "").toLowerCase();
    if (!cid || !/^image\/(png|jpe?g|gif|webp)$/.test(type) || !a.content) continue;
    const u = a.content instanceof Uint8Array ? a.content : new Uint8Array(a.content);
    if (u.byteLength > 300_000 || u.byteLength > budget) continue;
    const ref = "cid:" + cid;
    if (!html.includes(ref)) continue;
    budget -= u.byteLength;
    html = html.split(ref).join("data:" + type + ";base64," + b64(u));
  }
  if (html.length > MAX) html = String(m.html);
  return html.length > MAX ? null : html;
}
async function inbound(req: Request): Promise<Response> {
  // Sécurité : seul le Worker Cloudflare connaît ce secret (settings.inbound_secret, fichier 40-securite.sql).
  // Sans lui, n'importe qui pourrait déposer de faux messages « de clients » dans l'admin.
  const { data: is } = await db.from("settings").select("value").eq("key", "inbound_secret").maybeSingle();
  const want = String(is?.value ?? "");
  const got = String(req.headers.get("x-inbound-secret") ?? "");
  if (!want || !safeEqual(got, want)) {
    await logEvent("warn", "messages", "Email reçu refusé : secret du Worker Cloudflare absent ou faux (voir INBOUND_SECRET)");
    // 503 : le Worker renvoie l'email à l'expéditeur au lieu de le perdre en silence
    return json({ error: "non_autorise" }, 503);
  }
  const buf = new Uint8Array(await req.arrayBuffer());
  if (!buf.length || buf.length > 5 * 1048576) return json({ error: "taille" }, 413);
  const { count } = await db.from("inbox_messages").select("id", { count: "exact", head: true }).eq("direction", "in")
    .gte("created_at", new Date(Date.now() - 3600_000).toISOString());
  if ((count ?? 0) >= 200) { await logEvent("warn", "messages", "Plus de 200 emails reçus en une heure : les suivants sont refusés pour l'instant"); return json({ error: "trop" }, 429); }
  const { default: PostalMime } = await import("npm:postal-mime@2.4.4");
  // deno-lint-ignore no-explicit-any
  let m: any;
  try { m = await PostalMime.parse(buf); } catch (e) { await logEvent("error", "messages", "Email reçu illisible", e); return json({ error: "illisible" }, 400); }
  const email = String(m.from?.address ?? req.headers.get("x-envelope-from") ?? "").trim().toLowerCase().slice(0, 200);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ ok: true, ignored: "expediteur" });
  if (email.endsWith("@licenceoff.com")) return json({ ok: true, ignored: "boucle" });
  const subject = String(m.subject ?? "").slice(0, 300);
  let text = String(m.text ?? "").trim();
  if (!text && m.html) text = String(m.html).replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, "").replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n").replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/\n{3,}/g, "\n\n").trim();
  text = text.slice(0, 20000);
  const html = inboundHtml(m);
  // deno-lint-ignore no-explicit-any
  const headers = (m.headers ?? []) as any[];
  const auto = headers.some((h) => (h.key === "auto-submitted" && !/^no$/i.test(String(h.value))) || h.key === "x-autoreply" || (h.key === "precedence" && /bulk|junk|auto_reply/i.test(String(h.value))));
  // commande : n° cité dans l'objet ou le texte, sinon la dernière commande de cet email
  let orderRef = (subject + "\n" + text).match(/LO-\d{4}-[A-Z0-9]{5}/)?.[0] ?? null;
  if (!orderRef) {
    const { data: last } = await db.from("orders").select("ref").eq("email", email).order("created_at", { ascending: false }).limit(1).maybeSingle();
    orderRef = last?.ref ?? null;
  }
  const { data: cust } = await db.from("customers").select("id, name").eq("email", email).maybeSingle();
  let name = String(m.from?.name ?? "").trim().slice(0, 120) || cust?.name || null;
  if (!name) { const { data: o } = await db.from("orders").select("customer_name").eq("email", email).limit(1).maybeSingle(); name = o?.customer_name ?? null; }
  const row = {
    direction: "in", status: auto ? "read" : "new", customer_email: email, customer_name: name, customer_id: cust?.id ?? null,
    to_email: String(req.headers.get("x-envelope-to") ?? m.to?.[0]?.address ?? "").slice(0, 200) || null,
    subject: subject || null, body_text: text || "(message vide)",
    ...(html ? { body_html: html } : {}),
    // deno-lint-ignore no-explicit-any
    attachments: (m.attachments ?? []).length ? (m.attachments as any[]).slice(0, 20).map((a) => ({ nom: String(a.filename ?? "fichier").slice(0, 120), taille: a.content?.byteLength ?? 0 })) : null,
    message_id: String(m.messageId ?? "").slice(0, 300) || null, in_reply_to: String(m.inReplyTo ?? "").slice(0, 300) || null,
    order_ref: orderRef, auto_reply: auto,
  };
  let { error } = await db.from("inbox_messages").insert(row);
  // SQL 78 pas encore appliqué (colonne body_html absente) : on garde au moins le texte
  if (error && /body_html/.test(String(error.message))) {
    // deno-lint-ignore no-unused-vars
    const { body_html, ...rest } = row as Record<string, unknown>;
    ({ error } = await db.from("inbox_messages").insert(rest));
  }
  if (error) {
    if (String(error.message).includes("duplicate")) return json({ ok: true, ignored: "doublon" });
    await logEvent("error", "messages", "Message de " + email + " non enregistré", { erreur: error.message }, orderRef);
    return json({ error: "error" }, 500);
  }
  await logEvent("info", "messages", (auto ? "Réponse automatique reçue de " : "Nouveau message de ") + (name ? name + " " : "") + "<" + email + "> : « " + (subject || "sans objet") + " »", { pieces_jointes: row.attachments?.length ?? 0 }, orderRef);
  // alerte par email à l'admin (si l'email d'alerte est réglé). « Répondre » dans Gmail écrit directement au client.
  if (!auto) {
    const { data: st } = await db.from("settings").select("value").eq("key", "admin_email").maybeSingle();
    const to = String(st?.value ?? "").trim();
    if (to) {
      const { site } = siteCtx();
      await resendSend(to, {
        subject: "✉️ Message de " + (name || email) + (subject ? " : " + subject : ""),
        html: wrapHtml(`<p style="margin:0 0 6px"><b>${esc(name || "")}</b> &lt;${esc(email)}&gt;${orderRef ? " · commande " + esc(orderRef) : ""}</p><p style="margin:0 0 12px;color:#5b6b86">${esc(subject || "Sans objet")}</p><div style="white-space:pre-wrap;background:#f6f8fc;border-radius:10px;padding:12px;font-size:14px">${esc(text.slice(0, 3000))}</div><p style="text-align:center;margin:20px 0 0"><a href="${esc(site)}/admin" style="display:inline-block;background:${EM.O};color:#fff;font-weight:800;text-decoration:none;padding:12px 20px;border-radius:10px">Répondre depuis l'admin</a></p>`),
        text: "Message de " + (name || "") + " <" + email + ">" + (orderRef ? " (commande " + orderRef + ")" : "") + "\n" + subject + "\n\n" + text.slice(0, 3000) + "\n\nRépondre depuis l'admin : " + site + "/admin",
      }, email).catch(() => null);
    }
  }
  return json({ ok: true });
}

async function handle(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method === "GET" && new URL(req.url).searchParams.has("sitemap")) return sitemap();
  if (req.method === "GET" && new URL(req.url).searchParams.has("blog_rss")) return blogRss();
  if (req.method === "GET" && new URL(req.url).searchParams.has("feed")) return productFeed(String(new URL(req.url).searchParams.get("feed")));
  if (req.method === "POST" && new URL(req.url).searchParams.has("inbound")) return inbound(req);
  if (req.method !== "POST") return json({ error: "method" }, 405);

  // deno-lint-ignore no-explicit-any
  let body: any;
  try { body = await req.json(); } catch (_) { return json({ error: "bad_json" }, 400); }

  switch (body.action) {
    // ---------- Statistiques de visites ----------
    case "hit": {
      const ua = req.headers.get("user-agent") ?? "";
      if (/bot|crawl|spider|preview|facebookexternalhit|whatsapp/i.test(ua)) return json({ ok: true });
      const page = str(body.page, 100).split("?")[0] || "/";
      let ref = "";
      try { ref = body.ref ? new URL(String(body.ref)).hostname.replace(/^www\./, "") : ""; } catch (_) { /* ignore */ }
      if (ref.endsWith("licenceoff.com") || ref.endsWith("pages.dev")) ref = "";
      await db.from("page_views").insert({
        page, visitor: str(body.v, 40) || null, referrer: ref.slice(0, 100) || null,
        device: /Mobi|Android|iPhone/i.test(ua) ? "mobile" : "ordinateur",
      });
      // compteur de vues de l'article (tri « les plus lus » du blog)
      const art = page.match(/^\/blog\/([a-z0-9-]{1,120})\/?$/);
      if (art && art[1] !== "rubrique") await db.rpc("post_view", { p_slug: art[1] });
      return json({ ok: true });
    }
    // ---------- Lecture d'un article : temps passé, jusqu'où, clic vers la boutique (envoyé en quittant la page) ----------
    case "read": {
      const ua = req.headers.get("user-agent") ?? "";
      if (/bot|crawl|spider|preview|facebookexternalhit|whatsapp/i.test(ua)) return json({ ok: true });
      const slug = str(body.slug, 120);
      if (!/^[a-z0-9-]{1,120}$/.test(slug)) return json({ ok: true });
      let ref = "";
      try { ref = body.ref ? new URL(String(body.ref)).hostname.replace(/^www\./, "") : ""; } catch (_) { /* ignore */ }
      if (ref.endsWith("licenceoff.com") || ref.endsWith("pages.dev")) ref = "";
      await db.from("post_reads").insert({
        post_slug: slug, seconds: Math.max(0, Math.min(3600, Math.round(Number(body.sec) || 0))),
        scroll: Math.max(0, Math.min(100, Math.round(Number(body.scroll) || 0))), clicked: body.clicked === true,
        visitor: str(body.v, 40) || null, referrer: ref.slice(0, 100) || null,
      });
      return json({ ok: true });
    }

    // ---------- Catalogue complet ----------
    case "catalog": {
      const [{ data: cats }, { data: prods, error }] = await Promise.all([
        db.from("categories").select("id, slug, name, sort, parent_id, description").eq("active", true).order("sort").order("name"),
        db.from("products").select(PRODUCT_FIELDS).eq("active", true).order("sort").order("name"),
      ]);
      if (error) return json({ error: "error" }, 500);
      await applyPromos(prods ?? []);
      const byId = Object.fromEntries((cats ?? []).map((c) => [c.id, c]));
      const counts = await stockCounts((prods ?? []).filter((p) => STOCK_TYPES.includes(p.delivery_type)).map((p) => p.id));
      return json({
        // parent = slug de la catégorie principale (null pour une catégorie principale)
        categories: (cats ?? []).map((c) => ({ slug: c.slug, name: c.name, description: c.description ?? "", parent: byId[c.parent_id]?.slug ?? null })),
        products: (prods ?? []).map((p) => publicProduct(p, counts, byId)),
      });
    }

    // ---------- Une fiche produit ----------
    case "product": {
      const { data: p } = await db.from("products").select(PRODUCT_FIELDS).eq("slug", str(body.slug, 80)).eq("active", true).maybeSingle();
      if (!p) return json({ error: "not_found" }, 404);
      await applyPromos([p]);
      const { data: cats } = await db.from("categories").select("id, slug, name, parent_id");
      const byId = Object.fromEntries((cats ?? []).map((c) => [c.id, c]));
      const counts = await stockCounts(STOCK_TYPES.includes(p.delivery_type) ? [p.id] : []);
      const cat = byId[p.category_id], parent = cat?.parent_id ? byId[cat.parent_id] : null;
      // avis validés par l'admin
      const { data: revs } = await db.from("product_reviews").select("name, rating, comment, reply, created_at")
        .eq("product_id", p.id).eq("status", "approved").order("created_at", { ascending: false }).limit(200);
      const all = revs ?? [];
      const rating = all.length ? { avg: Math.round(all.reduce((s, r) => s + r.rating, 0) / all.length * 10) / 10, count: all.length } : null;
      return json({ product: { ...publicProduct(p, counts, byId), category_name: cat?.name ?? null,
        category_parent: parent ? { slug: parent.slug, name: parent.name } : null, rating,
        reviews: all.slice(0, 30).map((r) => ({ name: r.name, rating: r.rating, comment: r.comment ?? "", reply: r.reply ?? "", date: r.created_at })) } });
    }

    // ---------- FAQ ----------
    case "faq": {
      const { data, error } = await db.from("faqs").select("question, answer").eq("active", true).order("sort").order("created_at");
      if (error) return json({ error: "error" }, 500);
      return json({ faqs: data });
    }

    // ---------- Blog ----------
    case "posts": {
      // tri : vues (les plus lus, par défaut), recent, tendance (vues des 7 derniers jours), rapide (lecture la plus courte)
      const [{ data, error }, { data: rubs }] = await Promise.all([
        db.rpc("blog_list"),
        db.from("rubriques").select("id, slug, name, description, parent_id, category_slug, sort").eq("active", true).order("sort").order("name"),
      ]);
      if (error) return json({ error: "error" }, 500);
      // deno-lint-ignore no-explicit-any
      let list: any[] = (data as any[]) ?? [];
      const all = rubs ?? [];
      const bySlug = Object.fromEntries(all.map((r) => [r.slug, r]));
      const counts: Record<string, number> = {};
      for (const p of list) if (p.rubrique) {
        counts[p.rubrique] = (counts[p.rubrique] ?? 0) + 1;
        const par = all.find((r) => r.id === bySlug[p.rubrique]?.parent_id); if (par) counts[par.slug] = (counts[par.slug] ?? 0) + 1;
      }
      const want = str(body.rubrique, 80);
      const cur = want ? bySlug[want] : null;
      if (want && !cur) return json({ posts: [], rubrique: null, rubriques: [], not_found: true });
      if (cur) {
        const kids = new Set([cur.slug, ...all.filter((r) => r.parent_id === cur.id).map((r) => r.slug)]);
        list = list.filter((p) => kids.has(p.rubrique));
      }
      const sort = ["vues", "recent", "tendance", "rapide"].includes(body.sort) ? body.sort : "vues";
      const date = (p: { published_at: string }) => new Date(p.published_at).getTime();
      list.sort((a, b) => sort === "recent" ? date(b) - date(a)
        : sort === "tendance" ? b.views_7d - a.views_7d || b.views - a.views || date(b) - date(a)
        : sort === "rapide" ? a.words - b.words || date(b) - date(a)
        : b.views - a.views || date(b) - date(a));
      const minutes = (w: number) => Math.max(1, Math.round(w / 200));
      const parentOf = (r: { parent_id: string | null }) => all.find((x) => x.id === r.parent_id);
      return json({
        posts: list.slice(0, Math.min(Number(body.limit) || 60, 200)).map((p) => ({ ...p, minutes: minutes(p.words), words: undefined })),
        rubrique: cur ? { slug: cur.slug, name: cur.name, description: cur.description ?? "", parent: parentOf(cur) ? { slug: parentOf(cur)!.slug, name: parentOf(cur)!.name } : null } : null,
        // sous-rubriques (onglets du blog) : rubriques sans enfant, avec leur nombre d'articles
        rubriques: all.filter((r) => !all.some((k) => k.parent_id === r.id)).map((r) => ({ slug: r.slug, name: r.name, count: counts[r.slug] ?? 0 })),
      });
    }
    // ---------- Pages libres (créées dans l'admin) ----------
    case "nav": { // liens du menu et du pied de page
      const [{ data }, { data: px }, { data: ga }, { count: resCount }] = await Promise.all([
        db.from("pages").select("slug, title, in_menu, in_footer").eq("published", true).order("sort").order("title"),
        db.from("settings").select("value").eq("key", "meta_pixel_id").maybeSingle(),
        db.from("settings").select("key, value").in("key", ["google_ads_id", "google_ads_purchase_label"]),
        db.from("resources").select("id", { count: "exact", head: true }).eq("published", true).not("file_path", "is", null), // lien « Ressources gratuites » seulement s'il y en a
      ]);
      const gset = Object.fromEntries((ga ?? []).map((r) => [r.key, String(r.value ?? "")]));
      const gadsId = /^AW-\d{6,15}$/.test(gset.google_ads_id ?? "") ? gset.google_ads_id : "";
      const gadsLabel = gadsId && /^[A-Za-z0-9_-]{4,40}$/.test(gset.google_ads_purchase_label ?? "") ? gset.google_ads_purchase_label : "";
      return json({ pixel: /^\d{5,20}$/.test(String(px?.value ?? "")) ? String(px?.value) : "", gads: gadsId, gads_purchase: gadsLabel, menu: (data ?? []).filter((p) => p.in_menu).map((p) => ({ slug: p.slug, title: p.title })),
        footer: (data ?? []).filter((p) => p.in_footer).map((p) => ({ slug: p.slug, title: p.title })), resources: (resCount ?? 0) > 0 });
    }
    case "page": {
      const { data } = await db.from("pages").select("slug, title, content, image_url, seo_title, seo_description, updated_at, show_whatsapp")
        .eq("slug", str(body.slug, 120)).eq("published", true).maybeSingle();
      if (!data) return json({ error: "not_found" }, 404);
      return json({ page: data });
    }
    // ---------- Services sur devis (Analyse de données, Google Ads…) ----------
    case "services": {
      const { data, error } = await db.from("services").select(SERVICE_LIST_FIELDS).eq("published", true).order("sort").order("title");
      if (error) return json({ error: "error" }, 500);
      return json({ services: data ?? [] });
    }
    case "service": {
      // deno-lint-ignore no-explicit-any
      const { data } = await db.from("services").select(SERVICE_LIST_FIELDS + ", content, portfolio, cert_title, cert_issuer, cert_image_url, cert_url, questions, seo_title, seo_description, updated_at")
        .eq("slug", str(body.slug, 80)).eq("published", true).maybeSingle() as { data: any };
      if (!data) return json({ error: "not_found" }, 404);
      const { data: others } = await db.from("services").select(SERVICE_LIST_FIELDS).eq("published", true).neq("id", data.id).order("sort").limit(6);
      // deno-lint-ignore no-explicit-any
      const { id: _id, ...pub } = data as any;
      return json({ service: pub, others: others ?? [] });
    }
    case "service_request": return serviceRequest(req, body);
    // ---------- Ressources gratuites (guides, modèles…) : liste, fiche, demande par email ----------
    case "resources": {
      const { data, error } = await db.from("resources").select(RESOURCE_LIST_FIELDS).eq("published", true).not("file_path", "is", null).order("sort").order("title");
      if (error) return json({ resources: [] }); // table pas encore créée (SQL 81) : page vide, pas d'erreur
      return json({ resources: data ?? [] });
    }
    case "resource": {
      // deno-lint-ignore no-explicit-any
      const { data } = await db.from("resources").select(RESOURCE_LIST_FIELDS + ", content, items, link_days, max_downloads, seo_title, seo_description, updated_at")
        .eq("slug", str(body.slug, 80)).eq("published", true).not("file_path", "is", null).maybeSingle() as { data: any };
      if (!data) return json({ error: "not_found" }, 404);
      const { data: others } = await db.from("resources").select(RESOURCE_LIST_FIELDS).eq("published", true).not("file_path", "is", null).neq("id", data.id).order("sort").limit(6);
      // deno-lint-ignore no-explicit-any
      const { id: _id, items: _it, ...pub } = data as any;
      pub.items = (Array.isArray(_it) ? _it : []).map((x: { label?: string }) => String(x?.label ?? "")).filter(Boolean); // noms seulement : jamais les adresses des fichiers
      return json({ resource: pub, others: (others ?? []).map(({ id: _x, ...o }) => o), consent: RES_CONSENT });
    }
    case "resource_request": return resourceRequest(req, body);
    // ---------- « Supprimer mes données » (lien dans les emails) : confirmation puis effacement du contact ----------
    case "erase_info": {
      const t = str(body.t, 80);
      const { data } = t ? await db.from("resource_signups").select("email").eq("erase_token", t).maybeSingle() : { data: null };
      if (!data) return json({ error: "not_found" }, 404);
      return json({ ok: true, email: maskEmail(data.email) });
    }
    case "erase_confirm": {
      const t = str(body.t, 80);
      const { data } = t ? await db.from("resource_signups").select("email").eq("erase_token", t).maybeSingle() : { data: null };
      if (!data) return json({ error: "not_found" }, 404);
      const email = String(data.email).toLowerCase();
      await db.from("downloads").update({ status: "revoked", revoked_at: new Date().toISOString(), revoked_reason: "admin" }).eq("email", email).not("resource_id", "is", null);
      await db.from("resource_signups").delete().eq("email", email);
      await db.from("marketing_contacts").delete().eq("email", email);
      // fiche client / compte : supprimée seulement s'il n'y a aucune commande (les commandes sont gardées pour la comptabilité)
      const { count: nOrders } = await db.from("orders").select("id", { count: "exact", head: true }).eq("email", email);
      if (!nOrders) await db.from("customers").delete().eq("email", email);
      await logEvent("info", "ressources", "Données supprimées à la demande du contact (lien dans l'email)", { email: maskEmail(email), commandes_gardees: nOrders ?? 0 });
      return json({ ok: true, kept_orders: (nOrders ?? 0) > 0 });
    }

    case "post": {
      const { data } = await db.from("posts").select("slug, title, excerpt, content, cover_url, cover_video, published_at, updated_at, views, rubrique_id, show_whatsapp")
        .eq("slug", str(body.slug, 120)).eq("published", true).maybeSingle();
      if (!data) return json({ error: "not_found" }, 404);
      const { rubrique_id, ...post } = data;
      let rubrique = null, related: unknown[] = [];
      if (rubrique_id) {
        const { data: r } = await db.from("rubriques").select("slug, name, category_slug, parent_id").eq("id", rubrique_id).eq("active", true).maybeSingle();
        if (r) {
          const { data: par } = r.parent_id ? await db.from("rubriques").select("slug, name").eq("id", r.parent_id).maybeSingle() : { data: null };
          rubrique = { slug: r.slug, name: r.name, category_slug: r.category_slug ?? null, parent: par ?? null };
          // autres articles de la même rubrique, les plus lus d'abord
          const { data: rel } = await db.from("posts").select("slug, title, cover_url, cover_video, published_at").eq("published", true)
            .eq("rubrique_id", rubrique_id).neq("slug", post.slug).order("views", { ascending: false }).limit(3);
          related = rel ?? [];
        }
      }
      const words = String(post.content || "").trim().split(/\s+/).filter(Boolean).length;
      return json({ post: { ...post, minutes: Math.max(1, Math.round(words / 200)) }, rubrique, related });
    }

    // ---------- Parrainage : code d'un lien (?ref=) et prix du panier ----------
    case "ref_info": {
      const rc = await findCode(normCode(body.code));
      if (!rc) return json({ error: "code_invalide" }, 404);
      if (body.click === true) await db.rpc("referral_click", { p_id: rc.id }).then(() => {}, () => {});
      return json({ code: rc.code, discount_pct: Number(rc.discount_pct), parrain: String(rc.parrains?.name ?? "").split(/\s+/)[0] });
    }
    // ---------- Panier : produits physiques et tarifs de livraison ----------
    case "cart_info": {
      const slugs = (Array.isArray(body.slugs) ? body.slugs : []).slice(0, 50).map((x: unknown) => str(x, 80));
      const { data: prods } = slugs.length ? await db.from("products").select("slug, delivery_type").in("slug", slugs).eq("active", true) : { data: [] };
      return json({
        physical: (prods ?? []).filter((p) => p.delivery_type === "physical").map((p) => p.slug),
        shipping: { home: await setting("shipping_home_fcfa", 1500), bus: await setting("shipping_bus_fcfa", 1000) },
        pay_mode: await payMode(),
      });
    }

    case "quote": { // prix du panier avec le code parrain (le serveur recalcule tout à la commande)
      const rc = await findCode(normCode(body.code));
      const slugs = (Array.isArray(body.slugs) ? body.slugs : []).slice(0, 30).map((x: unknown) => str(x, 80));
      const { data: prods0 } = await db.from("products").select("id, slug, price_fcfa, wholesale_price_fcfa").in("slug", slugs).eq("active", true);
      const prods = await applyPromos(prods0 ?? []);
      return json({ code: rc?.code ?? null, discount_pct: rc ? Number(rc.discount_pct) : 0,
        prices: Object.fromEntries((prods ?? []).map((p) => [p.slug, referralPrice(p, rc ? Number(rc.discount_pct) : 0).unit])),
        list: Object.fromEntries((prods ?? []).map((p) => [p.slug, p.price_fcfa])) }); // prix du moment (promo comprise), sans code
    }

    // ---------- Espace parrain (connexion par lien envoyé par email) ----------
    // ================= Comptes clients (lien magique, sans mot de passe) =================
    case "account_login": {
      const email = str(body.email, 200).toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: "email_invalide" }, 400);
      // anti-abus pour tout le site : au plus 60 liens de connexion par heure (protège le quota d'emails Resend)
      const { count: all } = await db.from("customer_sessions").select("token_hash", { count: "exact", head: true })
        .eq("kind", "login").gte("created_at", new Date(Date.now() - 3600_000).toISOString());
      if ((all ?? 0) >= 60) {
        await logEvent("warn", "connexion", "Plus de 60 demandes de lien de connexion en une heure : les suivantes sont refusées pour l'instant");
        return json({ error: "trop_de_demandes" }, 429);
      }
      // anti-abus : 5 liens par email et par heure
      const { data: c0 } = await db.from("customers").select("id").eq("email", email).maybeSingle();
      let cid = c0?.id as string | undefined;
      if (cid) {
        const { count } = await db.from("customer_sessions").select("token_hash", { count: "exact", head: true })
          .eq("customer_id", cid).eq("kind", "login").gte("created_at", new Date(Date.now() - 3600_000).toISOString());
        if ((count ?? 0) >= 5) { await logEvent("warn", "connexion", "Trop de demandes de lien de connexion pour " + email + " (5 par heure) : bloqué"); return json({ ok: true }); }
      } else {
        // nom repris de la dernière commande passée avec cet email, s'il y en a une
        const { data: last } = await db.from("orders").select("customer_name, phone").eq("email", email).order("created_at", { ascending: false }).limit(1).maybeSingle();
        const { data: c1, error } = await db.from("customers").insert({ email, name: last?.customer_name ?? null, phone: last?.phone ?? null }).select("id").single();
        if (error) return json({ error: "error" }, 500);
        cid = c1.id;
      }
      const t = newToken(32);
      await db.from("customer_sessions").insert({ token_hash: await sha256(t), customer_id: cid, kind: "login", expires_at: new Date(Date.now() + 30 * 60_000).toISOString() });
      const { site } = siteCtx();
      const link = site + "/compte?t=" + t;
      await resendSend(email, {
        subject: "Votre lien de connexion à votre compte",
        html: wrapHtml(`<p style="margin:0 0 12px">Bonjour,</p><p style="margin:0 0 12px">Cliquez sur ce bouton pour ouvrir votre compte licenceoff.com : vos commandes, vos clés, vos favoris. Le lien marche une seule fois, pendant 30 minutes.</p><p style="text-align:center;margin:22px 0"><a href="${esc(link)}" style="display:inline-block;background:${EM.O};color:#fff;font-weight:800;text-decoration:none;padding:14px 22px;border-radius:10px">Ouvrir mon compte</a></p><p style="font-size:13px;color:#5b6b86">Vous n'avez rien demandé ? Ignorez cet email.</p>`),
        text: "Votre lien de connexion (30 minutes, une seule fois) : " + link,
      });
      return json({ ok: true });
    }
    case "account_session": {
      const h = await sha256(str(body.t, 100));
      const { data: used } = await db.from("customer_sessions").update({ used_at: new Date().toISOString() })
        .eq("token_hash", h).eq("kind", "login").is("used_at", null).gt("expires_at", new Date().toISOString()).select("customer_id");
      if (!used?.length) return json({ error: "lien_expire" }, 401);
      const cid = used[0].customer_id;
      const s = newToken(32);
      await db.from("customer_sessions").insert({ token_hash: await sha256(s), customer_id: cid, kind: "session", expires_at: new Date(Date.now() + 60 * 86400_000).toISOString() });
      const { data: who } = await db.from("customers").update({ last_login_at: new Date().toISOString() }).eq("id", cid).select("email").maybeSingle();
      await logEvent("info", "connexion", "Client connecté à son compte : " + (who?.email ?? "?"));
      // l'historique de ce navigateur (déjà accepté par les cookies) rejoint le compte
      const v = str(body.v, 40);
      if (v) await db.from("customer_events").update({ customer_id: cid }).eq("visitor", v).is("customer_id", null);
      return json({ s });
    }
    case "account_logout": {
      await db.from("customer_sessions").delete().eq("token_hash", await sha256(str(body.s, 100))).eq("kind", "session");
      return json({ ok: true });
    }
    case "account_me": {
      const c = await customerFromSession(body.s);
      if (!c) return json({ error: "non_connecte" }, 401);
      const [{ data: orders }, { data: favs }, { data: evs }, { data: prods }, { data: cats }] = await Promise.all([
        db.from("orders").select("ref, public_token, invoice_no, created_at, status, amount_fcfa, order_items(product_id, product_name, quantity)")
          .eq("email", c.email).order("created_at", { ascending: false }).limit(100),
        db.from("customer_favorites").select("product_id, created_at").eq("customer_id", c.id).order("created_at", { ascending: false }),
        db.from("customer_events").select("kind, product_id, query, created_at").eq("customer_id", c.id).order("created_at", { ascending: false }).limit(200),
        db.from("products").select(PRODUCT_FIELDS).eq("active", true).order("sort").order("name"),
        db.from("categories").select("id, slug, name, parent_id, sort").eq("active", true).order("sort"),
      ]);
      const byId = Object.fromEntries((cats ?? []).map((k) => [k.id, k]));
      const plist = await applyPromos(prods ?? []);
      const counts = await stockCounts(plist.filter((p) => STOCK_TYPES.includes(p.delivery_type)).map((p) => p.id));
      const pById = Object.fromEntries(plist.map((p) => [p.id, p]));
      const pub = (id: string) => pById[id] ? publicProduct(pById[id], counts, byId) : null;
      // deno-lint-ignore no-explicit-any
      const bought = new Set((orders ?? []).filter((o: any) => ["paid", "processing", "installing", "delivered"].includes(o.status)).flatMap((o: any) => (o.order_items ?? []).map((i: any) => i.product_id)));
      const favIds = (favs ?? []).map((f) => f.product_id).filter((id) => pById[id]);
      const views = (evs ?? []).filter((e) => e.kind === "view" && e.product_id && pById[e.product_id]).map((e) => e.product_id as string);
      // suggestions : catégories (et catégorie parente) des produits vus, favoris, achetés, et centres d'intérêt
      const score: Record<string, number> = {};
      const addCat = (catId: string | null, w: number) => {
        if (!catId) return;
        score[catId] = (score[catId] ?? 0) + w;
        const par = byId[catId]?.parent_id; if (par) score[par] = (score[par] ?? 0) + w / 2;
      };
      for (const id of views.slice(0, 50)) addCat(pById[id].category_id, 1);
      for (const id of favIds) addCat(pById[id].category_id, 3);
      for (const id of bought) if (pById[id as string]) addCat(pById[id as string].category_id, 2);
      const interests: string[] = c.interests ?? [];
      for (const k of cats ?? []) if (interests.includes(k.slug)) addCat(k.id, 3);
      const pScore = (p: { category_id: string | null; featured: boolean }) => (p.category_id ? (score[p.category_id] ?? 0) + (score[byId[p.category_id]?.parent_id] ?? 0) / 2 : 0) + (p.featured ? 0.5 : 0);
      const suggestions = plist.filter((p) => !bought.has(p.id) && !favIds.includes(p.id))
        .map((p) => ({ p, sc: pScore(p) })).sort((a, b) => b.sc - a.sc).slice(0, 8).map((x) => publicProduct(x.p, counts, byId));
      const { data: lrows } = await db.rpc("loyalty_valid_rows", { p_email: String(c.email).toLowerCase() });
      // deno-lint-ignore no-explicit-any
      const loyalty = { balance: await loyaltyBalance(String(c.email)), value: PTS.value, min: PTS.min, review_points: PTS.review,
        // deno-lint-ignore no-explicit-any
        history: ((lrows ?? []) as any[]).slice(-30).reverse().map((r) => ({ points: r.points, kind: r.kind, date: r.created_at, note: r.note })) };
      return json({ loyalty,
        me: { email: c.email, name: c.name ?? "", phone: c.phone ?? "", interests, created_at: c.created_at,
          marketing: !!(await db.from("marketing_contacts").select("optin").eq("email", String(c.email).toLowerCase()).maybeSingle()).data?.optin },
        // deno-lint-ignore no-explicit-any
        orders: (orders ?? []).map((o: any) => ({ ref: o.ref, token: o.public_token, invoice: !!o.invoice_no, date: o.created_at, status: o.status, amount: o.amount_fcfa,
          // deno-lint-ignore no-explicit-any
          items: (o.order_items ?? []).map((i: any) => (i.quantity > 1 ? i.quantity + " × " : "") + i.product_name).join(", ") })),
        favorites: favIds.map(pub).filter(Boolean),
        recent: [...new Set(views)].slice(0, 8).map(pub).filter(Boolean),
        searches: [...new Set((evs ?? []).filter((e) => e.kind === "search" && e.query).map((e) => e.query as string))].slice(0, 10),
        suggestions,
        categories: (cats ?? []).map((k) => ({ slug: k.slug, name: k.name, parent: k.parent_id ? byId[k.parent_id]?.slug ?? null : null })),
      });
    }
    case "account_save": {
      const c = await customerFromSession(body.s);
      if (!c) return json({ error: "non_connecte" }, 401);
      const interests = (Array.isArray(body.interests) ? body.interests : []).slice(0, 30).map((x: unknown) => str(x, 80)).filter(Boolean);
      await db.from("customers").update({ name: str(body.name, 120) || null, phone: str(body.phone, 40) || null, interests }).eq("id", c.id);
      if (typeof body.marketing === "boolean") await setMarketing(c.email, body.marketing, "compte");
      return json({ ok: true });
    }
    case "account_history_clear": {
      const c = await customerFromSession(body.s);
      if (!c) return json({ error: "non_connecte" }, 401);
      await db.from("customer_events").delete().eq("customer_id", c.id);
      return json({ ok: true });
    }
    case "account_delete": { // les commandes restent (comptabilité), le compte, les favoris et l'historique sont effacés
      const c = await customerFromSession(body.s);
      if (!c) return json({ error: "non_connecte" }, 401);
      await db.from("customers").delete().eq("id", c.id);
      return json({ ok: true });
    }
    case "fav": { // état du favori ; avec "set" : ajouter / retirer
      const c = await customerFromSession(body.s);
      if (!c) return json({ error: "non_connecte" }, 401);
      const { data: p } = await db.from("products").select("id").eq("slug", str(body.slug, 80)).maybeSingle();
      if (!p) return json({ error: "not_found" }, 404);
      if (body.set === true) await db.from("customer_favorites").upsert({ customer_id: c.id, product_id: p.id });
      if (body.set === false) await db.from("customer_favorites").delete().eq("customer_id", c.id).eq("product_id", p.id);
      const { count } = await db.from("customer_favorites").select("product_id", { count: "exact", head: true }).eq("customer_id", c.id).eq("product_id", p.id);
      return json({ fav: (count ?? 0) > 0 });
    }
    case "track": { // appelé par le site seulement si le visiteur a accepté les cookies
      const kind = body.kind === "search" ? "search" : body.kind === "view" ? "view" : null;
      if (!kind) return json({ ok: true });
      const c = await customerFromSession(body.s);
      const visitor = str(body.v, 40) || null;
      if (!c && !visitor) return json({ ok: true });
      let product_id: string | null = null;
      if (kind === "view") {
        const { data: p } = await db.from("products").select("id").eq("slug", str(body.slug, 80)).maybeSingle();
        if (!p) return json({ ok: true });
        product_id = p.id;
      }
      const query = kind === "search" ? str(body.q, 100) : null;
      if (kind === "search" && !query) return json({ ok: true });
      await db.from("customer_events").insert({ customer_id: c?.id ?? null, visitor, kind, product_id, query });
      return json({ ok: true });
    }

    case "parrain_login": {
      const email = str(body.email, 200).toLowerCase();
      const { data: pr } = await db.from("parrains").select("id, name, email, status").eq("email", email).maybeSingle();
      const { count: allp } = await db.from("parrain_sessions").select("token_hash", { count: "exact", head: true })
        .eq("kind", "login").gte("created_at", new Date(Date.now() - 3600_000).toISOString());
      if ((allp ?? 0) >= 30) return json({ error: "trop_de_demandes" }, 429);
      if (pr && pr.status === "active") {
        const t = newToken(32);
        await db.from("parrain_sessions").insert({ token_hash: await sha256(t), parrain_id: pr.id, kind: "login", expires_at: new Date(Date.now() + 30 * 60_000).toISOString() });
        const { site } = siteCtx();
        const link = site + "/parrain?t=" + t;
        await resendSend(pr.email, {
          subject: "Votre lien de connexion à l'espace parrain",
          html: wrapHtml(`<p style="margin:0 0 12px">Bonjour ${esc(String(pr.name).split(/\s+/)[0])},</p><p style="margin:0 0 12px">Cliquez sur ce bouton pour ouvrir votre espace parrain. Le lien marche une seule fois, pendant 30 minutes.</p><p style="text-align:center;margin:22px 0"><a href="${esc(link)}" style="display:inline-block;background:${EM.O};color:#fff;font-weight:800;text-decoration:none;padding:14px 22px;border-radius:10px">Ouvrir mon espace parrain</a></p><p style="font-size:13px;color:#5b6b86">Vous n'avez rien demandé ? Ignorez cet email.</p>`),
          text: "Votre lien de connexion (30 minutes, une seule fois) : " + link,
        });
      }
      return json({ ok: true }); // même réponse dans tous les cas
    }
    case "parrain_session": {
      const h = await sha256(str(body.t, 100));
      const { data: used } = await db.from("parrain_sessions").update({ used_at: new Date().toISOString() })
        .eq("token_hash", h).eq("kind", "login").is("used_at", null).gt("expires_at", new Date().toISOString()).select("parrain_id");
      if (!used?.length) return json({ error: "lien_expire" }, 401);
      const s = newToken(32);
      const { data: pw } = await db.from("parrains").select("name").eq("id", used[0].parrain_id).maybeSingle();
      await logEvent("info", "connexion", "Parrain connecté à son espace : " + (pw?.name ?? "?"));
      await db.from("parrain_sessions").insert({ token_hash: await sha256(s), parrain_id: used[0].parrain_id, kind: "session", expires_at: new Date(Date.now() + 30 * 86400_000).toISOString() });
      return json({ s });
    }
    case "parrain_logout": {
      await db.from("parrain_sessions").delete().eq("token_hash", await sha256(str(body.s, 100))).eq("kind", "session");
      return json({ ok: true });
    }
    case "parrain_me": {
      const pr = await parrainFromSession(body.s);
      if (!pr) return json({ error: "non_connecte" }, 401);
      const [{ data: codes }, { data: prods }, { data: orders }, { data: payouts }, threshold, bal] = await Promise.all([
        db.from("referral_codes").select("id, code, label, discount_pct, active, clicks, created_at").eq("parrain_id", pr.id).order("created_at"),
        db.from("products").select("slug, name, price_fcfa, wholesale_price_fcfa").eq("active", true).order("sort").order("name"),
        db.from("orders").select("ref, created_at, paid_at, status, amount_fcfa, commission_fcfa, referral_code, customer_name, email, order_items(product_name, quantity)")
          .eq("parrain_id", pr.id).order("created_at", { ascending: false }).limit(300),
        db.from("payouts").select("amount_fcfa, status, created_at, paid_at").eq("parrain_id", pr.id).order("created_at", { ascending: false }),
        setting("payout_threshold", 10000),
        db.rpc("parrain_balance", { p_parrain: pr.id }),
      ]);
      const paid = (orders ?? []).filter((o) => o.paid_at && o.status !== "cancelled");
      const maskMail = (e: string) => { const [u, d] = String(e).split("@"); return (u ?? "").slice(0, 2) + "***@" + (d ?? ""); };
      return json({
        me: { name: pr.name, email: pr.email, phone: pr.phone, payout_info: pr.payout_info },
        codes, threshold,
        balance: Number(bal.data ?? 0),
        earned: paid.reduce((s, o) => s + o.commission_fcfa, 0),
        to_pay: (payouts ?? []).filter((p) => p.status === "to_pay").reduce((s, p) => s + p.amount_fcfa, 0),
        paid_out: (payouts ?? []).filter((p) => p.status === "paid").reduce((s, p) => s + p.amount_fcfa, 0),
        payouts,
        products: (prods ?? []).filter((p) => p.wholesale_price_fcfa != null && p.wholesale_price_fcfa < p.price_fcfa)
          .map((p) => ({ slug: p.slug, name: p.name, price: p.price_fcfa, wholesale: p.wholesale_price_fcfa })),
        sales: (orders ?? []).map((o) => ({ ref: o.ref, date: o.created_at, paid: !!o.paid_at && o.status !== "cancelled", status: o.status,
          amount: o.amount_fcfa, gain: o.commission_fcfa, code: o.referral_code, client: String(o.customer_name).split(/\s+/)[0] + " · " + maskMail(o.email),
          items: (o.order_items ?? []).map((i: { product_name: string; quantity: number }) => (i.quantity > 1 ? i.quantity + " × " : "") + i.product_name).join(", ") })),
      });
    }
    case "parrain_code_save": {
      const pr = await parrainFromSession(body.s);
      if (!pr) return json({ error: "non_connecte" }, 401);
      const pct = Math.round(Math.min(90, Math.max(0, Number(body.discount_pct) || 0)) * 100) / 100;
      const row = { label: str(body.label, 60) || null, discount_pct: pct, active: body.active !== false };
      if (body.id) {
        const { error } = await db.from("referral_codes").update(row).eq("id", str(body.id, 40)).eq("parrain_id", pr.id);
        if (error) return json({ error: "error" }, 500);
        return json({ ok: true });
      }
      const code = normCode(body.code);
      if (code.length < 3 || code.length > 20) return json({ error: "code_invalide" }, 400);
      const { count } = await db.from("referral_codes").select("id", { count: "exact", head: true }).eq("parrain_id", pr.id);
      if ((count ?? 0) >= 50) return json({ error: "trop_de_codes" }, 400);
      const { error } = await db.from("referral_codes").insert({ ...row, code, parrain_id: pr.id });
      if (error) return json({ error: String(error.message).includes("duplicate") ? "code_pris" : "error" }, 400);
      return json({ ok: true });
    }
    case "parrain_profile_save": {
      const pr = await parrainFromSession(body.s);
      if (!pr) return json({ error: "non_connecte" }, 401);
      await db.from("parrains").update({ payout_info: str(body.payout_info, 120) || null, phone: str(body.phone, 30) || null }).eq("id", pr.id);
      return json({ ok: true });
    }

    // ---------- Nouvelle commande (panier) ----------
    // ---------- Panier : points fidélité utilisables (client connecté) ----------
    case "points_quote": {
      const c = await customerFromSession(body.s);
      if (!c) return json({ logged: false });
      const email = String(c.email).toLowerCase();
      const balance = await loyaltyBalance(email);
      const want = new Map<string, number>();
      for (const it of Array.isArray(body.items) ? body.items.slice(0, 30) : []) {
        const slug = str(it?.slug, 80), q = Math.floor(Number(it?.qty));
        if (slug && q > 0) want.set(slug, Math.min(20, (want.get(slug) ?? 0) + q));
      }
      let pts = { points: 0, discount: 0 };
      if (want.size && balance >= PTS.min) {
        const { data: prods } = await db.from("products").select("id, slug, price_fcfa, wholesale_price_fcfa").in("slug", [...want.keys()]).eq("active", true);
        await applyPromos(prods ?? []);
        const rc = await findCode(normCode(body.ref));
        const priced = (prods ?? []).map((p) => ({ q: want.get(p.slug)!, ...referralPrice(p, rc ? Number(rc.discount_pct) : 0) }));
        pts = pointsDiscount(priced, priced.reduce((s, x) => s + x.unit * x.q, 0), balance);
      }
      return json({ logged: true, email, name: c.name ?? "", phone: c.phone ?? "", balance, min: PTS.min, value: PTS.value, usable: pts.points, discount: pts.discount });
    }

    case "create_order": {
      if (str(body.website, 50)) return json({ error: "spam" }, 400); // champ piège invisible
      const mode = await payMode();
      // mode WhatsApp : seuls l'email et le numéro WhatsApp sont demandés ; le nom sera demandé sur la page de commande
      // le nom n'est plus demandé au panier (sauf livraison physique) : on reprend celui déjà connu pour cet email,
      // sinon il sera demandé une seule fois, quand le client voudra voir sa première clé (voir « status » / « set_name »)
      const email = str(body.email, 200).toLowerCase();
      const phone = str(body.phone, 30).replace(/[^\d+]/g, "");
      if (!/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) return json({ error: "email_invalide" }, 400);
      const given = str(body.name, 100).replace(/\s+/g, " ").trim();
      if (given && (given.length < 2 || /[<>@\d]/.test(given))) return json({ error: "nom_invalide" }, 400);
      const name = given || (await knownName(email)) || "Client";
      if (phone.length < 8) return json({ error: "telephone_invalide" }, 400);

      // regroupe le panier : { slug: quantité }
      const want = new Map<string, number>();
      for (const it of Array.isArray(body.items) ? body.items.slice(0, 30) : []) {
        const slug = str(it?.slug, 80);
        const q = Math.floor(Number(it?.qty));
        if (slug && q > 0) want.set(slug, Math.min(20, (want.get(slug) ?? 0) + q));
      }
      if (!want.size) return json({ error: "panier_vide" }, 400);

      const { data: prods } = await db.from("products").select("id, slug, name, price_fcfa, wholesale_price_fcfa, delivery_type, stock_qty")
        .in("slug", [...want.keys()]).eq("active", true);
      if (!prods || prods.length !== want.size) return json({ error: "produit_introuvable" }, 400);
      await applyPromos(prods); // prix promo du moment, figé dans la commande
      const counts = await stockCounts(prods.filter((p) => STOCK_TYPES.includes(p.delivery_type)).map((p) => p.id));
      for (const p of prods) {
        if (STOCK_TYPES.includes(p.delivery_type) && (counts[p.id] ?? 0) < want.get(p.slug)!) {
          return json({ error: "stock_insuffisant", product: p.name, left: counts[p.id] ?? 0 }, 409);
        }
        if (p.delivery_type === "physical" && p.stock_qty != null && p.stock_qty < want.get(p.slug)!) {
          return json({ error: "stock_insuffisant", product: p.name, left: p.stock_qty }, 409);
        }
      }

      // anti-abus : 3 commandes en attente max par email ou téléphone sur 1 heure
      const since = new Date(Date.now() - 3600_000).toISOString();
      const { count } = await db.from("orders").select("id", { count: "exact", head: true })
        .eq("status", "pending").gte("created_at", since).or(`email.eq.${email},phone.eq.${phone}`);
      if ((count ?? 0) >= 3) return json({ error: "trop_de_commandes" }, 429);

      // code parrain (lien ?ref= ou saisi dans le panier)
      const rc = await findCode(normCode(body.ref));
      const priced = prods.map((p) => ({ p, q: want.get(p.slug)!, ...referralPrice(p, rc ? Number(rc.discount_pct) : 0) }));
      const total = priced.reduce((s, x) => s + x.unit * x.q, 0);
      const listTotal = priced.reduce((s, x) => s + x.p.price_fcfa * x.q, 0);
      const commission = rc ? priced.reduce((s, x) => s + x.gain * x.q, 0) : 0;
      if (total <= 0) return json({ error: "montant_invalide" }, 400);

      // livraison des produits physiques (Dakar seulement ; hors Dakar, le client passe par WhatsApp)
      const hasPhysical = prods.some((p) => p.delivery_type === "physical");
      if (hasPhysical && isPlaceholderName(name)) return json({ error: "nom_invalide" }, 400); // nom utile pour la livraison
      // livraison : numéro sénégalais (+221) obligatoire, enregistré au format +221XXXXXXXXX
      let phoneOut = phone;
      if (hasPhysical) {
        const sn = snPhone(phone);
        if (!sn) return json({ error: "telephone_senegal" }, 400);
        phoneOut = sn;
      }
      let ship: Record<string, unknown> = { shipping_fee_fcfa: 0 };
      if (hasPhysical) {
        const sh = body.shipping ?? {};
        const method = ["home", "bus"].includes(sh.method) ? sh.method : null;
        const address = str(sh.address, 300), zone = str(sh.zone, 80);
        if (!method) return json({ error: "livraison_manquante" }, 400);
        if (address.length < 4) return json({ error: "adresse_manquante" }, 400);
        const lat = Number(sh.lat), lng = Number(sh.lng);
        const okPos = sh.lat != null && sh.lng != null && Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
        const fee = Math.max(0, Math.round(await setting(method === "home" ? "shipping_home_fcfa" : "shipping_bus_fcfa", method === "home" ? 1500 : 1000)));
        ship = { shipping_method: method, shipping_fee_fcfa: fee, shipping_address: address, shipping_zone: zone || null,
          shipping_lat: okPos ? Math.round(lat * 1e6) / 1e6 : null, shipping_lng: okPos ? Math.round(lng * 1e6) / 1e6 : null };
      }

      // points fidélité : seulement pour le client connecté à son compte, avec l'email de son compte
      let pts = { points: 0, discount: 0 };
      if (body.use_points === true) {
        const c = await customerFromSession(body.s);
        if (!c || String(c.email).toLowerCase() !== email) return json({ error: "points_compte" }, 400);
        pts = pointsDiscount(priced, total, await loyaltyBalance(email));
      }

      for (let i = 0; i < 4; i++) {
        const row = {
          ref: newRef(), public_token: newToken(), customer_name: name, email, phone: phoneOut,
          amount_fcfa: total - pts.discount + Number(ship.shipping_fee_fcfa), points_used: pts.points, points_discount_fcfa: pts.discount, payment_method: mode === "whatsapp" ? "whatsapp" : mode, source: "site", ...ship,
          // CRM / anti-fraude (voir la page Confidentialité)
          ip: (req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0] ?? "").trim().slice(0, 64) || null,
          user_agent: (req.headers.get("user-agent") ?? "").slice(0, 200) || null,
          parrain_id: rc?.parrain_id ?? null, referral_code_id: rc?.id ?? null, referral_code: rc?.code ?? null,
          ...originOf(body.origin),
          discount_fcfa: listTotal - total, commission_fcfa: commission,
        };
        const { data: o, error } = await db.from("orders").insert(row).select("id").single();
        if (error) {
          if (String(error.message).includes("duplicate")) continue;
          await logEvent("error", "boutique", "Une commande n'a pas pu être enregistrée", { erreur: error.message, email });
          return json({ error: "error" }, 500);
        }
        const { error: e2 } = await db.from("order_items").insert(priced.map((x) => ({
          order_id: o.id, product_id: x.p.id, product_name: x.p.name, delivery_type: x.p.delivery_type,
          unit_price: x.unit, quantity: x.q, list_price: x.p.price_fcfa, wholesale_price: x.wholesale, promo_name: x.p.promo_name ?? null,
        })));
        if (e2) { await db.from("orders").delete().eq("id", o.id); await logEvent("error", "boutique", "Une commande n'a pas pu être enregistrée (articles)", { erreur: e2.message, email }); return json({ error: "error" }, 500); }
        if (pts.points) {
          const { data: okPts, error: e3 } = await db.rpc("loyalty_spend", { p_email: email, p_order_id: o.id, p_points: pts.points });
          if (e3 || okPts !== true) { await db.from("orders").delete().eq("id", o.id); return json({ error: "points_insuffisants" }, 409); }
        }
        // case « recevoir les offres par email » cochée par le client (jamais cochée d'office)
        if (body.marketing === true) await setMarketing(email, true, "commande");
        await logEvent("info", "boutique", "Nouvelle commande de " + name + " : " + row.amount_fcfa + " FCFA (en attente de paiement)", { articles: priced.map((x) => x.q + " x " + x.p.name), code_parrain: rc?.code ?? null, points_fidelite: pts.points || null }, row.ref);
        // mode WhatsApp : email « Commande reçue » (lien de la commande + comment payer), au cas où le client ferme WhatsApp
        if (mode === "whatsapp") await sendOrderReceivedEmail({ ref: row.ref, token: row.public_token, name, email, total: row.amount_fcfa,
          shipping: Number(ship.shipping_fee_fcfa) || 0, discount: pts.discount || 0,
          items: priced.map((x) => ({ product_name: x.p.name, quantity: x.q, delivery_type: x.p.delivery_type })) })
          .catch((e) => logEvent("error", "email", "Erreur pendant l'email « commande reçue »", e, row.ref));
        return json({ ref: row.ref, token: row.public_token, pay_mode: mode,
          wa: mode === "whatsapp" ? waOrderLink(row.ref, priced.map((x) => ({ product_name: x.p.name, quantity: x.q })), row.amount_fcfa) : null });
      }
      return json({ error: "error" }, 500);
    }

    // ---------- Le client indique son n° de transaction (paiement manuel) ----------
    case "add_payment_ref": {
      const token = str(body.o, 64);
      const payRef = str(body.payment_ref, 100);
      if (!token || !payRef) return json({ error: "invalide" }, 400);
      const { data: upd, error } = await db.from("orders").update({ payment_ref: payRef, payment_method: "manuel" })
        .eq("public_token", token).eq("status", "pending").select("ref");
      if (error) return json({ error: "error" }, 500);
      if (upd?.length) await logEvent("warn", "paiement", "Le client dit avoir payé (Wave / Orange Money) : vérifiez et validez la commande", { numero_transaction: payRef }, upd[0].ref);
      return json({ ok: true });
    }

    // ---------- Livraison en 2 temps : « J'ai fini l'installation » (bouton à usage unique) ----------
    case "claim": {
      const token = str(body.o, 64), itemId = str(body.i, 40);
      if (!token || !itemId) return json({ error: "not_found" }, 404);
      const { data: o } = await db.from("orders").select("id, source").eq("public_token", token).maybeSingle();
      if (!o) return json({ error: "not_found" }, 404);
      const { data: pre } = await db.from("order_items").select("id, products(manual_key)").eq("id", itemId).eq("order_id", o.id).maybeSingle();
      // deno-lint-ignore no-explicit-any
      if ((pre as any)?.products?.manual_key || (o as any).source === "admin") return json({ error: "cle_envoyee_par_equipe" }, 400); // produit d'exception : c'est l'admin qui envoie la clé
      const { data: it } = await db.from("order_items").update({ claim_requested_at: new Date().toISOString() })
        .eq("id", itemId).eq("order_id", o.id).eq("status", "awaiting_install").is("claim_requested_at", null).select("id");
      if (!it?.length) return json({ error: "deja_demande" }, 400);
      const tokens = Array.from({ length: 10 }, () => newToken());
      const { data, error } = await db.rpc("deliver_order_v3", { p_order_id: o.id, p_tokens: tokens, p_days: 7, p_force: false });
      if (error) { await logEvent("error", "livraison", "Le client a fini l'installation mais l'envoi de la clé a échoué", { erreur: error.message }, await orderRefOf(o.id)); return json({ error: "error" }, 500); }
      await sendOrderEmails(o.id, data?.reason);
      // delivered : clé envoyée ; to_process : livraison auto désactivée, l'admin l'envoie ; out_of_stock : dès réception du stock
      return json({ ok: true, reason: data?.reason });
    }

    // ---------- Lien de téléchargement expiré ou utilisé : le client en redemande un (2 fois max par logiciel, règles dans SQL 80) ----------
    case "renew_link": {
      const token = str(body.o, 64), itemId = str(body.i, 40), pid = str(body.p, 40);
      if (!token || !itemId) return json({ error: "not_found" }, 404);
      const { data, error } = await db.rpc("client_renew_link", { p_order_token: token, p_item_id: itemId, p_product_id: pid || null, p_new_token: newToken(), p_days: 7 });
      if (error) { await logEvent("error", "telechargement", "Renouvellement de lien demandé par un client : erreur", { erreur: error.message }); return json({ error: "error" }, 500); }
      if (!data?.ok) return json({ ok: false, reason: data?.reason ?? "error" });
      const { data: oo } = await db.from("orders").select("ref").eq("public_token", token).maybeSingle();
      await logEvent("info", "telechargement", "Un client a redemandé un lien de téléchargement", null, oo?.ref);
      return json({ ok: true });
    }

    // ---------- Avis client (seulement un acheteur, 1 avis par article, validé par l'admin) ----------
    case "review": {
      const token = str(body.o, 64), itemId = str(body.i, 40);
      const rating = Math.round(Number(body.rating));
      if (!token || !itemId) return json({ error: "not_found" }, 404);
      if (!(rating >= 1 && rating <= 5)) return json({ error: "note_invalide" }, 400);
      const { data: o } = await db.from("orders").select("id, customer_name").eq("public_token", token).maybeSingle();
      if (!o) return json({ error: "not_found" }, 404);
      const { data: it } = await db.from("order_items").select("id, product_id, status").eq("id", itemId).eq("order_id", o.id).maybeSingle();
      if (!it || !it.product_id) return json({ error: "pas_encore_livre" }, 400);
      if (it.status !== "delivered") { // pack en cours de libération : avis possible dès la 2e clé
        const { count } = await db.from("license_keys").select("id", { count: "exact", head: true }).eq("order_item_id", it.id);
        if (it.status !== "awaiting_install" || (count ?? 0) < 2) return json({ error: "pas_encore_livre" }, 400);
      }
      const name = str(body.name, 40) || String(o.customer_name ?? "Client").split(/\s+/)[0];
      const { error } = await db.from("product_reviews").insert({ product_id: it.product_id, order_item_id: it.id, name, rating, comment: str(body.comment, 1000) || null });
      if (error) return json({ error: error.message.includes("duplicate") ? "deja_note" : "error" }, 400);
      return json({ ok: true });
    }

    // ---------- Page de suivi du client ----------
    case "unsubscribe": { // lien « se désinscrire » des emails d'offres
      const t = str(body.t, 64);
      if (!t) return json({ error: "not_found" }, 404);
      const { data } = await db.from("marketing_contacts").update({ optin: false, unsub_at: new Date().toISOString(), updated_at: new Date().toISOString() })
        .eq("token", t).select("email").maybeSingle();
      if (!data) return json({ error: "not_found" }, 404);
      return json({ ok: true, email: data.email.replace(/^(.{2}).*(@.*)$/, "$1•••$2") });
    }

    case "invoice": { // facture d'une commande (o = jeton de la commande) ou devis (d = jeton du devis)
      const { data: st } = await db.from("settings").select("key, value")
        .in("key", ["invoice_legal_name", "invoice_address", "invoice_phone", "invoice_email", "invoice_ninea", "invoice_rc"]);
      const seller: Record<string, string> = {};
      for (const r of st ?? []) seller[r.key.replace("invoice_", "")] = String(r.value ?? "");
      if (!seller.legal_name) seller.legal_name = "licenceoff.com";
      const { wa } = siteCtx();
      seller.whatsapp = wa;
      const dTok = str(body.d, 80), oTok = str(body.o, 80);
      if (dTok) {
        const { data: q } = await db.from("quotes").select("*").eq("public_token", dTok).maybeSingle();
        if (!q) return json({ error: "not_found" }, 404);
        // deno-lint-ignore no-explicit-any
        const lines = ((q.items ?? []) as any[]).map((i) => ({ name: String(i.name ?? ""), qty: Number(i.qty) || 1, unit_price: Number(i.unit_price) || 0 }));
        return json({ kind: "quote", seller, no: q.quote_no, date: q.created_at, valid_until: q.valid_until, status: q.status,
          customer: { name: q.customer_name, company: q.company, email: q.email, phone: q.phone, address: q.address },
          lines, total: q.total_fcfa, vat_rate: Number(q.vat_rate) || 0, notes: q.notes ?? "" });
      }
      if (!oTok) return json({ error: "not_found" }, 404);
      const { data: o } = await db.from("orders")
        .select("ref, invoice_no, invoice_at, status, amount_fcfa, vat_rate, customer_name, email, phone, billing_company, billing_address, shipping_address, shipping_fee_fcfa, discount_fcfa, payment_method, payment_ref, paid_at, created_at, fees_fcfa, referral_code, points_used, points_discount_fcfa, order_items(product_name, quantity, unit_price, list_price, created_at)")
        .eq("public_token", oTok).maybeSingle();
      if (!o || !o.invoice_no) return json({ error: "pas_de_facture" }, 404);
      // deno-lint-ignore no-explicit-any
      const items = ((o.order_items ?? []) as any[]).sort((a, b) => a.created_at.localeCompare(b.created_at));
      // prix barré : list_price = prix du site au moment de la vente, unit_price = prix réellement payé (déjà remisé)
      const lines: { name: string; qty: number; unit_price: number; list_price?: number }[] = items
        .map((i) => ({ name: i.product_name, qty: i.quantity, unit_price: i.unit_price,
          ...(i.list_price != null && i.list_price > i.unit_price ? { list_price: i.list_price } : {}) }));
      const savings = lines.reduce((t, l) => t + (l.list_price ? (l.list_price - l.unit_price) * l.qty : 0), 0);
      const listTotal = lines.reduce((t, l) => t + (l.list_price ?? l.unit_price) * l.qty, 0); // produits au prix normal (sans frais)
      if (o.shipping_fee_fcfa > 0) lines.push({ name: "Livraison", qty: 1, unit_price: o.shipping_fee_fcfa });
      if (o.fees_fcfa > 0) lines.push({ name: "Frais de transaction", qty: 1, unit_price: o.fees_fcfa });
      // anciennes commandes sans prix barré : la remise parrain sur une ligne à part
      if (o.discount_fcfa > 0 && !items.some((i) => i.list_price != null)) lines.push({ name: "Remise (code parrain)", qty: 1, unit_price: -o.discount_fcfa });
      if (o.points_discount_fcfa > 0) lines.push({ name: "Points fidélité (" + o.points_used + " points)", qty: 1, unit_price: -o.points_discount_fcfa });
      const diff = o.amount_fcfa - lines.reduce((t, l) => t + l.qty * l.unit_price, 0);
      if (diff !== 0) lines.push({ name: diff < 0 ? "Remise" : "Ajustement", qty: 1, unit_price: diff });
      return json({ kind: "invoice", seller, no: o.invoice_no, date: o.invoice_at ?? o.paid_at ?? o.created_at, ref: o.ref,
        status: o.status, cancelled: o.status === "cancelled",
        customer: { name: o.customer_name, company: o.billing_company, email: o.email, phone: o.phone, address: o.billing_address || o.shipping_address },
        payment: { method: o.payment_method, ref: o.payment_ref, date: o.paid_at },
        lines, total: o.amount_fcfa, vat_rate: Number(o.vat_rate) || 0,
        savings, savings_pct: listTotal > 0 ? Math.round(100 * savings / listTotal) : 0, savings_label: o.referral_code ? "Remise code " + o.referral_code : "Remise accordée" });
    }

    case "set_name": { // le client donne son prénom et son nom (commande passée par WhatsApp / Facebook) → commande, facture, fiche client
      const token = str(body.o, 64);
      const first = str(body.first, 60).replace(/\s+/g, " ").trim(), last = str(body.last, 60).replace(/\s+/g, " ").trim();
      if (!token) return json({ error: "not_found" }, 404);
      const { data: o } = await db.from("orders").select("id, email, customer_name, phone").eq("public_token", token).maybeSingle();
      if (!o) return json({ error: "not_found" }, 404);
      const askName = isPlaceholderName(o.customer_name), askPhone = String(o.phone ?? "").replace(/\D/g, "").length < 8;
      if (!askName && !askPhone) return json({ ok: true, already: true }); // déjà connu : on n'écrase rien
      if (askName && (first.length < 2 || last.length < 2 || /[<>@\d]/.test(first + last))) return json({ error: "nom_invalide" }, 400);
      const phone = str(body.phone, 30).replace(/[^\d+]/g, "");
      if (askPhone && phone.replace(/\D/g, "").length < 8) return json({ error: "telephone_invalide" }, 400);
      const cap = (w: string) => w.split(/([ -])/).map((x) => x.length > 1 ? x[0].toLocaleUpperCase("fr") + x.slice(1) : x).join("");
      const name = askName ? cap(first) + " " + cap(last) : o.customer_name;
      await db.from("orders").update({ customer_name: name, ...(askPhone ? { phone } : {}) }).eq("id", o.id);
      const email = String(o.email).toLowerCase();
      const { data: c } = await db.from("customers").select("id, name, phone").eq("email", email).maybeSingle();
      if (c) await db.from("customers").update({ name: c.name && !isPlaceholderName(c.name) ? c.name : name, phone: c.phone || phone || null }).eq("id", c.id);
      else await db.from("customers").insert({ email, name, phone: phone || o.phone || null });
      if (body.marketing === true) await setMarketing(email, true, "page_commande");
      await logEvent("info", "boutique", "Le client a donné son nom pour la commande", { nom: name });
      return json({ ok: true, name });
    }

    case "status": {
      const token = str(body.o, 64);
      if (!token) return json({ error: "not_found" }, 404);
      const { data: o } = await db.from("orders")
        .select("id, ref, invoice_no, status, amount_fcfa, points_used, payment_method, payment_ref, paydunya_token, key_locked, source, customer_name, email, phone, created_at, delivered_at, shipping_method, shipping_fee_fcfa, shipping_address, shipping_zone, ship_started_at, ship_note, ship_done_at, order_items(id, product_id, product_name, delivery_type, unit_price, quantity, status, created_at, claim_requested_at, manual_link_url, products(slug, image_url, installer_path, manual_key, manual_link))")
        .eq("public_token", token).maybeSingle();
      if (!o) return json({ error: "not_found" }, 404);
      const paid = ["paid", "processing", "installing", "delivered"].includes(o.status);

      // deno-lint-ignore no-explicit-any
      const items = ((o.order_items ?? []) as any[]).sort((a, b) => a.created_at.localeCompare(b.created_at));
      const ids = items.map((i) => i.id);
      // articles déjà notés par le client
      const { data: revd } = ids.length ? await db.from("product_reviews").select("order_item_id").in("order_item_id", ids) : { data: [] };
      const reviewedIds = new Set((revd ?? []).map((r) => r.order_item_id));
      const keysByItem: Record<string, string[]> = {};
      const keyNamesByItem: Record<string, string[]> = {}; // pack : produit d'origine de chaque clé
      // deno-lint-ignore no-explicit-any
      const linkByItem: Record<string, any> = {};
      // pack : un lien de téléchargement par logiciel du pack (clé : article + produit)
      // deno-lint-ignore no-explicit-any
      const packLinks: Record<string, any[]> = {};
      const prodOf = Object.fromEntries(items.map((i) => [i.id, i.product_id]));
      let keysLater = false;
      // clé verrouillée (pas encore payé) : on lit aussi les liens du logiciel (les clés ne s'affichent que sur un article livré ou en installation)
      if ((paid || (o.status === "pending" && !!o.key_locked)) && ids.length) {
        const { data: ks } = await db.from("license_keys").select("order_item_id, key_value, product_id, sent_at, products(name)").in("order_item_id", ids).order("sent_at");
        // pack : clés libérées à des moments différents → le client revient chercher la suivante (« Rebonjour »)
        const times = (ks ?? []).map((k) => new Date(k.sent_at ?? 0).getTime()).filter((t) => t > 0);
        if (times.length > 1 && Math.max(...times) - Math.min(...times) > 5 * 60_000) keysLater = true;
        for (const k of ks ?? []) {
          (keysByItem[k.order_item_id] ??= []).push(k.key_value);
          // deno-lint-ignore no-explicit-any
          (keyNamesByItem[k.order_item_id] ??= []).push(k.product_id !== prodOf[k.order_item_id] ? String((k as any).products?.name ?? "") : "");
        }
        const { data: ls } = await db.from("downloads")
          .select("order_item_id, product_id, token, status, download_count, max_downloads, expires_at, created_at, last_download_at, products(name)")
          .in("order_item_id", ids).in("status", ["active", "pending"]).order("created_at", { ascending: false }); // pending : vente manuelle, lien pas encore activé par l'admin
        for (const l of ls ?? []) {
          if (l.product_id && l.product_id !== prodOf[l.order_item_id]) {
            const arr = packLinks[l.order_item_id] ??= [];
            if (!arr.some((x) => x.product_id === l.product_id)) arr.push(l);
          } else if (!linkByItem[l.order_item_id]) linkByItem[l.order_item_id] = l;
        }
      }
      // état d'un lien : prêt, utilisé, expiré (délai de grâce de 30 min après le premier clic, voir consume_download)
      // deno-lint-ignore no-explicit-any
      const linkState = (link: any) => {
        if (!link) return "none";
        if (link.status === "pending") return "locked"; // visible, cliquable quand l'admin l'active
        const grace = link.last_download_at && Date.now() - new Date(link.last_download_at).getTime() < 30 * 60_000;
        return new Date(link.expires_at) < new Date() ? "expired" : link.download_count >= link.max_downloads && !grace ? "used" : "ready";
      };

      // nom pas encore connu : on le demande une seule fois, avant d'afficher la première clé.
      // Déjà connu pour cet email (achat précédent, autre commande…) : on le reprend sans rien demander.
      if (isPlaceholderName(o.customer_name)) {
        const kn = await knownName(o.email);
        if (kn) { await db.from("orders").update({ customer_name: kn }).eq("id", o.id); o.customer_name = kn; }
      }
      const askName = isPlaceholderName(o.customer_name), askPhone = String(o.phone ?? "").replace(/\D/g, "").length < 8;
      const needName = askName || askPhone;
      // petit mot d'accueil quand le nom est connu : « Bonjour » au premier achat, « Rebonjour » ensuite
      let hello = null;
      if (paid && !needName) {
        const { count: before } = await db.from("orders").select("id", { count: "exact", head: true })
          .eq("email", String(o.email).toLowerCase()).neq("id", o.id).lt("created_at", o.created_at)
          .in("status", ["paid", "processing", "installing", "delivered"]);
        hello = { first: String(o.customer_name).trim().split(/\s+/)[0], returning: (before ?? 0) > 0 || keysLater };
      }
      // points fidélité : solde du client et points gagnés avec cette commande (crédités à la livraison)
      const loyalty = paid ? { balance: await loyaltyBalance(String(o.email)), review_points: PTS.review, value: PTS.value, min: PTS.min,
        earn: pointsEarned(o.amount_fcfa - (o.shipping_fee_fcfa ?? 0)), credited: o.status === "delivered", used: o.points_used ?? 0 } : null;
      return json({
        need_name: needName, ask_name: askName, ask_phone: askPhone, email_hint: needName ? maskEmail(o.email) : null, hello, loyalty,
        ref: o.ref, status: o.status, amount_fcfa: o.amount_fcfa, created_at: o.created_at, invoice: !!o.invoice_no && !askName,
        payment_method: o.payment_method, has_payment_ref: !!o.payment_ref, has_paydunya: !!o.paydunya_token, key_locked: !!o.key_locked,
        // commande à finaliser sur WhatsApp (mode « WhatsApp » de la page Paiements)
        wa_finalize: o.status === "pending" && !o.key_locked && o.payment_method === "whatsapp" ? waOrderLink(o.ref, items, o.amount_fcfa) : null,
        shipping: o.shipping_method ? { method: o.shipping_method, fee: o.shipping_fee_fcfa, address: o.shipping_address, zone: o.shipping_zone } : null,
        // suivi de livraison (produits physiques) : ordered → paid → shipping → done
        ship: items.some((i) => i.delivery_type === "physical" && i.status !== "cancelled") ? {
          stage: o.status === "cancelled" ? "cancelled" : !paid ? "ordered"
            : items.some((i) => i.delivery_type === "physical" && i.status === "to_process") ? (o.ship_started_at ? "shipping" : "paid") : "done",
          started_at: o.ship_started_at, done_at: o.ship_done_at ?? o.delivered_at, note: o.ship_started_at ? o.ship_note : null,
        } : null,
        items: items.map((i) => {
          const link = linkByItem[i.id];
          let download = null;
          // clé verrouillée (pas encore payé) : le logiciel est déjà disponible, la clé attend la validation du paiement
          const lockedDl = o.status === "pending" && !!o.key_locked && i.status === "pending";
          if ((["delivered", "awaiting_install"].includes(i.status) || lockedDl) && i.products?.installer_path && ["key_file", "file"].includes(i.delivery_type)) {
            let state = "none";
            // délai de grâce de 30 min après le premier clic (voir consume_download)
            const grace = link?.last_download_at && Date.now() - new Date(link.last_download_at).getTime() < 30 * 60_000;
            if (link) state = link.status === "pending" ? "locked" : new Date(link.expires_at) < new Date() ? "expired" : link.download_count >= link.max_downloads && !grace ? "used" : "ready";
            download = { state, token: state === "ready" ? link.token : null, can_renew: (state === "expired" || state === "used") && o.source !== "admin" }; // le nom n'est demandé qu'au moment de la clé
          }
          return {
            name: i.product_name, slug: i.products?.slug ?? null, image_url: i.products?.image_url ?? "",
            delivery_type: i.delivery_type, unit_price: i.unit_price, quantity: i.quantity, status: i.status,
            // pack libéré clé par clé : les clés déjà libérées s'affichent avant la livraison complète de l'article
            keys: (i.status === "delivered" || i.status === "awaiting_install") && !needName ? (keysByItem[i.id] ?? []) : [],
            key_names: (i.status === "delivered" || i.status === "awaiting_install") && !needName ? (keyNamesByItem[i.id] ?? []) : [],
            pack_downloads: ["delivered", "awaiting_install"].includes(i.status) || (o.status === "pending" && !!o.key_locked && i.status === "pending") ? (packLinks[i.id] ?? []).map((l) => {
              const st = linkState(l);
              return { name: l.products?.name ?? "", state: st, token: st === "ready" ? l.token : null, pid: l.product_id, can_renew: (st === "expired" || st === "used") && o.source !== "admin" };
            }) : [],
            keys_hidden: (i.status === "delivered" || i.status === "awaiting_install") && needName && (keysByItem[i.id] ?? []).length > 0, download,
            id: i.id,
            // produit d'exception : la clé est envoyée par l'admin (pas de bouton client) ; lien du logiciel envoyé à la main
            can_claim: i.status === "awaiting_install" && !i.claim_requested_at && !i.products?.manual_key && o.source !== "admin" && !(i.products?.manual_link && !i.manual_link_url),
            key_by_team: i.status === "awaiting_install" && (!!i.products?.manual_key || o.source === "admin"),
            manual_link: paid && i.manual_link_url ? i.manual_link_url : null,
            link_by_team: paid && !!i.products?.manual_link && !i.manual_link_url && i.status !== "cancelled",
            claimed: !!i.claim_requested_at && i.status !== "delivered",
            reviewed: reviewedIds.has(i.id),
            // avis demandé à la libération de la clé ; pack : à partir de la 2e clé libérée
            can_review: (i.status === "delivered" || (i.status === "awaiting_install" && (keysByItem[i.id] ?? []).length >= 2)) && !needName && !!i.products?.slug && !reviewedIds.has(i.id),
          };
        }),
      });
    }

    default:
      return json({ error: "action_inconnue" }, 400);
  }
}
