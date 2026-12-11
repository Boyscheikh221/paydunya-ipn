// licenceoff — fonctions communes du site client
// ====== À MODIFIER ======
const SUPABASE = "https://vnzpxfoeiixiqxkhdnik.supabase.co/functions/v1";
const WHATSAPP_NUMBER = "221777860777";
const FACEBOOK_PAGE = "https://www.facebook.com/1367697816423693";   // Page Facebook Licenceoff   // sans le +
const MANUAL_PAY = {                      // paiement manuel de secours (si PayDunya indisponible)
  "Wave": "77 786 07 77",
  "Orange Money": "77 786 07 77",
};
// ========================

const LO = (() => {
  const $ = (s, el = document) => el.querySelector(s);
  const el = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") e.className = v;
      else if (k === "text") e.textContent = v;
      else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
      else e.setAttribute(k, v);
    }
    for (const c of kids.flat()) if (c != null && c !== false) e.append(typeof c === "string" || typeof c === "number" ? String(c) : c);
    return e;
  };
  // ---------- adresses des pages (courtes et lisibles) ----------
  const SITE = "https://www.licenceoff.com";
  const enc = encodeURIComponent;
  const url = {
    home: "/", shop: "/boutique", cart: "/panier", blog: "/blog", faq: "/faq", privacy: "/confidentialite",
    category: (slug, parent) => "/categorie/" + (parent ? enc(parent) + "/" : "") + enc(slug),
    product: (slug) => "/produit/" + enc(slug),
    post: (slug) => "/blog/" + enc(slug),
    page: (slug) => "/page/" + enc(slug),
    services: "/services", service: (slug) => "/services/" + enc(slug),
    resources: "/ressources", resource: (slug) => "/ressources/" + enc(slug),
    search: (q) => "/boutique?q=" + enc(q),
  };
  // le mot après /produit/, /categorie/ ou /blog/ (sinon l'ancien paramètre ?p= ?c= ?a=)
  function slugFromPath(prefix, param) {
    const m = location.pathname.match(new RegExp("^/" + prefix + "/(.+?)/?$"));
    if (m) return decodeURIComponent(m[1].split("/").pop());
    return new URLSearchParams(location.search).get(param) || "";
  }
  // titre, description, adresse officielle (canonical) ; remplace l'ancienne adresse dans la barre
  function seo({ title, description, path, image }) {
    if (title) document.title = title;
    const meta = (attr, key, val) => { if (!val) return; let m = document.head.querySelector(`meta[${attr}="${key}"]`); if (!m) { m = document.createElement("meta"); m.setAttribute(attr, key); document.head.append(m); } m.setAttribute("content", val); };
    meta("name", "description", description); meta("property", "og:title", title); meta("property", "og:description", description);
    meta("property", "og:image", image); meta("property", "og:type", "website");
    if (path) {
      let l = document.head.querySelector('link[rel="canonical"]'); if (!l) { l = document.createElement("link"); l.rel = "canonical"; document.head.append(l); }
      l.href = SITE + path; meta("property", "og:url", SITE + path);
      const keep = new URLSearchParams(location.search); for (const k of ["p", "c", "a"]) keep.delete(k);
      const qs = keep.toString();
      if (location.pathname !== path) try { history.replaceState(null, "", path + (qs ? "?" + qs : "") + location.hash); } catch (_) {}
    }
  }
  // catégories principales qui ont des produits (directement ou dans une sous-catégorie)
  function mainCats(d) {
    const used = new Set((d.products || []).map((p) => p.category));
    const parentOf = Object.fromEntries((d.categories || []).map((c) => [c.slug, c.parent]));
    for (const s of [...used]) if (parentOf[s]) used.add(parentOf[s]);
    return (d.categories || []).filter((c) => !c.parent && used.has(c.slug));
  }
  // données structurées Google : un seul bloc par type (remplacé si la page se redessine)
  function jsonLd(obj) {
    const id = "ld-" + obj["@type"];
    let s = document.getElementById(id);
    if (!s) { s = document.createElement("script"); s.type = "application/ld+json"; s.id = id; document.head.append(s); }
    s.textContent = JSON.stringify(obj);
  }
  // fil d'Ariane : [["Accueil", "/"], ["Catégorie", "/categorie/x"], ["Page actuelle"]]
  function crumbs(list) {
    const nav = el("nav", { class: "crumbs", "aria-label": "Fil d'Ariane" });
    list.forEach(([label, href], i) => {
      if (i) nav.append(el("span", { class: "sep", "aria-hidden": "true", text: "›" }));
      nav.append(href && i < list.length - 1 ? el("a", { href, text: label }) : el("span", { "aria-current": "page", text: label }));
    });
    jsonLd({ "@context": "https://schema.org", "@type": "BreadcrumbList",
      itemListElement: list.map(([name, href], i) => ({ "@type": "ListItem", position: i + 1, name, item: href ? SITE + href : undefined })) });
    return nav;
  }

  const fcfa = (n) => Number(n || 0).toLocaleString("fr-FR") + " FCFA";

  async function api(fn, payload) {
    const r = await fetch(SUPABASE + "/" + fn, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
    return r.json();
  }
  const boutique = (payload) => api("boutique", payload).then((d) => { if (payload && payload.action === "catalog") rememberMac(d); return d; });

  // ---------- Office pour Mac : le client choisit son macOS, puis une version d'Office compatible ----------
  // Compatibilité vérifiée le 27/11/2026 sur les pages Microsoft (« Office pour Mac est pris en charge sur les
  // trois versions les plus récentes de macOS » : aujourd'hui macOS 26, 15 et 14).
  // ok = compatible et suivi par Microsoft (paiement en ligne possible quand il sera actif).
  // risk = proposé, mais le client passe toujours par WhatsApp pour que la boutique vérifie avec lui :
  //   "mac" : son macOS n'est plus suivi (ancienne version d'Office, sans mises à jour) ;
  //   "office" : cette version d'Office n'est plus suivie par Microsoft (2021 : fin le 13/10/2026 ; 2019 : fin en 10/2023 ; 2016 : fin en 10/2020).
  // Les versions 2021, 2019 et 2016 sur chaque macOS ne sont PAS vérifiées officiellement : elles restent toujours en « risk ».
  const MAC_OFFICE = {
    chooser: "office-pour-mac",
    recent: ["26", "15", "14"],
    macos: [
      { id: "26", name: "macOS Tahoe", num: "26" },
      { id: "15", name: "macOS Sequoia", num: "15" },
      { id: "14", name: "macOS Sonoma", num: "14" },
      { id: "13", name: "macOS Ventura", num: "13" },
      { id: "12", name: "macOS Monterey", num: "12" },
      { id: "11", name: "macOS Big Sur", num: "11" },
      { id: "10.15", name: "macOS Catalina", num: "10.15" },
      { id: "old", name: "Plus ancien", num: "10.14 ou avant" },
    ],
    versions: [ // mac = vendu avec vérification du Mac : la fiche montre « Vérifier la compatibilité » au lieu du panier
      { slug: "office-standard-2024-mac", mac: true, ok: ["26", "15", "14"], risk: ["13", "12"] },
      { slug: "office-2021-mac", mac: true, ok: [], risk: ["26", "15", "14", "13", "12", "11", "10.15"] },
      { slug: "office-2019-mac", mac: true, ok: [], risk: ["26", "15", "14", "13", "12", "11", "10.15", "old"] },
      { slug: "office-2016-mac", mac: true, ok: [], risk: ["11", "10.15", "old"] },
      { slug: "microsoft-365-abonnement-1-an-5-appareils-pc-et-mac", ok: ["26", "15", "14"], risk: [] },
    ],
  };
  const macHidden = new Set([MAC_OFFICE.chooser]); // la page de vérification n'est pas un produit à part dans les listes
  const macChecked = new Set(MAC_OFFICE.versions.filter((v) => v.mac).map((v) => v.slug));
  let macFrom = 0; // prix le plus bas des versions Mac (affiché sur la carte « Office pour Mac »)
  function rememberMac(d) {
    const prices = (d && d.products || []).filter((p) => MAC_OFFICE.versions.some((v) => v.slug === p.slug)).map((p) => p.price_fcfa).filter((n) => n > 0);
    if (prices.length) macFrom = Math.min(...prices);
  }
  // produits à montrer dans les listes (accueil, catégories, « Vous aimerez aussi ») : sans les versions Mac cachées
  const listed = (list) => (list || []).filter((p) => !macHidden.has(p.slug));

  // ---------- panier (gardé dans ce navigateur) ----------
  const CART_KEY = "lo_cart";
  function cart() { try { return JSON.parse(localStorage.getItem(CART_KEY) || "[]").filter((i) => i && i.slug && i.qty > 0); } catch (_) { return []; } }
  function saveCart(items) { try { localStorage.setItem(CART_KEY, JSON.stringify(items)); } catch (_) {} updateBadge(); }
  function addToCart(p, qty = 1) {
    const items = cart();
    const line = items.find((i) => i.slug === p.slug);
    const max = p.max_qty || 20;
    if (line) line.qty = Math.min(max, line.qty + qty);
    else items.push({ slug: p.slug, name: p.name, price: p.price_fcfa, image: p.image_url || "", qty: Math.min(max, qty), max });
    saveCart(items);
    px("AddToCart", { content_ids: [p.slug], content_type: "product", content_name: p.name, value: p.price_fcfa * qty, currency: "XOF" });
  }
  function cartCount() { return cart().reduce((s, i) => s + i.qty, 0); }
  function updateBadge() { const n = document.querySelector(".cart-btn .n"); if (n) n.textContent = cartCount(); }

  // ---------- en-tête et pied de page ----------
  const icon = (d, size = 18) => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("width", size); s.setAttribute("height", size); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("fill", "none"); s.setAttribute("stroke", "currentColor"); s.setAttribute("stroke-width", "2"); s.setAttribute("stroke-linecap", "round"); s.setAttribute("stroke-linejoin", "round"); s.innerHTML = d; return s; };
  // logos pleins (Facebook, WhatsApp)
  const brand = (d, size = 18, color = "currentColor") => { const s = document.createElementNS("http://www.w3.org/2000/svg", "svg"); s.setAttribute("width", size); s.setAttribute("height", size); s.setAttribute("viewBox", "0 0 24 24"); s.setAttribute("fill", color); s.setAttribute("aria-hidden", "true"); const p = document.createElementNS("http://www.w3.org/2000/svg", "path"); p.setAttribute("d", d); s.append(p); return s; };
  const BRANDS = { fb: "M14 8.5V6.8c0-.8.2-1.3 1.4-1.3H17V2.6c-.3 0-1.3-.1-2.5-.1-2.5 0-4.2 1.5-4.2 4.3v1.7H7.6v3.2h2.7V22h3.3v-10.3h2.7l.4-3.2H14z", wa: "M17.5 14.4c-.3-.1-1.8-.9-2-1-.3-.1-.5-.1-.7.1-.2.3-.8 1-.9 1.2-.2.2-.3.2-.6.1-.3-.1-1.3-.5-2.4-1.5-.9-.8-1.5-1.8-1.7-2.1-.2-.3 0-.5.1-.6l.4-.5c.2-.2.2-.3.3-.5.1-.2 0-.4 0-.5l-.9-2.2c-.2-.6-.5-.5-.7-.5h-.6c-.2 0-.5.1-.8.4-.3.3-1 1-1 2.5s1.1 2.9 1.2 3.1c.1.2 2.1 3.2 5.1 4.5.7.3 1.3.5 1.7.6.7.2 1.4.2 1.9.1.6-.1 1.8-.7 2-1.4.2-.7.2-1.3.2-1.4-.1-.1-.3-.2-.6-.3zM12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2z" };
  // boutons « Partager » (articles, produits)
  function shareBar(link, title) {
    const u = encodeURIComponent(link), t = encodeURIComponent((title ? title + " : " : "") + link);
    return el("div", { class: "share" }, el("span", { text: "Partager :" }),
      el("a", { class: "sh fb", href: "https://www.facebook.com/sharer/sharer.php?u=" + u, target: "_blank", rel: "noopener", title: "Partager sur Facebook" }, brand(BRANDS.fb, 18, "#fff"), el("span", { text: "Facebook" })),
      el("a", { class: "sh wa", href: "https://wa.me/?text=" + t, target: "_blank", rel: "noopener", title: "Partager sur WhatsApp" }, brand(BRANDS.wa, 18, "#fff"), el("span", { text: "WhatsApp" })));
  }
  const ICONS = {
    cart: '<circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.7 13.4a2 2 0 0 0 2 1.6h9.7a2 2 0 0 0 2-1.6L23 6H6"/>',
    search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    menu: '<path d="M3 6h18M3 12h18M3 18h18"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-7 8-7s8 3 8 7"/>',
    heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>',
    wa: '<path d="M21 11.5a8.4 8.4 0 0 1-12.6 7.3L3 20l1.3-5A8.4 8.4 0 1 1 21 11.5z"/>',
    chart: '<path d="M3 3v18h18"/><path d="m7 14 4-4 3 3 5-6"/><path d="M15 7h4v4"/>',
    megaphone: '<path d="M3 11v2a1 1 0 0 0 1 1h2l5 4V6L6 10H4a1 1 0 0 0-1 1z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13"/>',
    code: '<path d="m16 18 6-6-6-6M8 6l-6 6 6 6"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    award: '<circle cx="12" cy="8" r="6"/><path d="M8.2 13.4 7 22l5-3 5 3-1.2-8.6"/>',
    download: '<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>',
    gift: '<path d="M20 12v9H4v-9M2 7h20v5H2zM12 21V7M12 7H7.5a2.5 2.5 0 1 1 0-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 1 0 0-5C13 2 12 7 12 7z"/>',
    mail: '<path d="M3 5h18v14H3zM3 6l9 7 9-7"/>',
    share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
    copy: '<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>',
  };
  const serviceIcon = (name, size = 26) => icon(ICONS[name] && ["chart", "megaphone", "code", "shield"].includes(name) ? ICONS[name] : ICONS.chart, size);
  function header(active) {
    const top = el("div", { class: "top", text: "Licences & solutions numériques • Livraison rapide • Wave, Orange Money" });
    const nav = el("nav", { class: "main" },
      el("a", { href: url.home, class: active === "home" ? "on" : null, text: "Accueil" }),
      el("a", { href: url.shop, class: active === "shop" ? "on" : null, text: "Boutique" }),
      el("a", { href: url.services, class: active === "services" ? "on" : null, text: "Services" }),
      el("a", { href: url.blog, class: active === "blog" ? "on" : null, text: "Blog" }),
      el("a", { href: url.faq, class: active === "faq" ? "on" : null, text: "FAQ" }),
      el("span", { id: "navRes", style: "display:contents" }),
      el("span", { id: "navPages", style: "display:contents" }),
      el("a", { href: "https://wa.me/" + WHATSAPP_NUMBER, target: "_blank", rel: "noopener", text: "Contact" }),
    );
    const burger = el("button", { class: "burger", "aria-label": "Menu", onclick: () => nav.classList.toggle("open") }, icon(ICONS.menu, 24));
    const q = el("input", { type: "search", placeholder: "Rechercher un produit…", "aria-label": "Rechercher" });
    q.value = new URLSearchParams(location.search).get("q") || "";
    q.addEventListener("keydown", (e) => { if (e.key === "Enter") location.href = url.search(q.value.trim()); });
    const h = el("header", { class: "site" }, el("div", { class: "wrap" },
      burger,
      el("a", { href: url.home, class: "logo" }, el("span", { class: "a", text: "licence" }), el("span", { class: "b", text: "off" }), el("span", { class: "c", text: ".com" })),
      nav,
      el("div", { class: "search" }, icon(ICONS.search), q),
      el("a", { href: "/compte", class: "acct-btn", "aria-label": "Mon compte", title: acct() ? "Mon compte" : "Se connecter" }, icon(ICONS.user, 22)),
      el("a", { href: url.cart, class: "cart-btn" }, icon(ICONS.cart), el("span", { class: "t", text: "Panier" }), el("span", { class: "n", text: String(cartCount()) })),
    ));
    document.body.prepend(top, h);
  }
  function footer() {
    const year = new Date().getFullYear();
    document.body.append(
      el("div", { class: "strip" }, el("div", { class: "wrap" },
        (() => { const f = el("span", {}, "Au Sénégal"); f.insertAdjacentHTML("beforeend", '<svg width="18" height="12" viewBox="0 0 3 2" aria-label="drapeau du Sénégal" role="img" style="vertical-align:-1px;margin-left:5px;border-radius:2px"><rect width="1" height="2" fill="#00853F"/><rect x="1" width="1" height="2" fill="#FDEF42"/><rect x="2" width="1" height="2" fill="#E31B23"/><path d="M1.5 .62l.1.3h.32l-.26.19.1.3-.26-.19-.26.19.1-.3-.26-.19h.32z" fill="#00853F"/></svg>'); return f; })(), el("span", { text: "Des licences authentiques" }), el("span", { text: "Rapide et fiable" }))),
      el("footer", { class: "site" }, el("div", { class: "wrap" },
        el("div", { class: "cols" },
          el("div", {}, el("div", { class: "logo" }, el("span", { class: "a", text: "licence" }), el("span", { class: "b", text: "off" }), el("span", { class: "c", text: ".com" })),
            el("p", { text: "Licences & solutions numériques. Licences et logiciels authentiques, livrés en quelques minutes. Basé à Dakar." }),
            el("p", { class: "tag-line", text: "Solutions numériques rapides et fiables" }),
            el("div", { class: "socials" },
              el("a", { class: "so fb", href: FACEBOOK_PAGE, target: "_blank", rel: "noopener", "aria-label": "Notre page Facebook", title: "Suivez-nous sur Facebook" }, brand(BRANDS.fb, 20, "#fff")),
              el("a", { class: "so wa", href: "https://wa.me/" + WHATSAPP_NUMBER, target: "_blank", rel: "noopener", "aria-label": "WhatsApp", title: "Écrivez-nous sur WhatsApp" }, brand(BRANDS.wa, 20, "#fff")))),
          el("div", {}, el("b", { text: "Boutique" }), el("a", { href: url.shop, text: "Tous les produits" }), el("a", { href: url.cart, text: "Mon panier" }), el("a", { href: url.services, text: "Services sur devis" }), el("span", { id: "footRes", style: "display:contents" }), el("a", { href: url.blog, text: "Blog" }), el("a", { href: url.faq, text: "Questions fréquentes" }), el("a", { href: url.privacy, text: "Confidentialité et cookies" }),
            el("a", { href: "#", text: "Gérer les cookies", onclick: (e) => { e.preventDefault(); cookieBar(true); } })),
          el("div", { id: "footPages", class: "hidden" }, el("b", { text: "Infos" })),
          el("div", {}, el("b", { text: "Aide" }), el("a", { href: "https://wa.me/" + WHATSAPP_NUMBER, target: "_blank", rel: "noopener", text: "WhatsApp : +" + WHATSAPP_NUMBER }),
            el("a", { href: FACEBOOK_PAGE, target: "_blank", rel: "noopener", text: "Facebook : Licenceoff" }),
            el("span", { text: "Paiement Wave ou Orange Money" }), el("a", { href: "/compte", text: "Mon compte" }), el("a", { href: "/parrain", text: "Espace parrain" })),
        ),
        el("div", { class: "copy", text: "© " + year + " licenceoff.com — Tous droits réservés" }),
      )),
      el("a", { class: "wa-float", href: "https://wa.me/" + WHATSAPP_NUMBER, target: "_blank", rel: "noopener", "aria-label": "WhatsApp" }, (() => { const s = icon(ICONS.wa, 26); s.setAttribute("stroke", "#fff"); return s; })()),
      el("div", { id: "toast" }),
    );
  }
  // pages créées dans l'admin (menu / pied de page), gardées 5 minutes dans le navigateur
  async function navPages(active) {
    const KEY = "lo_nav";
    let d = null;
    try { const c = JSON.parse(sessionStorage.getItem(KEY) || "null"); if (c && Date.now() - c.at < 300000) d = c.d; } catch (_) {}
    if (!d) { try { d = await boutique({ action: "nav" }); sessionStorage.setItem(KEY, JSON.stringify({ at: Date.now(), d })); } catch (_) { return; } }
    pixelId = d.pixel || ""; gadsId = d.gads || ""; gadsPurchase = d.gads_purchase || ""; loadPixel(); loadGoogle();
    const m = document.getElementById("navPages"), f = document.getElementById("footPages");
    if (m) m.replaceChildren(...(d.menu || []).map((p) => el("a", { href: url.page(p.slug), class: active === "page:" + p.slug ? "on" : null, text: p.title })));
    // ressources gratuites : liens affichés seulement quand au moins une ressource est publiée
    if (d.resources) {
      const r = document.getElementById("navRes"), fr = document.getElementById("footRes");
      if (r) r.replaceChildren(el("a", { href: url.resources, class: active === "resources" ? "on" : null, text: "Ressources" }));
      if (fr) fr.replaceChildren(el("a", { href: url.resources, text: "Ressources gratuites" }));
    }
    if (f && (d.footer || []).length) { f.append(...d.footer.map((p) => el("a", { href: url.page(p.slug), text: p.title }))); f.classList.remove("hidden"); }
  }
  function toast(t) { const e = document.getElementById("toast"); if (!e) return; e.textContent = t; e.style.display = "block"; clearTimeout(toast.t); toast.t = setTimeout(() => (e.style.display = "none"), 3500); }

  // ---------- carte produit ----------
  function initials(name) { return String(name || "?").split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase(); }
  function productCard(p, catName) {
    if (macHidden.has(p.slug)) return null;
    const off = p.compare_price_fcfa && p.compare_price_fcfa > p.price_fcfa ? Math.round(100 - p.price_fcfa * 100 / p.compare_price_fcfa) : 0;
    const link = url.product(p.slug);
    // Office pour Mac : on ouvre la fiche (le client vérifie son Mac avant de commander)
    const btn = macChecked.has(p.slug) ? el("span", { class: "btn", text: "Voir le produit" }) : el("button", { class: "btn" + (p.in_stock ? "" : " wa-ask"), text: p.in_stock ? "Ajouter au panier" : "Commander sur WhatsApp" });
    if (!macChecked.has(p.slug)) btn.addEventListener("click", (e) => { e.preventDefault();
      if (!p.in_stock) { window.open("https://wa.me/" + WHATSAPP_NUMBER + "?text=" + encodeURIComponent("Bonjour, je voudrais commander : " + p.name + ". Est-il bientôt disponible ?"), "_blank", "noopener"); return; }
      addToCart(p, 1); toast("Ajouté au panier ✔"); });
    return el("a", { class: "card", href: link },
      el("div", { class: "img" },
        p.image_url ? el("img", { src: p.image_url, alt: ((p.image_alts || [])[0] || "").trim() || p.name, loading: "lazy" }) : el("span", { class: "ph", text: initials(p.name) }),
        !p.in_stock ? el("span", { class: "badge out", text: "Sur commande" }) : off ? el("span", { class: "badge", text: "-" + off + " %" }) : null),
      el("div", { class: "body" },
        catName ? el("div", { class: "cat", text: catName }) : null,
        el("div", { class: "name", text: p.name }),
        el("div", { class: "price" }, fcfa(p.price_fcfa), off ? el("s", { text: fcfa(p.compare_price_fcfa) }) : null),
        btn));
  }

  // ---------- texte d'article (petit Markdown sûr) ----------
  const ytId = (u) => { const m = String(u || "").trim().match(/^https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([\w-]{11})/); return m ? m[1] : null; };
  const ytThumb = (u) => { const v = ytId(u); return v ? "https://i.ytimg.com/vi/" + v + "/hqdefault.jpg" : null; };
  const ytEmbed = (u) => { const v = ytId(u); return v ? el("div", { class: "video" }, el("iframe", { src: "https://www.youtube-nocookie.com/embed/" + v, title: "Vidéo", loading: "lazy", allow: "accelerometer; encrypted-media; picture-in-picture", allowfullscreen: "" })) : null; };
  // Mise en forme reconnue : ## titre, ### sous-titre, - liste, 1. liste, > encadré, --- séparateur, **gras**, *italique*,
  // `code`, [lien](adresse), ![image](adresse), lien YouTube seul sur sa ligne, tableaux | a | b | (1re ligne = en-têtes).
  // opt.faq : sous un titre « Questions fréquentes » (ou « FAQ »), chaque ### devient une question qui s'ouvre au clic.
  const slugId = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "partie";
  function richText(src, opt = {}) {
    const frag = document.createDocumentFragment();
    const okUrl = (u) => /^(https?:\/\/|\/)/.test(u);
    const inline = (txt) => {
      const span = document.createDocumentFragment();
      const re = /\*\*(.+?)\*\*|\*(.+?)\*|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/[^\s)]*|[a-z0-9-]+\.html[^\s)]*)\)/g;
      let last = 0, m;
      while ((m = re.exec(txt))) {
        if (m.index > last) span.append(txt.slice(last, m.index));
        if (m[1]) span.append(el("strong", { text: m[1] }));
        else if (m[2]) span.append(el("em", { text: m[2] }));
        else if (m[3]) span.append(el("code", { text: m[3] }));
        else { const ext = /^https?:/.test(m[5]) && !/licenceoff\.com/.test(m[5]); span.append(el("a", ext ? { href: m[5], text: m[4], rel: "noopener", target: "_blank" } : { href: m[5], text: m[4] })); }
        last = re.lastIndex;
      }
      if (last < txt.length) span.append(txt.slice(last));
      return span;
    };
    // | a | b | → cases ; la ligne |---|---| sépare les en-têtes du reste
    const cells = (l) => l.replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
    const isSep = (l) => /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(l);
    function table(rows) {
      let head = null, body = rows;
      if (rows.length > 1 && isSep(rows[1])) { head = cells(rows[0]); body = rows.slice(2); }
      body = body.filter((l) => !isSep(l)).map(cells);
      const n = Math.max(head ? head.length : 0, ...body.map((r) => r.length));
      const t = el("table", { class: head ? "stack" : "" });
      if (head) t.append(el("thead", {}, el("tr", {}, ...Array.from({ length: n }, (_, i) => el("th", { scope: "col" }, inline(head[i] || ""))))));
      t.append(el("tbody", {}, ...body.map((r) => el("tr", {}, ...Array.from({ length: n }, (_, i) => {
        const c = el("td", {}, inline(r[i] || "")); if (head && head[i]) c.dataset.l = head[i].replace(/\*\*|`/g, ""); return c; })))));
      return el("div", { class: "table-wrap" }, t);
    }
    const yt = ytId, used = {};
    let list = null, listTag = "", rows = null;
    for (const raw of String(src || "").split(/\r?\n/)) {
      const line = raw.trim();
      if (line.startsWith("|")) { (rows || (rows = [])).push(line); list = null; continue; }
      if (rows) { frag.append(table(rows)); rows = null; }
      const ul = /^[-*] /.test(line), ol = /^\d+[.)] /.test(line);
      if (ul || ol) {
        const t = ul ? "ul" : "ol";
        if (!list || listTag !== t) { list = el(t); listTag = t; frag.append(list); }
        list.append(el("li", {}, inline(line.replace(/^([-*]|\d+[.)]) /, ""))));
        continue;
      }
      list = null;
      if (!line) continue;
      // ![description](adresse#1200x800 "légende") : description = texte alternatif, légende facultative,
      // dimensions notées par l'admin pour réserver la place (la page ne saute pas pendant le chargement)
      const img = line.match(/^!\[([^\]]*)\]\(([^\s)"]+)(?:\s+"([^"]*)")?\)$/);
      if (img && okUrl(img[2])) {
        const dim = img[2].match(/#(\d+)x(\d+)$/);
        const fig = el("figure", { class: "img" }, el("img", { src: img[2].replace(/#.*$/, ""), alt: img[1] || "", loading: "lazy", decoding: "async",
          ...(dim ? { width: dim[1], height: dim[2] } : {}) }));
        const cap = img[3] != null ? img[3] : dim ? "" : img[1]; // anciens articles : la description servait de légende
        if (cap) fig.append(el("figcaption", { text: cap }));
        frag.append(fig); continue;
      }
      const v = yt(line);
      if (v) { frag.append(el("div", { class: "video" }, el("iframe", { src: "https://www.youtube-nocookie.com/embed/" + v, title: "Vidéo", loading: "lazy", allow: "accelerometer; encrypted-media; picture-in-picture", allowfullscreen: "" }))); continue; }
      if (line === "---") frag.append(el("hr"));
      else if (line.startsWith("> ")) frag.append(el("blockquote", {}, inline(line.slice(2))));
      else if (line.startsWith("### ")) frag.append(el("h3", {}, inline(line.slice(4))));
      else if (line.startsWith("## ")) {
        let id = slugId(line.slice(3).replace(/[*`]/g, "")); used[id] = (used[id] || 0) + 1; if (used[id] > 1) id += "-" + used[id];
        frag.append(el("h2", { id }, inline(line.slice(3))));
      }
      else frag.append(el("p", {}, inline(line)));
    }
    if (rows) frag.append(table(rows));
    if (opt.faq) faqify(frag);
    return frag;
  }
  // « Questions fréquentes » : chaque ### + son texte → <details class="faq"> (ouvert/fermé au clic, lisible au clavier)
  function faqify(frag) {
    const kids = [...frag.childNodes];
    let inFaq = false, box = null;
    for (const n of kids) {
      if (n.tagName === "H2") { inFaq = /questions?\s+fr[ée]quentes|^\s*faq\b/i.test(n.textContent); box = null; if (inFaq) n.classList.add("faq-title"); continue; }
      if (!inFaq) continue;
      if (n.tagName === "H3") {
        box = el("details", { class: "faq" }, el("summary", {}, ...n.childNodes), el("div", { class: "faq-a" }));
        n.replaceWith(box);
      } else if (box) box.lastChild.append(n);
    }
  }

  // ---------- cookies : choix du visiteur (accepter / refuser) ----------
  // Essentiel (toujours) : panier, ce choix, le code parrain. Facultatif (si accepté) : identifiant de visite pour les statistiques.
  const CONSENT_KEY = "lo_consent";
  function consent() { try { return localStorage.getItem(CONSENT_KEY) || ""; } catch (_) { return ""; } }
  function setConsent(v) {
    try { localStorage.setItem(CONSENT_KEY, v); if (v !== "yes") localStorage.removeItem("lo_v"); } catch (_) {}
    document.querySelector(".cookie-bar")?.remove();
  }
  function cookieBar(force) {
    if (!force && consent()) return;
    document.querySelector(".cookie-bar")?.remove();
    document.body.append(el("div", { class: "cookie-bar", role: "dialog", "aria-label": "Cookies" },
      el("p", {}, el("b", { text: "🍪 Cookies et confidentialité" }), "Nous utilisons le stockage de votre navigateur pour votre panier (indispensable) et, si vous l'acceptez, pour mesurer les visites et nos publicités (Meta, Google). ",
        el("a", { href: url.privacy, text: "En savoir plus" })),
      el("div", { class: "cb-btns" },
        el("button", { class: "btn light", text: "Refuser", onclick: () => setConsent("no") }),
        el("button", { class: "btn", text: "Accepter", onclick: () => { setConsent("yes"); hit(); loadPixel(); loadGoogle(); } }))));
  }

  // ---------- pixel Meta (publicités) : chargé SEULEMENT si le visiteur accepte les cookies ----------
  // ID réglé dans l'admin (Réglages). Les identifiants produits = code produit, comme dans le flux produits.
  let pixelId = "", pxQueue = [];
  function loadPixel() {
    if (!pixelId || consent() !== "yes") { if (consent() === "no") pxQueue = []; return; }
    if (!window.fbq) {
      /* code officiel Meta */
      !function (f, b, e, v, n, t, s) { if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
        if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = "2.0"; n.queue = []; t = b.createElement(e); t.async = !0; t.src = v;
        s = b.getElementsByTagName(e)[0]; s.parentNode.insertBefore(t, s); }(window, document, "script", "https://connect.facebook.net/en_US/fbevents.js");
      window.fbq("init", pixelId);
      window.fbq("track", "PageView");
    }
    for (const a of pxQueue.splice(0)) a[0] === "__custom" ? window.fbq("trackCustom", ...a.slice(1)) : window.fbq("track", ...a);
  }
  // ---------- balise Google Ads : chargée SEULEMENT si le visiteur accepte les cookies (comme le pixel Meta) ----------
  // ID (AW-…) et libellé de la conversion « Achat » réglés dans l'admin (Réglages).
  let gadsId = "", gadsPurchase = "", gQueue = [];
  function loadGoogle() {
    if (!gadsId || consent() !== "yes") { if (consent() === "no") gQueue = []; return; }
    if (!window.gtag) {
      window.dataLayer = window.dataLayer || [];
      window.gtag = function () { window.dataLayer.push(arguments); };
      window.gtag("consent", "default", { ad_storage: "granted", ad_user_data: "granted", ad_personalization: "granted", analytics_storage: "granted" });
      const t = document.createElement("script"); t.async = true; t.src = "https://www.googletagmanager.com/gtag/js?id=" + encodeURIComponent(gadsId);
      document.head.append(t);
      window.gtag("js", new Date());
      window.gtag("config", gadsId);
    }
    for (const a of gQueue.splice(0)) gSend(...a);
  }
  // traduit un événement Meta en événement Google (mêmes moments : produit vu, panier, commande, achat)
  // articles du blog : événements à part (lecture, lu jusqu'au bout, clic vers la boutique) avec la rubrique,
  // pour créer des audiences « lecteurs caméras », « lecteurs antivirus »… sans mélanger avec les produits du catalogue
  const G_ARTICLE = { ViewContent: "lecture_article", ArticleLu: "article_lu_jusqu_au_bout", ClicBoutique: "clic_boutique_depuis_article" };
  function gEvent(event, params, opts) {
    if ((params || {}).content_type === "article" || G_ARTICLE[event] && event !== "ViewContent") return [G_ARTICLE[event] || event, { article: params.content_name, rubrique: params.content_category }];
    const p = params || {}, items = (p.contents || (p.content_ids || []).map((id) => ({ id, quantity: 1 }))).map((c) => ({ id: c.id, quantity: c.quantity || 1, price: c.item_price, google_business_vertical: "retail" }));
    const base = { value: p.value, currency: p.currency || "XOF", items };
    if (event === "ViewContent") return ["view_item", base];
    if (event === "AddToCart") return ["add_to_cart", base];
    if (event === "InitiateCheckout") return ["begin_checkout", base];
    if (event === "Purchase") return ["conversion", { ...base, send_to: gadsPurchase ? gadsId + "/" + gadsPurchase : undefined, transaction_id: opts?.eventID || "" }];
    return null;
  }
  function gSend(event, params, opts) {
    const g = gEvent(event, params, opts);
    if (g && !(g[0] === "conversion" && !gadsPurchase)) window.gtag("event", ...g);
  }
  // envoyé tout de suite si la balise est chargée, sinon gardé en attente (les réglages arrivent quelques ms après)
  function gTrack(event, params, opts) {
    if (window.gtag && gadsId) gSend(event, params, opts); else gQueue.push([event, params, opts]);
  }
  // événement : envoyé tout de suite si le pixel est chargé, sinon gardé en attente du chargement (jamais sans accord)
  // custom = true : événement personnalisé Meta (trackCustom), ex. « ArticleLu »
  function px(event, params, opts, custom) {
    if (consent() !== "yes") return;
    gTrack(event, params, opts);
    if (custom) { const c = [event, params]; if (window.fbq && pixelId) window.fbq("trackCustom", ...c); else pxQueue.push(["__custom", ...c]); return; }
    const a = opts ? [event, params, opts] : [event, params];
    if (window.fbq && pixelId) window.fbq("track", ...a); else pxQueue.push(a);
  }

  // ---------- statistiques de visites ----------
  // Sans accord : une visite est comptée sans aucun identifiant (rien n'est enregistré dans le navigateur).
  function hit() {
    let v = "";
    if (consent() === "yes") try { v = localStorage.getItem("lo_v") || ""; if (!v) { v = Math.random().toString(36).slice(2) + Date.now().toString(36); localStorage.setItem("lo_v", v); } } catch (_) {}
    try { fetch(SUPABASE + "/boutique", { method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
      body: JSON.stringify({ action: "hit", page: location.pathname.replace(/\.html$/, "").replace(/\/index$/, "/") || "/", v, ref: document.referrer }) }); } catch (_) {}
  }

  // ---------- compte client (connexion par lien email ; jeton gardé dans ce navigateur) ----------
  const ACCT_KEY = "lo_compte";
  function acct() { try { return localStorage.getItem(ACCT_KEY) || ""; } catch (_) { return ""; } }
  function setAcct(t) { try { t ? localStorage.setItem(ACCT_KEY, t) : localStorage.removeItem(ACCT_KEY); } catch (_) {} }
  function visitorId() { try { return consent() === "yes" ? localStorage.getItem("lo_v") || "" : ""; } catch (_) { return ""; } }
  // historique (produits vus, recherches) : seulement si le visiteur a accepté les cookies
  function track(kind, data) {
    if (consent() !== "yes") return;
    try { fetch(SUPABASE + "/boutique", { method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true,
      body: JSON.stringify({ action: "track", kind, ...data, v: visitorId(), s: acct() }) }); } catch (_) {}
  }

  // ---------- parrainage : lien ?ref=CODE (gardé 30 jours dans ce navigateur) ----------
  const REF_KEY = "lo_ref";
  function refCode() { try { const r = JSON.parse(localStorage.getItem(REF_KEY) || "null"); return r && Date.now() - r.at < 30 * 86400000 ? r.code : ""; } catch (_) { return ""; } }
  function setRef(code) { try { code ? localStorage.setItem(REF_KEY, JSON.stringify({ code, at: Date.now() })) : localStorage.removeItem(REF_KEY); } catch (_) {} }
  function captureRef() {
    const u = new URL(location.href);
    const code = (u.searchParams.get("ref") || "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "");
    if (!code) return;
    u.searchParams.delete("ref");
    try { history.replaceState(null, "", u.pathname + (u.search || "") + u.hash); } catch (_) {}
    boutique({ action: "ref_info", code, click: true }).then((d) => {
      if (!d.code) return;
      setRef(d.code);
      toast((d.parrain ? "Invité par " + d.parrain + " : " : "") + "-" + d.discount_pct + " % sur votre panier ✔");
    }).catch(() => {});
  }

  // ---------- d'où vient le visiteur (pub Facebook, Google Ads, WhatsApp…) ----------
  // On garde seulement la catégorie et le nom de campagne (aucun identifiant personnel), 30 jours.
  const SRC_KEY = "lo_src";
  function classifySource(u, referrer) {
    const p = u.searchParams, low = (k) => (p.get(k) || "").toLowerCase();
    const s = low("utm_source"), m = low("utm_medium"), camp = p.get("utm_campaign") || "";
    const paid = /cpc|ppc|paid|ads?$|^ad|cpm|display|retarget|social_paid|paidsocial/.test(m);
    let host = "";
    try { if (referrer) { const h = new URL(referrer).hostname.replace(/^www\./, ""); if (!/(^|\.)licenceoff\.com$/.test(h)) host = h; } } catch (_) {}
    let ch = "";
    if (p.get("gclid") || p.get("gbraid") || p.get("wbraid") || (/google|youtube/.test(s) && paid)) ch = "google_ads";
    else if (/facebook|^fb|instagram|^ig|meta/.test(s) && paid) ch = "facebook_ads";
    else if (p.get("fbclid") && paid) ch = "facebook_ads";
    else if (/whatsapp|^wa$/.test(s) || /whatsapp|wa\.me/.test(host)) ch = "whatsapp";
    else if (p.get("fbclid") || /facebook|^fb|instagram|^ig/.test(s) || /facebook\.com|instagram\.com|^fb\.|messenger/.test(host)) ch = "facebook";
    else if (/google|bing|yahoo|duckduckgo|ecosia|qwant/.test(host) || /google/.test(s)) ch = "google";
    else if (s || host) ch = "autre";
    return ch ? { ch, camp: camp.slice(0, 80), src: (s || host).slice(0, 60), med: m.slice(0, 30), at: Date.now() } : null;
  }
  function captureSource() {
    try {
      const t = classifySource(new URL(location.href), document.referrer);
      if (t) localStorage.setItem(SRC_KEY, JSON.stringify(t)); // la dernière origine connue gagne
    } catch (_) {}
  }
  function source() {
    try { const r = JSON.parse(localStorage.getItem(SRC_KEY) || "null"); if (r && Date.now() - r.at < 30 * 86400000) return { ch: r.ch, camp: r.camp, src: r.src, med: r.med }; } catch (_) {}
    return { ch: "direct" };
  }

  // fil d'Ariane écrit directement dans la page : <div data-crumbs='[["Accueil","/"],["Mon panier"]]'></div>
  function autoCrumbs() {
    document.querySelectorAll("[data-crumbs]").forEach((d) => { try { d.replaceChildren(crumbs(JSON.parse(d.dataset.crumbs))); } catch (_) {} });
  }
  // bouton « remonter en haut » : apparaît quand on est descendu d'un écran et demi
  function toTop() {
    const b = el("button", { class: "to-top", type: "button", "aria-label": "Remonter en haut de la page", title: "Remonter en haut", text: "↑",
      onclick: () => window.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }) });
    document.body.append(b);
    let on = false;
    const upd = () => { const v = scrollY > innerHeight * 1.5; if (v !== on) { on = v; b.classList.toggle("show", v); } };
    addEventListener("scroll", upd, { passive: true }); upd();
  }
  // bouton WhatsApp flottant : caché sur le blog (articles et liste), réglable page par page dans l'admin
  // ---------- bouton « Partager » flottant, sur toutes les pages publiques ----------
  // Pages privées (commande, compte, parrain, panier, facture) : pas de bouton, leur adresse contient un secret.
  function shareFloat() {
    if (/^\/(commande|compte|parrain|panier|facture|dl|admin|desinscription|supprimer-mes-donnees|tv-test)(\/|\.html|$)/.test(location.pathname)) return;
    const canon = document.querySelector('link[rel="canonical"]');
    const link = () => { const c = canon && canon.href; return /^https:\/\/www\.licenceoff\.com\//.test(c || "") ? c : SITE + location.pathname; };
    const title = () => document.title.replace(/\s*[—-]\s*licenceoff\.com\s*$/i, "") || "licenceoff.com";
    const btn = el("button", { type: "button", class: "share-float", "aria-label": "Partager cette page", "aria-haspopup": "dialog", "aria-expanded": "false" },
      icon(ICONS.share, 22), el("span", { class: "lbl", text: "Partager" }));
    let pop = null, off = null;
    const close = (back = true) => { if (!pop) return; pop.remove(); pop = null; document.removeEventListener("keydown", off, true); btn.setAttribute("aria-expanded", "false"); if (back) btn.focus(); };
    function open() {
      const u = encodeURIComponent(link()), t = encodeURIComponent(title() + " : " + link());
      const copy = el("button", { type: "button", class: "sp copy" }, icon(ICONS.copy, 18), el("span", { text: "Copier le lien" }));
      copy.addEventListener("click", async () => {
        try { await navigator.clipboard.writeText(link()); toast("Lien copié ✔"); } catch (_) { window.prompt("Copiez ce lien :", link()); }
        close();
      });
      const items = [
        el("a", { class: "sp fb", href: "https://www.facebook.com/sharer/sharer.php?u=" + u, target: "_blank", rel: "noopener" }, brand(BRANDS.fb, 18, "#fff"), el("span", { text: "Facebook" })),
        el("a", { class: "sp wa", href: "https://wa.me/?text=" + t, target: "_blank", rel: "noopener" }, brand(BRANDS.wa, 18, "#fff"), el("span", { text: "WhatsApp" })),
        el("a", { class: "sp mail", href: "mailto:?subject=" + encodeURIComponent(title()) + "&body=" + t }, icon(ICONS.mail, 18), el("span", { text: "Email" })),
        copy];
      const x = el("button", { type: "button", class: "sp-x", "aria-label": "Fermer" }, "✕");
      x.addEventListener("click", () => close());
      pop = el("div", { class: "share-pop", role: "dialog", "aria-label": "Partager cette page" }, el("b", { text: "Partager cette page" }), x, ...items);
      document.body.append(pop); btn.setAttribute("aria-expanded", "true");
      off = (e) => { if (e.key === "Escape") { e.preventDefault(); close(); } };
      document.addEventListener("keydown", off, true);
      setTimeout(() => items[0].focus(), 0);
    }
    btn.addEventListener("click", async () => {
      if (pop) return close();
      // téléphone : la fenêtre de partage du système (WhatsApp, Messenger, SMS…) ; sinon notre petit menu
      if (navigator.share && /Mobi|Android|iPhone/i.test(navigator.userAgent)) {
        try { await navigator.share({ title: title(), url: link() }); return; } catch (e) { if (e && e.name === "AbortError") return; }
      }
      open();
    });
    document.addEventListener("click", (e) => { if (pop && !pop.contains(e.target) && !btn.contains(e.target)) close(false); });
    document.body.append(btn);
  }
  function waFloat(show) { document.body.classList.toggle("no-wa", !show); }
  function page(active) { captureSource(); header(active); footer(); shareFloat(); waFloat(active !== "blog"); navPages(active); autoCrumbs(); toTop(); hit(); cookieBar(); captureRef(); }
  const DELIVERY_TEXT = {
    key: "Clé de licence envoyée par email dès le paiement confirmé",
    key_file: "Lien de téléchargement par email, puis votre clé une fois l'installation terminée",
    file: "Lien de téléchargement envoyé par email dès le paiement confirmé",
    stock: "Identifiants envoyés par email dès le paiement confirmé",
    manual: "Service traité par notre équipe après paiement",
    physical: "Produit physique : nous vous contactons sur WhatsApp pour la livraison",
  };

  return { waFloat, source, classifySource, px, acct, setAcct, visitorId, track, icon, ICONS, refCode, setRef, cookieBar, url, slugFromPath, seo, jsonLd, crumbs, mainCats, SITE, $, el, fcfa, api, boutique, cart, saveCart, addToCart, cartCount, page, toast, productCard, initials, shareBar, FACEBOOK_PAGE, richText, ytId, ytThumb, ytEmbed, DELIVERY_TEXT, MAC_OFFICE, listed, WHATSAPP_NUMBER, serviceIcon };
})();
