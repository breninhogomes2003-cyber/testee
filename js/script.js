/* ============================================================
   REFÚGIO DA TIA RÊ — script principal (v3, dez/2026)

   - Doação única por Pix, gerado pela PagVeo (api/criar-pix.php)
   - O mesmo seletor de valores em todo o site (seção Pix,
     "O que sua doação faz" e janela de doação)
   - Dados obrigatórios: nome, e-mail e CPF/CNPJ (WhatsApp opcional)
   - QR Code + copia e cola no próprio site, e a tela confirma
     sozinha quando o pagamento cai (api/status-pix.php)
   - Valor mínimo: R$ 10
   ============================================================ */

// ---------- Configuração (edite aqui) ----------
const CONFIG = {
    feeValue: 4.99,
    minDonation: 10,
    maxDonation: 10000,
    endpointCriarPix: 'api/criar-pix.php',
    endpointStatusPix: 'api/status-pix.php',
    statusEverySeconds: 5
};

// Prévia fora do servidor (sem PHP): mostra um Pix de exemplo
const DEMO_MODE = !/refugiotiare|tiarebrasil/i.test(location.hostname);

// Valores sugeridos — usados em TODOS os seletores do site
const VALUES = [
    { value: 20,   desc: '1 dia de alimentação completa para um resgatado' },
    { value: 30,   desc: 'Tigelas, coleira ou itens básicos de higiene' },
    { value: 50,   desc: 'Ração e remédios para 2 animais', badge: 'Mais escolhido' },
    { value: 100,  desc: 'Vermífugos de 2 animais' },
    { value: 150,  desc: 'Consulta veterinária e exames iniciais' },
    { value: 200,  desc: 'Vacinas para 4 animais' },
    { value: 300,  desc: 'Castração completa e medicação pós-operatória' },
    { value: 400,  desc: 'Tratamento veterinário de 2 animais' },
    { value: 500,  desc: 'Resgate, transporte e internação de emergência' },
    { value: 1000, desc: 'Cirurgia complexa ou um mês de ração para o abrigo' }
];

// ---------- Estado ----------
let selectedAmount = null;
let exitShown = false;
let lastFocused = null;
let historyPushed = false;
let checkout = null;
let statusTimer = null;
let expireTimer = null;

// ---------- Utilitários ----------
const $ = (id) => document.getElementById(id);

function formatCurrency(v) {
    return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(v);
}
function shortCurrency(v) { return formatCurrency(v).replace(',00', ''); }

function parseAmount(str) {
    const s = String(str ?? '').trim().replace(/\s/g, '').replace(/^R\$/i, '');
    if (!s) return NaN;
    const norm = s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s;
    const n = Math.round(parseFloat(norm) * 100) / 100;
    return Number.isFinite(n) ? n : NaN;
}

function showToast(msg, ms = 3000) {
    const t = $('toast');
    if (!t) return;
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(t._timer);
    t._timer = setTimeout(() => t.classList.remove('show'), ms);
}

function isValidEmail(email) { return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email); }

function isValidCPF(c) {
    c = c.replace(/\D/g, '');
    if (c.length !== 11 || /^(\d)\1+$/.test(c)) return false;
    for (let t = 9; t < 11; t++) {
        let sum = 0;
        for (let i = 0; i < t; i++) sum += +c[i] * (t + 1 - i);
        if (((sum * 10) % 11) % 10 !== +c[t]) return false;
    }
    return true;
}
function isValidCNPJ(c) {
    c = c.replace(/\D/g, '');
    if (c.length !== 14 || /^(\d)\1+$/.test(c)) return false;
    const calc = (len) => {
        const w = len === 12 ? [5,4,3,2,9,8,7,6,5,4,3,2] : [6,5,4,3,2,9,8,7,6,5,4,3,2];
        const sum = w.reduce((a, wi, i) => a + (+c[i]) * wi, 0);
        const r = sum % 11;
        return r < 2 ? 0 : 11 - r;
    };
    return calc(12) === +c[12] && calc(13) === +c[13];
}

function phoneMask(digits) {
    digits = (digits || '').replace(/\D/g, '').slice(0, 11);
    if (!digits.length) return '';
    if (digits.length <= 2) return '(' + digits;
    if (digits.length <= 7) return '(' + digits.slice(0, 2) + ') ' + digits.slice(2);
    return '(' + digits.slice(0, 2) + ') ' + digits.slice(2, 7) + '-' + digits.slice(7);
}

// CPF (até 11 dígitos) ou CNPJ (12 a 14 dígitos)
function docMask(value) {
    const d = value.replace(/\D/g, '').slice(0, 14);
    if (d.length <= 11) {
        return d.replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
    }
    return d.replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
            .replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d)/, '$1-$2');
}

