import CONFIG from './config.js';

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const K = CONFIG.KEYS;
const $ = (id) => document.getElementById(id);
const el = {
    label: $('label'),
    addr: $('addr'),
    list: $('emails'),
    histCount: $('hist-count'),
    spinner: $('loading-spinner'),
    msg: $('error-message'),
    auto: $('auto-refresh'),
    interval: $('refresh-interval'),
    search: $('email-search'),
    history: $('history'),
    signin: $('signin')
};

// ---------- small helpers ----------
let msgTimer;
function notify(text, ok = false) {
    el.msg.textContent = text;
    el.msg.className = 'status ' + (ok ? 'ok' : 'err');
    clearTimeout(msgTimer);
    msgTimer = setTimeout(() => el.msg.classList.add('hidden'), 4000);
}
const setLoading = (on) => el.spinner.classList.toggle('hidden', !on);

function node(tag, props = {}, ...kids) {
    const n = Object.assign(document.createElement(tag), props);
    n.append(...kids);
    return n;
}
// Icons come from the <symbol> sprite in index.html; the id is a constant, never user data.
function svgIcon(id) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('class', 'i');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#' + id);
    svg.append(use);
    return svg;
}
const iconButton = (icon, title, onclick) => node('button', { className: 'icon', title, onclick }, svgIcon(icon));

const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789'; // 32 chars: b % 32 stays uniform, no 0/o/1/l
const randomPart = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => ALPHABET[b % 32]).join('');

export function slug(s) {
    return s.toLowerCase().replace(/đ/g, 'd').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20).replace(/-+$/, '');
}

// "abc" -> "abc@ngocmapdit.cv"; anything that is not a plain address on our domain -> ''.
export function normalizeAddress(raw) {
    let a = raw.trim().toLowerCase();
    if (a && !a.includes('@')) a += '@' + CONFIG.DOMAIN;
    const ok = new RegExp('^[a-z0-9][a-z0-9._+-]{0,63}@' + CONFIG.DOMAIN.replace(/\./g, '\\.') + '$');
    return ok.test(a) ? a : '';
}

