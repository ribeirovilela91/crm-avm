// ui-kit.js – peças de interface reutilizáveis (DOM, ícones, formatos, modais, menus, campos de formulário).
// Sem acesso ao banco. Texto vindo do banco entra SEMPRE por textContent (helper el()).
import * as D from './data.js';

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const PROPS = new Set(['value', 'checked', 'selected', 'disabled', 'hidden', 'draggable', 'readOnly', 'multiple']);
export function el(tag, p, ...kids) {
  const e = document.createElement(tag);
  if (p) for (const [k, v] of Object.entries(p)) {
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k === 'dataset') Object.assign(e.dataset, v);
    else if (k === 'style' && typeof v === 'object') { for (const [sk, sv2] of Object.entries(v)) { if (sk.startsWith('--')) e.style.setProperty(sk, sv2); else e.style[sk] = sv2; } }
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else if (PROPS.has(k)) e[k] = v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of kids.flat(Infinity)) if (c != null && c !== false && c !== '') e.append(c instanceof Node ? c : String(c));
  return e;
}
const NS = 'http://www.w3.org/2000/svg';
export function sv(tag, attrs, ...kids) {
  attrs = attrs || {};
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, String(v));
  for (const c of kids.flat(Infinity)) if (c != null && c !== false) e.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return e;
}

// ───────── ícones (SVG desenhados aqui, traço 1.75) ─────────
const P = {
  home: 'M3 10.5 12 3l9 7.5M5 9v11h5v-6h4v6h5V9',
  cal: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  funil: 'M4 5h16l-6 7.5V19l-4 2v-8.5z',
  predio: 'M4 21V5l8-2v18M12 8h8v13M8 8h.01M8 12h.01M8 16h.01M16 12h.01M16 16h.01M2 21h20',
  imprimir: 'M7 8V3h10v5M7 17H4v-7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v7h-3M7 14h10v7H7z',
  aperto: 'M8 12.5 11 15.5c.8.8 2 .8 2.8 0l4.7-4.7M2 9l4-4 5 2 2-1 3 1 4 4-2.5 2.5M2 9l4.5 4.5M6.5 13.5l2.5 2.5M9 16l1.5 1.5M11 6l-3.5 3.5c-.6.6-.6 1.5 0 2.1.6.6 1.5.6 2.1 0L12 9',
  grafico: 'M4 20V10M10 20V4M16 20v-7M21 20H3',
  mais: 'M12 5v14M5 12h14',
  olho: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.2a2.8 2.8 0 1 1 0 5.6 2.8 2.8 0 0 1 0-5.6z',
  olhoFechado: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.2a2.8 2.8 0 1 1 0 5.6 2.8 2.8 0 0 1 0-5.6zM4 4l16 16',
  busca: 'M11 4a7 7 0 1 1 0 14 7 7 0 0 1 0-14zM20 20l-4-4',
  menu: 'M4 7h16M4 12h16M4 17h16',
  x: 'M6 6l12 12M18 6 6 18',
  dots: 'M5 12h.01M12 12h.01M19 12h.01',
  dotsv: 'M12 5h.01M12 12h.01M12 19h.01',
  lapis: 'M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4',
  chevr: 'M9 6l6 6-6 6', chevl: 'M15 6l-6 6 6 6', chevd: 'M6 9l6 6 6-6',
  check: 'M5 12.5 10 17 19 7',
  relogio: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM12 7v5l3 2',
  alerta: 'M12 4 2.5 20h19zM12 10v4M12 17h.01',
  pin: 'M12 21s-7-6.2-7-11.5A7 7 0 0 1 19 9.5C19 14.8 12 21 12 21zM12 7a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z',
  tel: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1z',
  msg: 'M4 5h16v11H8l-4 4z',
  mail: 'M3 6h18v12H3zM3 7l9 6 9-6',
  ext: 'M14 4h6v6M20 4l-9 9M18 14v6H4V6h6',
  doc: 'M6 3h8l4 4v14H6zM14 3v4h4M9 13h6M9 17h6',
  moeda: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM15 9.5c-.5-1-1.6-1.5-3-1.5-1.7 0-3 .8-3 2s1.2 1.7 3 2 3 .9 3 2.1-1.3 1.9-3 1.9c-1.5 0-2.6-.6-3-1.6M12 6.5v1.5M12 16v1.5',
  trofeu: 'M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8 20h8M9 17h6',
  repete: 'M4 12a8 8 0 0 1 14-5.3M20 4v5h-5M20 12a8 8 0 0 1-14 5.3M4 20v-5h5',
  users: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21a7 7 0 0 1 14 0M16 3.5a4 4 0 0 1 0 7.5M18 14a6 6 0 0 1 4 7',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0',
  filtro: 'M4 6h16M7 12h10M10 18h4',
  down: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  copia: 'M9 9h11v11H9zM5 15H4V4h11v1',
  sol: 'M12 8a4 4 0 1 1 0 8 4 4 0 0 1 0-8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  lua: 'M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z',
  lixo: 'M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3',
  troca: 'M7 7h13l-4-4M17 17H4l4 4',
  play: 'M7 4v16l13-8z',
  sair: 'M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10',
  ok: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM8 12.5l2.5 2.5L16 9.5',
  parado: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM10 9v6M14 9v6',
  seta: 'M5 12h14M13 6l6 6-6 6',
  info: 'M12 3a9 9 0 1 1 0 18 9 9 0 0 1 0-18zM12 11v6M12 7.5h.01',
  etapa: 'M5 6l6 6-6 6M12 6l6 6-6 6',
  sparkle: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6',
};
export function ico(nome, cls = '') {
  return sv('svg', { class: 'i ' + cls, viewBox: '0 0 24 24', 'aria-hidden': 'true', focusable: 'false' }, sv('path', { d: P[nome] || P.info }));
}
export function preencherIcones(root = document) {
  for (const s of $$('.ico[data-i]', root)) if (!s.firstChild) s.append(ico(s.dataset.i));
}