function prefersReducedMotion() {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

async function copyText(text) {
    try {
        if (navigator.clipboard && window.isSecureContext) {
            await navigator.clipboard.writeText(text);
        } else {
            const ta = document.createElement('textarea');
            ta.value = text;
            ta.style.position = 'fixed';
            ta.style.left = '-9999px';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            document.body.removeChild(ta);
        }
        if (navigator.vibrate) navigator.vibrate(80);
        return true;
    } catch (err) {
        return false;
    }
}

// ---------- Meta Pixel (Facebook/Instagram Ads) ----------
const PIXEL_ID = '1019342851244873';
const PENDING_KEY = 'refugio_pix_pendente';
const FIRED_KEY = 'refugio_pix_pagos';

function track(evento, params, eventID) {
    try {
        if (typeof fbq !== 'function' || DEMO_MODE) return;
        const p = Object.assign({ currency: 'BRL', content_name: 'Doação Refúgio da Tia Rê', content_type: 'product' }, params || {});
        if (eventID) fbq('track', evento, p, { eventID: eventID });
        else fbq('track', evento, p);
    } catch (e) { /* o Pixel nunca pode travar a doação */ }
}

// Correspondência avançada: a Meta criptografa estes dados no navegador
function pixelUserData(nome, email, telefone) {
    try {
        if (typeof fbq !== 'function' || DEMO_MODE) return;
        const partes = nome.toLowerCase().split(' ');
        const ud = { em: email.toLowerCase(), fn: partes[0], ln: partes.slice(1).join(' ') };
        if (telefone) ud.ph = '55' + telefone;
        fbq('init', PIXEL_ID, ud);
    } catch (e) {}
}

// ---------- Rastreamento: UTMs, src/sck (Utmify) e cookies do Pixel ----------
const TRACK_KEY = 'refugio_rastreio';
const TRACK_PARAMS = ['src', 'sck', 'utm_source', 'utm_campaign', 'utm_medium', 'utm_content', 'utm_term', 'fbclid'];

function captureTracking() {
    const p = new URLSearchParams(location.search);
    const novo = {};
    TRACK_PARAMS.forEach(k => { const v = p.get(k); if (v) novo[k] = v.slice(0, 200); });
    if (Object.keys(novo).length) storageSet(TRACK_KEY, Object.assign(novo, { em: Date.now() }));
}

function getTracking() {
    const t = storageGet(TRACK_KEY) || {};
    // vale por 30 dias depois do clique no anúncio
    if (t.em && Date.now() - t.em > 30 * 864e5) { storageDel(TRACK_KEY); return {}; }
    const out = {};
    TRACK_PARAMS.forEach(k => { if (t[k]) out[k] = t[k]; });
    return out;
}

function cookie(nome) {
    const m = document.cookie.match('(?:^|; )' + nome + '=([^;]*)');
    return m ? decodeURIComponent(m[1]) : '';
}

function fbCookies() {
    const fbp = cookie('_fbp');
    let fbc = cookie('_fbc');
    const t = getTracking();
    if (!fbc && t.fbclid) fbc = 'fb.1.' + (t.em || Date.now()) + '.' + t.fbclid;
    return { fbp, fbc };
}

function newEventId(prefixo) {
    return prefixo + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
}

// Mesmo evento pelo servidor (API de Conversões), com o mesmo ID do Pixel
function serverEvent(evento, eventID, extra) {
    if (DEMO_MODE) return;
    try {
        const body = JSON.stringify(Object.assign({ event: evento, event_id: eventID, url: location.href }, fbCookies(), extra || {}));
        fetch('api/evento.php', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, keepalive: true }).catch(() => {});
    } catch (e) {}
}

function storageGet(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } }
function storageSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
function storageDel(k) { try { localStorage.removeItem(k); } catch (e) {} }

// Dispara "Purchase" uma única vez por Pix pago (mesmo se a página recarregar)
function trackPaid(data) {
    const pagos = storageGet(FIRED_KEY) || [];
    if (pagos.includes(data.id)) return;
    track('Purchase', { value: (data.value || 0) / 100, content_ids: ['doacao'], num_items: 1 }, 'pix-' + data.id);
    pagos.push(data.id);
    storageSet(FIRED_KEY, pagos.slice(-30));
}

// ---------- Inicialização ----------
captureTracking();
// PageView no servidor (espera o Pixel criar o cookie _fbp)
window.addEventListener('load', () => {
    setTimeout(() => serverEvent('PageView', window.__pvid || newEventId('pv')), 1200);
});

