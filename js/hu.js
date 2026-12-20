/* Tia Rê · script da página (uma linha colada antes de </head>):
 *   <script src="https://<endereço>/hu.js" data-hu="px_xxxxxxxxxx" async></script>
 *
 * Faz:
 *  - PageView ao abrir; ViewContent quando a pessoa chega à área de doação (ou após N segundos).
 *  - Guarda de onde a pessoa veio: UTMs, fbclid, ad_id/adset_id/campaign_id/placement (da URL do
 *    anúncio), página e referência. Guarda a 1ª origem e a última, para ligar o Pix ao anúncio.
 *  - Id do visitante (cookie próprio, 1 ano) e cookies da Meta (_fbp, _fbc).
 *  - Pix gerado: quando a página gerar o QR Code, chame
 *        HU.pixGerado({ txid: "<txid da cobrança>", valor: "50.00", email: "...", telefone: "..." })
 *    (e-mail e telefone são opcionais e saem do navegador só em hash SHA-256)
 *    Se o script ainda não carregou, use a fila (funciona sempre):
 *        (window.huq = window.huq || []).push(["pixGerado", { txid: "...", valor: "50.00" }]);
 * Não lê formulários nem dados pessoais.
 * Depuração: window.addEventListener("hu:evento", e => console.log(e.detail)).
 */