// ───────── botões e etiquetas ─────────
export const btn = (text, onclick, cls = '', extra = {}) => el('button', { type: 'button', class: 'btn ' + cls, onclick, ...extra }, extra.icone ? ico(extra.icone) : null, text);
export const ibtn = (nomeIco, label, onclick, cls = '') => el('button', { type: 'button', class: 'ibtn ' + cls, 'aria-label': label, title: label, onclick }, ico(nomeIco));
export const tag = (text, cls = '', comPonto = false) => el('span', { class: 'tag ' + cls }, comPonto ? el('span', { class: 'dot' }) : null, text);
// mantém o nome antigo usado pelos formulários
export const sel = (text, cls = '') => tag(text, cls);
export function linkExt(url, text, cls = '') {
  const u = String(url || '').trim();
  if (!/^https?:\/\//i.test(u)) return el('span', null, text || u);
  return el('a', { href: u, target: '_blank', rel: 'noopener', class: cls }, text || u);
}

// ───────── formatos ─────────
export const num = v => (v == null || v === '' || !isFinite(Number(v))) ? '—' : String(v);
export const brl = v => (v == null || v === '' || !isFinite(Number(v))) ? '—' : D.fmtBRL(Number(v));
export const pct = v => (v == null || v === '' || !isFinite(Number(v))) ? '—' : D.fmtPct(Number(v));
export const dt = v => v ? D.fmtData(v) : '—';
// "R$ 30 mil", "R$ 1,35 mi" – para números grandes (valor completo vai no title)
export function curto(v) {
  const n = Number(v);
  if (v == null || v === '' || !isFinite(n)) return '—';
  const a = Math.abs(n);
  const f = (x, d) => x.toLocaleString('pt-BR', { maximumFractionDigits: d, minimumFractionDigits: 0 });
  if (a >= 1e6) return 'R$ ' + f(n / 1e6, a >= 1e7 ? 1 : 2) + ' mi';
  if (a >= 1e4) return 'R$ ' + f(n / 1e3, a >= 1e5 ? 0 : 1) + ' mil';
  return 'R$ ' + f(Math.round(n), 0);
}
export const money = (v, abreviar = false) => el('span', { class: 'money', title: brl(v) }, abreviar ? curto(v) : brl(v));
export const nEdit = v => (Number(v) > 0) ? Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '';
export const pEdit = v => (v == null || v === '') ? '' : String(v).replace('.', ',');
export const digitos = s => String(s || '').replace(/\D/g, '');
// "100.000" (milhar com ponto, sem vírgula) → "100000" antes de D.parseNumero
export const nParse = s => { const t = String(s ?? '').replace(/[R$\s]/g, ''); return D.parseNumero(/^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : s); };
export const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const MES3 = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
export const DSEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
export const DSEML = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
export const diaSemana = dia => new Date(dia + 'T12:00:00').getDay();
export const normBusca = s => String(s || '').toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
export const iniciais = s => String(s || '?').trim().split(/\s+/).slice(0, 2).map(x => x[0] || '').join('').toUpperCase() || '?';
export function quandoRel(dia, hoje) { // "hoje", "amanhã", "há 3 dias", "em 5 dias"
  if (!dia) return '';
  const d = D.diasEntre(hoje, dia);
  if (d === 0) return 'hoje'; if (d === 1) return 'amanhã'; if (d === -1) return 'ontem';
  return d < 0 ? `há ${-d} dias` : `em ${d} dias`;
}

// ───────── toast ─────────
let toastT = 0;
export function toast(t) { const x = $('#toast'); x.textContent = t; x.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => x.classList.remove('on'), 3000); }