document.addEventListener('DOMContentLoaded', () => {
    if (!prefersReducedMotion()) document.body.classList.add('anim');
    initReveal();
    initCountUp();
    initVideo();
    initComparator();
    initFixedBar();
    initPickers();
    initStagger();
    initTimelineProgress();
    initTimelineToggle();
    initParallax();
    initScrollCue();
    initModal();
    initExitModal();
    initBackRedirect();
    initLegalModals();
    initMasks();
    hideMissingImages();
    resumePendingPix();
});

// ---------- Vídeo ----------
function initVideo() {
    const video = $('heroVideo');
    const play = $('videoPlay');
    if (!video || !play) return;
    play.addEventListener('click', () => {
        play.hidden = true;
        video.controls = true;
        video.play().catch(() => {});
    });
    video.addEventListener('play', () => { play.hidden = true; video.controls = true; });
}

// ---------- Seletor de valor (o mesmo em todo o site) ----------
function initPickers() {
    document.querySelectorAll('[data-picker]').forEach((el, idx) => buildPicker(el, idx));
}

function buildPicker(el, idx) {
    const isModal = el.hasAttribute('data-modal');
    const cols = el.dataset.cols || '2';
    const inputId = 'pickerCustom' + idx;

    el.innerHTML = `
        <div class="value-cards cols-${cols}" role="group" aria-label="Valores sugeridos">
            ${VALUES.map(v => `
                <button class="value-card" type="button" data-value="${v.value}" aria-pressed="false">
                    ${v.badge ? `<span class="badge">${v.badge}</span>` : ''}
                    <span class="valor">${shortCurrency(v.value)}</span>
                    <span class="desc">${v.desc}</span>
                </button>`).join('')}
        </div>
        <div class="picker-custom">
            <label for="${inputId}">Outro valor <span class="opt">(mínimo R$ 10)</span></label>
            <div class="custom-input">
                <span>R$</span>
                <input type="text" id="${inputId}" inputmode="decimal" autocomplete="off" placeholder="Digite o valor">
            </div>
        </div>
        <p class="picker-chosen" aria-live="polite"></p>
        <button class="btn btn-doar btn-block picker-go" type="button">${isModal ? 'Continuar' : 'Gerar meu Pix'}</button>
    `;

    const cards = el.querySelectorAll('.value-card');
    const input = el.querySelector('input');
    const chosen = el.querySelector('.picker-chosen');
    const go = el.querySelector('.picker-go');
    let picked = null;

    const amount = () => {
        const typed = parseAmount(input.value);
        return (!Number.isNaN(typed) && typed > 0) ? typed : picked;
    };
    const refresh = () => {
        cards.forEach(c => {
            const on = !input.value && picked === parseFloat(c.dataset.value);
            c.classList.toggle('selected', on);
            c.setAttribute('aria-pressed', String(on));
        });
        input.closest('.custom-input').classList.toggle('selected', !!input.value);
        const a = amount();
        if (!a) chosen.textContent = 'Escolha um valor acima ou digite o seu.';
        else if (a < CONFIG.minDonation) chosen.textContent = 'O valor mínimo é ' + formatCurrency(CONFIG.minDonation) + '.';
        else if (a > CONFIG.maxDonation) chosen.textContent = 'O valor máximo é ' + formatCurrency(CONFIG.maxDonation) + '.';
        else chosen.innerHTML = 'Você vai doar <strong>' + formatCurrency(a) + '</strong>';
    };

    cards.forEach(c => c.addEventListener('click', () => {
        picked = parseFloat(c.dataset.value);
        input.value = '';
        refresh();
    }));
    input.addEventListener('input', () => {
        input.value = input.value.replace(/[^\d,\.]/g, '');
        picked = null;
        refresh();
    });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') go.click(); });

    go.addEventListener('click', () => {
        const a = amount();
        if (!a) { showToast('Escolha ou digite um valor para continuar.'); return; }
        if (a < CONFIG.minDonation) { showToast('O valor mínimo para doar é ' + formatCurrency(CONFIG.minDonation) + '.'); return; }
        if (a > CONFIG.maxDonation) { showToast('O valor máximo é ' + formatCurrency(CONFIG.maxDonation) + '.'); return; }
        openDonationModal(a);
    });

    el._reset = () => { picked = null; input.value = ''; refresh(); };
    refresh();
}