(function () {
  "use strict";
  var tag = document.currentScript || document.querySelector("script[data-hu]");
  if (!tag || window.__huIniciado) return;
  window.__huIniciado = true;
  var px = tag.getAttribute("data-hu");
  var base = new URL(tag.src, location.href).origin;
  if (!/^px_[a-z0-9]{10}$/.test(px || "")) return;

  function ler(nome) {
    var m = document.cookie.match(new RegExp("(?:^|; )" + nome + "=([^;]*)"));
    return m ? decodeURIComponent(m[1]) : null;
  }
  function gravar(nome, valor, dias) {
    var d = new Date(Date.now() + dias * 864e5).toUTCString();
    document.cookie = nome + "=" + encodeURIComponent(valor) + "; expires=" + d + "; path=/; SameSite=Lax" + (location.protocol === "https:" ? "; Secure" : "");
  }
  function idAleatorio() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID().replace(/-/g, "");
    return (Date.now().toString(36) + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)).slice(0, 32);
  }
  function guardar(chave, valor) { try { localStorage.setItem(chave, JSON.stringify(valor)); } catch (e) {} }
  function recuperar(chave) { try { return JSON.parse(localStorage.getItem(chave) || "null"); } catch (e) { return null; } }

  // Visitante (o mesmo navegador, entre visitas).
  var vid = ler("_hu_vid");
  if (!vid) { vid = idAleatorio(); gravar("_hu_vid", vid, 365); }

  // Origem desta visita: só conta se a URL trouxer algum parâmetro de campanha.
  var q = new URLSearchParams(location.search);
  var CHAVES = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term", "fbclid", "ad_id", "adset_id", "campaign_id", "placement", "src", "sck"];
  // Endereço sem dados pessoais: só o caminho e os parâmetros de campanha (formulários que mandam
  // nome/e-mail/telefone pelo endereço não vazam para o banco nem para a Meta).
  function urlLimpa(href) {
    try {
      var u = new URL(href, location.href), q = new URLSearchParams();
      u.searchParams.forEach(function (val, k) { if (CHAVES.indexOf(k) !== -1) q.append(k, val.slice(0, 300)); });
      var qs = q.toString();
      return (u.origin + u.pathname + (qs ? "?" + qs : "")).slice(0, 1000);
    } catch (e) { return ""; }
  }
  // Navegação dentro do próprio site (página de doação → página do Pix) não é uma visita nova: não troca
  // a origem guardada, que tem o fbclid e o anúncio do clique.
  var interno = false;
  try { interno = !!document.referrer && new URL(document.referrer).host === location.host; } catch (e) {}
  var origem = null;
  for (var i = 0; i < CHAVES.length; i++) {
    var v = q.get(CHAVES[i]);
    if (v) { origem = origem || {}; origem[CHAVES[i]] = v.slice(0, 300); }
  }
  // Também quando o navegador não informa de onde veio: endereço sem identificador de clique
  // (fbclid/ad_id) logo depois (30 min) de uma visita que tinha clique de anúncio não apaga esse clique.
  var antiga = recuperar("_hu_origem");
  var temClique = function (o) { return !!(o && (o.fbclid || o.ad_id || o.adset_id || o.campaign_id)); };
  var recente = antiga && antiga.em && Date.now() - Date.parse(antiga.em) < 30 * 60 * 1000;
  if (origem && antiga && (interno || (recente && temClique(antiga) && !temClique(origem)))) origem = null;
  if (origem) {
    origem.url = urlLimpa(location.href);
    origem.referrer = urlLimpa(document.referrer || "").slice(0, 500);
    origem.em = new Date().toISOString();
    if (!recuperar("_hu_origem1")) guardar("_hu_origem1", origem);
    guardar("_hu_origem", origem);
  }
  var origemAtual = origem || recuperar("_hu_origem"); // última origem conhecida (visita direta não apaga)

  // Cookies da Meta: _fbc a partir do fbclid do anúncio; _fbp criado se o pixel do navegador ainda não criou.
  var agora = Date.now();
  var fbclid = q.get("fbclid");
  var fbc = ler("_fbc");
  if (fbclid && (!fbc || fbc.split(".").pop() !== fbclid)) { fbc = "fb.1." + agora + "." + fbclid; gravar("_fbc", fbc, 90); }
  var fbp = ler("_fbp");
  if (!fbp) { fbp = "fb.1." + agora + "." + Math.floor(Math.random() * 1e10); gravar("_fbp", fbp, 90); }

  function enviar(ev, extra) {
    var dados = { px: px, ev: ev, id: idAleatorio(), url: urlLimpa(location.href), vid: vid, fbp: fbp, fbc: fbc,
      origem: origemAtual, origem1: recuperar("_hu_origem1"), ref: urlLimpa(document.referrer || "").slice(0, 500) };
    if (extra) for (var k in extra) dados[k] = extra[k];
    try {
      fetch(base + "/api/t/e", { method: "POST", body: JSON.stringify(dados), keepalive: true, headers: { "Content-Type": "application/json" }, mode: "cors", credentials: "omit" });
    } catch (e) { /* nunca quebra a página */ }
    try { window.dispatchEvent(new CustomEvent("hu:evento", { detail: dados })); } catch (e) {}
  }

  // Pix gerado: liga o txid da cobrança a este visitante (é o que transforma o Pix pago em Compra).
  var txidsEnviados = {};
  function pixGerado(d) {
    var txid = d && String(d.txid || "");
    if (!/^[a-zA-Z0-9]{26,35}$/.test(txid)) { try { console.warn("HU: txid inválido em pixGerado", txid); } catch (e) {} return; }
    if (txidsEnviados[txid]) return;
    txidsEnviados[txid] = true;
    var valor = d.valor != null ? String(d.valor).replace(",", ".").slice(0, 20) : null;
    // E-mail e telefone (opcionais) saem daqui só em hash SHA-256, no padrão da Meta: o HU nunca vê o
    // texto. Valores de preenchimento ("anonimo@...", só zeros) são ignorados.
    var email = String(d.email || "").trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || /^anonimo@/.test(email)) email = "";
    var tel = String(d.telefone || "").replace(/\D/g, "").replace(/^0+/, "");
    if (tel.length === 10 || tel.length === 11) tel = "55" + tel;
    if (!/^55\d{10,11}$/.test(tel) || /^55\d{2}0+$/.test(tel) || /^550+$/.test(tel)) tel = "";
    Promise.all([hash(email), hash(tel)]).then(function (h) {
      enviar("PixGerado", { txid: txid, valor: valor, em: h[0], ph: h[1] });
    });
  }
  function hash(v) {
    if (!v || !window.crypto || !crypto.subtle) return Promise.resolve(null);
    return crypto.subtle.digest("SHA-256", new TextEncoder().encode(v)).then(function (b) {
      return Array.prototype.map.call(new Uint8Array(b), function (x) { return ("0" + x.toString(16)).slice(-2); }).join("");
    }).catch(function () { return null; });
  }
  var fila = window.huq;
  window.HU = { pixGerado: pixGerado, visitante: vid };
  window.huq = { push: function (c) { if (c && c[0] === "pixGerado") pixGerado(c[1]); } };
  if (fila && fila.length) for (var f = 0; f < fila.length; f++) window.huq.push(fila[f]);

  // ViewContent: uma vez por página.
  var vcEnviado = false;
  function viewContent() { if (!vcEnviado) { vcEnviado = true; enviar("ViewContent"); } }

  function acharTexto(texto) {
    var alvo = texto.toLowerCase().replace(/\s+/g, " ").trim();
    var andar = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    var n;
    while ((n = andar.nextNode())) {
      if (n.nodeValue && n.nodeValue.toLowerCase().replace(/\s+/g, " ").indexOf(alvo) !== -1) return n.parentElement;
    }
    var todos = document.body.querySelectorAll("*"), melhor = null;
    for (var i = 0; i < todos.length; i++) {
      var t = (todos[i].textContent || "").toLowerCase().replace(/\s+/g, " ");
      if (t.indexOf(alvo) !== -1) melhor = todos[i];
    }
    return melhor;
  }

  function regras(cfg) {
    if (!cfg || !cfg.ativo) return;
    enviar("PageView");
    var vc = cfg.view_content;
    if (!vc || !vc.ativo) return;
    if (vc.quando === "tempo") { setTimeout(viewContent, Math.max(1, vc.segundos || 15) * 1000); return; }
    if (!vc.alvo) return;
    // Páginas montadas por JavaScript (apps) desenham o texto depois de abrir: procura de novo a cada
    // 500 ms por até 20 s antes de desistir.
    var tentativas = 0;
    (function procurar() {
      var el = acharTexto(vc.alvo);
      if (!el) {
        if (++tentativas < 40) { setTimeout(procurar, 500); return; }
        try { window.dispatchEvent(new CustomEvent("hu:aviso", { detail: "Texto do ViewContent não encontrado na página: " + vc.alvo })); } catch (e) {}
        return;
      }
      if (!("IntersectionObserver" in window)) { viewContent(); return; }
      var obs = new IntersectionObserver(function (itens) {
        for (var i = 0; i < itens.length; i++) if (itens[i].isIntersecting) { obs.disconnect(); viewContent(); }
      }, { threshold: 0.4 });
      obs.observe(el);
    })();
  }

  function iniciar() {
    fetch(base + "/api/t/config?px=" + encodeURIComponent(px), { credentials: "omit", mode: "cors" })
      .then(function (r) { return r.json(); })
      .then(regras)
      .catch(function () {});
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar);
  else iniciar();
})();