// ───────── menus suspensos (popover) ─────────
let menuAberto = null, aoFecharMenu = null;
// tudo que abre por cima da tela avisa aqui: o botão voltar do navegador fecha uma camada por vez (ver "botão voltar" no ui.js)
export const avisarCamadas = () => document.dispatchEvent(new Event('camadas'));
export function menuEstaAberto() { return !!(menuAberto && menuAberto.isConnected); }
export function fecharMenu() {
  if (menuAberto) { menuAberto.remove(); menuAberto = null; const f = aoFecharMenu; aoFecharMenu = null; f?.(); document.dispatchEvent(new Event('menufechado')); avisarCamadas(); }
}
export function abrirMenu(ancora, itens, { classe = '', alinhar = 'direita', onFechar = null, conteudo = null } = {}) {
  const jaEra = menuAberto && menuAberto._ancora === ancora;
  fecharMenu();
  if (jaEra) return null;
  const mn = el('div', { class: 'menu ' + classe, role: 'menu' });
  mn._ancora = ancora;
  if (conteudo) mn.append(conteudo);
  for (const it of itens || []) {
    if (!it) continue;
    if (it === '-') { mn.append(el('hr')); continue; }
    if (it.titulo) { mn.append(el('div', { class: 'mh' }, it.titulo)); continue; }
    if (it.href) { mn.append(el('a', { href: it.href, target: '_blank', rel: 'noopener', role: 'menuitem', onclick: () => fecharMenu() }, it.icone ? ico(it.icone) : null, it.texto)); continue; }
    mn.append(el('button', { type: 'button', role: 'menuitem', class: it.cls || '', dataset: it.dataset || {}, disabled: !!it.desab,
      onclick: ev => { ev.stopPropagation(); fecharMenu(); it.acao?.(); } }, it.ponto ? el('span', { class: 'dot', style: { background: it.ponto } }) : null, it.icone ? ico(it.icone) : null, it.texto));
  }
  document.body.append(mn);
  const b = ancora.getBoundingClientRect(), w = mn.offsetWidth, h = mn.offsetHeight;
  let left = alinhar === 'esquerda' ? b.left : b.right - w;
  left = Math.max(8, Math.min(left, innerWidth - w - 8));
  let top = b.bottom + 6;
  if (top + h > innerHeight - 8 && b.top - h - 6 > 8) top = b.top - h - 6;
  mn.style.left = (left + scrollX) + 'px'; mn.style.top = (top + scrollY) + 'px';
  menuAberto = mn; aoFecharMenu = onFechar; avisarCamadas();
  setTimeout(() => (mn.querySelector('input,select,button,a'))?.focus(), 0);
  return mn;
}
document.addEventListener('click', ev => { if (menuAberto && !menuAberto.contains(ev.target) && !menuAberto._ancora?.contains(ev.target)) fecharMenu(); });