// ---------- Reveal on scroll ----------
function initReveal() {
    const els = document.querySelectorAll('.reveal');
    if (!('IntersectionObserver' in window) || prefersReducedMotion()) {
        els.forEach(el => el.classList.add('in'));
        return;
    }
    const obs = new IntersectionObserver((entries) => {
        entries.forEach(e => {
            if (e.isIntersecting) {
                e.target.classList.add('in');
                obs.unobserve(e.target);
            }
        });
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    els.forEach(el => obs.observe(el));
}

// ---------- Count-up dos números do hero ----------
function initCountUp() {
    const nums = document.querySelectorAll('.hero-title .num');
    if (!nums.length || prefersReducedMotion() || !('IntersectionObserver' in window)) return;

    const animate = (el) => {
        const target = parseInt(el.dataset.count, 10);
        if (!target) return;
        const dur = 1400;
        const start = performance.now();
        const step = (now) => {
            const p = Math.min((now - start) / dur, 1);
            const eased = 1 - Math.pow(1 - p, 3);
            el.textContent = Math.round(target * eased);
            if (p < 1) requestAnimationFrame(step);
        };
        el.textContent = '0';
        requestAnimationFrame(step);
    };

    const obs = new IntersectionObserver((entries) => {
        entries.forEach(e => {
            if (e.isIntersecting) {
                animate(e.target);
                obs.unobserve(e.target);
            }
        });
    }, { threshold: 0.6 });
    nums.forEach(n => obs.observe(n));
}

// ---------- Comparador antes/depois ----------
function initComparator() {
    const wrap = $('baCompare');
    const before = $('baBefore');
    const handle = $('baHandle');
    if (!wrap || !before || !handle) return;

    let dragging = false;

    const setPos = (pct) => {
        pct = Math.max(2, Math.min(98, pct));
        before.style.clipPath = 'inset(0 ' + (100 - pct) + '% 0 0)';
        handle.style.left = pct + '%';
        handle.setAttribute('aria-valuenow', Math.round(pct));
    };

    const posFromEvent = (e) => {
        const rect = wrap.getBoundingClientRect();
        const x = (e.touches ? e.touches[0].clientX : e.clientX) - rect.left;
        return (x / rect.width) * 100;
    };

    const start = (e) => { dragging = true; setPos(posFromEvent(e)); };
    const move = (e) => {
        if (!dragging) return;
        setPos(posFromEvent(e));
        if (e.cancelable) e.preventDefault();
    };
    const end = () => { dragging = false; };

    wrap.addEventListener('mousedown', start);
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', end);
    wrap.addEventListener('touchstart', start, { passive: true });
    wrap.addEventListener('touchmove', move, { passive: false });
    wrap.addEventListener('touchend', end);

    handle.addEventListener('keydown', (e) => {
        const cur = parseFloat(handle.getAttribute('aria-valuenow')) || 50;
        if (e.key === 'ArrowLeft') { setPos(cur - 5); e.preventDefault(); }
        if (e.key === 'ArrowRight') { setPos(cur + 5); e.preventDefault(); }
    });

    if (!prefersReducedMotion() && 'IntersectionObserver' in window) {
        const obs = new IntersectionObserver((entries) => {
            entries.forEach(en => {
                if (en.isIntersecting) {
                    obs.unobserve(wrap);
                    let t0 = null;
                    const nudge = (now) => {
                        if (!t0) t0 = now;
                        const p = Math.min((now - t0) / 1200, 1);
                        setPos(50 + Math.sin(p * Math.PI * 2) * 8);
                        if (p < 1 && !dragging) requestAnimationFrame(nudge);
                        else if (!dragging) setPos(50);
                    };
                    requestAnimationFrame(nudge);
                }
            });
        }, { threshold: 0.5 });
        obs.observe(wrap);
    }
}

// ---------- Barra fixa mobile ----------
function initFixedBar() {
    const bar = $('fixedBar');
    const hero = document.querySelector('.hero');
    if (!bar || !hero) return;

    const check = () => {
        const past = window.scrollY > hero.offsetTop + hero.offsetHeight;
        const nearBottom = window.innerHeight + window.scrollY > document.body.offsetHeight - 300;
        const show = past && !nearBottom && window.innerWidth < 920;
        bar.classList.toggle('show', show);
        bar.setAttribute('aria-hidden', String(!show));
    };
    window.addEventListener('scroll', check, { passive: true });
    window.addEventListener('resize', check);
    check();
}

// ---------- Revelação em cascata ----------
function initStagger() {
    const groups = ['.ba-grid', '.social-grid'];
    const items = [];
    groups.forEach(sel => {
        document.querySelectorAll(sel).forEach(grid => {
            Array.from(grid.children).forEach((child, i) => {
                child.classList.add('reveal-item');
                child.style.transitionDelay = (i * 110) + 'ms';
                items.push(child);
            });
        });
    });
    if (!items.length) return;
    if (!('IntersectionObserver' in window) || prefersReducedMotion()) {
        items.forEach(el => el.classList.add('in'));
        return;
    }
    const obs = new IntersectionObserver((entries) => {
        entries.forEach(e => {
            if (e.isIntersecting) {
                e.target.classList.add('in');
                obs.unobserve(e.target);
            }
        });
    }, { threshold: 0.15, rootMargin: '0px 0px -30px 0px' });
    items.forEach(el => obs.observe(el));
}

// ---------- Linha do tempo ----------
function initTimelineProgress() {
    const tl = $('timeline');
    const bar = $('tlProgress');
    if (!tl || !bar) return;
    if (prefersReducedMotion()) { bar.style.height = '100%'; return; }

    let ticking = false;
    const update = () => {
        const rect = tl.getBoundingClientRect();
        const vh = window.innerHeight;
        const progress = (vh * 0.7 - rect.top) / rect.height;
        const pct = Math.max(0, Math.min(1, progress)) * 100;
        bar.style.height = pct + '%';
        ticking = false;
    };
    window.addEventListener('scroll', () => {
        if (!ticking) { requestAnimationFrame(update); ticking = true; }
    }, { passive: true });
    update();
}

// ---------- Parallax da faixa fotográfica ----------
function initParallax() {
    const media = document.querySelectorAll('.parallax-media');
    if (!media.length || prefersReducedMotion()) return;

    const ZOOM = 1.12;
    let ticking = false;
    const update = () => {
        const vh = window.innerHeight;
        media.forEach(el => {
            const rect = el.parentElement.getBoundingClientRect();
            if (rect.bottom < 0 || rect.top > vh) return;
            const progress = Math.max(0, Math.min(1, (vh - rect.top) / (vh + rect.height)));
            const maxShift = el.offsetHeight * (ZOOM - 1);
            const offset = -progress * maxShift;
            el.style.transform = 'translateY(' + offset.toFixed(1) + 'px) scale(' + ZOOM + ')';
        });
        ticking = false;
    };
    window.addEventListener('scroll', () => {
        if (!ticking) { requestAnimationFrame(update); ticking = true; }
    }, { passive: true });
    update();
}

// ---------- Timeline Toggle ----------
function initTimelineToggle() {
    const tl = $('timeline');
    const btn = $('tlMoreBtn');
    const wrap = $('tlMoreWrap');
    if (!tl || !btn) return;
    btn.addEventListener('click', () => {
        tl.classList.remove('collapsed');
        if (wrap) wrap.remove();
    });
}

// ---------- Convite de scroll ----------
function initScrollCue() {
    const cue = $('scrollCue');
    if (!cue) return;
    cue.addEventListener('click', () => {
        const target = $('resgates');
        if (target) target.scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
    });
    window.addEventListener('scroll', () => {
        cue.style.opacity = window.scrollY > 400 ? '0' : '1';
    }, { passive: true });
}

// ---------- Modais legais ----------
function initLegalModals() {
    document.querySelectorAll('[data-legal]').forEach(btn => {
        btn.addEventListener('click', () => {
            const id = btn.dataset.legal === 'terms' ? 'termsModal' : 'privacyModal';
            if ($(id)) {
                $(id).classList.add('show');
                $(id).setAttribute('aria-hidden', 'false');
                document.body.style.overflow = 'hidden';
            }
        });
    });
    document.querySelectorAll('[data-close-legal]').forEach(btn => btn.addEventListener('click', closeLegal));
    ['privacyModal', 'termsModal'].forEach(id => {
        const el = $(id);
        if (el) el.addEventListener('click', (e) => { if (e.target === el) closeLegal(); });
    });
}

function closeLegal() {
    ['privacyModal', 'termsModal'].forEach(id => {
        const el = $(id);
        if (el) { el.classList.remove('show'); el.setAttribute('aria-hidden', 'true'); }
    });
    if ($('donationModal') && !$('donationModal').classList.contains('show')) {
        document.body.style.overflow = '';
    }
}

// ---------- Janela de doação ----------
function initModal() {
    document.querySelectorAll('[data-open-modal]').forEach(btn => {
        btn.addEventListener('click', () => openDonationModal());
    });
    document.querySelectorAll('[data-close-modal]').forEach(btn => btn.addEventListener('click', attemptCloseDonation));
    document.querySelectorAll('[data-close-checkout]').forEach(btn => btn.addEventListener('click', closeDonation));

    $('donationModal').addEventListener('click', (e) => {
        if (e.target === $('donationModal')) attemptCloseDonation();
    });

    $('backBtn').addEventListener('click', goToStep1);
    $('amountSummary').addEventListener('click', goToStep1);
    $('generateBtn').addEventListener('click', generatePix);
    $('addFee').addEventListener('change', updateSummary);

    const copyCode = async () => {
        if (!checkout || !checkout.brCode) return;
        const ok = await copyText(checkout.brCode);
        showToast(ok ? 'Código Pix copiado! Cole no app do seu banco.' : 'Selecione e copie o código manualmente.');
        if (ok) {
            $('checkoutCopyBtn').textContent = 'Código copiado ✓';
            $('checkoutCodeBtn').classList.add('copied');
            setTimeout(() => {
                $('checkoutCopyBtn').textContent = 'Copiar código Pix';
                $('checkoutCodeBtn').classList.remove('copied');
            }, 3000);
        }
    };
    $('checkoutCopyBtn').addEventListener('click', copyCode);
    $('checkoutCodeBtn').addEventListener('click', copyCode);

    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        if ($('exitModal').classList.contains('show')) { closeExit(); return; }
        if ($('privacyModal').classList.contains('show') || $('termsModal').classList.contains('show')) { closeLegal(); return; }
        if ($('donationModal').classList.contains('show')) attemptCloseDonation();
    });
}