// Gmail API body.data = base64url of the part's bytes.
export function decodeBase64Url(data) {
    const bin = atob(data.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}
// shortcut: assumes UTF-8 bodies (almost all sign-up mail); add charset handling if a mail shows garbled text.
const decodeText = (data) => new TextDecoder().decode(decodeBase64Url(data));

// Walk the MIME tree: first html, first plain text, and attachments.
export function readParts(part, out = { html: null, text: null, files: [] }) {
    if (part.parts) part.parts.forEach((p) => readParts(p, out));
    else if (part.filename && part.body?.attachmentId) out.files.push({ name: part.filename, id: part.body.attachmentId, type: part.mimeType });
    else if (part.mimeType === 'text/html' && part.body?.data) out.html ??= decodeText(part.body.data);
    else if (part.mimeType === 'text/plain' && part.body?.data) out.text ??= decodeText(part.body.data);
    return out;
}

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---------- Google sign-in (token only in this tab's sessionStorage) ----------
let token = JSON.parse(sessionStorage.getItem(K.TOKEN) || 'null');
const signedIn = () => !!token && token.exp > Date.now();
let tokenClient, pending;

const showSignin = () => {
    el.signin.classList.toggle('hidden', signedIn());
    document.body.classList.toggle('locked', !signedIn());
};

function signIn() {
    return new Promise((resolve, reject) => {
        if (!CONFIG.CLIENT_ID) return reject(new Error('Google Client ID is not set yet (config.js)'));
        if (!window.google?.accounts?.oauth2) return reject(new Error('Google sign-in is still loading, try again'));
        tokenClient ||= google.accounts.oauth2.initTokenClient({
            client_id: CONFIG.CLIENT_ID,
            scope: CONFIG.SCOPE,
            login_hint: CONFIG.ACCOUNT,
            callback: (r) => {
                if (r.error) return pending.reject(new Error(r.error_description || r.error));
                token = { t: r.access_token, exp: Date.now() + (Number(r.expires_in) - 60) * 1000 };
                sessionStorage.setItem(K.TOKEN, JSON.stringify(token));
                showSignin();
                pending.resolve();
            },
            error_callback: (e) => pending.reject(new Error(e.message || e.type || 'Sign-in cancelled'))
        });
        pending = { resolve, reject };
        tokenClient.requestAccessToken({ prompt: '' });
    });
}

async function gmail(path) {
    const res = await fetch(API + path, { headers: { Authorization: 'Bearer ' + token.t } });
    if (res.status === 401) {
        token = null;
        sessionStorage.removeItem(K.TOKEN);
        showSignin();
        throw new Error('Google sign-in expired, press Sign in');
    }
    if (!res.ok) throw new Error(`Gmail API error ${res.status}`);
    return res.json();
}

// ---------- current address + history ----------
const current = () => normalizeAddress(el.addr.value);
let history = JSON.parse(localStorage.getItem(K.HISTORY) || '[]');

function remember(addr, label = '') {
    history = [{ addr, label, at: Date.now() }, ...history.filter((h) => h.addr !== addr)].slice(0, CONFIG.HISTORY_MAX);
    localStorage.setItem(K.HISTORY, JSON.stringify(history));
    renderHistory();
}

function renderHistory() {
    el.histCount.textContent = history.length;
    el.history.replaceChildren(...(history.length ? history.map((h) =>
        node('li', {},
            node('button', { className: 'history-addr', title: 'Use this address', onclick: () => use(h.addr) },
                node('span', { textContent: h.addr }),
                node('small', { textContent: (h.label ? h.label + ' · ' : '') + new Date(h.at).toLocaleDateString() })),
            iconButton('i-copy', 'Copy', () => copy(h.addr)),
            iconButton('i-x', 'Remove from history', () => {
                history = history.filter((x) => x.addr !== h.addr);
                localStorage.setItem(K.HISTORY, JSON.stringify(history));
                renderHistory();
            }))
    ) : [node('li', { className: 'empty-row', textContent: 'No addresses yet' })]));
}

function setCurrent(addr) {
    el.addr.value = addr;
    localStorage.setItem(K.CURRENT, addr);
}

function use(addr) {
    setCurrent(addr);
    el.list.replaceChildren();
    if (signedIn()) refreshMail();
}

function newAddress(quiet = false) {
    const label = el.label.value.trim();
    const s = slug(label);
    const addr = (s ? s + '.' : '') + randomPart() + '@' + CONFIG.DOMAIN;
    setCurrent(addr);
    remember(addr, label);
    el.list.replaceChildren();
    if (!quiet) notify('New address ready, copy it and use it anywhere', true);
}

async function copy(addr) {
    if (!addr) return notify('No email address to copy');
    try {
        await navigator.clipboard.writeText(addr);
        notify('Copied ' + addr, true);
    } catch (e) {
        notify('Copy failed: ' + e.message);
    }
}

// ---------- mail list + reader ----------
async function refreshMail({ quiet = false } = {}) {
    const addr = current();
    if (!addr) return notify('Use an address @' + CONFIG.DOMAIN);
    if (!signedIn()) return quiet || notify('Press Sign in first');
    setLoading(true);
    try {
        const q = encodeURIComponent('to:' + addr);
        const list = await gmail(`/messages?q=${q}&maxResults=${CONFIG.MAX_RESULTS}&includeSpamTrash=true`);
        const metas = await Promise.all((list.messages || []).map((m) =>
            gmail(`/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject`)));
        renderList(metas);
    } catch (e) {
        if (!quiet) notify(e.message);
    } finally {
        setLoading(false);
    }
}

const header = (msg, name) => msg.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value || '';

// "Facebook <security@facebookmail.com>" -> "Facebook"
const senderName = (from) => from.replace(/\s*<[^>]*>\s*$/, '').replace(/^"|"$/g, '') || from;
function shortDate(ms) {
    const d = new Date(ms);
    return d.toDateString() === new Date().toDateString()
        ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        : d.toLocaleDateString();
}

function renderList(msgs) {
    if (!msgs.length) {
        el.list.replaceChildren(node('li', { className: 'empty-row', textContent: 'No emails yet' }));
        return;
    }
    el.list.replaceChildren(...msgs.map((m) => node('li', {},
        node('button', { className: 'mail-row', title: header(m, 'From'), onclick: () => viewEmail(m.id) },
            node('span', { className: 'from', textContent: senderName(header(m, 'From')) }),
            node('span', { className: 'subj', textContent: header(m, 'Subject') || '(no subject)' }),
            node('time', { textContent: shortDate(Number(m.internalDate)) })))));
    filterRows();
}

async function viewEmail(id) {
    setLoading(true);
    try {
        showEmailModal(await gmail(`/messages/${id}?format=full`));
    } catch (e) {
        notify(e.message);
    } finally {
        setLoading(false);
    }
}

function showEmailModal(msg) {
    const { html, text, files } = readParts(msg.payload);
    // No allow-scripts / allow-same-origin: mail code cannot run or touch this page. Links open in a new tab.
    // shortcut: inline cid: images are not shown; fetch them as attachments if ever needed.
    const frame = node('iframe', {
        className: 'email-frame',
        title: 'Email content',
        srcdoc: '<base target="_blank"><meta name="referrer" content="no-referrer">' +
            (html ?? `<pre style="white-space:pre-wrap;font:14px/1.5 system-ui,sans-serif">${escapeHtml(text ?? msg.snippet ?? '')}</pre>`)
    });
    frame.setAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');

    const close = () => { modal.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = (e) => e.key === 'Escape' && close();
    const modal = node('div', { className: 'email-modal', onclick: (e) => e.target === modal && close() },
        node('div', { className: 'email-modal-content', role: 'dialog', ariaModal: 'true' },
            node('button', { className: 'icon close-btn', title: 'Close', onclick: close }, svgIcon('i-x')),
            node('h2', { textContent: header(msg, 'Subject') || '(no subject)' }),
            node('div', { className: 'email-meta' },
                node('p', {}, node('strong', { textContent: 'From: ' }), header(msg, 'From')),
                node('p', {}, node('strong', { textContent: 'Date: ' }), new Date(Number(msg.internalDate)).toLocaleString())),
            frame,
            ...(files.length ? [node('div', { className: 'attachments' }, ...files.map((f) =>
                node('button', { className: 'attachment-link', onclick: () => downloadAttachment(msg.id, f) },
                    svgIcon('i-clip'), f.name)))] : [])));
    document.addEventListener('keydown', onKey);
    document.body.appendChild(modal);
    modal.querySelector('.close-btn').focus();
}

async function downloadAttachment(msgId, file) {
    try {
        const { data } = await gmail(`/messages/${msgId}/attachments/${file.id}`);
        const url = URL.createObjectURL(new Blob([decodeBase64Url(data)], { type: file.type }));
        node('a', { href: url, download: file.name }).click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) {
        notify('Attachment download failed: ' + e.message);
    }
}

function filterRows() {
    const term = el.search.value.toLowerCase();
    el.list.querySelectorAll('li').forEach((row) => {
        row.style.display = row.textContent.toLowerCase().includes(term) ? '' : 'none';
    });
}

// ---------- auto refresh (never pops sign-in by itself) ----------
let timer;
function applyAutoRefresh() {
    clearInterval(timer);
    localStorage.setItem(K.AUTO_REFRESH, el.auto.checked);
    localStorage.setItem(K.INTERVAL, el.interval.value);
    if (el.auto.checked) timer = setInterval(() => refreshMail({ quiet: true }), el.interval.value * 1000);
}

// ---------- wire up ----------
// Sign-in must start inside the click (popup blockers), so Load signs in first when needed.
$('load').addEventListener('click', () => (signedIn() ? refreshMail() : signIn().then(() => refreshMail(), (e) => notify(e.message))));
el.signin.addEventListener('click', () => signIn().then(() => refreshMail({ quiet: true }), (e) => notify(e.message)));
$('new').addEventListener('click', () => newAddress());
$('copy').addEventListener('click', () => copy(current()));
el.addr.addEventListener('change', () => {
    const a = current();
    if (!a) return notify('Only addresses @' + CONFIG.DOMAIN + ' work here');
    setCurrent(a);
    remember(a);
    use(a);
});
el.auto.addEventListener('change', applyAutoRefresh);
el.interval.addEventListener('change', applyAutoRefresh);
el.search.addEventListener('input', filterRows);

el.auto.checked = localStorage.getItem(K.AUTO_REFRESH) === 'true';
el.interval.value = localStorage.getItem(K.INTERVAL) || '30';
applyAutoRefresh();
showSignin();
renderHistory();
const saved = normalizeAddress(localStorage.getItem(K.CURRENT) || '');
if (saved) {
    setCurrent(saved);
    if (signedIn()) refreshMail();
} else {
    newAddress(true);
}