// ───────── modais (pilha) ─────────
export const pilha = [];
export function abrirModal({ titulo, corpo, rodape = [], tamanho = '', form = null, onFechar = null }) {
  const h2 = el('h2', { id: 'mt' + (pilha.length + 1) }, titulo);
  const m = { form, onFechar, fechar: null, root: null };
  const fechar = () => { if (m.antesDeFechar && m.antesDeFechar() === false) return; const i = pilha.indexOf(m); if (i >= 0) pilha.splice(i, 1); m.root.remove(); avisarCamadas(); m.onFechar?.(); };
  m.fechar = fechar;
  // fechar pela mão da pessoa (X, Cancelar, Esc): o formulário pode perguntar antes (m.antesDeDescartar)
  m.pedirFechar = () => { if (!m.antesDeDescartar || m.antesDeDescartar() !== false) fechar(); };
  const box = el('div', { class: 'modal ' + tamanho, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': h2.id },
    el('header', null, h2, el('button', { type: 'button', class: 'ibtn', 'aria-label': 'Fechar', title: 'Fechar', onclick: () => m.pedirFechar() }, ico('x'))),
    el('div', { class: 'corpo' }, corpo),
    rodape.length ? el('footer', null, rodape) : null);
  m.root = el('div', { class: 'overlay', onmousedown: ev => { if (ev.target === m.root) m._baixo = true; }, onclick: ev => { if (ev.target === m.root && m._baixo && !m.form) fechar(); m._baixo = false; } }, box);
  m.box = box;
  pilha.push(m); avisarCamadas();
  $('#modais').append(m.root);
  setTimeout(() => (box.querySelector('.corpo input:not([type=hidden]):not([type=checkbox]),.corpo select,.corpo textarea') || box.querySelector('footer button'))?.focus(), 0);
  return m;
}
// segundo toque rápido no mesmo lugar não confirma sem ler: o botão só vale depois de um instante
export function travarUmPouco(b, ms = 1000) { b.disabled = true; b.classList.add('esperando'); setTimeout(() => { b.disabled = false; b.classList.remove('esperando'); }, ms); return b; }
export function confirmar(titulo, texto, { ok = 'Confirmar', perigo = false, cancelar = 'Cancelar', ler = false } = {}) {   // ler: a segunda confirmação espera 1 s e fica do lado oposto ao do botão que a abriu
  return new Promise(res => {
    let feito = false;
    const fim = v => { if (feito) return; feito = true; m.fechar(); res(v); };
    const bOk = btn(ok, () => fim(true), perigo ? 'perigo cheio' : ler ? '' : 'pri'), bNao = btn(cancelar, () => fim(false), ler ? 'pri' : '');
    if (perigo || ler) travarUmPouco(bOk);
    if (ler) { travarUmPouco(bNao); setTimeout(() => { if (bNao.isConnected) bNao.focus(); }, 1010); }
    const m = abrirModal({ titulo, tamanho: 'sm', corpo: el('p', null, texto),
      rodape: ler ? [bOk, bNao] : [bNao, bOk],
      onFechar: () => { if (!feito) { feito = true; res(false); } } });
  });
}
export function aviso(titulo, texto, extras = []) {
  const m = abrirModal({ titulo, tamanho: 'sm', corpo: el('p', null, texto), rodape: [...extras.map(x => x(() => m.fechar())), btn('OK', () => m.fechar(), 'pri')] });
  return m;
}

// ───────── campos de formulário ─────────
// spec: {k, l, t, op, req, ph, dica, full, max}
let FSEQ = 0; // prefixo por formulário: modais empilhados não repetem ids
export const novoForm = () => ++FSEQ;
export const fid = k => 'f' + FSEQ + '-' + String(k).replace(/[^A-Za-z0-9]/g, '-');
export function opcoes(op, valor, vazio) {
  const out = [];
  if (vazio != null) out.push(el('option', { value: '' }, vazio));
  for (const o of op) { const [v, l] = Array.isArray(o) ? o : [o, o]; out.push(el('option', { value: v, selected: String(v) === String(valor ?? '') }, l)); }
  if (valor && !op.some(o => String(Array.isArray(o) ? o[0] : o) === String(valor))) out.push(el('option', { value: valor, selected: true }, String(valor)));
  return out;
}
export function campo(s, valor) {
  const id = fid(s.k);
  const base = { id, 'data-k': s.k, name: s.k, 'aria-describedby': 'e' + id };
  let inp;
  switch (s.t) {
    case 'textarea': inp = el('textarea', { ...base, maxlength: s.max, placeholder: s.ph, value: valor ?? '' }); break;
    case 'select': inp = el('select', base, opcoes(s.op || [], valor, ('vazio' in s) ? s.vazio : (s.req ? 'Selecione…' : '—'))); break;
    case 'check': return el('div', { class: 'fld' + (s.full ? ' full' : ''), 'data-row': s.k },
      el('label', { class: 'chk' }, el('input', { ...base, type: 'checkbox', checked: !!valor }), s.l),
      el('div', { class: 'err', id: 'e' + id, 'data-err': s.k }));
    case 'money': inp = el('input', { ...base, inputmode: 'decimal', autocomplete: 'off', placeholder: s.ph || '0,00', value: valor ?? '' }); break;
    case 'pct': inp = el('input', { ...base, inputmode: 'decimal', autocomplete: 'off', placeholder: s.ph || '0', value: valor ?? '' }); break;
    case 'date': inp = el('input', { ...base, type: 'date', value: valor ?? '' }); break;
    case 'time': inp = el('input', { ...base, type: 'time', value: valor ?? '' }); break;
    case 'tel': inp = el('input', { ...base, type: 'tel', inputmode: 'tel', autocomplete: 'off', placeholder: s.ph || '(64) 99999-9999', value: valor ?? '' }); break;
    case 'email': inp = el('input', { ...base, type: 'email', autocomplete: 'off', maxlength: s.max || 120, value: valor ?? '' }); break;
    case 'url': inp = el('input', { ...base, type: 'url', autocomplete: 'off', placeholder: s.ph || 'https://…', maxlength: 500, value: valor ?? '' }); break;
    case 'cnpj': inp = el('input', { ...base, inputmode: 'numeric', autocomplete: 'off', placeholder: '00.000.000/0000-00', maxlength: 18, value: valor ?? '' }); break;
    default: inp = el('input', { ...base, type: 'text', autocomplete: 'off', maxlength: s.max, placeholder: s.ph, value: valor ?? '' });
  }
  if (s.t === 'tel') inp.addEventListener('input', () => mascaraTelInput(inp));
  if (s.t === 'money') inp.addEventListener('blur', () => { const t = inp.value.trim(); if (t) { const n = nParse(t); if (n > 0) inp.value = nEdit(n); } });
  return el('div', { class: 'fld' + (s.full ? ' full' : ''), 'data-row': s.k },
    el('label', { for: id }, s.l + (s.req ? ' *' : '')),
    s.antes || null, inp, s.depois || null,
    s.dica ? el('div', { class: 'dica' }, s.dica) : null,
    el('div', { class: 'aviso', 'data-aviso': s.k }),
    el('div', { class: 'err', id: 'e' + id, 'data-err': s.k }));
}
// máscara de telefone ao digitar: (64) 99999-9999
export function mascaraTel(v) {
  const d = digitos(v).slice(0, 11);
  if (d.length <= 2) return d.length ? '(' + d : '';
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}
export function mascaraTelInput(inp) {
  const fim = inp.selectionStart === inp.value.length;
  if (digitos(inp.value).length > 11) return; // números internacionais: não mexe
  const nv = mascaraTel(inp.value);
  if (nv !== inp.value) { inp.value = nv; if (fim) try { inp.setSelectionRange(nv.length, nv.length); } catch {} }
}
export function mascaraCnpj(v) {
  const d = digitos(v).slice(0, 14);
  return d.replace(/^(\d{2})(\d)/, '$1.$2').replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3').replace(/\.(\d{3})(\d)/, '.$1/$2').replace(/(\d{4})(\d)/, '$1-$2');
}
export function secao(titulo, icone, ...kids) {
  return el('section', { class: 'fsec' }, el('h3', null, icone ? el('span', { class: 'ico' }, ico(icone)) : null, titulo), ...kids);
}
export function lerRaw(root) {
  const o = {};
  for (const e of $$('[data-k]', root)) o[e.dataset.k] = e.type === 'checkbox' ? e.checked : e.value;
  return o;
}
export function setRaw(root, raw) {
  for (const [k, v] of Object.entries(raw || {})) {
    const e = root.querySelector(`[data-k="${CSS.escape(k)}"]`);
    if (!e) continue;
    if (e.type === 'checkbox') e.checked = !!v; else e.value = v;
    e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true }));
  }
}
export function limparErros(root) {
  for (const e of $$('[data-err]', root)) e.textContent = '';
  for (const e of $$('[aria-invalid]', root)) e.removeAttribute('aria-invalid');
  const g = $('.geral', root); if (g) { g.textContent = ''; g.classList.remove('demo'); }
}
export function setErros(root, erros, geral = '') {
  limparErros(root);
  const soltos = [];
  let primeiro = null;
  for (const [k, msg] of Object.entries(erros || {})) {
    const box = root.querySelector(`[data-err="${CSS.escape(k)}"]`);
    if (box) { box.textContent = msg; const i = root.querySelector(`[data-k="${CSS.escape(k)}"]`); i?.setAttribute('aria-invalid', 'true'); primeiro ||= i; }
    else soltos.push(msg);
  }
  const g = $('.geral', root);
  if (g) g.textContent = [geral, ...soltos].filter(Boolean).join(' ');
  (primeiro || g)?.scrollIntoView?.({ block: 'nearest' });
  primeiro?.focus?.();
}
export function errosDe(e) {
  const c = e?.extra?.campos;
  if (Array.isArray(c)) return Object.fromEntries(c.map(k => [k, 'Campo obrigatório.']));
  return c && typeof c === 'object' ? c : {};
}