function inCheckout() {
    return !$('donationStep3').hidden || !$('donationThanks').hidden;
}

// Sem valor: abre na escolha do valor. Com valor: vai direto para os dados.
function openDonationModal(amount) {
    const modal = $('donationModal');
    if (modal.classList.contains('show') && inCheckout()) return;
    lastFocused = document.activeElement;

    modal.classList.add('show');
    modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';

    if (amount) {
        selectedAmount = amount;
        goToStep2();
    } else {
        goToStep1();
    }
    const firstFocus = modal.querySelector('.modal-step:not([hidden]) .modal-close');
    if (firstFocus) firstFocus.focus();
}

function attemptCloseDonation() {
    if (!$('donationLoading').hidden) return;
    if (inCheckout()) { closeDonation(); return; }
    if (!exitShown) { showExit(); return; }
    closeDonation();
}

function closeDonation() {
    // Fechou antes de confirmar: não reabre a janela, mas continua conferindo
    // em silêncio (a pessoa pode pagar pelo app do banco depois)
    if (checkout && !checkout.demo && $('donationThanks').hidden) {
        const pend = storageGet(PENDING_KEY);
        if (pend && pend.id === checkout.id) {
            pend.closed = true;
            storageSet(PENDING_KEY, pend);
            setTimeout(() => silentPoll(pend), 0);
        }
    }
    const modal = $('donationModal');
    modal.classList.remove('show');
    modal.setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
    stopCheckoutTimers();
    checkout = null;
    selectedAmount = null;
    resetForm();
    hideError();
    goToStep1();
    const mp = document.querySelector('[data-picker][data-modal]');
    if (mp && mp._reset) mp._reset();
    if (lastFocused) lastFocused.focus();
}

function showOnlyStep(id) {
    ['donationStep1', 'donationStep2', 'donationLoading', 'donationStep3', 'donationThanks'].forEach(s => {
        $(s).hidden = (s !== id);
    });
    const body = $(id).querySelector('.modal-body');
    if (body) body.scrollTop = 0;
}

function goToStep1() { showOnlyStep('donationStep1'); hideError(); }

function goToStep2() {
    updateSummary();
    showOnlyStep('donationStep2');
    const icId = newEventId('ic');
    track('InitiateCheckout', { value: totalAmount(), content_ids: ['doacao'], num_items: 1 }, icId);
    serverEvent('InitiateCheckout', icId, { value: totalAmount() });
}

function totalAmount() {
    let total = selectedAmount || 0;
    if ($('addFee').checked) total += CONFIG.feeValue;
    return Math.round(total * 100) / 100;
}

function updateSummary() {
    $('summaryValue').textContent = formatCurrency(totalAmount());
    $('summaryType').textContent = 'doação única';
}

function resetForm() {
    ['donorName', 'donorPhone', 'donorEmail', 'donorDocument'].forEach(id => { $(id).value = ''; });
    $('addFee').checked = false;
}

function showError(msg) { const el = $('formError'); el.textContent = msg; el.hidden = false; }
function hideError() { const el = $('formError'); el.hidden = true; el.textContent = ''; }

function getUtms() {
    const p = new URLSearchParams(window.location.search);
    const utms = {};
    ['utm_source', 'utm_campaign', 'utm_medium', 'utm_content', 'utm_term'].forEach(k => {
        const v = p.get(k);
        if (v) utms[k] = v.slice(0, 100);
    });
    return utms;
}