// ───────── gráficos simples (SVG/HTML) ─────────
// barras horizontais: itens [{nome, valor, rotulo, sub, onClick}]
export function barrasH(itens, { cor = null, vazio = 'Sem dados no período.' } = {}) {
  const max = Math.max(0, ...itens.map(i => Number(i.valor) || 0));
  if (!itens.length || max <= 0) return el('div', { class: 'vazio' }, vazio);
  return el('div', { class: 'hbars' }, itens.map(i => el('div', { class: 'hb', title: `${i.nome}: ${i.titulo || i.rotulo}` },
    el('span', { class: 'n' }, i.nome),
    el('span', { class: 'trk' }, Number(i.valor) > 0 ? el('i', { style: { width: (100 * Number(i.valor) / max).toFixed(1) + '%', background: i.cor || cor || '' } }) : null),
    el('span', { class: 'q' }, i.rotulo, i.sub ? el('small', null, i.sub) : null))));
}
// colunas verticais (evolução mensal): pts [{rot, valor, rotulo, atual}]
export function colunas(pts, { altura = 200, largura = 560 } = {}) {
  const W = largura, H = altura, pb = 26, pt = 22, n = pts.length;
  const max = Math.max(1, ...pts.map(p => Number(p.valor) || 0));
  const bw = Math.min(56, (W / n) * .5), passo = W / n;
  const g = [];
  for (let k = 0; k <= 3; k++) { const y = pt + (H - pb - pt) * k / 3; g.push(sv('line', { class: 'grid', x1: 0, x2: W, y1: y, y2: y })); }
  pts.forEach((p, i) => {
    const v = Number(p.valor) || 0, h = Math.max(v > 0 ? 3 : 0, (H - pb - pt) * v / max);
    const x = passo * i + (passo - bw) / 2, y = H - pb - h;
    g.push(sv('g', null,
      sv('title', null, `${p.rotLongo || p.rot}: ${p.titulo || p.rotulo}`),
      sv('rect', { class: 'hit', x: passo * i, y: 0, width: passo, height: H, fill: 'transparent' }),
      sv('path', { class: 'bar ' + (p.atual ? 'cur' : 'prev'), d: barraArred(x, y, bw, h, Math.min(4, h)) }),
      sv('text', { class: 'vl', x: x + bw / 2, y: y - 7, 'text-anchor': 'middle' }, p.rotulo),
      sv('text', { x: x + bw / 2, y: H - 7, 'text-anchor': 'middle' }, p.rot)));
  });
  return sv('svg', { class: 'vchart', viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': pts.map(p => `${p.rotLongo || p.rot} ${p.titulo || p.rotulo}`).join('; ') }, g);
}
function barraArred(x, y, w, h, r) {
  if (h <= 0) return '';
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}