// ---------- Gerar o Pix (PagVeo) ----------
async function generatePix() {
    hideError();
    if (!selectedAmount || selectedAmount < CONFIG.minDonation) {
        showError('O valor mínimo para doar é ' + formatCurrency(CONFIG.minDonation) + '.');
        return;
    }

    const nome = $('donorName').value.trim().replace(/\s+/g, ' ');
    const email = $('donorEmail').value.trim();
    const telefone = $('donorPhone').value.replace(/\D/g, '');
    const doc = $('donorDocument').value.replace(/\D/g, '');

    if (nome.length < 3 || !nome.includes(' ')) { showError('Preencha seu nome completo.'); return; }
    if (!isValidEmail(email)) { showError('Preencha um e-mail válido.'); return; }
    if (telefone && telefone.length < 10) { showError('Confira o WhatsApp (DDD + número) ou deixe em branco.'); return; }
    if (!(isValidCPF(doc) || isValidCNPJ(doc))) {
        showError('Confira o CPF ou CNPJ. Ele é exigido pela instituição de pagamento para gerar o Pix.');
        return;
    }

    const total = totalAmount();
    pixelUserData(nome, email, telefone);
    showOnlyStep('donationLoading');

    try {
        let data;
        if (DEMO_MODE) {
            await new Promise(r => setTimeout(r, 900));
            data = { ok: true, demo: true, id: 'demo', value: Math.round(total * 100),
                     brCode: '00020101021226...PREVIA-DO-SITE...6304ABCD', qrCodeImage: '',
                     expiresAt: new Date(Date.now() + 3600e3).toISOString() };
        } else {
            const res = await fetch(CONFIG.endpointCriarPix, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(Object.assign({ amount: total, nome, email, telefone, documento: doc, tracking: getTracking(), url: location.href }, fbCookies()))
            });
            data = await res.json().catch(() => ({ ok: false }));
            if (!res.ok || !data.ok) throw new Error(data.error || '');
        }
        showCheckout(data);
    } catch (err) {
        showOnlyStep('donationStep2');
        showError((err && err.message && err.message !== 'Failed to fetch') ? err.message
            : 'Não conseguimos gerar o Pix agora. Tente de novo em instantes.');
    }
}

function showCheckout(data) {
    checkout = data;
    const valueBRL = (data.value || 0) / 100;

    $('checkoutValue').textContent = formatCurrency(valueBRL);
    $('thanksValue').textContent = formatCurrency(valueBRL);
    $('checkoutCode').textContent = data.brCode || '';

    const qr = $('checkoutQr');
    qr.textContent = '';
    if (data.qrCodeImage && /^data:image\/(png|jpeg|gif|svg\+xml);base64,[A-Za-z0-9+/=]+$/.test(data.qrCodeImage)) {
        const img = document.createElement('img');
        img.alt = 'QR Code Pix';
        img.src = data.qrCodeImage;
        qr.appendChild(img);
    } else {
        const p = document.createElement('p');
        p.className = 'qr-demo';
        p.textContent = data.demo
            ? 'Prévia: o QR Code de verdade aparece quando o site estiver no seu servidor.'
            : 'Use o código copia e cola abaixo.';
        qr.appendChild(p);
    }

    $('checkoutStatus').classList.remove('expired');
    $('checkoutStatusTxt').textContent = 'Aguardando pagamento…';
    showOnlyStep('donationStep3');

    startExpireCountdown(data.expiresAt);
    if (!data.demo) {
        if (!data.resumed) {
            clearInterval(silentTimer);
            track('AddPaymentInfo', { value: valueBRL, content_ids: ['doacao'] }, 'pixgerado-' + data.id);
            storageSet(PENDING_KEY, { id: data.id, value: data.value, brCode: data.brCode,
                                      qrCodeImage: data.qrCodeImage, expiresAt: data.expiresAt });
        }
        startStatusPolling(data.id);
    }
}

// Confere em segundo plano um Pix cuja janela foi fechada
let silentTimer = null;
function silentPoll(p) {
    clearInterval(silentTimer);
    const end = p.expiresAt ? new Date(p.expiresAt).getTime() : Date.now() + 3600e3;
    silentTimer = setInterval(async () => {
        if (Date.now() > end + 120e3) { clearInterval(silentTimer); storageDel(PENDING_KEY); return; }
        if (checkout && checkout.id !== p.id) { clearInterval(silentTimer); return; }
        try {
            const res = await fetch(CONFIG.endpointStatusPix + '?id=' + encodeURIComponent(p.id), { cache: 'no-store' });
            const data = await res.json();
            if (data.status === 'paid') {
                clearInterval(silentTimer);
                storageDel(PENDING_KEY);
                trackPaid(p);
                $('thanksValue').textContent = formatCurrency((p.value || 0) / 100);
                const modal = $('donationModal');
                modal.classList.add('show');
                modal.setAttribute('aria-hidden', 'false');
                document.body.style.overflow = 'hidden';
                showOnlyStep('donationThanks');
            } else if (data.status === 'expired' || data.status === 'failed') {
                clearInterval(silentTimer);
                storageDel(PENDING_KEY);
            }
        } catch (e) {}
    }, 10000);
}

// Quem foi pagar no app do banco e voltou: reabre o Pix e confere se já caiu
function resumePendingPix() {
    const p = storageGet(PENDING_KEY);
    if (!p || !p.id || DEMO_MODE) return;
    if (p.expiresAt && new Date(p.expiresAt).getTime() < Date.now()) { storageDel(PENDING_KEY); return; }
    if (p.closed) { silentPoll(p); return; }
    const modal = $('donationModal');
    lastFocused = document.activeElement;
    modal.classList.add('show');
    modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
    showCheckout(Object.assign({}, p, { ok: true, resumed: true }));
}

function startExpireCountdown(expiresAt) {
    clearInterval(expireTimer);
    const el = $('checkoutExpire');
    const end = expiresAt ? new Date(expiresAt).getTime() : 0;
    if (!end) { el.textContent = ''; return; }
    const tick = () => {
        const left = Math.max(0, Math.floor((end - Date.now()) / 1000));
        const m = Math.floor(left / 60), s = left % 60;
        el.textContent = left > 0 ? 'Este Pix vale por ' + m + ':' + String(s).padStart(2, '0') : '';
        if (left <= 0) markExpired();
    };
    tick();
    expireTimer = setInterval(tick, 1000);
}

function markExpired() {
    stopCheckoutTimers();
    $('checkoutStatus').classList.add('expired');
    $('checkoutStatusTxt').textContent = 'Este Pix expirou. Feche e gere outro.';
}

function startStatusPolling(id) {
    clearInterval(statusTimer);
    const check = async () => {
        if (!checkout || checkout.id !== id) return;
        try {
            const res = await fetch(CONFIG.endpointStatusPix + '?id=' + encodeURIComponent(id), { cache: 'no-store' });
            const data = await res.json();
            if (data.status === 'paid') {
                stopCheckoutTimers();
                trackPaid(checkout);
                storageDel(PENDING_KEY);
                showOnlyStep('donationThanks');
                if (navigator.vibrate) navigator.vibrate([60, 40, 60]);
            } else if (data.status === 'expired' || data.status === 'failed') {
                storageDel(PENDING_KEY);
                markExpired();
            }
        } catch (e) { /* tenta de novo no próximo ciclo */ }
    };
    statusTimer = setInterval(check, CONFIG.statusEverySeconds * 1000);
}

function stopCheckoutTimers() {
    clearInterval(statusTimer);
    clearInterval(expireTimer);
    statusTimer = null;
    expireTimer = null;
}

// ---------- Janela "Espere mais um pouco" ----------
function initExitModal() {
    document.querySelectorAll('[data-close-exit]').forEach(btn => btn.addEventListener('click', () => { closeExit(); closeDonation(); }));
    $('exitModal').addEventListener('click', (e) => { if (e.target === $('exitModal')) { closeExit(); closeDonation(); } });
    $('exitDonateBtn').addEventListener('click', () => { closeExit(); openDonationModal(20); });
    $('exitOtherBtn').addEventListener('click', () => { closeExit(); openDonationModal(); });
}

function showExit() {
    exitShown = true;
    $('donationModal').classList.remove('show');
    $('donationModal').setAttribute('aria-hidden', 'true');
    $('exitModal').classList.add('show');
    $('exitModal').setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';
}

function closeExit() {
    $('exitModal').classList.remove('show');
    $('exitModal').setAttribute('aria-hidden', 'true');
    document.body.style.overflow = '';
}

// ---------- Botão "voltar" do navegador ----------
function initBackRedirect() {
    const push = () => {
        if (!historyPushed) {
            historyPushed = true;
            window.history.pushState({ page: 'refugio' }, '', window.location.href);
        }
    };
    window.addEventListener('click', push, { once: true });
    window.addEventListener('touchstart', push, { once: true });
    window.addEventListener('scroll', push, { once: true });

    window.addEventListener('popstate', () => {
        if ($('donationModal').classList.contains('show') && inCheckout()) return;
        if (!exitShown) showExit();
    });
}

// ---------- Máscaras ----------
function initMasks() {
    $('donorPhone').addEventListener('input', (e) => { e.target.value = phoneMask(e.target.value); });
    $('donorDocument').addEventListener('input', (e) => { e.target.value = docMask(e.target.value); });
}

// Esconde fotos que não existem (em vez de mostrar ícone quebrado)
function hideMissingImages() {
    const hide = (img) => { const card = img.closest('.voice-card'); (card || img).style.display = 'none'; };
    document.querySelectorAll('img').forEach(img => {
        if (img.complete && img.naturalWidth === 0 && img.getAttribute('src')) hide(img);
        img.addEventListener('error', () => hide(img));
    });
}

window.addEventListener('error', (e) => console.error('Erro JS:', e.error));
window.addEventListener('unhandledrejection', (e) => { console.error('Promise rejeitada:', e.reason); e.preventDefault(); });

window.RefugioTiaReLoaded = true;
