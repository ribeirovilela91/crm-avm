// ui.js – CKS⁴ CRM v2 + Fase 2 (Supabase: login próprio, usuários, listas, CNPJ automático) (front-end). Lógica de tela: rotas, telas, fichas, formulários, eventos, exportação.
// DECISÕES: /home/claude/crm/app/NOTAS_V2.md (v2) e NOTAS_FRONT.md (v1, continuam valendo).
// Regras: só lê os dados (D.STORE ou, no modo demonstração, o store em memória de demo.js); escreve via D.*;
// texto do banco sempre por textContent (helper el()). Sem alert/confirm/prompt, sem script inline, sem fetch.
import * as D from './data.js';
import * as R from './relatorios.js';
import { gerarDemo } from './demo.js';
import {
  $, $$, el, ico, preencherIcones, btn, ibtn, tag, sel, linkExt, num, brl, pct, dt, curto, money, nEdit, pEdit, digitos, nParse,
  MESES, MES3, DSEM, DSEML, diaSemana, normBusca, iniciais, quandoRel, toast, abrirMenu, fecharMenu, menuEstaAberto,
  pilha, abrirModal, confirmar, aviso, novoForm, fid, opcoes, campo, mascaraCnpj, secao, lerRaw, setRaw, limparErros, setErros, errosDe,
  barrasH, colunas, avisarCamadas,
} from './ui-kit.js';

{
// ───────────────────────── estado da tela ─────────────────────────
const ROTAS = ['inicio', 'agenda', 'funil', 'empresas', 'parceiros', 'relatorios', 'tarefas', 'listas', 'produtos', 'usuarios', 'excluidos'];
const ALIAS = { hoje: 'inicio', visitas: 'agenda' }; // hashes da v1 continuam funcionando
const hoje0 = D.hojeISO();
const S = {
  rota: 'inicio', exec: null, pronto: false, conectado: false,
  st: { estado: 'conectando', lento: false, mensagem: '' },
  painel: null,                                  // {tipo, id, aba}
  emp: { q: '', pendente: false, erro: false, segmento: '', regime: '', uf: '' },
  fun: { parceiro: '', tese: '', todos: false },
  vis: { modo: 'semana', dia: hoje0, status: '', de: '', ate: '' },
  par: { q: '', ativo: 'ativos', cat: '' },
  rel: { tipo: 'mes', serie: 'honorario', ano: Number(hoje0.slice(0, 4)), mes: Number(hoje0.slice(5, 7)), parceiro: '' },
  pendTodas: false, pendTipo: '', demo: null, tema: 'light',
  hot: {}, restaurado: false,
};

// ───────────────────────── acesso aos dados (real ou demonstração) ─────────────────────────
const ST = () => S.demo ? S.demo.store : D.STORE;
const me = () => D.me();
// papéis: gestor (dono) · assistente (visão unificada; opera em todas as carteiras dentro da alçada) · executivo (só a carteira dele)
const papel = () => S.demo?.papel || me()?.papel || (me()?.isOwner ? 'gestor' : 'executivo');
const gestor = () => papel() === 'gestor' || papel() === 'assistente';   // "vê tudo": seletor, todas as carteiras, por executivo
const dono = () => papel() === 'gestor';                                   // ações exclusivas do gestor
const assistente = () => papel() === 'assistente';
function exec() { const m = me(); if (!m) return null; return gestor() ? (S.exec || null) : m.id; }
// travas: no demo valem pelo papel simulado; fora dele, pelas funções do data.js
const podeReabrir = () => S.demo ? dono() : D.podeReabrirGanho();
const podeExclParc = () => S.demo ? dono() : D.podeExcluirParceiro();
const podeExclOp = o => S.demo ? !(o.etapa === 'ganho' && !dono()) && !assistente() : D.podeExcluirOportunidade(o);
// alçadas da assistente: Ganho, % (comissão/honorário), exclusões e conflito de CNPJ ficam com o gestor
const podeGanho = () => !assistente();
const podePct = () => !assistente();
const podeExcl = () => !assistente();
const MSG_ALCADA = { ganho: 'Só o gestor marca Ganho (contrato fechado). Leve a oportunidade até Negociação e avise o gestor.',
  excluir: 'A assistente não exclui registros; peça ao gestor.', pct: 'Só o gestor altera % de comissão ou de honorário.' };
const MIN_MOTIVO = () => (typeof D.motivoMinimo === 'function' ? D.motivoMinimo() : 5);
const podeApelido = () => !S.demo && D.podeDefinirApelido();
const podeTransf = () => S.demo ? dono() : (typeof D.podeTransferir === 'function' ? D.podeTransferir() : !!me()?.isOwner);
const podeCarteiras = () => S.demo ? dono() : (typeof D.podeGerenciarCarteiras === 'function' ? D.podeGerenciarCarteiras() : !!me()?.isOwner);
const daCarteira = x => { const e = exec(); return !e || x._carteira === e; };
const empresa = id => ST().empresas.find(e => e._id === id) || null;
const oport = id => ST().oportunidades.find(o => o._id === id) || null;
const visita = id => ST().visitas.find(v => v._id === id) || null;
const parceiro = id => ST().parceiros.find(p => p._id === id) || null;
const nomeParc = id => (id && parceiro(id)?.nome) || '';
const nomeEmp = id => { const e = empresa(id); return e ? D.nomeEmpresa(e) : '(empresa removida)'; };
const etapa = id => D.ETAPA_POR_ID[id] || { nome: id || '—', ordem: 0, prob: 0, aberta: false };
const corEtapa = id => `var(--et-${id})`;
// contato/visita/tarefa de cada oportunidade (R.acompanhamento), montado uma vez por mudança nos dados
let _acomp = null;
function acomp() {
  const st = ST(), k = [st.visitas, st.delegacoes, D.hojeISO()];
  if (!_acomp || _acomp.k.some((x, i) => x !== k[i])) _acomp = { k, a: R.acompanhamento(st, k[2]) };
  return _acomp.a;
}
const plural = (n, um, varios) => `${n} ${Number(n) === 1 ? um : varios}`;
// nome curto da etapa para cabeçalhos estreitos (nome completo no title)
const CURTO = { prospeccao: 'Prospecção', primeiro_contato: 'Primeiro contato', aguardando_material: 'Aguard. material', aguardando_calculo: 'Aguard. cálculo', calculo_pronto: 'Cálculo pronto', apresentacao: 'Apresentação', negociacao: 'Negociação', ganho: 'Fechamento', perdido: 'Perdido' };
const nomeExec = uid => S.demo ? (S.demo.nomes[uid]?.nome || 'Executivo') : D.nomeExecutivo(uid);
const emailExec = uid => S.demo ? (S.demo.nomes[uid]?.email || '') : D.emailExecutivo(uid);
const rotuloExec = uid => { if (!S.demo) return D.rotuloExecutivo(uid); const n = nomeExec(uid), e = emailExec(uid); if (S.demo.nomes[uid]?.gerenciada) return `${n} (gerenciada)`; return e ? `${n} (${e})` : n; };
function carteirasVis() {
  if (!S.demo) return D.carteirasVisiveis();
  return ST().carteiras.map(c => ({ uid: c._id, nome: c.nome, email: c.email || '', rotulo: rotuloExec(c._id), gerenciada: !!c.gerenciada, tipo: c.tipo || '', ativo: c.ativo !== false }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}
const carteirasAtivas = () => carteirasVis().filter(c => c.ativo !== false);
function podeEscrever() {
  return !S.demo && S.pronto && !!me() && !['offline', 'somente_leitura', 'sem_acesso', 'carregando', 'conectando'].includes(S.st.estado);
}
const MSG_DEMO = 'Demonstração: nada é salvo. Saia da demonstração para cadastrar de verdade.';
const MSG_BLOQ = {
  offline: 'Sem conexão – alterações bloqueadas. Tente de novo quando a conexão voltar.',
  somente_leitura: 'Você está em modo somente leitura e não pode alterar dados.',
  sem_acesso: 'Sem acesso aos dados. Peça ao gestor para liberar o seu acesso.', sem_login: 'Entre com o seu e-mail e senha.',
  carregando: 'Aguarde os dados terminarem de carregar.', conectando: 'Aguarde a conexão com o serviço.',
};
const msgBloq = () => S.demo ? MSG_DEMO : (MSG_BLOQ[S.st.estado] || TRAD.desconhecido);
const TRAD = {
  validacao: 'Confira os campos destacados.', cnpj_duplicado: 'Já existe uma empresa com este CNPJ nesta carteira.',
  conflito_cnpj: 'Este CNPJ já está em outra carteira.', tem_vinculos: 'Há registros vinculados.',
  nao_encontrado: 'Registro não encontrado (pode ter sido excluído).', sem_permissao: 'Você não tem permissão para esta ação.',
  somente_leitura: MSG_BLOQ.somente_leitura, offline: MSG_BLOQ.offline,
  falta_cnpj: D.MSG_FALTA_CNPJ,
  limite: 'Limite de armazenamento atingido. Avise o gestor.', desconhecido: 'Não foi possível salvar. Tente de novo.',
};
function msgErro(e) {
  if (e && e.code) return e.message || TRAD[e.code] || TRAD.desconhecido;
  return 'Erro inesperado: ' + (e?.message || String(e));
}
function mostrarErro(root, e) {
  if (e?.code === 'validacao') setErros(root, errosDe(e), e.message || TRAD.validacao);
  else setErros(root, {}, msgErro(e));
}
// Executa a gravação com botão "Salvando…" e mensagens no próprio modal.
const FALHOU = Symbol('falhou');
async function gravar(botao, root, fn, permitir = null) {
  if (!(permitir ? (!S.demo && permitir()) : podeEscrever())) { setErros(root, {}, msgBloq()); if (S.demo) $('.geral', root)?.classList.add('demo'); return FALHOU; }
  const txt = botao.textContent; botao.disabled = true; botao.textContent = txt === 'Importar' ? 'Importando…' : 'Salvando…';
  try { return await fn(); }
  catch (e) { mostrarErro(root, e); return FALHOU; }
  finally { botao.disabled = false; botao.textContent = txt; }
}
// Modal de formulário genérico
function modalForm({ titulo, kind, id = null, ctx = null, corpo, onSalvar, rotulo = 'Salvar', extrasRodape = [], aoSalvar = null, tamanho = '', permitir = null }) {
  const geral = el('div', { class: 'geral', role: 'alert' });
  const form = el('form', { novalidate: true }, geral, corpo);
  const bSalvar = el('button', { type: 'submit', class: 'btn pri' + (permitir ? '' : ' w') }, rotulo);
  bSalvar.setAttribute('form', 'frm' + (pilha.length + 1));
  form.id = 'frm' + (pilha.length + 1);
  const m = abrirModal({ titulo, corpo: form, tamanho, form: { kind, id, ctx }, rodape: [el('div', { class: 'sem-net', role: 'status' }, ico('alerta'), 'Sem internet. Seus dados continuam aqui; salve quando voltar.'), ...extrasRodape, btn('Cancelar', () => m.pedirFechar()), bSalvar] });
  m.formEl = form;
  // Esc, X ou Cancelar com algo preenchido pela pessoa: pergunta antes de jogar fora
  let mexeu = false, inicial = null, perguntando = false;
  const retrato = () => JSON.stringify([lerRaw(form), m.extraSnap?.() ?? null]);
  const tocou = ev => { if (ev.isTrusted && !mexeu) mexeu = true; };
  setTimeout(() => { inicial ??= retrato(); }, 0);
  for (const t of ['input', 'change', 'click']) form.addEventListener(t, tocou, true);
  m.antesDeDescartar = () => {
    if (S.demo || m.antesDeFechar || !mexeu || inicial === null || retrato() === inicial) return true;
    if (!perguntando) { perguntando = true; confirmar('Descartar o que você preencheu?', 'O que você digitou nesta tela ainda não foi salvo.', { ok: 'Descartar', perigo: true, cancelar: 'Continuar preenchendo' }).then(sim => { perguntando = false; if (sim) m.fechar(); }); }
    return false;
  };
  if (S.demo) { geral.textContent = MSG_DEMO; geral.classList.add('demo'); }
  form.addEventListener('submit', async ev => {
    ev.preventDefault();
    limparErros(form);
    const ok = await gravar(bSalvar, form, () => onSalvar(form, m), permitir);
    if (ok !== FALHOU && ok !== false) { m.fechar(); toast('Salvo'); try { aoSalvar?.(ok, form); } catch (e) { console.error(e); } }
  });
  return m;
}

// ───────────────────────── matriz e filiais (mesma raiz de CNPJ) ─────────────────────────
// Um cartão por raiz; as outras empresas abrem DENTRO do cartão. As que só estão nas listas vêm do banco ao abrir (D.empresasDoGrupo).
S.grp = { abertos: new Set(), dados: new Map(), cont: {}, contChave: '' };
const limparGrupos = () => { S.grp = { abertos: new Set(), dados: new Map(), cont: {}, contChave: '' }; };
const porMatriz = (a, b) => (D.ehMatriz(b.cnpj) - D.ehMatriz(a.cnpj)) || String(a.cnpj).localeCompare(String(b.cnpj));
// Um cartão por raiz de CNPJ; raízes juntadas à mão (grupo econômico) viram um cartão só, com matriz e filiais dentro.
const gruposUI = () => ST().grupos || [];
function agruparEmpresas(lista) {   // -> [{id, raizes, grupo|null, membros:[empresas cadastradas], cabeca}]
  const porEmp = new Map((ST().grupoEmpresas || []).map(x => [x.empresaId, x.grupoId])), nomes = new Map(gruposUI().map(g => [g._id, g]));
  const deRaiz = new Map();
  for (const e of [...ST().empresas].sort(porMatriz)) { const g = porEmp.get(e._id), rz = D.raizCnpj(e.cnpj); if (g && nomes.has(g) && !deRaiz.has(rz)) deRaiz.set(rz, g); }
  const m = new Map();
  for (const e of lista) { const rz = D.raizCnpj(e.cnpj) || e._id, g = deRaiz.get(rz), id = g ? 'g:' + g : rz; if (!m.has(id)) m.set(id, { id, grupo: g ? nomes.get(g) : null, membros: [] }); m.get(id).membros.push(e); }
  return [...m.values()].map(x => { x.membros.sort(porMatriz); return { ...x, raizes: [...new Set(x.membros.map(e => D.raizCnpj(e.cnpj) || e._id))], cabeca: x.membros[0] }; });
}
// quantas empresas há em cada grupo (uma consulta por mudança na carteira; se falhar, conta só as cadastradas)
function garantirContagem() {
  const chave = (S.demo ? 'demo' + S.demo.papel : me()?.id) + '|' + ST().empresas.length;
  if (S.grp.contChave === chave) return;
  S.grp.contChave = chave;
  if (S.demo) { S.grp.cont = Object.fromEntries([...new Set(ST().empresas.map(e => D.raizCnpj(e.cnpj)).filter(Boolean))].map(x => [x, grupoDemo(x).total])); return; }
  D.contarFiliais().then(c => { if (S.grp.contChave === chave) { S.grp.cont = c; agendarRender(); } }).catch(() => {});
}
function grupoDemo(raiz) {
  const its = (S.demo.lista || []).filter(x => D.raizCnpj(x.cnpj) === raiz), ja = new Set(its.map(x => x.cnpj));
  const itens = [...its, ...ST().empresas.filter(e => D.raizCnpj(e.cnpj) === raiz && !ja.has(e.cnpj))].sort(porMatriz);
  return { raiz, total: itens.length, itens };
}
const outrasDoGrupo = g => g.raizes.reduce((s, x) => s + Math.max(Number(S.grp.cont[x]) || 0, new Set(g.membros.filter(e => (D.raizCnpj(e.cnpj) || e._id) === x).map(e => e.cnpj)).size), 0) - 1;
async function carregarGrupo(raiz) {
  if (S.demo) { S.grp.dados.set(raiz, grupoDemo(raiz)); return render(); }
  S.grp.dados.set(raiz, { carregando: true }); render();
  try { S.grp.dados.set(raiz, await D.empresasDoGrupo(raiz)); } catch (e) { S.grp.dados.set(raiz, { erro: msgErro(e) }); }
  render();
}
function alternarGrupo(g) {
  const A = S.grp.abertos;
  if (A.has(g.id)) { A.delete(g.id); return render(); }
  A.add(g.id);
  const faltam = g.raizes.filter(x => { const d = S.grp.dados.get(x); return !d || d.erro; });
  faltam.forEach(carregarGrupo);
  if (g.grupo && !gestor() && !S.demo) D.outrosDoGrupo(g.grupo._id).then(o => { S.grp.dados.set(g.id, o); render(); }).catch(() => {});
  if (!faltam.length) render();
}
const botaoGrupo = (g, n, rotulo, { aberto = S.grp.abertos.has(g.id), alternar = () => alternarGrupo(g) } = {}) => el('button', { type: 'button', class: 'mais-g', 'aria-expanded': String(aberto), 'data-grupo': g.id, onclick: ev => { ev.stopPropagation(); alternar(); } },
  ico('chevr'), rotulo || (n < 1 ? 'Ver grupo' : `+ ${g.grupo ? plural(n, 'empresa', 'empresas') : plural(n, 'filial', 'filiais')}`));
// linhas de dentro do grupo: cadastradas (as que a pessoa vê) + as que só estão nas listas
// achadas: as que a busca da tela encontrou (destacadas). O grupo aberto pela busca só mostra as cadastradas: não gasta consulta das listas.
function linhasGrupo(g, atual = null, { achadas = null, soCadastradas = false } = {}) {
  const raizes = g.raizes, locais = g.membros;
  const cnpjs = new Set(locais.map(e => e.cnpj)), fora = [];
  let faltam = 0, estado = null;
  for (const x of raizes) {
    const d = S.grp.dados.get(x);
    if (!d && soCadastradas) continue;
    if (!d || d.carregando) { estado = estado || el('div', { class: 'gl-nota', role: 'status' }, 'Procurando as outras empresas nas listas…'); continue; }
    if (d.erro) { estado = el('div', { class: 'gl-nota', role: 'alert' }, d.erro + ' ', btn('Tentar de novo', () => carregarGrupo(x), 'sm')); continue; }
    fora.push(...d.itens.filter(i => !cnpjs.has(i.cnpj)));
    faltam += Math.max(0, d.total - d.itens.length);
  }
  const linha = (x, e) => {
    const c = x.conflito || {}, mz = D.ehMatriz(x.cnpj), lugar = [x.municipio, x.uf].filter(Boolean).join('/');
    const corpo = [el('strong', null, e ? D.nomeEmpresa(e) : (x.nomeFantasia || x.razaoSocial || D.fmtCnpj(x.cnpj))), el('span', { class: 'sub num' }, [D.fmtCnpj(x.cnpj), lugar].filter(Boolean).join(' · '))];
    return el('div', { class: 'gl' + (e && e._id === atual ? ' atual' : '') + (e && achadas?.has(e._id) ? ' achada' : ''), 'data-cnpj': x.cnpj },
      e ? el('button', { type: 'button', class: 'gl-t', onclick: () => abrirPainel('empresa', e._id) }, corpo) : el('div', { class: 'gl-t' }, corpo),
      el('span', { class: 'chips' }, tag(mz ? 'Matriz' : 'Filial', mz ? 'pri' : ''),
        e ? tag(e._id === atual ? 'Esta ficha' : gestor() ? 'Com ' + nomeExec(e._carteira) : 'Cadastrada', 'ok') : c.conflito ? tag('Com ' + (c.executivo || 'outro executivo'), 'warn') : c.bloqueado ? tag('Grupo com ' + c.atende, 'warn') : tag('Só na lista de prospecção', 'info'),
        !e && !c.conflito && !c.bloqueado ? btn('Cadastrar', () => formEmpresa(null, { carteira: exec(), busca: x.cnpj }), 'sm w') : null));
  };
  const todas = [...locais.map(e => ({ x: e, e })), ...fora.map(x => ({ x, e: null }))].sort((a, b) => raizes.indexOf(D.raizCnpj(a.x.cnpj)) - raizes.indexOf(D.raizCnpj(b.x.cnpj)) || porMatriz(a.x, b.x));
  const col = g.grupo && !gestor() ? S.grp.dados.get(g.id) : null;
  return [...todas.map(({ x, e }) => linha(x, e)), estado,
    col?.n ? el('div', { class: 'gl-nota', 'data-aviso': 'colega' }, `Este grupo tem mais ${plural(col.n, 'empresa', 'empresas')} com ${col.executivos.join(' e ')}.`) : null,
    g.grupo ? el('div', { class: 'gl-nota' }, btn('Editar grupo', () => formGrupo(g.grupo._id), 'sm w', { icone: 'lapis' })) : null, faltam ? el('div', { class: 'gl-nota' }, `Mostrando ${n0(fora.length + locais.length)} de ${n0(fora.length + locais.length + faltam)}. Para achar as outras, digite o CNPJ em "Nova empresa".`) : null];
}

// Criar/editar grupo econômico: nome + empresas. Matriz e filiais entram e saem juntas; tirar nunca apaga a empresa.
function formGrupo(id = null, ctx = null) {
  novoForm();
  const g0 = id ? gruposUI().find(g => g._id === id) : null;
  if (id && !g0) return aviso('Grupo', TRAD.nao_encontrado);
  const vinc = ST().grupoEmpresas || [];
  const atuais = agruparEmpresas(ST().empresas).find(x => x.grupo?._id === id);
  const rz0 = new Set(id && atuais ? atuais.raizes : []), sel2 = new Set(rz0);
  if (ctx?.empresaId) { const e = empresa(ctx.empresaId); if (e?.cnpj) sel2.add(D.raizCnpj(e.cnpj)); }
  const emOutro = new Set(vinc.filter(v => v.grupoId !== id).map(v => D.raizCnpj(empresa(v.empresaId)?.cnpj)));
  const minhas = agruparPorRaiz(), nomeRz = x => D.nomeEmpresa(minhas.get(x)[0]);
  const livres = () => [...minhas].filter(([x]) => !sel2.has(x) && !emOutro.has(x)).map(([, es]) => es[0]).sort((a, b) => D.nomeEmpresa(a).localeCompare(D.nomeEmpresa(b), 'pt-BR'));
  const lista = el('div', { class: 'grupo-corpo no-form' }), avis = el('div', { 'aria-live': 'polite' });
  const fEmp = campoEmpresa('', { req: false, listaInicial: livres(), onChange: idE => { const e = empresa(idE); if (!e) return; sel2.add(D.raizCnpj(e.cnpj)); fEmp.setLista(livres()); desenhar(); } });
  fEmp.querySelector('label').textContent = 'Pôr uma empresa no grupo';
  fEmp.querySelector('.btn.plain')?.remove();
  // empresas de colegas no grupo (o executivo não vê quais): com elas, ele pode ficar com uma só ou nenhuma
  let colegas = gestor() ? 0 : Number(S.grp.dados.get('g:' + id)?.n) || 0;
  const MSG_UMA = 'Um grupo precisa de pelo menos duas empresas. Para acabar com ele, desfaça o grupo: nenhuma empresa é apagada.';
  const podeDesf = id && (dono() || (!assistente() && !colegas));
  async function desfazer() {
    if (S.demo) return aviso('Desfazer grupo', MSG_DEMO);
    if (!await confirmar('Desfazer grupo', `Desfazer "${g0.nome}"? As empresas continuam cadastradas, só deixam de aparecer juntas.`, { ok: 'Desfazer', perigo: true })) return;
    try { await D.desfazerGrupo(id); m.fechar(); toast('Grupo desfeito'); } catch (e) { aviso('Não foi possível desfazer', msgErro(e)); }
  }
  if (id && !gestor() && !S.demo) D.outrosDoGrupo(id).then(o => { S.grp.dados.set('g:' + id, o); if (o.n !== colegas) { colegas = o.n; desenhar(); } }).catch(() => {});
  function desenhar() {
    lista.replaceChildren(...(sel2.size ? [...sel2].filter(x => minhas.has(x)).map(x => { const es = minhas.get(x); return el('div', { class: 'gl', 'data-raiz': x },
      el('div', { class: 'gl-t' }, el('strong', null, nomeRz(x)), el('span', { class: 'sub num' }, [D.fmtCnpj(es[0].cnpj), es.length > 1 ? 'e ' + plural(es.length - 1, 'filial cadastrada', 'filiais cadastradas') : '', gestor() ? 'com ' + [...new Set(es.map(e => nomeExec(e._carteira)))].join(' e ') : ''].filter(Boolean).join(' · '))),
      btn('Tirar', () => { sel2.delete(x); fEmp.setLista(livres()); desenhar(); }, 'sm ghost', { 'aria-label': 'Tirar ' + nomeRz(x) })); }) : [el('div', { class: 'gl-nota' }, 'Escolha abaixo as empresas do mesmo dono.')]));
    const ex = [...new Set([...sel2].flatMap(x => (minhas.get(x) || []).map(e => e._carteira)))];
    avis.replaceChildren(...(gestor() && ex.length > 1 ? [el('div', { class: 'aviso-lista' }, `Atenção: este grupo tem empresas de ${ex.map(nomeExec).join(' e ')}. É só um aviso: cada um continua vendo só as suas.`)] : []),
      ...(id && rz0.size && sel2.size < 2 && !colegas ? [el('div', { class: 'aviso-lista', 'data-aviso': 'so-uma', role: 'status' }, MSG_UMA + (podeDesf ? '' : ' Peça ao gestor para desfazer.'), podeDesf ? el('div', { class: 'chips' }, btn('Desfazer grupo', desfazer, 'sm perigo')) : null)] : []));
  }
  desenhar();
  const corpo = el('div', null, el('p', { class: 'dica', style: { marginTop: 0 } }, 'Junte empresas de CNPJ diferentes do mesmo dono. Matriz e filiais entram e saem juntas. Tirar do grupo não apaga a empresa.'),
    el('div', { class: 'grid' }, campo({ k: 'nomeGrupo', l: 'Nome do grupo', req: true, max: 80, full: true, ph: 'Ex.: Grupo do João', dica: 'Este nome é visto pelos executivos que têm empresa neste grupo.' }, g0?.nome || '')), lista, avis, el('div', { class: 'grid', style: { marginTop: '12px' } }, fEmp));
  const m = modalForm({ titulo: g0 ? 'Editar grupo' : 'Juntar empresas em grupo', kind: 'grupo', id, ctx, corpo, tamanho: 'md', rotulo: 'Salvar grupo',
    extrasRodape: podeDesf ? [btn('Desfazer grupo', desfazer, 'ghost perigo')] : [],
    onSalvar: async form => {
      const nome = lerRaw(corpo).nomeGrupo.trim(), er = {};
      if (!nome) er.nomeGrupo = 'Dê um nome ao grupo.';
      if (id && !gestor()) try { colegas = (await D.outrosDoGrupo(id)).n; } catch { /* vale o que já se sabe */ }
      if (!id && sel2.size < 2) er.empresaId = 'Escolha pelo menos duas empresas de CNPJ diferentes.';
      if (id && sel2.size < 2 && !colegas && (sel2.size < rz0.size || !sel2.size)) er.empresaId = MSG_UMA;
      if (Object.keys(er).length) { setErros(form, er, Object.values(er)[0]); return false; }
      const de = x => minhas.get(x)[0]._id;
      const r = await D.salvarGrupo({ id, nome, entram: [...sel2].filter(x => !rz0.has(x)).map(de), saem: [...rz0].filter(x => !sel2.has(x) && minhas.has(x)).map(de) });
      if (!gestor() && r.executivos.length) setTimeout(() => aviso('Grupo salvo', `${r.executivos.join(' e ')} também atende empresa deste grupo.`), 60);
      return true;
    } });
  m.extraSnap = () => ({ raizes: [...sel2] });
  m.extraRestore = x => { if (Array.isArray(x?.raizes)) { sel2.clear(); x.raizes.forEach(z => sel2.add(z)); fEmp.setLista(livres()); desenhar(); } };
  return m;
}
function agruparPorRaiz() { const m = new Map(); for (const e of [...ST().empresas].sort(porMatriz)) { const x = D.raizCnpj(e.cnpj); if (!x) continue; if (!m.has(x)) m.set(x, []); m.get(x).push(e); } return m; }

// ───────────────────────── seletor de empresa com busca ─────────────────────────
function empresasVisiveis() {
  return ST().empresas.filter(daCarteira).sort((a, b) => D.nomeEmpresa(a).localeCompare(D.nomeEmpresa(b), 'pt-BR'));
}
function rotuloEmp(e) {
  let t = D.nomeEmpresa(e) + (e.municipio ? ' – ' + e.municipio + (e.uf ? '/' + e.uf : '') : '');
  if (gestor() && !exec()) t += ' · ' + nomeExec(e._carteira);
  return t;
}
function casaEmpresa(e, q, qd) {
  const txt = normBusca([e.nomeFantasia, e.razaoSocial, e.municipio, e.uf, ...(e.contatos || []).map(c => c.nome)].join(' '));
  return txt.includes(q) || (qd.length >= 3 && String(e.cnpj || '').includes(qd)) || (qd.length >= 4 && [e.telefone, ...(e.contatos || []).map(c => c.telefone)].some(t => String(t || '').includes(qd)));
}
// Campo Empresa: um único combobox com busca (nome, razão social, CNPJ, cidade).
// O <select data-k="empresaId"> continua sendo a fonte do valor (lerRaw, validação, testes), mas fica oculto visualmente.
function campoEmpresa(valor, { req = true, onChange, listaInicial = null } = {}) {
  const lista = listaInicial ? [...listaInicial] : empresasVisiveis();
  const s = { k: 'empresaId', l: 'Empresa', t: 'select', req, op: lista.map(e => [e._id, rotuloEmp(e)]), vazio: 'Selecione a empresa…', full: true };
  const row = campo(s, valor);
  const selE = row.querySelector('select');
  selE.classList.add('cb-nativo'); selE.tabIndex = -1; selE.setAttribute('aria-hidden', 'true');
  const idLista = fid('empresaLista');
  const inp = el('input', { type: 'text', class: 'cb-in', id: fid('buscaEmpresa'), role: 'combobox', 'aria-expanded': 'false', 'aria-controls': idLista, 'aria-autocomplete': 'list',
    autocomplete: 'off', placeholder: lista.length ? (innerWidth <= 760 ? 'Nome ou CNPJ' : 'Digite o nome, CNPJ ou cidade…') : 'Nenhuma empresa ainda', 'aria-label': 'Empresa' });
  row.querySelector('label').htmlFor = inp.id;
  const ul = el('div', { class: 'cb-lista', id: idLista, role: 'listbox', hidden: true });
  let ativo = -1, itens = [], digitado = '';   // digitado: vai junto para "+ nova empresa"
  const rotAtual = () => { const o = selE.options[selE.selectedIndex]; return o && o.value ? o.textContent : ''; };
  const sinc = () => { inp.value = rotAtual(); inp.classList.toggle('tem', !!selE.value); };
  function abrir() {
    const q = normBusca(inp.value === rotAtual() ? '' : inp.value), qd = digitos(inp.value === rotAtual() ? '' : inp.value);
    const fonte = [...selE.options].filter(o => o.value);
    itens = fonte.filter(o => { if (!q) return true; const e = empresa(o.value); return e ? casaEmpresa(e, q, qd) : normBusca(o.textContent).includes(q); }).slice(0, 60);
    ativo = itens.findIndex(o => o.value === selE.value);
    ul.replaceChildren(...(itens.length ? itens.map((o, i) => {
      const e = empresa(o.value);
      return el('div', { class: 'cb-op' + (o.value === selE.value ? ' sel' : ''), role: 'option', 'aria-selected': String(o.value === selE.value), dataset: { i: String(i) },
        onmousedown: ev => { ev.preventDefault(); escolher(o.value); } },
        el('strong', null, e ? D.nomeEmpresa(e) : o.textContent), el('small', null, e ? [D.fmtCnpj(e.cnpj) || 'Falta CNPJ', [e.municipio, e.uf].filter(Boolean).join('/'), (gestor() && !exec()) ? nomeExec(e._carteira) : ''].filter(Boolean).join(' · ') : ''));
    }) : [el('div', { class: 'cb-vazio' }, lista.length ? 'Nenhuma empresa cadastrada com isso. Toque em "+ nova empresa" para procurar nas listas.' : 'Nenhuma empresa ainda: use "+ nova empresa".')]));
    ul.hidden = false; inp.setAttribute('aria-expanded', 'true'); marcar();
  }
  function fechar() { ul.hidden = true; inp.setAttribute('aria-expanded', 'false'); }
  function marcar() { $$('.cb-op', ul).forEach((x, i) => x.classList.toggle('at', i === ativo)); $$('.cb-op', ul)[ativo]?.scrollIntoView({ block: 'nearest' }); }
  function escolher(v) { digitado = ''; selE.value = v; selE.dispatchEvent(new Event('change', { bubbles: true })); fechar(); }
  inp.addEventListener('focus', () => inp.select());
  inp.addEventListener('mousedown', () => { if (ul.hidden) setTimeout(abrir, 0); });
  inp.addEventListener('input', () => { ativo = 0; digitado = inp.value.trim(); abrir(); });
  inp.addEventListener('blur', () => { fechar(); sinc(); });
  inp.addEventListener('keydown', ev => {
    if (ev.key === 'ArrowDown') { ev.preventDefault(); if (ul.hidden) abrir(); else { ativo = Math.min(itens.length - 1, ativo + 1); marcar(); } }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); ativo = Math.max(0, ativo - 1); marcar(); }
    else if (ev.key === 'Enter') { if (!ul.hidden) { ev.preventDefault(); const o = itens[ativo]; if (o) escolher(o.value); } }
    else if (ev.key === 'Escape') { if (!ul.hidden) { ev.preventDefault(); ev.stopPropagation(); fechar(); sinc(); } }
  });
  selE.addEventListener('change', () => { sinc(); row.querySelector('[data-err=empresaId]').textContent = ''; inp.removeAttribute('aria-invalid'); onChange?.(selE.value); });
  const bNova = btn('+ nova empresa', () => formEmpresa(null, { carteira: exec(), busca: digitado }, {
    aoSalvar: (idNovo, f) => {
      const e = empresa(idNovo);
      if (e && !lista.some(x => x._id === idNovo)) lista.push(e);
      const rot = e ? rotuloEmp(e) : (lerRaw(f).nomeFantasia || lerRaw(f).razaoSocial || 'Nova empresa');
      selE.replaceChildren(...opcoes(lista.map(x => [x._id, rotuloEmp(x)]), '', 'Selecione a empresa…'));
      if (![...selE.options].some(o => o.value === idNovo)) selE.append(el('option', { value: idNovo }, rot));
      selE.value = idNovo; selE.dispatchEvent(new Event('change', { bubbles: true }));
    } }), 'sm plain w');
  const caixa = el('div', { class: 'cbox' }, el('span', { class: 'ico' }, ico('busca')), inp, ul);
  selE.before(el('div', { class: 'lado' }, caixa, bNova));
  // erro de validação no select oculto → destaca o campo visível
  new MutationObserver(() => { if (selE.getAttribute('aria-invalid') === 'true') inp.setAttribute('aria-invalid', 'true'); }).observe(selE, { attributes: true, attributeFilter: ['aria-invalid'] });
  sinc();
  row.setLista = arr => { lista.splice(0, lista.length, ...arr); selE.replaceChildren(...opcoes(lista.map(e => [e._id, rotuloEmp(e)]), '', 'Selecione a empresa…')); sinc(); };
  return row;
}
// ───────────────────────── busca de prospect (listas da Receita) ─────────────────────────
// Um campo só: CNPJ, razão social ou nome fantasia. Mostra até 20 empresas das listas + as que a pessoa já tem no CRM.
// onEscolher(item) preenche o cadastro; onAbrir(empresaId, item) quando a empresa já existe e é visível; onSemLista(cnpj) para CNPJ completo fora das listas.
function buscaProspect({ onEscolher, onAbrir, onSemLista, podeIniciar = () => true, inicial = '' }) {
  const idL = fid('prospectLista');
  const inp = el('input', { type: 'text', id: fid('buscaProspect'), class: 'cb-in', role: 'combobox', 'aria-expanded': 'false', 'aria-controls': idL, 'aria-autocomplete': 'list', autocomplete: 'off',
    autocapitalize: 'off', spellcheck: false, enterkeyhint: 'search', maxlength: 80, 'aria-label': 'Buscar empresa por CNPJ, razão social ou nome fantasia', placeholder: innerWidth <= 760 ? 'CNPJ ou nome da empresa' : 'CNPJ, razão social ou nome fantasia' });
  const st = el('div', { class: 'dica', 'aria-live': 'polite' }), ul = el('div', { class: 'bp-lista', id: idL, role: 'listbox', 'aria-label': 'Empresas encontradas', hidden: true });
  const DICA = 'Digite 3 letras do nome ou 4 números do CNPJ. Escolha a empresa e o cadastro vem preenchido.';
  st.textContent = DICA;
  let seq = 0, t = null, itens = [], ativo = -1, ultimo = '';
  const limpar = () => { itens = []; ativo = -1; ul.hidden = true; ul.replaceChildren(); inp.setAttribute('aria-expanded', 'false'); inp.removeAttribute('aria-activedescendant'); };
  const locais = q => {   // já cadastradas que a pessoa enxerga (inclusive as que não estão em lista)
    const n = normBusca(q), d = digitos(q), porCnpj = !/[a-z]/i.test(n);
    return ST().empresas.filter(e => porCnpj ? String(e.cnpj || '').startsWith(d) : n.split(/[^a-z0-9]+/).filter(Boolean).every(p => normBusca(e.razaoSocial + ' ' + e.nomeFantasia).includes(p))).slice(0, 5);
  };
  const marcar = () => { $$('.bp-op', ul).forEach((x, i) => { x.classList.toggle('at', i === ativo); x.setAttribute('aria-selected', String(i === ativo)); });
    const a = $$('.bp-op', ul)[ativo]; if (a) { inp.setAttribute('aria-activedescendant', a.id); a.scrollIntoView({ block: 'nearest' }); } };
  async function escolher(x) {
    if (!x) return;
    clearTimeout(t); const meu = ++seq;
    if (x.conflito?.empresaId && empresa(x.conflito.empresaId)) { onAbrir(x.conflito.empresaId, x); return; }
    if (x.conflito?.bloqueado) { st.textContent = ''; aviso('Cliente em atendimento', x.conflito.texto); return; }
    st.textContent = 'Carregando os dados da empresa…';
    try {
      const d = await D.obterProspect(x.cnpj, x.listaId);
      if (meu !== seq || !inp.isConnected) return;
      limpar(); inp.value = ''; ultimo = '';
      st.textContent = DICA;
      if (d) onEscolher(d); else onSemLista(x.cnpj);
    } catch (e) { if (meu === seq) st.textContent = msgErro(e); }
  }
  const op = (x, i) => {
    const c = x.conflito || {}, nome = c.uid ? nomeExec(c.uid) : (c.executivo || '');
    const minha = c.conflito && (c.uid ? c.uid === D.me()?.id : c.mesmaCarteira);
    return el('div', { class: 'bp-op', id: idL + '-' + i, role: 'option', 'aria-selected': 'false', onclick: () => escolher(x) },
      el('strong', null, x.razaoSocial || x.nomeFantasia || D.fmtCnpj(x.cnpj)),
      x.nomeFantasia && x.razaoSocial ? el('span', { class: 'fan' }, x.nomeFantasia) : null,
      el('small', { class: 'num' }, [D.fmtCnpj(x.cnpj), [x.municipio, x.uf].filter(Boolean).join('/'), x.regimeTributario ? D.rotuloRegime(x.regimeTributario) : '', D.ehMatriz(x.cnpj) ? 'Matriz' : 'Filial'].filter(Boolean).join(' · ')),
      !D.ehMatriz(x.cnpj) ? el('small', { class: 'mz' }, x.matriz ? 'Matriz: ' + [x.matriz.nomeFantasia || x.matriz.razaoSocial, [x.matriz.municipio, x.matriz.uf].filter(Boolean).join('/'), D.fmtCnpj(x.matriz.cnpj)].filter(Boolean).join(' · ') : 'Matriz fora da base') : null,
      c.conflito || c.bloqueado || x.descartada ? el('span', { class: 'chips' }, c.bloqueado ? tag('Em atendimento com ' + c.atende, 'bad') : c.conflito ? tag(minha ? 'Na sua carteira' : 'Com ' + (nome || 'outro executivo'), minha ? 'ok' : 'warn') : null, x.descartada ? tag('Descartada da lista', 'bad') : null) : null);
  };
  async function buscar(q, enter = false) {
    const meu = ++seq, d = digitos(q), soNum = !/[a-zà-ú]/i.test(q);
    ultimo = q;
    st.textContent = 'Procurando…';
    let r;
    try { r = await D.buscarProspect(q); }
    catch (e) {
      if (meu !== seq || !inp.isConnected) return;
      limpar(); st.textContent = e?.code === 'desconhecido' ? 'A busca nas listas não respondeu. Cadastre pelo CNPJ, logo abaixo.' : msgErro(e); ultimo = ''; return;
    }
    if (meu !== seq || !inp.isConnected) return;
    const vistos = new Set(r.itens.map(x => x.cnpj));
    itens = [...locais(q).filter(e => !vistos.has(e.cnpj)).map(e => ({ cnpj: e.cnpj, razaoSocial: e.razaoSocial, nomeFantasia: e.nomeFantasia, municipio: e.municipio, uf: e.uf, regimeTributario: e.regimeTributario,
      matriz: D.ehMatriz(e.cnpj) ? null : ST().empresas.find(z => D.ehMatriz(z.cnpj) && D.raizCnpj(z.cnpj) === D.raizCnpj(e.cnpj)) || null,
      conflito: { conflito: true, uid: e._carteira, empresaId: e._id } })), ...r.itens].sort((a, b) => D.ehMatriz(b.cnpj) - D.ehMatriz(a.cnpj));
    if (soNum && d.length === 14) {   // CNPJ completo: não precisa escolher
      if (itens.length === 1 && !itens[0].conflito?.conflito && !itens[0].descartada) return escolher(itens[0]);
      if (!itens.length) { limpar(); st.textContent = D.validarCnpj(d) ? 'CNPJ fora das listas: buscando na Receita.' : 'CNPJ inválido: confira os 14 dígitos.'; if (D.validarCnpj(d)) { inp.value = ''; ultimo = ''; onSemLista(d); } return; }
    }
    if (!itens.length) { limpar(); st.textContent = r.curto ? 'Digite mais um pouco (só "ltda", "me" etc. não basta).' : 'Nada encontrado nas listas. Cadastre pelo CNPJ, logo abaixo: os dados vêm da Receita.'; return; }
    ativo = -1; ul.replaceChildren(...itens.map(op)); ul.hidden = false; inp.setAttribute('aria-expanded', 'true');
    st.textContent = r.mais ? 'Muitas empresas com esse nome: digite mais para refinar.' : plural(itens.length, 'empresa encontrada', 'empresas encontradas') + '. Escolha uma para preencher o cadastro.';
    if (enter && itens.length === 1) escolher(itens[0]);
  }
  function agendar(ms = 350) {
    clearTimeout(t); const q = inp.value.trim();
    if (q === ultimo) return;
    if (!D.termoBuscavel(q)) { seq++; ultimo = ''; limpar(); st.textContent = DICA; return; }
    t = setTimeout(() => buscar(q), ms);
  }
  inp.addEventListener('input', () => agendar());
  inp.addEventListener('keydown', ev => {
    if (ev.key === 'ArrowDown' && itens.length) { ev.preventDefault(); ativo = Math.min(itens.length - 1, ativo + 1); marcar(); }
    else if (ev.key === 'ArrowUp' && itens.length) { ev.preventDefault(); ativo = Math.max(0, ativo - 1); marcar(); }
    else if (ev.key === 'Enter') { ev.preventDefault(); clearTimeout(t); const q = inp.value.trim(); if (itens[ativo]) escolher(itens[ativo]); else if (itens.length === 1 && q === ultimo) escolher(itens[0]); else if (D.termoBuscavel(q)) buscar(q, true); }
    else if (ev.key === 'Escape' && !ul.hidden) { ev.preventDefault(); ev.stopPropagation(); seq++; ultimo = ''; limpar(); st.textContent = DICA; }
  });
  if (inicial) setTimeout(() => { if (!inp.isConnected || !podeIniciar()) return; inp.value = inicial; agendar(0); }, 0);
  return el('div', { class: 'bp' }, el('div', { class: 'cbox' }, el('span', { class: 'ico' }, ico('busca')), inp), st, ul);
}
// ───────────────────────── formulário: EMPRESA ─────────────────────────
const catParc = p => (p && ['parceiro', 'subparceiro', 'indicador'].includes(p.categoria)) ? p.categoria : 'parceiro';
const CAT_NOME = { parceiro: 'Parceiro', subparceiro: 'Subparceiro', indicador: 'Indicador de negócio' };
const CAT_CLS = { parceiro: 'pri', subparceiro: 'info', indicador: 'warn' };
const tagCat = p => tag(CAT_NOME[catParc(p)], CAT_CLS[catParc(p)]);
const paiDe = subId => { const p = parceiro(subId); return p && catParc(p) === 'subparceiro' && p.parceiroPaiId ? p.parceiroPaiId : null; };
function parceirosAtivos(atualId, categoria = null) {
  return ST().parceiros.filter(p => (p.ativo !== false || p._id === atualId) && (!categoria || catParc(p) === categoria || p._id === atualId))
    .sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'))
    .map(p => [p._id, p.nome + (p.empresa ? ' – ' + p.empresa : '') + (p.ativo === false ? ' (inativo)' : '')]);
}
// select de parceiro com "+ novo parceiro" (modal empilhado; volta com o parceiro selecionado)
const NOVO_ROT = { parceiro: '+ novo parceiro', subparceiro: '+ novo subparceiro', indicador: '+ novo indicador' };
const VAZIO_ROT = { parceiro: 'Sem parceiro', subparceiro: 'Sem subparceiro', indicador: 'Sem indicador' };
const PCT_DE = { parceiroId: 'comissaoParceiroPct', subparceiroId: 'comissaoSubparceiroPct', indicadorId: 'comissaoIndicadorPct' };
function campoParceiro(k, l, valor, extra = {}, categoria = 'parceiro') {
  const cat = extra.categoria || categoria; delete extra.categoria;
  const filtro = k === 'parceiroOrigemId' ? null : cat;
  const row = campo({ k, l, t: 'select', op: parceirosAtivos(valor, filtro), vazio: VAZIO_ROT[cat], ...extra }, valor || '');
  const sP = row.querySelector('select');
  row.querySelector('[data-aviso]').before(btn(NOVO_ROT[cat], () => formParceiro(null, { categoria: cat }, {
    aoSalvar: (idNovo, f) => {
      sP.replaceChildren(...opcoes(parceirosAtivos(idNovo, filtro), idNovo, VAZIO_ROT[cat]));
      if (![...sP.options].some(o => o.value === idNovo)) sP.append(el('option', { value: idNovo }, lerRaw(f).nome || 'Novo parceiro'));
      sP.value = idNovo; sP.dispatchEvent(new Event('change', { bubbles: true }));
      if (!parceiro(idNovo)) { // ainda não chegou no STORE: comissão do formulário recém-salvo
        const pc = lerRaw(f).comissaoPct; const alvo = row.closest('form')?.querySelector(`[data-k=${PCT_DE[k] || 'comissaoParceiroPct'}]`);
        if (alvo && pc !== '') { alvo.value = pc; alvo.dispatchEvent(new Event('input', { bubbles: true })); }
      }
    } }), 'sm plain w'));
  return row;
}
// ───────── PRODUTOS da oportunidade (cada tese = um produto) e PARTICIPANTES (quantos quiser) ─────────
const AMB = () => D.AMBITOS || ['Federal', 'Estadual', 'Municipal'];
const rotReg = r => (typeof D.rotuloRegime === 'function' ? D.rotuloRegime(r) : r);
const REG_PROD = () => D.REGIMES_PRODUTO || ['Lucro Real', 'Lucro Presumido', 'Lucro Arbitrado', 'Simples Nacional', 'Imune/Isenta'];
// produtos: do banco (tabela teses); no modo demonstração, o espelho da semente (D.SEMENTE_PRODUTOS)
function produtosUI() { return S.demo ? (D.SEMENTE_PRODUTOS || []) : (D.STORE.teses || []); }
const produto = id => produtosUI().find(t => t._id === id) || null;
// produtos da oportunidade (demonstração / dados antigos sem itens: a tese como 1 produto)
function itensDe(o) {
  if (o && Array.isArray(o.itens) && o.itens.length) return o.itens;
  if (!o || !o.tese) return [];
  const t = produtosUI().find(x => x.nome === o.tese);
  return [{ teseId: t ? t._id : o.tese, creditoEstimado: o.creditoEstimado, honorarioPct: o.honorarioPct, honorarioManual: o.honorarioManual, honorarioEstimado: o.honorarioEstimado, valorMensal: o.valorMensal }];
}
const PAPEIS_P = [['parceiro', 'Parceiro'], ['subparceiro', 'Subparceiro'], ['indicador', 'Indicador de negócio']];
const ROT_PAPEL_P = { parceiro: 'Parceiro', subparceiro: 'Subparceiro', indicador: 'Indicador' };
function partsDe(o) {
  if (o && Array.isArray(o.participantes) && o.participantes.length) return o.participantes;
  return [['parceiroId', 'comissaoParceiroPct', 'parceiro'], ['subparceiroId', 'comissaoSubparceiroPct', 'subparceiro'], ['indicadorId', 'comissaoIndicadorPct', 'indicador']]
    .filter(([k]) => o && o[k]).map(([k, kp, papel]) => ({ parceiroId: o[k], papel, comissaoPct: o[kp] }));
}
const nomesProdutos = o => { const its = itensDe(o); return its.length ? its.map(it => produto(it.teseId)?.nome || it.teseId).join(' + ') : (o?.tese || ''); };
// mesma regra de regime no real e no demonstração (data.js produtosParaEmpresa)
function disponiveis(emp, incluir = []) { return D.produtosParaEmpresa(emp, { incluir, lista: produtosUI() }); }
const MSG_SEM_PROD = emp => D.msgSemProduto(emp);
// Editor de produtos: caixinhas agrupadas por âmbito; cada produto marcado abre crédito, % honorário, honorário e mensal.
// opções: emp (regime), semPct (assistente), travado (Ganho sem permissão), soValores (só os produtos atuais, sem marcar/desmarcar)
function editorProdutos(itens0, { emp = null, semPct = false, travado = false, soValores = false, onChange = null } = {}) {
  const atual = new Map((itens0 || []).map(it => [it.teseId, { ...it }]));
  const manual = new Map((itens0 || []).map(it => [it.teseId, !!it.honorarioManual]));
  const box = el('div', { class: 'produtos full', 'data-row': 'itens' });
  const err = el('div', { class: 'err', 'data-err': 'itens', id: 'eitens' });
  let empAtual = emp;
  function linhaValores(t) {
    const it = atual.get(t._id) || {};
    const k = c => `itens.${t._id}.${c}`;
    const inp = (c, l, tipo, v, ro = false) => campo({ k: k(c), l, t: tipo }, v);
    const g = el('div', { class: 'grid prod-vals' },
      inp('creditoEstimado', 'Crédito estimado (R$)', 'money', nEdit(it.creditoEstimado)),
      inp('honorarioPct', '% honorário', 'pct', pEdit(it.honorarioPct ?? (D.HONORARIO_PCT_PADRAO ?? 30))),
      inp('honorarioEstimado', 'Honorário (R$)', 'money', nEdit(it.honorarioEstimado)),
      inp('valorMensal', 'Mensal (R$/mês)', 'money', nEdit(it.valorMensal)));
    const ro = semPct || travado;
    for (const c of ['honorarioPct', 'honorarioEstimado']) { const i = g.querySelector(`[data-k="${k(c)}"]`); if (i && ro) { i.readOnly = true; i.title = MSG_ALCADA.pct; i.classList.add('ro-campo'); } }
    if (travado) for (const i of g.querySelectorAll('input')) i.readOnly = true;
    g.addEventListener('input', ev => {
      const c = String(ev.target.dataset?.k || '').split('.').pop();
      if (c === 'honorarioEstimado' && ev.isTrusted) manual.set(t._id, true);
      recalc(t._id, g); onChange?.();
    });
    recalc(t._id, g);
    return g;
  }
  function recalc(id, g) {
    const v = c => nParse(g.querySelector(`[data-k="itens.${id}.${c}"]`)?.value);
    const h = g.querySelector(`[data-k="itens.${id}.honorarioEstimado"]`);
    if (h && !manual.get(id) && document.activeElement !== h) h.value = nEdit(D.round2(v('creditoEstimado') * v('honorarioPct') / 100));
  }
  function montar() {
    const ids = new Set(atual.keys());
    const ds = disponiveis(empAtual, [...ids]).filter(t => !soValores || ids.has(t._id));
    const conhecido = typeof D.regimeConhecido === 'function' ? D.regimeConhecido(empAtual) : false;
    const nenhum = !ds.some(t => t.habilitado) && !ids.size;
    const avisos = [];
    if (empAtual && !conhecido && !soValores) avisos.push(el('div', { class: 'dica' }, 'Regime da empresa desconhecido: todos os produtos ficam liberados; confira se o produto se aplica.'));
    if (nenhum && empAtual) avisos.push(el('div', { class: 'aviso-neutro', role: 'status' }, ico('info'), el('span', null, MSG_SEM_PROD(empAtual))));
    const grupos = AMB().map(a => {
      const ts = ds.filter(t => (t.ambito || 'Federal') === a);
      if (!ts.length) return null;
      return el('div', { class: 'prod-grupo', 'data-ambito': a }, el('div', { class: 'subt' }, a),
        ts.map(t => {
          const marcado = ids.has(t._id);
          const pode = !travado && !soValores && (marcado || t.habilitado);
          const chk = el('input', { type: 'checkbox', 'data-prod': t._id, checked: marcado, disabled: !pode,
            onchange: ev => { if (ev.target.checked) atual.set(t._id, { teseId: t._id }); else atual.delete(t._id); montar(); onChange?.(); } });
          return el('div', { class: 'prod' + (marcado ? ' on' : '') + (t.habilitado || marcado ? '' : ' off') },
            el('label', { class: 'chk' }, chk, el('span', null, t.nome), !t.habilitado && !marcado ? el('small', { class: 'motivo' }, ' – ' + t.motivo) : null),
            marcado ? linhaValores(t) : null);
        }));
    });
    box.replaceChildren(...avisos, ...grupos.filter(Boolean), err);
    if (!ds.length && !avisos.length) box.prepend(el('div', { class: 'dica' }, 'Nenhum produto cadastrado. O gestor cadastra na tela Produtos.'));
  }
  function ler() {
    const out = [];
    for (const id of atual.keys()) {
      const v = c => box.querySelector(`[data-k="itens.${id}.${c}"]`)?.value;
      const b = atual.get(id);
      out.push({ teseId: id, creditoEstimado: nParse(v('creditoEstimado')), honorarioPct: nParse(v('honorarioPct')),
        honorarioManual: !!manual.get(id), honorarioEstimado: nParse(v('honorarioEstimado')), valorMensal: nParse(v('valorMensal')), observacao: b.observacao || '' });
    }
    return out;
  }
  montar();
  return { el: box, ler, setEmpresa: e => { empAtual = e; montar(); }, semProduto: () => !disponiveis(empAtual, [...atual.keys()]).some(t => t.habilitado) && !atual.size };
}
// Editor de participantes: papel + parceiro + % (do cadastro; assistente não altera)
function editorParticipantes(lista0, { semPct = false, travado = false, onChange = null } = {}) {
  const box = el('div', { class: 'parts full', 'data-row': 'participantes' });
  const linhas = el('div');
  const pctCad = pid => parceiro(pid)?.comissaoPct ?? (D.COMISSAO_PCT_PADRAO ?? 10);
  function linha(p) {
    const row = el('div', { class: 'grid part', 'data-papel': p.papel || 'parceiro' });
    const fPapel = campo({ k: 'papel', l: 'Papel', t: 'select', vazio: null, op: PAPEIS_P }, p.papel || 'parceiro');
    const fPct = campo({ k: 'comissaoPct', l: '% comissão', t: 'pct', dica: semPct ? 'Vem do cadastro (só o gestor muda).' : 'Vem do cadastro; pode ajustar.' }, pEdit(p.parceiroId ? (p.comissaoPct ?? pctCad(p.parceiroId)) : 0));
    const iPct = $('input', fPct);
    if (semPct || travado) { iPct.readOnly = true; iPct.classList.add('ro-campo'); iPct.title = MSG_ALCADA.pct; }
    let fParc = null;
    const montarParc = (papel, valor) => {
      const novo = campoParceiro('parceiroId', ROT_PAPEL_P[papel] || 'Parceiro', valor, {}, papel);
      if (fParc) fParc.replaceWith(novo); fParc = novo;
      $('select', fParc).addEventListener('change', ev => { iPct.value = ev.target.value ? pEdit(pctCad(ev.target.value)) : '0'; onChange?.(); });
      if (travado) $('select', fParc).disabled = true;
    };
    $('select', fPapel).addEventListener('change', ev => { row.dataset.papel = ev.target.value; montarParc(ev.target.value, ''); renum(); iPct.value = '0'; onChange?.(); });
    if (travado) $('select', fPapel).disabled = true;
    montarParc(p.papel || 'parceiro', p.parceiroId || '');
    row.append(fPapel, fParc, fPct, travado ? null : btn('Remover', () => { row.remove(); renum(); onChange?.(); }, 'sm ghost', { 'aria-label': 'Remover participante' }));
    // mantém o select de parceiro na 2ª posição
    row.insertBefore(fParc, fPct);
    iPct.addEventListener('input', () => onChange?.());
    return row;
  }
  function renum() {
    $$('.part', linhas).forEach((row, i) => {
      for (const inp of $$('[data-k]', row)) { const base = String(inp.dataset.k).split('.').pop(); inp.dataset.k = `participantes.${i}.${base}`; inp.id = fid(inp.dataset.k); }
      for (const er of $$('[data-err]', row)) { const base = String(er.dataset.err).split('.').pop(); er.dataset.err = `participantes.${i}.${base}`; }
      for (const f of $$('.fld', row)) { const i2 = $('[data-k]', f), lb = $('label', f); if (i2 && lb) lb.htmlFor = i2.id; }
    });
  }
  for (const p of lista0 || []) linhas.append(linha(p));
  renum();
  const bAdd = travado ? null : btn('+ adicionar participante', () => { linhas.append(linha({ papel: 'parceiro' })); renum(); onChange?.(); }, 'sm plain');
  box.append(linhas, bAdd, el('div', { class: 'dica' }, 'Cada participante recebe a própria % sobre o honorário (e sobre o mensal); as comissões somam.'));
  function ler() {
    return $$('.part', linhas).map(row => ({ papel: $('[data-k$=".papel"]', row)?.value || 'parceiro', parceiroId: $('[data-k$=".parceiroId"]', row)?.value || '',
      comissaoPct: nParse($('[data-k$=".comissaoPct"]', row)?.value) })).filter(p => p.parceiroId);
  }
  return { el: box, ler };
}
function linhasComissao(d, est) {
  const ps = d.participantes || [];
  const hon = Number(est.honorarioEstimado) || 0, men = Number(d.valorMensal ?? est.valorMensal) || 0;
  const out = ps.map(p => [`${ROT_PAPEL_P[p.papel] || 'Parceiro'} · ${nomeParc(p.parceiroId) || 'novo'}`, brl(D.round2(hon * (Number(p.comissaoPct) || 0) / 100))]);
  if (!out.length) out.push(['Comissões', 'Sem participantes']);
  out.push(['Comissão total', brl(est.comissaoTotalEstimada)]);
  if (men > 0) out.push(['Comissão total mensal', brl(est.comissaoTotalMensal)]);
  return out;
}
function formEmpresa(id = null, ctx = null, { aoSalvar = null } = {}) {
  novoForm();
  const e = id ? empresa(id) : null;
  if (id && !e) return aviso('Empresa', TRAD.nao_encontrado);
  const v = e || {};
  const gIdent = el('div', { class: 'grid' });
  if (!e && gestor()) {
    const cs = carteirasAtivas();
    gIdent.append(campo({ k: '_carteira', l: 'Executivo (carteira)', t: 'select', req: true, op: cs.map(c => [c.uid, c.rotulo || c.nome]), vazio: 'Selecione o executivo…', full: true,
      dica: 'Obrigatório: em qual carteira a empresa vai ficar.' }, ctx?.carteira || exec() || ''));
  }
  const bCons = btn('Buscar dados do CNPJ', () => preencherCnpj(true), 'sm', { icone: 'busca' });
  const stC = el('div', { class: 'dica', 'aria-live': 'polite' });
  const lead = !!e && !e.cnpj;   // lead rápido: ainda sem CNPJ
  const fCnpj = campo({ k: 'cnpj', l: 'CNPJ', t: 'cnpj', req: !lead || !!ctx?.pedeCnpj, full: true, depois: S.demo ? null : el('div', { class: 'chips' }, bCons),
    dica: (lead && !ctx?.pedeCnpj ? 'Pode salvar sem ele por enquanto; é exigido a partir da Apresentação. ' : '') + 'Ao digitar o CNPJ, razão social, cidade, telefone e regime vêm da Receita (BrasilAPI/Minha Receita). Sócios, CNAE e Simples/MEI são gravados ao salvar.' }, v.cnpj ? D.fmtCnpj(v.cnpj) : '');
  const avG = el('div', { 'aria-live': 'polite', class: 'aviso-grupo' });
  fCnpj.append(stC, avG);
  gIdent.append(fCnpj,
    campo({ k: 'nomeFantasia', l: 'Nome fantasia', max: 150 }, v.nomeFantasia),
    campo({ k: 'razaoSocial', l: 'Razão social', max: 150, dica: 'Informe a razão social ou o nome fantasia.' }, v.razaoSocial));
  const gClass = el('div', { class: 'grid' },
    campo({ k: 'segmento', l: 'Segmento', t: 'select', op: D.SEGMENTOS }, v.segmento),
    campo({ k: 'regimeTributario', l: 'Regime tributário', t: 'select', op: D.REGIMES }, v.regimeTributario),
    campo({ k: 'municipio', l: 'Município', max: 80 }, v.municipio),
    campo({ k: 'uf', l: 'UF', t: 'select', op: D.UFS }, v.uf),
    campo({ k: 'telefone', l: 'Telefone', t: 'tel' }, v.telefone ? D.fmtTelefone(v.telefone) : ''),
    campo({ k: 'email', l: 'E-mail', t: 'email' }, v.email),
    campo({ k: 'endereco', l: 'Endereço', max: 250, full: true, ph: 'Rua, número, bairro', dica: 'Usado no botão Mapa. Sem ele, o mapa procura pelo nome e a cidade.' }, v.endereco));
  const gOrig = el('div', { class: 'grid' },
    campoParceiro('parceiroOrigemId', 'Parceiro que indicou', v.parceiroOrigemId),
    campo({ k: 'dataIndicacao', l: 'Data da indicação', t: 'date' }, v.dataIndicacao));
  // contatos
  const contBox = el('div');
  const maxC = D.MAX_CONTATOS || 5;
  const bAdd = btn('+ contato', () => addContato({}), 'sm');
  const msgMax = el('span', { class: 'dica', style: { fontSize: '12.5px', color: 'var(--mut)' } });
  function renum() {
    $$('.contato', contBox).forEach((row, i) => {
      for (const inp of $$('[data-c]', row)) { const k = `contatos.${i}.${inp.dataset.c}`; inp.dataset.k = k; inp.id = fid(k); inp.setAttribute('aria-describedby', 'e' + fid(k)); }
      for (const er of $$('[data-ce]', row)) { const k = `contatos.${i}.${er.dataset.ce}`; er.dataset.err = k; er.id = 'e' + fid(k); }
      for (const lb of $$('label[data-cl]', row)) lb.htmlFor = fid(`contatos.${i}.${lb.dataset.cl}`);
    });
    const n = $$('.contato', contBox).length;
    bAdd.disabled = n >= maxC; msgMax.textContent = n >= maxC ? `Máximo de ${maxC} contatos.` : `${n} de ${maxC}`;
  }
  function addContato(c) {
    if ($$('.contato', contBox).length >= maxC) { renum(); return; }
    const mk = (c2, l, t, val, extra = {}) => el('div', { class: 'fld' },
      el('label', { 'data-cl': c2 }, l), el('input', { type: t, 'data-c': c2, value: val || '', autocomplete: 'off', ...extra }),
      el('div', { class: 'err', 'data-ce': c2 }));
    const row = el('div', { class: 'contato' },
      mk('nome', 'Nome *', 'text', c.nome, { maxlength: 80 }), mk('cargo', 'Cargo / papel', 'text', c.cargo, { maxlength: 60, placeholder: 'Decisor, contador…' }),
      mk('telefone', 'Telefone / WhatsApp', 'tel', c.telefone ? D.fmtTelefone(c.telefone) : '', { inputmode: 'tel' }), mk('email', 'E-mail', 'email', c.email, { maxlength: 120 }),
      btn('Remover', () => { row.remove(); renum(); }, 'sm ghost'));
    contBox.append(row); renum();
  }
  (v.contatos || []).forEach(addContato);
  renum();
  // dados da lista escolhida na busca (CNAE, porte, ano do regime e origem vão junto ao salvar, se o CNPJ não mudar)
  let origem = null;
  const notaLista = el('div', { 'aria-live': 'polite' });
  function mostrarOrigem() {
    const o = origem && D.normalizarCnpj($('[data-k=cnpj]', gIdent).value) === origem.cnpj ? origem : null;
    notaLista.replaceChildren(...(o ? [el('div', { class: 'aviso-neutro' }, ico('doc'), el('div', null, el('strong', null, 'Preenchido pela lista ' + o.listaNome + '. '),
      [o.cnaeDescricao || (o.cnae ? 'CNAE ' + o.cnae : ''), o.porte ? 'Porte: ' + o.porte : '', o.regimeTributario ? D.rotuloRegime(o.regimeTributario) + (o.anoRegime ? ' (ano ' + o.anoRegime + ')' : '') : ''].filter(Boolean).join(' · ') + '. Confira e salve.')),
    o.descartada ? el('div', { class: 'aviso-lista', role: 'status' }, 'Esta empresa foi descartada da lista antes. Dá para cadastrar assim mesmo.') : null].filter(Boolean) : []));
  }
  function usarProspect(d) {
    origem = { cnpj: d.cnpj, listaId: d.listaId, listaNome: d.listaNome || '', cnae: d.cnae || '', cnaeDescricao: d.cnaeDescricao || '', porte: d.porte || '', matrizFilial: d.matrizFilial || '',
      regimeTributario: D.REGIMES.includes(d.regimeTributario) ? d.regimeTributario : '', anoRegime: d.anoRegime || null, descartada: !!d.descartada };
    const x = { cnpj: d.cnpj, razaoSocial: String(d.razaoSocial || '').slice(0, 150), nomeFantasia: String(d.nomeFantasia || '').slice(0, 150), regimeTributario: origem.regimeTributario,
      municipio: String(d.municipio || '').slice(0, 80), uf: D.UFS.includes(d.uf) ? d.uf : '', telefone: d.telefone || '', email: d.email || '' };
    const er = D.validarEmpresa(x).erros || {};
    if (lead) { const at = lerRaw(iC.closest('form')); for (const k of ['telefone', 'email', 'municipio', 'uf', 'nomeFantasia']) if (String(at[k] || '').trim()) x[k] = at[k]; }   // o que a pessoa digitou no lead fica
    if (er.telefone) x.telefone = ''; if (er.email) x.email = '';   // contato torto na Receita não trava o cadastro
    seqCons++; stC.textContent = '';
    setRaw(iC.closest('form'), { ...x, cnpj: D.fmtCnpj(x.cnpj), telefone: x.telefone ? D.fmtTelefone(x.telefone) : '' });
    limparErros(iC.closest('form')); mostrarOrigem(); checarCnpj();
    const alvo = $('[data-k=_carteira]', gIdent); if (alvo && !alvo.value) alvo.focus(); else notaLista.scrollIntoView({ block: 'nearest' });
  }
  async function empresaJaExiste(idE, x) {
    const ex = empresa(idE), emOutroForm = !!aoSalvar && !e, minha = ex._carteira === D.me()?.id;
    const ok = await confirmar('Empresa já cadastrada', `${D.nomeEmpresa(ex)} já está ${minha ? 'na sua carteira' : 'na carteira de ' + nomeExec(ex._carteira)}.`, { ok: emOutroForm ? 'Usar esta empresa' : 'Abrir a ficha', cancelar: 'Voltar' });
    if (!ok) return;
    const f = m.formEl; m.fechar();
    if (emOutroForm) aoSalvar(idE, f); else abrirPainel('empresa', idE);
  }
  const busca = (!e || lead) && !S.demo ? buscaProspect({ onEscolher: usarProspect, onAbrir: empresaJaExiste, inicial: ctx?.busca || '', podeIniciar: () => !iC.value,
    onSemLista: c => { origem = null; setRaw(iC.closest('form'), { cnpj: D.fmtCnpj(c) }); mostrarOrigem(); checarCnpj(); preencherCnpj(false); iC.focus(); } }) : null;
  const corpo = el('div', null,
    ctx?.pedeCnpj ? el('div', { class: 'aviso-lista', role: 'status', style: { margin: '0 0 12px' } }, D.MSG_FALTA_CNPJ) : null,
    !e && !aoSalvar ? el('p', { class: 'dica', style: { marginTop: 0 } }, 'Ainda não sabe o CNPJ? ', lk('Use o Lead rápido', () => { m.fechar(); formLead(); })) : null,
    busca ? secao('Buscar nas listas', 'busca', busca, notaLista) : null,
    secao('Identificação', 'predio', gIdent),
    secao('Classificação e contato', 'pin', gClass),
    secao('Origem', 'aperto', gOrig),
    secao('Pessoas de contato', 'users', contBox, el('div', { class: 'chips' }, bAdd, msgMax)),
    secao('Observações', 'doc', el('div', { class: 'grid' }, campo({ k: 'observacoes', l: 'Observações', t: 'textarea', max: 2000, full: true }, v.observacoes))));
  const m = modalForm({ titulo: ctx?.pedeCnpj ? 'Informar CNPJ' : e ? 'Editar empresa' : 'Nova empresa', kind: 'empresa', id, ctx, corpo, onSalvar: salvar, tamanho: 'md',
    aoSalvar: aoSalvar || (!e ? idN => { if (typeof idN === 'string') abrirPainel('empresa', idN); } : null) });
  m.extraSnap = () => ({ nContatos: $$('.contato', contBox).length, origem });
  m.extraRestore = x => { if (x?.origem) { origem = x.origem; mostrarOrigem(); } while ($$('.contato', contBox).length < Math.min(maxC, x?.nContatos || 0)) addContato({}); };
  // máscara + checagem de CNPJ
  const iC = $('[data-k=cnpj]', gIdent), avC = $('[data-aviso=cnpj]', gIdent), erC = $('[data-err=cnpj]', gIdent);
  iC.addEventListener('input', () => { const p = iC.selectionStart, n0 = iC.value.length; iC.value = mascaraCnpj(iC.value); try { iC.setSelectionRange(p + iC.value.length - n0, p + iC.value.length - n0); } catch {} });
  iC.addEventListener('input', () => { if (origem) mostrarOrigem(); });
  let seqCnpj = 0;
  // grupo da empresa (mesma raiz de CNPJ): avisa; quem impede é a conta rodando com outro executivo (checarCnpj e o banco)
  async function pelaMatriz(mz) {
    try { const d = await D.obterProspect(mz.cnpj, mz.listaId); if (!iC.isConnected) return; if (d) { usarProspect(d); return; } } catch { /* segue só com o CNPJ */ }
    setRaw(iC.closest('form'), { cnpj: D.fmtCnpj(mz.cnpj), razaoSocial: '', nomeFantasia: '' }); checarCnpj(); preencherCnpj(false);
  }
  let bloqueio = null;   // {cnpj, texto, el}: cliente em atendimento com outro executivo
  let grupoVisto = null;   // {chave, g}: sair e voltar ao campo não gasta outra consulta da cota
  async function checarGrupo(c, meu) {
    const cart = e ? e._carteira : (gestor() ? ($('[data-k=_carteira]', gIdent)?.value || null) : null), chave = c + '|' + cart;
    if (grupoVisto?.chave !== chave) grupoVisto = { chave, p: D.checarGrupoCnpj(c, id, { carteira: cart }) };
    let g;
    try { g = await grupoVisto.p; } catch { grupoVisto = null; return; }
    if (meu !== seqCnpj || D.normalizarCnpj(iC.value) !== c) return;
    const mz = g.matriz, minhaMz = mz && ST().empresas.find(x => x.cnpj === mz.cnpj);
    avG.replaceChildren(...[
      bloqueio?.cnpj === c ? bloqueio.el : null,
      g.executivos.length && bloqueio?.cnpj !== c ? el('div', { class: 'aviso-lista', role: 'status', 'data-aviso': 'grupo' }, `Outra empresa deste grupo já está com ${g.executivos.join(' e ')}, mas sem negócio em andamento. Dá para cadastrar.`) : null,
      g.filial && !g.semCota ? el('div', { class: 'aviso-neutro', 'data-aviso': 'matriz' }, ico('predio'), el('div', null, el('strong', null, 'Este CNPJ é de uma filial. '),
        mz ? ['Matriz: ', [mz.nomeFantasia || mz.razaoSocial, [mz.municipio, mz.uf].filter(Boolean).join('/'), D.fmtCnpj(mz.cnpj)].filter(Boolean).join(' · '), minhaMz ? '. Ela já está cadastrada.' : '.'] : 'Matriz fora da base: cadastre a filial normalmente.',
        mz && !minhaMz ? el('div', { class: 'chips', style: { marginTop: '8px' } }, btn('Cadastrar pela matriz', () => pelaMatriz(mz), 'sm'), el('span', { class: 'dica' }, 'ou siga com a filial')) : null)) : null].filter(Boolean));
  }
  async function checarCnpj() {
    const meu = ++seqCnpj;
    avG.replaceChildren();
    avC.textContent = ''; erC.textContent = ''; iC.removeAttribute('aria-invalid');
    const c = D.normalizarCnpj(iC.value);
    if (!c) return;
    if (!D.validarCnpj(c)) { erC.textContent = 'CNPJ inválido: confira os 14 dígitos.'; iC.setAttribute('aria-invalid', 'true'); return; }
    if (S.demo) return;
    bloqueio = null;
    const comGrupo = () => { if (!e || c !== e.cnpj) checarGrupo(c, meu); };
    try {
      // carteira de destino: a da empresa (edição) ou a escolhida pelo gestor (cadastro) — 3º parâmetro do data.js
      const r = await D.checarConflitoCnpj(c, id, { carteira: e ? e._carteira : (gestor() ? ($('[data-k=_carteira]', gIdent)?.value || null) : null) });
      if (meu !== seqCnpj || D.normalizarCnpj(iC.value) !== c) return;
      if (r?.bloqueado && (!e || c !== e.cnpj)) bloqueio = { cnpj: c, texto: r.texto };
      if (bloqueio) avG.replaceChildren(bloqueio.el = el('div', { class: 'aviso-lista', role: 'alert', 'data-aviso': 'atendimento' }, el('strong', null, 'Cliente em atendimento. '), gestor() ? `Já está sendo trabalhado por ${r.atende}. Como gestor, você decide: se cadastrar, os dois trabalharão o mesmo cliente.` : r.texto));
      comGrupo();
      if (bloqueio) return;
      if (r?.conflito && r.mesmaCarteira) avC.textContent = 'Já existe uma empresa com este CNPJ nesta carteira.';
      else if (r?.conflito) avC.textContent = 'Atenção: este CNPJ já está cadastrado em outra carteira' + ((r.executivo || (r.uid ? nomeExec(r.uid) : '')) ? ' (' + (r.executivo || nomeExec(r.uid)) + ')' : '') + '.' + (assistente() ? ' Só o gestor decide conflito de CNPJ: avise o gestor.' : ' O gestor será avisado se você salvar.');
    } catch { comGrupo(); /* checagem é só aviso: o banco confere de novo ao salvar */ }
  }
  iC.addEventListener('blur', () => { checarCnpj(); preencherCnpj(false); });
  let seqCons = 0;
  async function preencherCnpj(manual) {
    if (S.demo) return;
    const c = D.normalizarCnpj(iC.value);
    if (!D.validarCnpj(c)) { if (manual) { erC.textContent = 'CNPJ inválido: confira os 14 dígitos.'; iC.setAttribute('aria-invalid', 'true'); } return; }
    const form = iC.closest('form'); if (!form) return;
    const raw = lerRaw(form);
    if (!manual && !lead && (e || String(raw.razaoSocial || '').trim() || String(raw.nomeFantasia || '').trim())) return; // automático só em empresa nova ainda vazia
    const meu = ++seqCons; stC.textContent = 'Consultando a Receita…'; bCons.disabled = true;
    try {
      const r = await D.consultarCnpj(c);
      if (meu !== seqCons || D.normalizarCnpj(iC.value) !== c) return;
      if (r.cnpjStatus !== 'consultado') { stC.textContent = r.cnpjStatus === 'nao_encontrado' ? 'CNPJ não encontrado na base pública da Receita.' : 'Consulta indisponível agora; os dados serão buscados de novo depois de salvar.'; return; }
      const vazio = k => (manual && !['telefone', 'endereco'].includes(k) && !(lead && k === 'nomeFantasia')) || !String(raw[k] || '').trim();   // telefone e endereço digitados não são trocados pelos da Receita
      const set = {};
      if (r.razaoSocial && vazio('razaoSocial')) set.razaoSocial = r.razaoSocial.slice(0, 150);
      if (r.nomeFantasia && vazio('nomeFantasia')) set.nomeFantasia = r.nomeFantasia.slice(0, 150);
      if (r.municipio && vazio('municipio')) set.municipio = r.municipio.slice(0, 80);
      if (r.uf && D.UFS.includes(r.uf) && vazio('uf')) set.uf = r.uf;
      if (r.telefone && vazio('telefone')) set.telefone = D.fmtTelefone(r.telefone);
      if (r.email && vazio('email')) set.email = r.email;
      if (r.endereco && vazio('endereco')) set.endereco = r.endereco;
      if (r.regimeTributario && D.REGIMES.includes(r.regimeTributario) && vazio('regimeTributario')) set.regimeTributario = r.regimeTributario;
      setRaw(form, set);
      stC.textContent = ['Dados da Receita preenchidos', r.situacao, r.regimeTributario + (r.anoRegime ? ' (' + r.anoRegime + ')' : ''), (r.simples || r.mei) ? 'Simples/MEI' : ''].filter(Boolean).join(' · ') + '. Confira e salve.';
    } catch { if (meu === seqCons) stC.textContent = ''; }
    finally { bCons.disabled = false; }
  }
  // B6: o gestor trocou a carteira de destino → refaz o aviso de conflito
  $('[data-k=_carteira]', gIdent)?.addEventListener('change', () => { const x = $('[data-err=_carteira]', gIdent); if (x) x.textContent = ''; if (D.normalizarCnpj(iC.value)) checarCnpj(); });
  async function salvar(form) {
    const raw = lerRaw(form);
    if (!e && gestor() && !raw._carteira) { setErros(form, { _carteira: 'Escolha o executivo (carteira) desta empresa.' }, 'Escolha a carteira.'); return false; }
    const contatos = $$('.contato', contBox).map(row => {
      const g = c => row.querySelector(`[data-c=${c}]`).value.trim();
      return { nome: g('nome'), cargo: g('cargo'), telefone: digitos(g('telefone')), email: g('email').toLowerCase() };
    });
    $$('.contato', contBox).forEach((row, i) => { const c = contatos[i]; if (!c.nome && !c.cargo && !c.telefone && !c.email) row.remove(); });
    renum();
    const dados = {
      cnpj: D.normalizarCnpj(raw.cnpj), razaoSocial: raw.razaoSocial.trim(), nomeFantasia: raw.nomeFantasia.trim(),
      segmento: raw.segmento, regimeTributario: raw.regimeTributario, municipio: raw.municipio.trim(), uf: raw.uf,
      telefone: digitos(raw.telefone), email: raw.email.trim().toLowerCase(), endereco: raw.endereco.trim(), parceiroOrigemId: raw.parceiroOrigemId || null,
      dataIndicacao: raw.dataIndicacao, observacoes: raw.observacoes.trim(),
      contatos: contatos.filter(c => c.nome || c.cargo || c.telefone || c.email),
    };
    if (origem && origem.cnpj === dados.cnpj) {
      Object.assign(dados, { origemListaId: origem.listaId, origemListaNome: origem.listaNome, cnae: origem.cnae, cnaeDescricao: origem.cnaeDescricao, porte: origem.porte, matrizFilial: origem.matrizFilial });
      if (dados.regimeTributario && dados.regimeTributario === origem.regimeTributario) dados.anoRegime = origem.anoRegime;
    }
    const val = D.validarEmpresa({ ...(e || {}), ...dados }, { semCnpj: lead && !ctx?.pedeCnpj });
    const naBusca = !dados.cnpj && busca ? $('.cb-in', busca).value.trim() : '';
    if (naBusca) {   // digitou na busca, mas nada foi escolhido: fala do que a pessoa digitou
      const d = digitos(naBusca), soNum = !/[a-zà-ú]/i.test(naBusca), msg = !soNum ? `Você digitou “${naBusca}” em “Buscar nas listas”, mas não escolheu a empresa. Escolha uma da lista ou preencha o CNPJ aqui.`
        : D.validarCnpj(d) ? `O CNPJ ${D.fmtCnpj(d)} ainda está em “Buscar nas listas”. Escolha a empresa na lista ou digite o CNPJ aqui.`
        : `O número digitado em “Buscar nas listas” (${naBusca}) não é um CNPJ válido. Confira os 14 dígitos.`;
      setErros(form, { cnpj: msg }, 'Confira o CNPJ.'); return false;
    }
    if (!val.ok) { setErros(form, val.erros, 'Confira os campos destacados.'); return false; }
    const opt = { carteira: (!e && gestor()) ? (raw._carteira || null) : null, ignorarConflito: false };
    try { return await D.salvarEmpresa(dados, id, opt); }
    catch (err) {
      if (err?.extra?.motivo === 'cliente_em_atendimento') { setErros(form, { cnpj: err.message }, err.message); aviso('Cliente em atendimento', err.message); return false; }
      if (err?.code !== 'conflito_cnpj') throw err;
      if (err?.extra?.soGestor || assistente()) { setErros(form, { cnpj: err.message }, err.message); return false; }
      const quem = err?.extra?.executivo ? `por ${err.extra.executivo}` : 'por outro executivo';
      if (err?.extra?.bloqueado) {   // só o gestor chega aqui
        const x = err.extra, ond = x.tipo === 'filial' ? ', em outra empresa do mesmo grupo (matriz ou filial)' : x.tipo === 'grupo' ? ', em outra empresa do mesmo grupo econômico' : '';
        if (!await confirmar('Cliente em atendimento', `Este cliente já está sendo trabalhado por ${x.atende}${ond}. ${nomeExec(opt.carteira || e?._carteira) || 'A outra carteira'} também poderá trabalhar, e ${x.atende} continua atendendo.`, { ok: 'Liberar e cadastrar', ler: true })) return false;
        return await D.salvarEmpresa(dados, id, { ...opt, ignorarConflito: true });
      }
      const ok = await confirmar('Empresa já está sendo trabalhada', `Esta empresa já está sendo trabalhada ${quem}. Se salvar mesmo assim, ela fica marcada como conflito para o gestor decidir de quem é.`, { ok: 'Salvar mesmo assim', ler: true });
      if (!ok) return false;
      return await D.salvarEmpresa(dados, id, { ...opt, ignorarConflito: true });
    }
  }
  return m;
}

// Falta o CNPJ para avançar: abre o cadastro no CNPJ (com todas as checagens) e segue de onde parou
function pedirCnpj(empresaId, depois = null) { return formEmpresa(empresaId, { pedeCnpj: true }, { aoSalvar: depois ? () => setTimeout(depois, 60) : null }); }

// ───────────────────────── LEAD RÁPIDO (sem CNPJ) ─────────────────────────
function formLead(id = null, ctx = null) {
  novoForm();
  let ids = D.novosIdsLead?.() || null, avisou = '';
  const corpo = el('div', null, el('div', { class: 'grid lead' },
    gestor() ? campo({ k: '_carteira', l: 'Executivo (carteira)', t: 'select', req: true, full: true, op: carteirasAtivas().map(c => [c.uid, c.rotulo || c.nome]), vazio: 'Selecione o executivo…' }, ctx?.carteira || exec() || '') : null,
    campo({ k: 'nome', l: 'Nome da empresa ou do cliente', req: true, max: 150, full: true, ph: 'Ex.: Posto do João' }, ''),
    campo({ k: 'telefone', l: 'Telefone / WhatsApp', t: 'tel', req: true }, ''),
    campo({ k: 'contato', l: 'Com quem falar', max: 80 }, ''),
    campo({ k: 'municipio', l: 'Cidade', max: 80, ph: 'Ex.: Rio Verde/GO' }, ''),
    campo({ k: 'valorEstimado', l: 'Crédito estimado (R$)', t: 'money' }, ''),
    campo({ k: 'parceiroId', l: 'Quem indicou', t: 'select', op: parceirosAtivos('', null), vazio: 'Ninguém / não sei', full: true }, '')),
    el('div', { 'aria-live': 'polite', 'data-aviso': 'parecidas' }),
    el('p', { class: 'dica', style: { margin: '10px 0 0', fontSize: '13px' } }, 'Entra em Prospecção, com o primeiro contato para 7 dias. O CNPJ só é exigido a partir da Apresentação.'));
  const av = $('[data-aviso=parecidas]', corpo);
  const lugar = t => { const m0 = String(t || '').trim().match(/^(.*?)\s*[\/,-]\s*([a-z]{2})$/i); return m0 && D.UFS.includes(m0[2].toUpperCase()) ? { municipio: m0[1].trim(), uf: m0[2].toUpperCase() } : { municipio: String(t || '').trim(), uf: '' }; };
  const parecidas = raw => { const c = gestor() ? raw._carteira : me()?.id; return c ? D.empresasParecidas(ST().empresas.filter(e => e._carteira === c), { nome: raw.nome, telefone: raw.telefone }, ids?.empresaId || null) : []; };
  function checar() {
    const ps = parecidas(lerRaw(corpo));
    av.replaceChildren(...(ps.length ? [el('div', { class: 'aviso-lista', role: 'status' }, el('strong', null, 'Pode ser repetida. '), gestor() ? 'Nesta carteira já tem:' : 'Você já tem:',
      ps.map(p => el('div', { class: 'rep' }, el('span', null, D.nomeEmpresa(p.empresa) + (p.empresa.municipio ? ' · ' + p.empresa.municipio : ''), el('small', null, p.motivo)), btn('Abrir', () => { m.fechar(); abrirPainel('empresa', p.empresa._id); }, 'sm'))))] : []));
  }
  corpo.addEventListener('change', checar);
  const m = modalForm({ titulo: 'Lead rápido', kind: 'lead', id, ctx, corpo, tamanho: 'sm', rotulo: 'Salvar lead',
    aoSalvar: r => { if (r?.empresaId) abrirPainel('empresa', r.empresaId); },
    onSalvar: async form => {
      const raw = lerRaw(corpo), d = { nome: raw.nome.trim(), telefone: raw.telefone, contato: raw.contato.trim(), ...lugar(raw.municipio), parceiroId: raw.parceiroId || null, valorEstimado: nParse(raw.valorEstimado) };
      const v = D.validarLead(d);
      if (gestor() && !raw._carteira) v.erros._carteira = 'Escolha o executivo (carteira) deste lead.';
      if (Object.keys(v.erros).length) { setErros(form, v.erros, 'Confira os campos destacados.'); return false; }
      const ps = parecidas(raw), chave = d.nome + '|' + digitos(d.telefone);
      if (ps.length && avisou !== chave) {
        checar();
        if (!await confirmar('Pode ser repetida', `Já existe "${D.nomeEmpresa(ps[0].empresa)}" (${ps[0].motivo}). É outra empresa?`, { ok: 'Sim, é outra: salvar', cancelar: 'Voltar' })) return false;
        avisou = chave;
      }
      return await D.criarLead(d, { carteira: gestor() ? raw._carteira : null, ids });
    } });
  m.extraSnap = () => ({ ids }); m.extraRestore = x => { if (x?.ids) ids = x.ids; checar(); };
  return m;
}

// ───────────────────────── formulário: OPORTUNIDADE ─────────────────────────
function linhasCalc(pares) { // [rótulo, valor, destaque?]
  return pares.filter(Boolean).map(([l, v, dest]) => el('div', { class: dest ? 'dest' : '' }, el('span', null, l), el('b', null, v)));
}
function formOportunidade(id = null, ctx = null) {
  novoForm();
  const o = id ? oport(id) : null;
  if (id && !o) return aviso('Oportunidade', TRAD.nao_encontrado);
  const v = o || { etapa: ctx?.etapa || 'prospeccao', empresaId: ctx?.empresaId || '' };
  let itens0 = o ? itensDe(o) : [];
  let parts0 = o ? partsDe(o) : [];
  if (!o) {
    const pe = (ctx?.parceiroId && { parceiroId: ctx.parceiroId, papel: 'parceiro' }) || (ctx?.subparceiroId && { parceiroId: ctx.subparceiroId, papel: 'subparceiro' })
      || (ctx?.indicadorId && { parceiroId: ctx.indicadorId, papel: 'indicador' }) || (v.empresaId && empresa(v.empresaId)?.parceiroOrigemId && { parceiroId: empresa(v.empresaId).parceiroOrigemId, papel: 'parceiro' });
    if (pe && parceiro(pe.parceiroId)) parts0 = [{ ...pe, comissaoPct: parceiro(pe.parceiroId).comissaoPct }];
    if (pe && pe.papel === 'subparceiro' && paiDe(pe.parceiroId)) parts0.unshift({ parceiroId: paiDe(pe.parceiroId), papel: 'parceiro', comissaoPct: parceiro(paiDe(pe.parceiroId))?.comissaoPct });
  }
  let probManual = false;
  const et0 = etapa(v.etapa);
  const travado = o && o.etapa === 'ganho' && !podeReabrir();
  const semPct = !podePct();
  const opEtapas = travado ? [['ganho', etapa('ganho').nome]] : D.ETAPAS.filter(x => podeGanho() || x.id !== 'ganho' || o?.etapa === 'ganho').map(x => [x.id, x.nome]);
  const calc = el('div', { class: 'calc', 'aria-live': 'polite' });
  const edProd = editorProdutos(itens0, { emp: empresa(v.empresaId), semPct, travado, onChange: () => atualizar() });
  const edPart = editorParticipantes(parts0, { semPct, travado, onChange: () => atualizar() });
  const form = el('div', null,
    secao('Negócio', 'etapa', el('div', { class: 'grid' },
      campoEmpresa(v.empresaId, { onChange: idE => { edProd.setEmpresa(empresa(idE)); const pe = empresa(idE)?.parceiroOrigemId; if (!id && pe && parceiro(pe) && !edPart.ler().length) { /* sugere o parceiro de origem */ } atualizar(); } }),
      campo({ k: 'titulo', l: 'Título', max: 120, ph: 'Opcional – gerado pelo produto + empresa' }, v.titulo),
      campo({ k: 'etapa', l: 'Etapa', t: 'select', req: true, vazio: null, op: opEtapas,
        dica: travado ? 'Contrato fechado: só o gestor pode reabrir.' : (!podeGanho() ? 'Ganho (contrato fechado) só o gestor marca.' : null) }, v.etapa),
      campo({ k: 'probabilidade', l: 'Probabilidade (%)', t: 'pct', dica: 'Padrão da etapa; pode ajustar.' }, pEdit(v.probabilidade ?? et0.prob)),
      !o ? campo({ k: 'motivoEtapaInicial', l: 'Motivo para criar nesta etapa', max: 300, full: true, req: assistente(),
        ph: 'Ex.: o cliente já enviou o material por e-mail', dica: assistente() ? `Obrigatório quando a oportunidade já nasce depois de Prospecção (mínimo ${MIN_MOTIVO()} letras).` : 'Opcional: por que a oportunidade já começa nesta etapa.' }, '') : null)),
    secao('Produtos', 'moeda', el('div', { class: 'grid' }, edProd.el,
      el('div', { class: 'dica full' }, travado ? 'Contrato fechado: para vender outro produto, crie uma nova oportunidade para esta empresa.'
        : 'Marque um ou mais produtos (cada um com o seu crédito, % e mensal). Enquanto a oportunidade não está fechada, dá para incluir ou tirar produtos.'))),
    secao('Participantes e comissões', 'aperto', el('div', { class: 'grid' }, edPart.el)),
    secao('Prazos e proposta', 'cal', el('div', { class: 'grid' },
      campo({ k: 'previsaoFechamento', l: 'Previsão de fechamento', t: 'date', dica: 'Obrigatória a partir de "Apresentação da solução".' }, v.previsaoFechamento),
      campo({ k: 'propostaValor', l: 'Valor da proposta (R$)', t: 'money' }, nEdit(v.propostaValor)),
      campo({ k: 'propostaLink', l: 'Link da proposta (Drive/OneDrive)', t: 'url', full: true }, v.propostaLink),
      campo({ k: 'dataFechamento', l: 'Data de fechamento', t: 'date', req: true }, v.dataFechamento || ''),
      campo({ k: 'dataPerda', l: 'Data da perda', t: 'date', req: true }, v.dataPerda || D.hojeISO()),
      campo({ k: 'motivoPerda', l: 'Motivo da perda', t: 'select', req: true, op: D.MOTIVOS_PERDA }, v.motivoPerda),
      campo({ k: 'motivoPerdaTexto', l: 'Descreva o motivo', max: 300, req: true }, v.motivoPerdaTexto))),
    secao('Próxima ação', 'relogio', el('div', { class: 'grid' },
      campo({ k: 'proximaAcao', l: 'Próxima ação', max: 200, ph: 'Ex.: ligar para o financeiro' }, v.proximaAcao),
      campo({ k: 'proximaAcaoData', l: 'Data da próxima ação', t: 'date' }, v.proximaAcaoData),
      campo({ k: 'observacoes', l: 'Observações', t: 'textarea', max: 2000, full: true }, v.observacoes))));
  const notaRes = el('div', { class: 'nota' });
  const corpo = el('div', { class: 'fwrap' }, form, el('aside', { class: 'resumo' }, el('h3', null, ico('sparkle'), 'Estimativas ao vivo'), calc, notaRes));
  const g = k => $(`[data-k="${k}"]`, form);
  function valores() {
    const raw = lerRaw(form);
    return {
      raw,
      dados: {
        empresaId: raw.empresaId, titulo: raw.titulo.trim(), etapa: raw.etapa,
        itens: edProd.ler(), participantes: edPart.ler(),
        probabilidade: nParse(raw.probabilidade), previsaoFechamento: raw.previsaoFechamento,
        propostaLink: raw.propostaLink.trim(), propostaValor: nParse(raw.propostaValor),
        dataFechamento: raw.etapa === 'ganho' ? raw.dataFechamento : '',
        dataPerda: raw.etapa === 'perdido' ? raw.dataPerda : '',
        motivoPerda: raw.etapa === 'perdido' ? raw.motivoPerda : '',
        motivoPerdaTexto: raw.etapa === 'perdido' && raw.motivoPerda === 'Outro' ? raw.motivoPerdaTexto.trim() : '',
        proximaAcao: raw.proximaAcao.trim(), proximaAcaoData: raw.proximaAcaoData, observacoes: raw.observacoes.trim(),
        ...(!o ? { motivoEtapaInicial: String(raw.motivoEtapaInicial || '').trim() } : {}),
      },
    };
  }
  function atualizar() {
    const { raw, dados } = valores();
    const vis = (k, on) => { const r = $(`[data-row="${k}"]`, form); if (r) r.hidden = !on; };
    vis('dataFechamento', raw.etapa === 'ganho');
    vis('dataPerda', raw.etapa === 'perdido'); vis('motivoPerda', raw.etapa === 'perdido');
    vis('motivoPerdaTexto', raw.etapa === 'perdido' && raw.motivoPerda === 'Outro');
    vis('motivoEtapaInicial', !o && raw.etapa !== 'prospeccao');
    const est = D.calcularEstimativas(dados);
    calc.replaceChildren(...linhasCalc([
      ['Produtos', String(dados.itens.length)],
      ['Crédito estimado', brl(est.creditoEstimado ?? 0)],
      ['Honorário estimado', brl(est.honorarioEstimado), true],
      ['Valor mensal', brl(est.valorMensal ?? 0)],
      ...linhasComissao({ ...dados, valorMensal: est.valorMensal }, est),
      ['Valor ponderado', brl(est.valorPonderado)],
      ['Mensal ponderado', brl(est.valorMensalPonderado)]]));
    notaRes.textContent = `${etapa(raw.etapa).nome} · probabilidade ${pct(raw.etapa === 'ganho' ? 100 : raw.etapa === 'perdido' ? 0 : dados.probabilidade)}` + (dados.participantes.length ? '' : ' · sem participantes');
  }
  form.addEventListener('input', ev => { if (ev.target.dataset?.k === 'probabilidade' && ev.isTrusted) probManual = true; atualizar(); });
  form.addEventListener('change', ev => {
    if (ev.target.dataset?.k === 'etapa') {
      const et = etapa(ev.target.value);
      if (ev.target.value === 'ganho') g('probabilidade').value = '100';
      else if (ev.target.value === 'perdido') g('probabilidade').value = '0';
      else if (!probManual) g('probabilidade').value = pEdit(et.prob);
      if (ev.target.value === 'ganho' && !g('dataFechamento').value) g('dataFechamento').value = D.hojeISO();
    }
    atualizar();
  });
  atualizar();
  const m = modalForm({ titulo: o ? 'Editar oportunidade' : 'Nova oportunidade', kind: 'oportunidade', id, ctx, corpo, tamanho: 'lg',
    onSalvar: async fm => {
      const { dados } = valores();
      if (dados.etapa === 'ganho' && !podeGanho() && o?.etapa !== 'ganho') { setErros(fm, { etapa: MSG_ALCADA.ganho }, MSG_ALCADA.ganho); return false; }
      if (D.etapaExigeCnpj(dados.etapa) && dados.etapa !== o?.etapa && empresa(dados.empresaId) && !empresa(dados.empresaId).cnpj) {
        setErros(fm, { etapa: D.MSG_FALTA_CNPJ }, D.MSG_FALTA_CNPJ);
        if (await confirmar('Falta o CNPJ', D.MSG_FALTA_CNPJ + ' O que você preencheu aqui continua na tela.', { ok: 'Informar CNPJ', cancelar: 'Voltar' })) pedirCnpj(dados.empresaId);
        return false;
      }
      if (!dados.itens.length) { const msg = edProd.semProduto() ? MSG_SEM_PROD(empresa(dados.empresaId)) : 'Escolha pelo menos 1 produto.'; setErros(fm, { itens: msg }, msg); return false; }
      if (!o && assistente() && dados.etapa !== 'prospeccao' && (dados.motivoEtapaInicial || '').length < MIN_MOTIVO()) {
        const msg = `Informe o motivo para criar já em "${etapa(dados.etapa).nome}" (mínimo ${MIN_MOTIVO()} letras).`;
        setErros(fm, { motivoEtapaInicial: msg }, msg); return false;
      }
      if (dados.etapa === 'ganho') dados.probabilidade = 100; if (dados.etapa === 'perdido') dados.probabilidade = 0;
      const val = D.validarOportunidade({ ...(o || {}), ...dados });
      if (!val.ok) { setErros(fm, val.erros, 'Confira os campos destacados.'); return false; }
      if (dados.etapa === 'ganho' && !dados.participantes.length && !(o && o.etapa === 'ganho')) {
        if (!await confirmar('Fechar sem parceiro?', 'Este contrato será fechado SEM parceiro: nenhuma comissão será atribuída. Confirma?', { ok: 'Fechar sem parceiro', cancelar: 'Escolher parceiro', ler: true })) return false;
      }
      return await D.salvarOportunidade(dados, id);
    } });
  m.extraSnap = () => ({ probManual });
  m.extraRestore = x => { probManual = !!x?.probManual; atualizar(); };
  return m;
}

// ───────────────────────── mudar etapa (funil) ─────────────────────────
function camposParaEtapa(o, alvo) {
  const et = etapa(alvo);
  if (alvo === 'perdido') return ['motivoPerda', 'motivoPerdaTexto', 'dataPerda'];
  if (alvo === 'ganho') return ['dataFechamento', 'honorarioEstimado', 'valorMensal'];
  if (et.ordem >= 6) return ['creditoEstimado', 'honorarioPct', 'valorMensal', 'previsaoFechamento'];
  return [];
}
async function moverEtapa(opId, alvo) {
  const o = oport(opId);
  if (!o || o.etapa === alvo) return;
  if (o.etapa === 'ganho' && !podeReabrir()) { aviso('Contrato fechado', 'Só o gestor pode tirar um contrato da etapa "Fechamento – ganho".'); return; }
  if (alvo === 'ganho' && !podeGanho()) { aviso('Fechar contrato', MSG_ALCADA.ganho); return; }
  if (D.etapaExigeCnpj(alvo) && empresa(o.empresaId) && !empresa(o.empresaId).cnpj) return pedirCnpj(o.empresaId, () => moverEtapa(opId, alvo));
  const prob = alvo === 'ganho' ? 100 : alvo === 'perdido' ? 0 : etapa(alvo).prob;
  const cand = { ...o, etapa: alvo, probabilidade: prob };
  const precisa = alvo === 'ganho' || alvo === 'perdido' || !D.validarOportunidade(cand).ok;
  if (!podeEscrever() && !(S.demo && precisa)) { toast(msgBloq()); return; }
  if (precisa) return formEtapa(opId, { alvo });
  try { await D.mudarEtapa(opId, alvo, {}); toast('Movido para ' + etapa(alvo).nome); }
  catch (e) { if (e?.code === 'validacao') formEtapa(opId, { alvo, erros: errosDe(e) }); else aviso('Não foi possível mover', msgErro(e)); }
}
// Ganhar / Perder / Reabrir: mesmos caminhos do "Mover para…" (formEtapa confirma, pede valores ou motivo)
const encerrada = o => o.etapa === 'ganho' || o.etapa === 'perdido';
function botoesDesfecho(o, cls = '') {
  if (encerrada(o)) return o.etapa === 'perdido' || podeReabrir() ? [btn('Reabrir', () => formReabrir(o._id), cls + ' w', { icone: 'repete' })] : [];
  const bG = btn('Ganhar', () => podeGanho() ? moverEtapa(o._id, 'ganho') : aviso('Fechar contrato', MSG_ALCADA.ganho), cls + ' ganhar w' + (podeGanho() ? '' : ' travado'), { icone: 'trofeu' });
  if (!podeGanho()) { bG.setAttribute('aria-disabled', 'true'); bG.title = MSG_ALCADA.ganho; }
  return [bG, btn('Perder', () => moverEtapa(o._id, 'perdido'), cls + ' perder w', { icone: 'x' })];
}
function ultimaAberta(o) {
  const h = [...(o.historico || [])].reverse().find(x => etapa(x.etapa).aberta);
  return h ? h.etapa : o.etapa === 'ganho' ? 'negociacao' : 'prospeccao';
}
function formReabrir(opId) {
  const o = oport(opId);
  if (!o || !encerrada(o)) return;
  if (o.etapa === 'ganho' && !podeReabrir()) return aviso('Contrato fechado', 'Só o gestor pode reabrir um contrato fechado.');
  novoForm();
  const corpo = el('div', { class: 'grid' }, el('p', { class: 'full', style: { margin: 0 } }, el('strong', null, nomeEmp(o.empresaId)), o.etapa === 'ganho' ? ' volta para o funil e sai dos contratos fechados do mês.' : ' volta para o funil. O motivo da perda é apagado.'),
    campo({ k: 'etapaReabrir', l: 'Voltar para qual etapa?', t: 'select', vazio: null, full: true, op: D.ETAPAS.filter(x => x.aberta).map(x => [x.id, x.nome]) }, ultimaAberta(o)));
  return modalForm({ titulo: 'Reabrir negócio', kind: 'reabrir', id: opId, corpo, tamanho: 'sm', rotulo: 'Reabrir', onSalvar: async () => {
    const alvo = $('[data-k=etapaReabrir]', corpo).value;
    try { await D.mudarEtapa(opId, alvo, {}); }
    catch (e) { if (e?.code !== 'validacao') throw e; setTimeout(() => formEtapa(opId, { alvo, erros: errosDe(e) }), 60); }
    return true;
  } });
}
function formEtapa(opId, ctx) {
  novoForm();
  const o = oport(opId);
  if (!o) return aviso('Oportunidade', TRAD.nao_encontrado);
  const alvo = ctx.alvo, et = etapa(alvo);
  const VALORES = ['creditoEstimado', 'honorarioPct', 'valorMensal', 'honorarioEstimado'];
  const ks = camposParaEtapa(o, alvo).filter(k => !VALORES.includes(k));
  const usaProdutos = camposParaEtapa(o, alvo).some(k => VALORES.includes(k));
  const specs = {
    motivoPerda: [{ k: 'motivoPerda', l: 'Motivo da perda', t: 'select', req: true, op: D.MOTIVOS_PERDA, full: true }, o.motivoPerda],
    motivoPerdaTexto: [{ k: 'motivoPerdaTexto', l: 'Descreva o motivo', max: 300, full: true }, o.motivoPerdaTexto],
    dataPerda: [{ k: 'dataPerda', l: 'Data da perda', t: 'date', req: true }, o.dataPerda || D.hojeISO()],
    dataFechamento: [{ k: 'dataFechamento', l: 'Data de fechamento', t: 'date', req: true, full: true }, o.dataFechamento || D.hojeISO()],
    previsaoFechamento: [{ k: 'previsaoFechamento', l: 'Previsão de fechamento', t: 'date', req: true }, o.previsaoFechamento],
  };
  const calc = el('div', { class: 'calc', 'aria-live': 'polite' });
  const edProd = usaProdutos ? editorProdutos(itensDe(o), { emp: empresa(o.empresaId), semPct: !podePct(), soValores: true, onChange: () => prev() }) : null;
  const edPart = alvo === 'ganho' ? editorParticipantes(partsDe(o), { semPct: !podePct(), onChange: () => prev() }) : null;
  const grid = el('div', { class: 'grid' }, ks.map(k => campo(...specs[k])),
    edProd ? el('div', { class: 'full' }, el('div', { class: 'subt' }, alvo === 'ganho' ? 'Valores fechados por produto' : 'Valores por produto'), edProd.el) : null,
    edPart ? el('div', { class: 'full' }, el('div', { class: 'subt' }, 'Participantes (quem recebe comissão)'), edPart.el) : null);
  function cand() {
    const raw = lerRaw(grid), ex = {};
    for (const k of ks) ex[k] = (raw[k] || '').trim();
    if (alvo === 'perdido' && ex.motivoPerda !== 'Outro') ex.motivoPerdaTexto = '';
    if (edProd) ex.itens = edProd.ler();
    if (edPart) ex.participantes = edPart.ler();
    if (alvo === 'ganho' && !o.previsaoFechamento) ex.previsaoFechamento = ex.dataFechamento;   // ganhou antes de ter previsão: vale a data do fechamento
    return ex;
  }
  function prev() {
    if (alvo !== 'ganho') return;
    const ex = cand(), c = { ...o, ...ex, etapa: 'ganho', probabilidade: 100, participantes: ex.participantes ?? partsDe(o) }, est = D.calcularEstimativas(c);
    calc.replaceChildren(...linhasCalc([['Honorário fechado', brl(est.honorarioEstimado), true], ['Valor mensal', brl(est.valorMensal ?? o.valorMensal)], ...linhasComissao({ ...c, valorMensal: est.valorMensal }, est)]));
  }
  let corpoInt = grid;
  if (alvo === 'ganho') {
    corpoInt = el('div', { class: 'fwrap' }, grid, el('aside', { class: 'resumo' }, el('h3', null, ico('trofeu'), 'Resumo do fechamento'), calc,
      el('div', { class: 'nota' }, 'É isso que entra no relatório do mês: contrato, honorário, valor mensal e a comissão de cada participante.')));
    grid.addEventListener('input', prev); grid.addEventListener('change', prev); prev();
  }
  const atual = () => { const r = $('[data-row=motivoPerdaTexto]', grid); if (r) r.hidden = $('[data-k=motivoPerda]', grid)?.value !== 'Outro'; };
  grid.addEventListener('change', atual); atual();
  const intro = el('p', null, el('strong', null, nomeEmp(o.empresaId)), ' · ', nomesProdutos(o) || o.titulo || '', ' — de ', etapa(o.etapa).nome, ' para ', el('strong', null, et.nome), '.');
  const titulo = alvo === 'ganho' ? 'Fechar contrato (ganho)' : alvo === 'perdido' ? 'Marcar como perdido' : 'Mover para ' + et.nome;
  const m = modalForm({ titulo, kind: 'etapa', id: opId, ctx: { alvo }, corpo: el('div', null, intro, corpoInt), tamanho: alvo === 'ganho' || usaProdutos ? 'md' : 'sm',
    rotulo: alvo === 'ganho' ? 'Confirmar fechamento' : alvo === 'perdido' ? 'Marcar como perdido' : 'Mover',
    onSalvar: async fm => {
      const ex = cand();
      const c = { ...o, ...ex, etapa: alvo, probabilidade: alvo === 'ganho' ? 100 : alvo === 'perdido' ? 0 : et.prob };
      const val = D.validarOportunidade(c);
      if (!val.ok) { setErros(fm, val.erros, 'Preencha os campos exigidos para esta etapa.'); return false; }
      if (alvo === 'ganho' && !(ex.participantes || []).length) {
        if (!await confirmar('Fechar sem parceiro?', 'Esta conta será fechada SEM parceiro, subparceiro ou indicador: nenhuma comissão será atribuída. Confirma?', { ok: 'Fechar sem parceiro', cancelar: 'Escolher parceiro', ler: true })) return false;
      }
      return await D.mudarEtapa(opId, alvo, ex) ?? true;
    } });
  if (ctx.erros) setTimeout(() => setErros(m.formEl, ctx.erros, 'Preencha os campos exigidos para esta etapa.'), 0);
  return m;
}

// ───────────────────────── formulários: VISITA ─────────────────────────
function chipsDatas(fData) {
  const chips = el('div', { class: 'chips' }, [['Amanhã', 1], ['+3 dias', 3], ['+7 dias', 7], ['+15 dias', 15]].map(([l, n]) =>
    btn(l, () => { const i = $('input', fData); i.value = D.somarDias(D.hojeISO(), n); i.dispatchEvent(new Event('input', { bubbles: true })); }, 'sm')));
  fData.insertBefore(chips, fData.querySelector('.aviso'));
  return fData;
}
function formVisita(id = null, ctx = null) {
  novoForm();
  const vi = id ? visita(id) : null;
  if (id && !vi) return aviso('Visita', TRAD.nao_encontrado);
  const v = vi || { empresaId: ctx?.empresaId || '', oportunidadeId: ctx?.oportunidadeId || '', data: ctx?.data || (S.vis.dia >= D.hojeISO() ? S.vis.dia : D.hojeISO()), tipo: 'Presencial' };
  const opsDe = idE => ST().oportunidades.filter(o => o.empresaId === idE && (etapa(o.etapa).aberta !== false || o._id === v.oportunidadeId))
    .map(o => [o._id, (o.titulo || o.tese) + ' · ' + etapa(o.etapa).nome]);
  const fOp = campo({ k: 'oportunidadeId', l: 'Oportunidade (opcional)', t: 'select', op: opsDe(v.empresaId), vazio: 'Nenhuma', full: true }, v.oportunidadeId || '');
  const gQuem = el('div', { class: 'grid' },
    campoEmpresa(v.empresaId, { onChange: idE => { const s = $('select', fOp); s.replaceChildren(...opcoes(opsDe(idE), '', 'Nenhuma')); const ops = opsDe(idE); if (ops.length === 1) s.value = ops[0][0]; } }),
    fOp);
  const gQuando = el('div', { class: 'grid g3' },
    campo({ k: 'data', l: 'Data', t: 'date', req: true }, v.data),
    campo({ k: 'hora', l: 'Hora', t: 'time' }, v.hora),
    campo({ k: 'tipo', l: 'Tipo', t: 'select', req: true, op: D.TIPOS_VISITA, vazio: null }, v.tipo || 'Presencial'),
    campo({ k: 'objetivo', l: 'Objetivo', max: 300, ph: 'Ex.: diagnóstico inicial com o financeiro', full: true }, v.objetivo),
    campo({ k: 'local', l: 'Local ou link da reunião', max: 200, full: true }, v.local));
  // I-3: visita espontânea – "Já realizada" grava direto como Realizada (resultado + próximo passo + data)
  const RK = ['resultado', 'proximoPasso', 'proximoPassoData'];
  const partes = [];
  let secRes = null;
  if (!vi) {
    partes.push(el('div', { class: 'grid', style: { marginBottom: '6px' } }, campo({ k: 'jaRealizada', l: 'Já realizada – registrar uma visita feita agora, sem agendamento', t: 'check', full: true }, !!ctx?.realizada)));
    secRes = secao('Resultado', 'check', el('div', { class: 'grid' },
      campo({ k: 'resultado', l: 'Resultado da visita', t: 'textarea', req: true, max: 1000, full: true, ph: 'O que foi conversado, interesse, documentos combinados…' }, ''),
      campo({ k: 'proximoPasso', l: 'Próximo passo', req: true, max: 200, full: true, ph: 'Ex.: enviar proposta' }, ''),
      chipsDatas(campo({ k: 'proximoPassoData', l: 'Data do próximo passo', t: 'date', req: true, full: true }, ''))));
  }
  partes.push(secao('Empresa', 'predio', gQuem), secao('Quando e como', 'cal', gQuando));
  if (secRes) partes.push(secRes);
  const corpo = el('div', null, partes);
  const chk = $('[data-k=jaRealizada]', corpo);
  let m = null;
  function modoReal() {
    const on = !!chk?.checked;
    if (secRes) secRes.hidden = !on;
    for (const k of RK) { const r = $(`[data-row=${k}]`, corpo); if (r) r.hidden = !on; }
    const r = $('[data-row=objetivo]', corpo); if (r) r.hidden = on;
    const iData = $('[data-k=data]', corpo);
    if (on && iData.value > D.hojeISO()) iData.value = D.hojeISO();
    if (m) { m.box.querySelector('header h2').textContent = on ? 'Registrar visita realizada' : (vi ? 'Editar visita' : 'Agendar visita'); m.box.querySelector('footer button[type=submit]').textContent = on ? 'Salvar visita realizada' : 'Salvar'; }
  }
  chk?.addEventListener('change', modoReal);
  m = modalForm({ titulo: vi ? 'Editar visita' : 'Agendar visita', kind: 'visita', id, ctx, corpo,
    onSalvar: async form => {
      const raw = lerRaw(corpo);
      const dados = { empresaId: raw.empresaId, oportunidadeId: raw.oportunidadeId || null, data: raw.data, hora: raw.hora, tipo: raw.tipo, objetivo: raw.objetivo.trim(), local: raw.local.trim() };
      if (!vi) dados.status = 'Agendada';
      if (!vi && raw.jaRealizada) {
        const er = {};
        if (!raw.empresaId) er.empresaId = 'Escolha a empresa.';
        if (!raw.data) er.data = 'Informe a data da visita.'; else if (raw.data > D.hojeISO()) er.data = 'Visita realizada não pode ter data futura.';
        if (!raw.resultado.trim()) er.resultado = 'Descreva o resultado.';
        if (!raw.proximoPasso.trim()) er.proximoPasso = 'Informe o próximo passo.';
        if (!raw.proximoPassoData) er.proximoPassoData = 'Informe a data do próximo passo.';
        if (Object.keys(er).length) { setErros(form, er, 'Visita realizada exige resultado, próximo passo e data.'); return false; }
        Object.assign(dados, { status: 'Realizada', resultado: raw.resultado.trim(), proximoPasso: raw.proximoPasso.trim(), proximoPassoData: raw.proximoPassoData });
      }
      const val = D.validarVisita({ status: 'Agendada', ...(vi || {}), ...dados });
      if (!val.ok) { setErros(form, val.erros, 'Confira os campos destacados.'); return false; }
      return await D.salvarVisita(dados, id);
    } });
  modoReal();
  return m;
}
function formConcluir(id, ctx = null) {
  const vi = visita(id);
  if (!vi) return aviso('Visita', TRAD.nao_encontrado);
  const op = vi.oportunidadeId ? oport(vi.oportunidadeId) : null;
  novoForm();
  const fData = chipsDatas(campo({ k: 'proximoPassoData', l: 'Data do próximo passo', t: 'date', req: true, full: true }, ''));
  const grid = el('div', { class: 'grid' },
    el('p', { class: 'full', style: { margin: 0 } }, el('strong', null, nomeEmp(vi.empresaId)), ' · ', dt(vi.data), vi.hora ? ' às ' + vi.hora : '', vi.objetivo ? ' · ' + vi.objetivo : ''),
    campo({ k: 'resultado', l: 'Resultado da visita', t: 'textarea', req: true, max: 1000, full: true, ph: 'O que foi conversado, interesse, documentos combinados…' }, ''),
    campo({ k: 'proximoPasso', l: 'Próximo passo', req: true, max: 200, ph: 'Ex.: enviar proposta', full: true }, ''),
    fData,
    op ? campo({ k: 'avancar', l: `Avançar a oportunidade para "${etapa('aguardando_material').nome}"`, t: 'check', full: true }, etapa(op.etapa).ordem < 3) : null);
  return modalForm({ titulo: 'Registrar resultado', kind: 'concluir', id, ctx, corpo: grid, rotulo: 'Salvar resultado',
    onSalvar: async form => {
      const raw = lerRaw(grid);
      const d = { resultado: raw.resultado.trim(), proximoPasso: raw.proximoPasso.trim(), proximoPassoData: raw.proximoPassoData };
      const er = {};
      if (!d.resultado) er.resultado = 'Descreva o resultado.';
      if (!d.proximoPasso) er.proximoPasso = 'Informe o próximo passo.';
      if (!d.proximoPassoData) er.proximoPassoData = 'Informe a data do próximo passo.';
      if (Object.keys(er).length) { setErros(form, er, 'Resultado, próximo passo e data são obrigatórios.'); return false; }
      return await D.concluirVisita(id, { ...d, avancarOportunidade: !!raw.avancar }) ?? true;
    } });
}
function formCancelar(id, ctx = null) {
  const vi = visita(id);
  if (!vi) return aviso('Visita', TRAD.nao_encontrado);
  novoForm();
  const grid = el('div', { class: 'grid' },
    el('p', { class: 'full', style: { margin: 0 } }, 'Cancelar a visita em ', el('strong', null, nomeEmp(vi.empresaId)), ' de ', dt(vi.data), '?'),
    campo({ k: 'motivoCancelamento', l: assistente() ? 'Motivo' : 'Motivo (opcional)', req: assistente(), max: 200, full: true }, ''));
  return modalForm({ titulo: 'Cancelar visita', kind: 'cancelar', id, ctx, corpo: grid, rotulo: 'Cancelar visita', tamanho: 'sm',
    onSalvar: async form => {
      const mot = lerRaw(grid).motivoCancelamento.trim();
      if (assistente() && mot.length < MIN_MOTIVO()) { const msg = `Informe o motivo do cancelamento (mínimo ${MIN_MOTIVO()} letras).`; setErros(form, { motivoCancelamento: msg }, msg); return false; }
      return (await D.cancelarVisita(id, mot)) ?? true;
    } });
}
function formReagendar(id, ctx = null) {
  const vi = visita(id);
  if (!vi) return aviso('Visita', TRAD.nao_encontrado);
  novoForm();
  const grid = el('div', { class: 'grid' },
    el('p', { class: 'full', style: { margin: 0 } }, el('strong', null, nomeEmp(vi.empresaId)), ' · marcada para ', dt(vi.data)),
    campo({ k: 'data', l: 'Nova data', t: 'date', req: true }, ''), campo({ k: 'hora', l: 'Nova hora', t: 'time' }, vi.hora || ''));
  return modalForm({ titulo: 'Reagendar visita', kind: 'reagendar', id, ctx, corpo: grid, rotulo: 'Reagendar', tamanho: 'sm',
    onSalvar: async form => {
      const raw = lerRaw(grid);
      if (!raw.data) { setErros(form, { data: 'Escolha a nova data.' }); return false; }
      return await D.reagendarVisita(id, { data: raw.data, hora: raw.hora }) ?? true;
    } });
}

// ───────────────────────── formulário: PARCEIRO ─────────────────────────
function formParceiro(id = null, ctx = null, { aoSalvar = null } = {}) {
  novoForm();
  const p = id ? parceiro(id) : null;
  if (id && !p) return aviso('Parceiro', TRAD.nao_encontrado);
  const v = p || { comissaoPct: D.COMISSAO_PCT_PADRAO ?? 10, ativo: true, categoria: ctx?.categoria || 'parceiro' };
  const cat0 = p ? catParc(p) : (ctx?.categoria || 'parceiro');
  const fPai = campo({ k: 'parceiroPaiId', l: 'Parceiro principal (opcional)', t: 'select', op: parceirosAtivos(v.parceiroPaiId, 'parceiro').filter(([pid]) => pid !== id), vazio: 'Nenhum',
    dica: 'A quem este subparceiro está ligado. Ao escolhê-lo numa conta, o parceiro principal é sugerido.' }, v.parceiroPaiId || '');
  const corpo = el('div', null,
    secao('Quem é', 'user', el('div', { class: 'grid' },
      campo({ k: 'categoria', l: 'Categoria', t: 'select', req: true, vazio: null, op: [['parceiro', 'Parceiro'], ['subparceiro', 'Subparceiro'], ['indicador', 'Indicador de negócio']] }, cat0),
      fPai,
      campo({ k: 'nome', l: 'Nome', req: true, max: 100 }, v.nome),
      campo({ k: 'empresa', l: 'Escritório / empresa', max: 120 }, v.empresa),
      campo({ k: 'tipo', l: 'Tipo', t: 'select', req: true, op: D.TIPOS_PARCEIRO }, v.tipo),
      campo({ k: 'comissaoPct', l: '% comissão padrão', t: 'pct', req: true, dica: (id && !S.demo && !D.podeAlterarComissaoParceiro()) ? 'Só o gestor altera a % depois do cadastro.' : 'Sobre o honorário (e sobre o mensal, quando houver).' }, pEdit(v.comissaoPct)))),
    secao('Contato', 'tel', el('div', { class: 'grid' },
      campo({ k: 'telefone', l: 'Telefone / WhatsApp', t: 'tel', req: true }, v.telefone ? D.fmtTelefone(v.telefone) : ''),
      campo({ k: 'email', l: 'E-mail', t: 'email' }, v.email),
      campo({ k: 'municipio', l: 'Município', max: 80 }, v.municipio),
      campo({ k: 'uf', l: 'UF', t: 'select', op: D.UFS }, v.uf))),
    secao('Situação', 'info', el('div', { class: 'grid' },
      campo({ k: 'ativo', l: 'Parceiro ativo (aparece para seleção em novas oportunidades)', t: 'check', full: true }, v.ativo !== false),
      campo({ k: 'observacoes', l: 'Observações', t: 'textarea', max: 1000, full: true }, v.observacoes))));
  const visPai = () => { fPai.hidden = $('[data-k=categoria]', corpo).value !== 'subparceiro'; };
  $('[data-k=categoria]', corpo).addEventListener('change', visPai); visPai();
  const TIT = { parceiro: 'parceiro', subparceiro: 'subparceiro', indicador: 'indicador de negócio' };
  if ((id && !S.demo && !D.podeAlterarComissaoParceiro()) || (!id && assistente())) {
    const iC = corpo.querySelector('[data-k=comissaoPct]');
    if (iC) { iC.readOnly = true; if (!id) { const d = iC.closest('.fld')?.querySelector('.dica'); if (d) d.textContent = `Padrão de ${pEdit(D.COMISSAO_PCT_PADRAO ?? 10)}%; só o gestor altera a %.`; } }
  }
  return modalForm({ titulo: p ? 'Editar ' + TIT[cat0] : 'Novo ' + TIT[cat0], kind: 'parceiro', id, ctx, corpo, aoSalvar,
    onSalvar: async form => {
      const raw = lerRaw(corpo);
      const dados = { categoria: raw.categoria || 'parceiro', parceiroPaiId: raw.categoria === 'subparceiro' ? (raw.parceiroPaiId || null) : null, nome: raw.nome.trim(), empresa: raw.empresa.trim(), tipo: raw.tipo, comissaoPct: raw.comissaoPct === '' ? NaN : nParse(raw.comissaoPct),
        telefone: digitos(raw.telefone), email: raw.email.trim().toLowerCase(), municipio: raw.municipio.trim(), uf: raw.uf, ativo: !!raw.ativo, observacoes: raw.observacoes.trim() };
      if (!isFinite(dados.comissaoPct)) { setErros(form, { comissaoPct: 'Informe a % de comissão (0 a 100).' }); return false; }
      const val = D.validarParceiro({ ...(p || {}), ...dados });
      if (!val.ok) { setErros(form, val.erros, 'Confira os campos destacados.'); return false; }
      return await D.salvarParceiro(dados, id);
    } });
}

// ───────────────────────── apelido / transferência ─────────────────────────
// I-9: só o gestor renomeia carteiras (o executivo não muda o próprio nome exibido)
function formApelido(id = null, ctx = null) {
  if (!podeApelido()) return aviso('Renomear carteira', 'Só o gestor pode renomear carteiras.');
  novoForm();
  const cs = carteirasVis();
  const alvo0 = ctx?.uid || exec() || cs[0]?.uid || '';
  const apel = uid => ST().carteiras.find(x => x._id === uid)?.apelido || '';
  const grid = el('div', { class: 'grid' },
    campo({ k: 'uid', l: 'Carteira', t: 'select', req: true, op: cs.map(c => [c.uid, c.rotulo || c.nome]), vazio: null, full: true }, alvo0),
    campo({ k: 'apelido', l: 'Nome exibido', max: 40, full: true, dica: 'Deixe em branco para usar o nome da conta Claude. O e-mail continua aparecendo ao lado.' }, apel(alvo0)));
  $('[data-k=uid]', grid).addEventListener('change', ev => { $('[data-k=apelido]', grid).value = apel(ev.target.value); });
  return modalForm({ titulo: 'Renomear carteira', kind: 'apelido', ctx, corpo: grid, tamanho: 'sm',
    onSalvar: async () => { const r = lerRaw(grid); await D.definirApelido(r.apelido.trim(), r.uid); return true; } });
}
function formTransferir(id) {
  const e = empresa(id);
  if (!e) return aviso('Empresa', TRAD.nao_encontrado);
  novoForm();
  const cs = carteirasAtivas().filter(c => c.uid !== e._carteira);
  const nO = ST().oportunidades.filter(o => o.empresaId === id && o._carteira === e._carteira).length;
  const nV = ST().visitas.filter(v => v.empresaId === id && v._carteira === e._carteira).length;
  const grid = el('div', { class: 'grid' },
    el('p', { class: 'full', style: { margin: 0 } }, 'Transferir ', el('strong', null, D.nomeEmpresa(e)), ` de ${nomeExec(e._carteira)} junto com ${plural(nO, 'oportunidade', 'oportunidades')} e ${plural(nV, 'visita', 'visitas')}.`),
    campo({ k: 'destino', l: 'Para o executivo', t: 'select', req: true, op: cs.map(c => [c.uid, c.rotulo || c.nome]), full: true }, ''));
  return modalForm({ titulo: 'Transferir empresa', kind: 'transferir', id, corpo: grid, rotulo: 'Transferir', tamanho: 'sm',
    onSalvar: async form => {
      const d = lerRaw(grid).destino;
      if (!d) { setErros(form, { destino: 'Escolha o executivo.' }); return false; }
      return await D.transferirEmpresa(id, d) ?? true;
    } });
}
// ───────── carteiras gerenciadas (sem login; só o gestor) ─────────
const TIPOS_CART = (D.TIPOS_CARTEIRA_GERENCIADA || [{ id: 'executivo', nome: 'Executivo' }, { id: 'parceiro-executivo', nome: 'Parceiro-executivo' }]).map(t => [t.id, t.nome]);
function formCarteira(id = null, ctx = null) {
  if (!podeCarteiras()) return aviso('Carteiras', 'Só o gestor cria e altera carteiras gerenciadas.');
  novoForm();
  const c = id ? carteirasVis().find(x => x.uid === id) : null;
  const grid = el('div', { class: 'grid' },
    el('p', { class: 'full', style: { margin: 0 } }, 'Para quem não acessa o CRM; você lança os dados por ele.'),
    campo({ k: 'nomeCarteira', l: 'Nome', req: true, max: 40, full: true, ph: 'Ex.: Ivo Reis' }, c ? c.nome : ''),
    c ? null : campo({ k: 'tipoCarteira', l: 'Tipo', t: 'select', req: true, vazio: null, op: TIPOS_CART, full: true }, 'parceiro-executivo'));
  return modalForm({ titulo: c ? 'Renomear carteira gerenciada' : 'Nova carteira (sem login)', kind: 'carteira', id, ctx, corpo: grid, tamanho: 'sm', rotulo: c ? 'Salvar' : 'Criar carteira',
    onSalvar: async form => {
      const r = lerRaw(grid), nome = r.nomeCarteira.trim();
      if (!nome) { setErros(form, { nomeCarteira: 'Informe o nome.' }); return false; }
      if (c) { await D.renomearCarteiraGerenciada(id, nome); return id; }
      return await D.criarCarteiraGerenciada(nome, r.tipoCarteira || 'executivo');
    } });
}
function modalCarteiras() {
  const lista = el('div', { class: 'lista' });
  const desenhar = () => {
    const gs = carteirasVis().filter(c => c.gerenciada);
    lista.replaceChildren(...(gs.length ? gs.map(c => el('div', { class: 'item', 'data-uid': c.uid },
      el('div', { class: 'main', style: { cursor: 'default' } }, el('strong', null, c.nome), el('span', { class: 'sub' }, [(TIPOS_CART.find(t => t[0] === c.tipo) || [0, 'Executivo'])[1], c.ativo === false ? 'inativa' : 'ativa'].join(' · '))),
      el('div', { class: 'ia' },
        btn('Renomear', () => formCarteira(c.uid), 'sm ghost'),
        btn(c.ativo === false ? 'Reativar' : 'Desativar', async () => { if (S.demo) return aviso('Demonstração', MSG_DEMO); try { await D.desativarCarteiraGerenciada(c.uid, c.ativo === false); toast(c.ativo === false ? 'Carteira reativada' : 'Carteira desativada'); setTimeout(desenhar, 200); } catch (e) { aviso('Não foi possível', msgErro(e)); } }, 'sm ghost'),
        btn('Excluir', async () => {
          if (S.demo) return aviso('Demonstração', MSG_DEMO);
          if (!await confirmar('Excluir carteira', `Excluir a carteira "${c.nome}"? Só é possível se ela não tiver empresas, oportunidades nem visitas.`, { ok: 'Excluir', perigo: true })) return;
          try { await D.excluirCarteiraGerenciada(c.uid); toast('Carteira excluída'); setTimeout(desenhar, 200); }
          catch (e) { aviso('Não foi possível excluir', e?.code === 'tem_vinculos' ? 'Esta carteira tem registros. Transfira as empresas ou desative a carteira.' : msgErro(e)); }
        }, 'sm ghost perigo')))) : [el('div', { class: 'vazio' }, 'Nenhuma carteira gerenciada ainda.')]));
  };
  desenhar();
  const chk = el('label', { class: 'chk' }, el('input', { type: 'checkbox', id: 'mostrarInativas', checked: !!S.mostrarInativas, onchange: ev => { S.mostrarInativas = ev.target.checked; render(); } }), 'Mostrar carteiras inativas no seletor');
  const m = abrirModal({ titulo: 'Carteiras gerenciadas', tamanho: 'md', corpo: el('div', null, el('p', null, 'Carteiras de quem não acessa o CRM (ex.: Ivo Reis). Elas aparecem no seletor, no funil e nos relatórios como qualquer executivo.'),
    el('div', { class: 'card', style: { overflow: 'hidden', marginBottom: '12px' } }, lista), chk),
    rodape: [btn('+ Nova carteira (sem login)', () => formCarteira(), 'w'), btn('Fechar', () => m.fechar(), 'pri')] });
  m.redesenhar = desenhar;
  return m;
}
function formMeuNome() {
  novoForm();
  modalForm({ titulo: 'Alterar meu nome', kind: 'meunome', corpo: el('div', { class: 'grid' }, campo({ k: 'nome', l: 'Nome', req: true, full: true, max: 80 }, me()?.nome || nomeExec(me()?.id))),
    permitir: () => !!me(), onSalvar: async form => { await D.alterarMeuNome(lerRaw(form).nome); return true; } });
}
function formTrocarSenha() {
  novoForm();
  const p = (k, l) => el('div', { class: 'fld full' }, el('label', { for: fid(k) }, l), comOlho(el('input', { id: fid(k), 'data-k': k, type: 'password', autocomplete: 'new-password', minlength: 8 })), el('div', { class: 'err', 'data-err': k }));
  modalForm({ titulo: 'Trocar senha', kind: 'senha', corpo: el('div', { class: 'grid' }, p('senha', 'Nova senha (mínimo 8 caracteres)'), p('senha2', 'Repita a nova senha')),
    permitir: () => !!me(), onSalvar: async form => { const r = lerRaw(form); if (r.senha !== r.senha2) { setErros(form, { senha2: 'As senhas não conferem.' }, 'Confira os campos destacados.'); return false; } await D.redefinirSenha(r.senha); return true; } });
}
const FORMS = { produto: formProduto, carteira: formCarteira, empresa: formEmpresa, oportunidade: formOportunidade, visita: formVisita, parceiro: formParceiro,
  concluir: formConcluir, cancelar: formCancelar, reagendar: formReagendar, etapa: formEtapa, grupo: formGrupo, tarefaGestor: formTarefaGestor, apelido: formApelido, transferir: formTransferir, lead: formLead, contato: formContato, telefone: formTelefone };

// ───────────────────────── exclusões ─────────────────────────
async function excluir(tipo, id) {
  if (!podeEscrever()) return aviso('Excluir', msgBloq());
  if (!podeExcl()) return aviso('Excluir', MSG_ALCADA.excluir);
  const nomes = { empresa: () => D.nomeEmpresa(empresa(id) || {}), oportunidade: () => oport(id)?.titulo || 'oportunidade', visita: () => 'visita de ' + dt(visita(id)?.data), parceiro: () => parceiro(id)?.nome || 'parceiro' };
  if (tipo === 'empresa') return excluirEmpresaUi(id);
  const ok = await confirmar('Excluir', `Excluir "${nomes[tipo]()}"? Esta ação não pode ser desfeita.`, { ok: 'Excluir', perigo: true });
  if (!ok) return;
  try {
    if (tipo === 'parceiro') {
      try { await D.excluirParceiro(id); }
      catch (e) {
        if (e?.code !== 'tem_vinculos') throw e;
        aviso('Parceiro em uso', 'Este parceiro está vinculado a empresas ou oportunidades e não pode ser excluído. Você pode inativá-lo: ele deixa de aparecer em novas oportunidades.',
          [f => btn('Inativar', async () => { f(); try { await D.salvarParceiro({ ativo: false }, id); toast('Parceiro inativado'); } catch (x) { aviso('Erro', msgErro(x)); } }, 'pri w')]);
        return;
      }
    } else if (tipo === 'oportunidade') await D.excluirOportunidade(id);
    else if (tipo === 'visita') await D.excluirVisita(id);
    toast('Excluído');
    if (S.painel?.id === id) fecharPainel();
  } catch (e) { aviso('Não foi possível excluir', msgErro(e)); }
}
// empresa: o banco conta o que sairia junto; uma confirmação mostra tudo; a exclusão é uma transação só
async function excluirEmpresaUi(id) {
  let r;
  try { r = await D.resumoExclusaoEmpresa(id); } catch (e) { return aviso('Não foi possível excluir', msgErro(e)); }
  const nO = Number(r.oportunidades) || 0, nV = Number(r.visitas) || 0, nT = Number(r.tarefas) || 0, bl = (...c) => el('span', { class: 'bloco' }, ...c);
  if (!dono() && nO + nV + nT > 0) return aviso('Só o gestor exclui esta empresa', `Ela tem ${[nO ? plural(nO, 'oportunidade', 'oportunidades') : '', nV ? plural(nV, 'visita', 'visitas') : '', nT ? plural(nT, 'tarefa', 'tarefas') : ''].filter(Boolean).join(', ')}. Peça ao gestor.`);
  const ok = await confirmar('Excluir empresa', [bl('Excluir ', el('b', null, r.nome || D.nomeEmpresa(empresa(id) || {})), '?'),
    nO || nV ? bl('Serão apagadas junto: ', el('b', null, [nO ? plural(nO, 'oportunidade', 'oportunidades') : '', nV ? plural(nV, 'visita', 'visitas') : ''].filter(Boolean).join(' e ')), '.') : bl('Ela não tem oportunidades nem visitas.'),
    nO ? bl((r.titulos || []).join('; ') + (nO > (r.titulos || []).length ? '…' : '') + '.') : null,
    Number(r.ganhas) ? bl(el('b', { class: 'venc' }, `Atenção: ${plural(Number(r.ganhas), 'contrato fechado', 'contratos fechados')}. Sai dos relatórios.`)) : null,
    nT ? bl(`${plural(nT, 'tarefa continua', 'tarefas continuam')}, sem a empresa.`) : null,
    bl(dono() ? 'Dá para recuperar em até 90 dias: menu do usuário › Empresas excluídas.' : 'Se precisar de volta, o gestor recupera em até 90 dias.')], { ok: nO || nV ? 'Excluir tudo' : 'Excluir', perigo: true });
  if (!ok) return;
  try {
    await D.excluirEmpresa(id, { confere: { oportunidades: nO, visitas: nV } });
    toast('Empresa excluída'); S.exc = null;
    if (S.painel?.id === id) fecharPainel();
  } catch (e) { aviso('Não foi possível excluir', msgErro(e)); }
}
async function inativarParceiro(id) {
  if (!podeEscrever()) return aviso('Inativar', msgBloq());
  const p = parceiro(id);
  if (!await confirmar('Inativar parceiro', `Inativar "${p?.nome || 'parceiro'}"? Ele deixa de aparecer em novas oportunidades; o histórico e as comissões continuam.`, { ok: 'Inativar', ler: true })) return;
  try { await D.salvarParceiro({ ativo: false }, id); toast('Parceiro inativado'); } catch (e) { aviso('Não foi possível inativar', msgErro(e)); }
}

// ───────────────────────── CSV ─────────────────────────
async function exportarCSV(nomeArquivo, texto) {
  let dl = null;
  try { dl = await window.claude?.use?.('downloads'); } catch { dl = null; }
  if (dl && typeof dl.save === 'function') {
    try { await dl.save({ filename: nomeArquivo, data: texto }); toast('Arquivo exportado'); return; }
    catch { /* recusado ou falhou → copiar */ }
  }
  if (!window.claude) {
    try {
      const url = URL.createObjectURL(new Blob([texto], { type: 'text/csv;charset=utf-8' }));
      const a = el('a', { href: url, download: nomeArquivo, style: { display: 'none' } }); document.body.append(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000); toast('Arquivo exportado'); return;
    } catch { /* cai no copiar */ }
  }
  modalCSV(nomeArquivo, texto, 'Não foi possível baixar o arquivo aqui. Copie o conteúdo e cole no Excel ou num arquivo .csv.');
}
async function copiarCSV(nomeArquivo, texto) {
  try { await navigator.clipboard.writeText(texto); toast('CSV copiado'); }
  catch { modalCSV(nomeArquivo, texto, 'Não foi possível copiar automaticamente. Selecione o texto abaixo e copie.'); }
}
function modalCSV(nome, texto, msg) {
  const ta = el('textarea', { readOnly: true, 'aria-label': 'Conteúdo CSV', style: { minHeight: '220px', fontSize: '13px', fontFamily: 'ui-monospace,monospace' }, value: texto });
  const st = el('p', { class: 'dica', 'aria-live': 'polite' });
  const m = abrirModal({ titulo: 'Copiar CSV – ' + nome, corpo: el('div', null, el('p', null, msg), ta, st),
    rodape: [btn('Fechar', () => m.fechar()), btn('Copiar CSV', async () => { try { await navigator.clipboard.writeText(texto); st.textContent = 'Copiado.'; } catch { ta.select(); st.textContent = 'Selecione e copie (Ctrl+C).'; } }, 'pri')] });
}
const sufixoMes = () => S.rel.tipo === 'ano' ? String(S.rel.ano) : S.rel.tipo === 'tri' ? `${S.rel.ano}-T${Math.ceil(S.rel.mes / 3)}` : `${S.rel.ano}-${String(S.rel.mes).padStart(2, '0')}`;
const nomeCSV = (bloco, sufixo = sufixoMes()) => `cks4-${bloco}-${sufixo}.csv`;
function botoesCSV(bloco, gerar, sufixo = sufixoMes()) {
  const nome = nomeCSV(bloco, sufixo);
  return el('span', { class: 'acts' },
    btn('Exportar CSV', () => exportarCSV(nome, gerar()), 'sm', { icone: 'down' }),
    btn('Copiar CSV', () => copiarCSV(nome, gerar()), 'sm ghost', { icone: 'copia' }));
}
// menu único de exportação: blocos [{bloco, rotulo, gerar}]
function menuExportar(ancora, blocos, sufixo = sufixoMes()) {
  const linhas = el('div', { style: { padding: '4px', minWidth: '320px' } }, el('div', { class: 'mh' }, 'Exportar para o Excel (CSV)'),
    blocos.map(b => el('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', padding: '2px 4px 2px 10px' } },
      el('span', { style: { flex: 1, fontSize: '14px' } }, b.rotulo),
      el('button', { type: 'button', class: 'btn sm ghost', style: { width: 'auto' }, 'aria-label': b.rotulo + ': baixar CSV', dataset: { bloco: b.bloco, acao: 'exp' }, onclick: () => { fecharMenu(); exportarCSV(nomeCSV(b.bloco, sufixo), b.gerar()); } }, ico('down'), 'Baixar'),
      el('button', { type: 'button', class: 'btn sm ghost', style: { width: 'auto' }, 'aria-label': b.rotulo + ': copiar CSV', dataset: { bloco: b.bloco, acao: 'cop' }, onclick: () => { fecharMenu(); copiarCSV(nomeCSV(b.bloco, sufixo), b.gerar()); } }, ico('copia'), 'Copiar'))));
  abrirMenu(ancora, [], { conteudo: linhas });
}

// ───────────────────────── tabelas ─────────────────────────
function fmtTipo(v, t) {
  if (t === 'moeda') return brl(v);
  if (t === 'pct') return pct(v);
  if (t === 'data') return v ? D.fmtData(v) : '';
  if (t === 'numero') return num(v);
  return v == null ? '' : String(v);
}
function tabela(cols, linhas, onRow, vazioTxt = 'Nada neste período.') {
  if (!linhas.length) return el('div', { class: 'vazio' }, vz(vazioTxt));
  return el('div', { class: 'scroll' }, el('table', null,
    el('thead', null, el('tr', null, cols.map(c => el('th', { class: ['numero', 'moeda', 'pct'].includes(c.tipo) ? 'n' : '' }, c.titulo)))),
    el('tbody', null, linhas.map(l => el('tr', { class: onRow ? 'click' : '', tabindex: onRow ? 0 : null, onclick: onRow ? () => onRow(l) : null, onkeydown: onRow ? ev => { if (ev.key === 'Enter') onRow(l); } : null },
      cols.map(c => el('td', { class: ['numero', 'moeda', 'pct'].includes(c.tipo) ? 'n' : '' }, fmtTipo(l[c.chave], c.tipo))))))));
}
const card = (titulo, conteudo, { id = null, extra = null, flush = false, cls = '', cnt = null } = {}) => el('section', { class: 'card ' + cls, id },
  titulo ? el('div', { class: 'ch' }, el('h3', null, titulo, cnt != null ? el('span', { class: 'cnum' }, String(cnt)) : null), extra) : null,
  el('div', { class: 'cb' + (flush ? ' flush' : '') }, conteudo));

// I-1: só diz "vazio" quando a coleção já veio do servidor; senão "Carregando…"
function carregadoCol(...cols) { if (S.demo) return true; const c = D.estado()?.carregado; return !c || cols.every(k => c[k] !== false); }
const vz = (txt, ...cols) => carregadoCol(...(cols.length ? cols : ['empresas', 'oportunidades', 'visitas', 'parceiros'])) ? txt : 'Carregando…';
const vazioBonito = (titulo, texto, { icone = 'ok', neutro = false, acoes = [] } = {}) => el('div', { class: 'vz' },
  el('div', { class: 'vzi' + (neutro ? ' n' : '') }, ico(icone)), el('strong', null, titulo), texto ? el('p', null, texto) : null, acoes.length ? el('div', { class: 'acts', style: { marginTop: '6px' } }, acoes) : null);

// ───────────────────────── painel lateral (fichas) ─────────────────────────
function abrirPainel(tipo, id, aba = null) {
  S.painel = { tipo, id, aba: aba || (S.painel?.tipo === tipo && S.painel?.id === id ? S.painel.aba : 'resumo') };
  renderPainel(); $('#painel .ph button')?.focus(); avisarCamadas();
}
function fecharPainel() { if (S.painel) avisarCamadas(); S.painel = null; const p = $('#painel'); p.hidden = true; p.replaceChildren(); $('#veuPainel').hidden = true; }
function dl(pares) {
  return el('dl', { class: 'dl' }, pares.filter(p => p && p[1] !== '' && p[1] != null).map(([k, v]) => [el('dt', null, k), el('dd', null, v)]));
}
function seloCnpj(e) {
  if (!e.cnpj) return tag('Falta CNPJ', 'warn', true);
  const s = e.cnpjStatus || 'pendente';
  if (s === 'consultado') return tag('CNPJ consultado', 'ok', true);
  if (s === 'pendente') return tag('CNPJ pendente', 'warn', true);
  return tag('Erro na consulta', 'bad', true);
}
const KIND = { empresa: ['predio', 'Empresa'], oportunidade: ['etapa', 'Oportunidade'], visita: ['cal', 'Visita'], parceiro: ['aperto', 'Parceiro'] };
function renderPainel() {
  const p = $('#painel');
  if (!S.painel || !S.pronto) { p.hidden = true; $('#veuPainel').hidden = true; return; }
  const { tipo, id } = S.painel;
  const item = { empresa, oportunidade: oport, visita, parceiro }[tipo]?.(id);
  const corpo = el('div');
  if (!item) corpo.append(el('div', { class: 'pc' }, el('h2', null, 'Registro não encontrado'), el('p', null, 'Ele pode ter sido excluído ou transferido.')));
  else ({ empresa: detEmpresa, oportunidade: detOport, visita: detVisita, parceiro: detParceiro })[tipo](item, corpo);
  const scroll = p.scrollTop;
  const [ic, rot] = KIND[tipo] || ['info', ''];
  p.className = 'painel' + (tipo === 'empresa' || tipo === 'parceiro' ? ' largo' : '');
  p.replaceChildren(el('div', { class: 'ph' }, el('span', { class: 'kind' }, ico(ic), rot),
    el('button', { type: 'button', class: 'btn sm ghost', 'aria-label': 'Fechar detalhe', onclick: fecharPainel }, ico('x'), 'Fechar')), corpo);
  p.hidden = false; p.scrollTop = scroll; $('#veuPainel').hidden = false;
}
function abas(lista, atual, onTroca) {
  return el('div', { class: 'abas', role: 'tablist' }, lista.map(([k, l, n]) => el('button', { type: 'button', role: 'tab', 'aria-selected': String(k === atual), onclick: () => onTroca(k) },
    l, n != null ? el('span', { class: 'cnum' }, String(n)) : null)));
}
const lk = (txt, f) => el('button', { type: 'button', class: 'btn plain sm', style: { minHeight: '0', padding: '0' }, onclick: f }, txt);
// linha do tempo de uma empresa (ou oportunidade): eventos {quando(dia), hora, icone, cor, titulo, sub, onClick}
function linhaTempo(evs, { max = 40 } = {}) {
  if (!evs.length) return el('div', { class: 'vazio', style: { padding: '8px 0' } }, 'Nada registrado ainda.');
  evs.sort((a, b) => (b.quando + (b.hora || '')).localeCompare(a.quando + (a.hora || '')));
  return el('div', { class: 'linha' }, evs.slice(0, max).map(e => el('div', { class: 'ln' },
    el('span', { class: 'lic ' + (e.cor || '') }, ico(e.icone || 'info')),
    el('div', { class: 'lt' }, e.onClick ? el('button', { type: 'button', class: 'lk', onclick: e.onClick }, e.titulo) : el('b', null, e.titulo),
      el('div', { class: 'sub' }, [D.fmtData(e.quando) + (e.hora ? ' ' + e.hora : ''), e.sub].filter(Boolean).join(' · '))))));
}
function eventosOport(o, comEmpresa = false) {
  const evs = [];
  const pre = comEmpresa ? '' : '';
  const tit = o.tese || o.titulo;
  for (const h of (o.historico || [])) {
    const et = etapa(h.etapa), dia = D.isoParaDia(h.em);
    const ok = h.etapa === 'ganho', bad = h.etapa === 'perdido';
    evs.push({ quando: dia, hora: '', icone: ok ? 'trofeu' : bad ? 'x' : h.etapa === 'apresentacao' ? 'doc' : 'etapa', cor: ok ? 'ok' : bad ? 'bad' : 'pri',
      titulo: pre + (ok ? `Contrato fechado – ${tit}` : bad ? `Perdida – ${tit}` : h.etapa === 'prospeccao' && h === o.historico[0] ? `Oportunidade criada – ${tit}` : `${et.nome} – ${tit}`),
      sub: [ok && o.honorarioEstimado ? 'honorário ' + brl(o.honorarioEstimado) : '', ok && o.valorMensal ? brl(o.valorMensal) + '/mês' : '', bad ? o.motivoPerda : '', h.por ? nomeExec(h.por) : ''].filter(Boolean).join(' · '),
      onClick: () => abrirPainel('oportunidade', o._id) });
  }
  if (o.ultimoContatoEm) evs.push({ quando: o.ultimoContatoEm, icone: 'tel', cor: 'ok', titulo: 'Contato feito', sub: o.ultimoContato || '', onClick: () => abrirPainel('oportunidade', o._id) });
  if (!(o.historico || []).length && o.criadoEm) evs.push({ quando: D.isoParaDia(o.criadoEm), icone: 'etapa', cor: 'pri', titulo: `Oportunidade criada – ${tit}`, onClick: () => abrirPainel('oportunidade', o._id) });
  return evs;
}
function eventoVisita(v) {
  const real = v.status === 'Realizada', canc = v.status === 'Cancelada' || v.status === 'Reagendada';
  const atr = v.status === 'Agendada' && v.data < D.hojeISO();
  return { quando: v.data, hora: v.hora, icone: real ? 'check' : canc ? 'x' : 'cal', cor: real ? 'ok' : atr ? 'bad' : canc ? '' : 'info',
    titulo: real ? `Visita realizada (${v.tipo || 'Presencial'})` : canc ? `Visita ${v.status.toLowerCase()}` : atr ? 'Visita sem resultado registrado' : `Visita agendada (${v.tipo || 'Presencial'})`,
    sub: real ? [v.resultado, v.proximoPasso ? 'Próximo: ' + v.proximoPasso : ''].filter(Boolean).join(' · ') : (v.objetivo || ''), onClick: () => abrirPainel('visita', v._id) };
}
function contatoLinha(nome, sub, tel, email) {
  return el('div', { class: 'ctt' }, el('span', { class: 'avatar' }, iniciais(nome)),
    el('div', { class: 'cn' }, el('strong', null, nome || '—'), el('span', null, sub || '')),
    tel ? el('div', { class: 'acts' }, el('a', { class: 'btn sm', href: D.linkLigar(tel) }, ico('tel'), D.fmtTelefone(tel)), D.linkWhatsApp(tel) ? linkExt(D.linkWhatsApp(tel), 'WhatsApp', 'btn sm') : null) : null,
    email ? el('a', { class: 'btn sm ghost', href: 'mailto:' + email }, ico('mail'), email) : null);
}
// selo "Alterado por <assistente> em dd/mm" (última gravação do registro foi da assistente)
function seloAssistente(x) {
  const a = !S.demo && typeof D.alteracaoAssistente === 'function' ? D.alteracaoAssistente(x) : null;
  if (!a) return null;
  const quando = a.em ? D.fmtData(D.isoParaDia(a.em)).slice(0, 5) : '';
  return el('span', { class: 'tag info selo-assist', title: 'Última alteração feita pela assistente' + (a.em ? ' em ' + D.fmtData(D.isoParaDia(a.em)) : '') }, `Alterado por ${a.nome.split(' ')[0]}${quando ? ' em ' + quando : ''}`);
}
// bloco "Matriz e filiais" da ficha: o mesmo do cartão da tela Empresas
function cardGrupo(e) {
  if (!e.cnpj) return null;   // matriz e filiais dependem do CNPJ
  garantirContagem();
  const g = agruparEmpresas(ST().empresas).find(x => x.membros.some(y => y._id === e._id));
  if (!g) return null;
  const n = outrasDoGrupo(g), aberto = S.grp.abertos.has(g.id), temMz = g.membros.some(x => D.ehMatriz(x.cnpj) && D.raizCnpj(x.cnpj) === D.raizCnpj(e.cnpj));
  const juntar = g.grupo ? null : btn('Juntar com outra empresa do mesmo dono', () => formGrupo(null, { empresaId: e._id }), 'sm ghost w', { icone: 'aperto' });
  return card(g.grupo ? 'Grupo: ' + g.grupo.nome : 'Matriz e filiais', el('div', { class: 'grupo-ficha' },
    el('div', { class: 'gl-topo' }, el('span', null, (D.ehMatriz(e.cnpj) ? 'Esta é a matriz' : 'Esta é uma filial') + (temMz ? '' : ' (matriz não cadastrada)') + (n < 1 ? '. Nenhuma outra empresa encontrada.' : '.')),
      el('span', { class: 'chips' }, juntar, n > 0 || g.grupo ? botaoGrupo(g, n, aberto ? 'Fechar' : n < 1 ? 'Ver grupo' : `Ver ${plural(n + 1, 'empresa', 'empresas')} do grupo`) : null)),
    aberto ? el('div', { class: 'grupo-corpo' }, linhasGrupo(g, e._id)) : null), { flush: true, cls: 'card-grupo' });
}
function detEmpresa(e, c) {
  const links = D.linksCnpj(e.cnpj);
  const ops = ST().oportunidades.filter(o => o.empresaId === e._id && o._carteira === e._carteira);
  const vs = ST().visitas.filter(v => v.empresaId === e._id && v._carteira === e._carteira).sort((a, b) => (b.data + b.hora).localeCompare(a.data + a.hora));
  const aba = S.painel.aba || 'resumo';
  const consultado = !!e.cnpj && e.cnpjStatus === 'consultado';
  const tags = el('div', { class: 'chips', style: { marginTop: '10px' } },
    e.regimeTributario ? tag(e.regimeTributario, 'pri') : null,
    consultado ? ((e.simples || e.mei) ? tag(`Optante do Simples${e.mei ? ' · MEI' : ''} – fora do perfil`, 'bad') : tag('Não optante do Simples', 'ok')) : ((e.simples || e.mei) ? tag('Simples/MEI – fora do perfil', 'bad') : null),
    seloCnpj(e), e.conflitoCnpj ? tag('Conflito de CNPJ', 'bad', true) : null, seloAssistente(e),
    e.situacao && e.situacao !== 'ATIVA' ? tag('Situação: ' + e.situacao, 'bad') : null);
  const meta = el('div', { class: 'meta' },
    (e.municipio || e.uf) ? el('span', null, ico('pin'), el('b', null, [e.municipio, e.uf].filter(Boolean).join('/'))) : null,
    e.segmento ? el('span', null, ico('predio'), e.segmento) : null,
    gestor() ? el('span', null, ico('user'), 'Executivo: ', el('b', null, nomeExec(e._carteira))) : null,
    e.parceiroOrigemId ? el('span', null, ico('aperto'), 'Indicação: ', lk(nomeParc(e.parceiroOrigemId) || '(removido)', () => abrirPainel('parceiro', e.parceiroOrigemId))) : null);
  const acoes = el('div', { class: 'acts' },
    btn('Nova oportunidade', () => formOportunidade(null, { empresaId: e._id }), 'pri w', { icone: 'mais' }),
    btn('Agendar visita', () => formVisita(null, { empresaId: e._id }), 'w', { icone: 'cal' }),
    btn('Editar', () => formEmpresa(e._id), 'w', { icone: 'lapis' }),
    verDelegar() ? btn('Delegar tarefa', () => formTarefa(null, { carteira: e._carteira, empresaId: e._id }), '', { icone: 'check' }) : null,
    podeTransf() ? btn('Transferir', () => formTransferir(e._id), 'ghost w', { icone: 'troca' }) : null,
    podeExcl() ? btn('Excluir', () => excluir('empresa', e._id), 'ghost perigo w', { icone: 'lixo' }) : null);
  const head = el('div', { class: 'fhead' },
    el('h2', null, D.nomeEmpresa(e)),
    el('div', { class: 'rs' }, [e.razaoSocial && e.razaoSocial !== e.nomeFantasia ? e.razaoSocial : '', e.cnpj ? 'CNPJ ' + D.fmtCnpj(e.cnpj) : 'Ainda sem CNPJ'].filter(Boolean).join(' · '), ' · ',
      !e.cnpj ? lk('Informar CNPJ', () => pedirCnpj(e._id)) : [el('a', { href: links.minhaReceita, target: '_blank', rel: 'noopener' }, 'Abrir cartão CNPJ'), ' · ', el('a', { href: links.receita, target: '_blank', rel: 'noopener' }, 'Receita Federal')]),
    tags, meta, botoesRua(e), acoes,
    abas([['resumo', 'Resumo'], ['oportunidades', 'Oportunidades', ops.length], ['visitas', 'Visitas', vs.length], ['contatos', 'Contatos', (e.contatos || []).length], ['receita', 'Dados da Receita'], podeHist() ? ['alteracoes', 'Alterações'] : null].filter(Boolean),
      aba, k => { S.painel.aba = k; renderPainel(); }));
  const body = el('div', { class: 'fbody' });
  const abertas = ops.filter(o => etapa(o.etapa).aberta !== false && o.etapa !== 'ganho' && o.etapa !== 'perdido');
  const ganhas = ops.filter(o => o.etapa === 'ganho');
  const soma = (ls, k) => D.round2(ls.reduce((s, o) => s + (Number(o[k]) || 0), 0));
  const tel = e.telefone ? el('span', null, el('a', { href: D.linkLigar(e.telefone) }, D.fmtTelefone(e.telefone)), D.linkWhatsApp(e.telefone) ? [' · ', linkExt(D.linkWhatsApp(e.telefone), 'WhatsApp')] : null) : '';
  const dadosReceita = dl([
    ['Razão social', e.razaoSocial], ['Situação', e.situacao],
    ['Regime', [e.regimeTributario, e.anoRegime ? '(' + e.anoRegime + ')' : ''].filter(Boolean).join(' ')],
    ['Regime ECF', [e.regimeEcf, e.anoEcf ? '(' + e.anoEcf + ')' : ''].filter(Boolean).join(' ')],
    ['Simples / MEI', consultado ? `${e.simples ? 'Optante do Simples' : 'Não optante do Simples'}${e.mei ? ' · MEI' : ''}` : ''],
    ['CNAE', [e.cnae, e.cnaeDescricao].filter(Boolean).join(' – ')], ['Porte', e.porte], ['Natureza jurídica', e.naturezaJuridica],
    ['Sócios', (e.socios || []).join('; ')], ['Telefone', tel], ['E-mail', e.email], ['Endereço', e.endereco],
    ['Consulta CNPJ', e.cnpjConsultadoEm ? D.fmtData(e.cnpjConsultadoEm) + (e.cnpjFonte ? ' (' + e.cnpjFonte + ')' : '') : (consultado ? '' : !e.cnpj ? 'Informe o CNPJ para buscar os dados' : 'Aguardando a consulta em lote')],
    ['Erro da consulta', e.cnpjErro]]);
  const listaContatos = (e.contatos || []).length ? el('div', { class: 'contatos' }, e.contatos.map(ct => contatoLinha(ct.nome, ct.cargo, ct.telefone, ct.email)))
    : el('div', { class: 'vazio', style: { padding: '4px 0' } }, 'Nenhum contato cadastrado.');
  if (aba === 'resumo') {
    const evs = [];
    if (e.criadoEm) evs.push({ quando: D.isoParaDia(e.criadoEm), icone: 'predio', titulo: 'Empresa cadastrada', sub: gestor() ? nomeExec(e._carteira) : '' });
    if (e.dataIndicacao && e.parceiroOrigemId) evs.push({ quando: e.dataIndicacao, icone: 'aperto', cor: 'info', titulo: 'Indicada por ' + (nomeParc(e.parceiroOrigemId) || 'parceiro'), onClick: () => abrirPainel('parceiro', e.parceiroOrigemId) });
    for (const o of ops) evs.push(...eventosOport(o));
    for (const v of vs) evs.push(eventoVisita(v));
    const prox = vs.filter(v => v.status === 'Agendada' && v.data >= D.hojeISO()).sort((a, b) => (a.data + a.hora).localeCompare(b.data + b.hora))[0];
    const acao = abertas.filter(o => o.proximaAcao).sort((a, b) => (a.proximaAcaoData || '9').localeCompare(b.proximaAcaoData || '9'))[0];
    body.append(el('div', { class: 'minis' },
      el('div', null, 'Pipeline aberto', el('b', { title: brl(soma(abertas, 'honorarioEstimado')) }, curto(soma(abertas, 'honorarioEstimado')))),
      el('div', null, 'Honorário fechado', el('b', { title: brl(soma(ganhas, 'honorarioEstimado')) }, curto(soma(ganhas, 'honorarioEstimado')))),
      el('div', null, 'Mensal fechado', el('b', { title: brl(soma(ganhas, 'valorMensal')) }, curto(soma(ganhas, 'valorMensal')))),
      el('div', null, 'Visitas realizadas', el('b', null, String(vs.filter(v => v.status === 'Realizada').length)))),
      cardGrupo(e) || '',
      el('div', { class: 'fcols' },
        card('Linha do tempo', linhaTempo(evs)),
        el('div', { class: 'stack' },
          card('Próximos passos', el('div', { class: 'stack', style: { gap: '10px' } },
            prox ? el('div', null, el('div', { class: 'sub', style: { fontSize: '12.5px', color: 'var(--mut)' } }, 'Próxima visita'),
              lk(`${DSEM[diaSemana(prox.data)]} ${D.fmtData(prox.data)}${prox.hora ? ' às ' + prox.hora : ''}`, () => abrirPainel('visita', prox._id))) : el('div', { class: 'sub', style: { color: 'var(--mut)', fontSize: '13px' } }, 'Nenhuma visita agendada.'),
            acao ? el('div', null, el('div', { style: { fontSize: '12.5px', color: 'var(--mut)' } }, 'Próxima ação'), el('div', { style: { fontSize: '14px' } }, acao.proximaAcao, acao.proximaAcaoData ? ' – ' + D.fmtData(acao.proximaAcaoData) : ''),
              acao.proximaAcaoData && acao.proximaAcaoData < D.hojeISO() ? el('div', { class: 'venc', style: { fontSize: '13px' } }, 'Vencida ' + quandoRel(acao.proximaAcaoData, D.hojeISO())) : null) : null)),
          card('Dados principais', (() => { const pr = [['CNAE', [e.cnae, e.cnaeDescricao].filter(Boolean).join(' – ')], ['Sócios', (e.socios || []).join('; ')], ['Telefone', tel], ['Endereço', e.endereco], ['Observações', e.observacoes]];
            return dl(pr.some(x => x[1]) ? pr : [['Cartão CNPJ', e.cnpj ? 'Aguardando a consulta em lote' : 'Falta o CNPJ']]); })()),
          card('Contatos', listaContatos))));
  } else if (aba === 'oportunidades') {
    body.append(card(null, ops.length ? el('div', { class: 'lista' }, ops.map(itemOport)) : vazioBonito('Nenhuma oportunidade', 'Crie a primeira oportunidade desta empresa.', { icone: 'etapa', neutro: true, acoes: [btn('Nova oportunidade', () => formOportunidade(null, { empresaId: e._id }), 'pri w')] }), { flush: true }));
  } else if (aba === 'visitas') {
    body.append(card(null, vs.length ? el('div', { class: 'lista' }, vs.map(itemVisitaObj)) : vazioBonito('Nenhuma visita', 'Agende a primeira visita.', { icone: 'cal', neutro: true }), { flush: true }));
  } else if (aba === 'contatos') {
    body.append(card(null, listaContatos));
  } else if (aba === 'alteracoes' && podeHist()) {
    body.append(cardHistorico('empresas', e._id, true));
  } else {
    body.append(card('Cartão CNPJ (Receita Federal)', dadosReceita, { extra: !e.cnpj ? btn('Informar CNPJ', () => pedirCnpj(e._id), 'sm w') : el('a', { class: 'btn sm', href: links.minhaReceita, target: '_blank', rel: 'noopener' }, ico('ext'), 'Ver cartão') }));
  }
  c.append(head, body);
}
function itemOport(o) {
  const et = etapa(o.etapa);
  return el('div', { class: 'item' },
    el('button', { type: 'button', class: 'main', onclick: () => abrirPainel('oportunidade', o._id) },
      el('strong', null, o.titulo || nomesProdutos(o)), el('span', { class: 'sub' }, [nomesProdutos(o), et.nome, brl(o.honorarioEstimado), o.valorMensal ? brl(o.valorMensal) + '/mês' : '', participantes(o).map(x => x.papel + ': ' + x.nome).join(', ')].filter(Boolean).join(' · '))),
    el('span', { class: 'tag', style: { color: corEtapa(o.etapa), background: 'var(--line2)' } }, el('span', { class: 'dot' }), et.nome));
}
function detOport(o, c) {
  const et = etapa(o.etapa);
  const travado = o.etapa === 'ganho' && !podeReabrir();
  const mover = travado ? null : el('select', { 'aria-label': 'Mover para etapa', class: 'w', style: { width: 'auto' }, onchange: ev => { const a = ev.target.value; ev.target.value = ''; if (a) moverEtapa(o._id, a); } },
    el('option', { value: '' }, 'Mover para…'), D.ETAPAS.filter(x => x.id !== o.etapa && (podeGanho() || x.id !== 'ganho')).map(x => el('option', { value: x.id }, x.nome)));
  const ordem = et.ordem || 0;
  const passos = D.ETAPAS.filter(x => x.id !== 'perdido' && x.id !== 'ganho');
  const head = el('div', { class: 'fhead', style: { '--etc': corEtapa(o.etapa) } },
    el('h2', null, o.titulo || nomesProdutos(o)),
    el('div', { class: 'rs' }, lk(nomeEmp(o.empresaId), () => abrirPainel('empresa', o.empresaId)), gestor() ? ' · ' + nomeExec(o._carteira) : ''),
    el('div', { class: 'chips', style: { margin: '10px 0' } }, el('span', { class: 'tag', style: { color: corEtapa(o.etapa) } }, el('span', { class: 'dot' }), et.nome), empresa(o.empresaId) && !empresa(o.empresaId).cnpj ? tag('Falta CNPJ', 'warn', true) : null, alertasOp(o), seloAssistente(o)),
    o.etapa !== 'perdido' ? el('div', { class: 'stepper', 'aria-hidden': 'true' }, [...passos, etapa('ganho')].map(x => el('i', { class: (x.ordem <= ordem) ? 'on' : '' }))) : null,
    o.etapa !== 'perdido' ? el('div', { class: 'stepper-l' }, el('span', null, 'Prospecção'), el('span', null, 'Fechamento')) : null,
    encerrada(o) ? null : botoesRua(empresa(o.empresaId)),
    el('div', { class: 'acts', style: { marginBottom: '16px' } },
      botoesDesfecho(o), encerrada(o) ? null : btn('Registrar contato', () => formContato(o._id), 'w', { icone: 'tel' }), btn('Editar', () => formOportunidade(o._id), 'w', { icone: 'lapis' }), mover,
      btn('Agendar visita', () => formVisita(null, { empresaId: o.empresaId, oportunidadeId: o._id }), 'w', { icone: 'cal' }),
      verDelegar() ? btn('Delegar tarefa', () => formTarefa(null, { carteira: o._carteira, empresaId: o.empresaId, oportunidadeId: o._id }), '', { icone: 'check' }) : null,
      o.propostaLink ? linkExt(o.propostaLink, 'Abrir proposta', 'btn ghost') : null,
      o.etapa === 'ganho' && !S.demo && podeEscrever() ? btn('Nova oportunidade para esta empresa', () => formOportunidade(null, { empresaId: o.empresaId }), 'w', { icone: 'mais', title: 'Contrato fechado: outro produto vira uma nova oportunidade' }) : null,
      podeExclOp(o) ? btn('Excluir', () => excluir('oportunidade', o._id), 'ghost perigo w', { icone: 'lixo' }) : null),
    !podeGanho() && !encerrada(o) ? el('p', { class: 'dica', style: { margin: '0 0 16px' } }, MSG_ALCADA.ganho) : null,
    travado ? el('p', { style: { margin: '0 0 16px' } }, tag('Contrato fechado: só o gestor altera a etapa ou exclui', 'warn')) : null);
  const minis = el('div', { class: 'minis' },
    el('div', null, 'Crédito estimado', el('b', null, brl(o.creditoEstimado))),
    el('div', null, itensDe(o).length > 1 ? 'Honorário' : 'Honorário (' + pct(o.honorarioPct) + ')', el('b', null, brl(o.honorarioEstimado))),
    el('div', null, 'Valor mensal', el('b', null, brl(o.valorMensal))),
    el('div', null, 'Probabilidade', el('b', null, pct(o.probabilidade))),
    el('div', null, 'Ponderado', el('b', null, brl(o.valorPonderado))),
    participantes(o).length ? el('div', null, 'Comissões (total)', el('b', null, brl(o.comissaoTotalEstimada ?? o.comissaoParceiroEstimada))) : null,
    participantes(o).length && o.valorMensal ? el('div', null, 'Comissões mensais', el('b', null, brl(o.comissaoTotalMensal ?? o.comissaoParceiroMensal))) : null);
  const info = dl([
    ['Etapa', et.nome + (o.etapaEm ? ' desde ' + D.fmtData(D.isoParaDia(o.etapaEm)) : '')],
    ['Produtos', itensDe(o).length ? el('div', { class: 'stack', style: { gap: '4px' } }, itensDe(o).map(it => el('div', null, el('b', null, produto(it.teseId)?.nome || it.teseId),
      ` · crédito ${brl(it.creditoEstimado)} · ${pct(it.honorarioPct)} · honorário ${brl(it.honorarioManual ? it.honorarioEstimado : D.round2((Number(it.creditoEstimado) || 0) * (Number(it.honorarioPct) || 0) / 100))}` + (Number(it.valorMensal) ? ` · ${brl(it.valorMensal)}/mês` : '')))) : (o.tese || '')],
    ['Participantes', partsDe(o).length ? el('div', { class: 'stack', style: { gap: '4px' } }, partsDe(o).map(p => el('div', null, el('span', { style: { color: 'var(--mut)' } }, (ROT_PAPEL_P[p.papel] || 'Parceiro') + ': '),
      lk(nomeParc(p.parceiroId) || '(removido)', () => abrirPainel('parceiro', p.parceiroId)), ` · ${pct(p.comissaoPct)} · ${brl(p.comissaoEstimada ?? D.round2((Number(o.honorarioEstimado) || 0) * (Number(p.comissaoPct) || 0) / 100))}`))) : 'Sem parceiro'],
    gestor() ? ['Executivo', nomeExec(o._carteira)] : null,
    ['Previsão de fechamento', o.previsaoFechamento ? D.fmtData(o.previsaoFechamento) : ''],
    ['Proposta', o.propostaLink ? linkExt(o.propostaLink, 'Abrir proposta') : ''], ['Valor da proposta', o.propostaValor ? brl(o.propostaValor) : ''],
    ['Próxima ação', o.proximaAcao ? el('span', null, o.proximaAcao + (o.proximaAcaoData ? ' – ' + D.fmtData(o.proximaAcaoData) : ''), o.proximaAcaoData && o.proximaAcaoData < D.hojeISO() && etapa(o.etapa).aberta !== false && o.etapa !== 'ganho' && o.etapa !== 'perdido' ? el('span', { class: 'venc' }, ' · vencida ' + quandoRel(o.proximaAcaoData, D.hojeISO())) : null) : ''],
    ['Último contato', acomp().ultimoContato(o) ? D.fmtData(acomp().ultimoContato(o)) + (o.ultimoContato && acomp().ultimoContato(o) === o.ultimoContatoEm ? ' – ' + o.ultimoContato : '') : ''],
    ['Fechamento', o.dataFechamento ? D.fmtData(o.dataFechamento) : ''], ['Perda', o.dataPerda ? D.fmtData(o.dataPerda) : ''],
    ['Motivo da perda', [o.motivoPerda, o.motivoPerdaTexto].filter(Boolean).join(' – ')],
    o.motivoEtapaInicial ? ['Criada nesta etapa porque', o.motivoEtapaInicial] : null, ['Observações', o.observacoes]]);
  const vs = ST().visitas.filter(v => v.oportunidadeId === o._id);
  const evs = [...eventosOport(o).map(x => ({ ...x, onClick: null })), ...vs.map(eventoVisita)];
  c.append(head, el('div', { class: 'fbody' }, minis, card('Detalhes', info), card('Histórico', linhaTempo(evs), { cnt: evs.length }), cardHistorico('oportunidades', o._id)));
}
function alertasOp(o) {
  const et = etapa(o.etapa); const h = D.hojeISO(); const out = [];
  if (et.aberta === false || o.etapa === 'ganho' || o.etapa === 'perdido') return out;
  if (acomp().parado(o)) out.push(tag('Parado', 'warn', true));
  if (acomp().semProximaAcao(o)) out.push(tag('Sem próxima ação', 'info', true));
  if (o.previsaoFechamento && o.previsaoFechamento < h) out.push(tag('Previsão vencida', 'bad', true));
  if (o.proximaAcaoData && o.proximaAcaoData < h) out.push(tag('Follow-up vencido', 'bad', true));
  return out;
}
function detVisita(v, c) {
  const ag = v.status === 'Agendada';
  const head = el('div', { class: 'fhead' },
    el('h2', null, 'Visita – ' + nomeEmp(v.empresaId)),
    el('div', { class: 'rs' }, `${DSEML[diaSemana(v.data)]}, ${dt(v.data)}${v.hora ? ' às ' + v.hora : ''} · ${v.tipo || ''}`),
    el('div', { class: 'chips', style: { margin: '10px 0' } }, seloStatus(v.status, v.data)),
    el('div', { class: 'acts', style: { marginBottom: '16px' } },
      ag ? btn('Registrar resultado', () => formConcluir(v._id), 'pri w', { icone: 'check' }) : null,
      ag ? btn('Reagendar', () => formReagendar(v._id), 'w') : null,
      ag ? btn('Cancelar visita', () => formCancelar(v._id), 'w') : null,
      ag ? btn('Editar', () => formVisita(v._id), 'ghost w', { icone: 'lapis' }) : null,
      podeExcl() ? btn('Excluir', () => excluir('visita', v._id), 'ghost perigo w', { icone: 'lixo' }) : null));
  head.querySelector('.acts').before(ruaDaVisita(v.empresaId, v.tipo) || '');
  c.append(head, el('div', { class: 'fbody' }, card('Detalhes', dl([['Empresa', lk(nomeEmp(v.empresaId), () => abrirPainel('empresa', v.empresaId))],
    ['Data', dt(v.data) + (v.hora ? ' às ' + v.hora : '')], ['Tipo', v.tipo], ['Status', v.status],
    ['Oportunidade', v.oportunidadeId && oport(v.oportunidadeId) ? lk(oport(v.oportunidadeId).titulo || 'Abrir', () => abrirPainel('oportunidade', v.oportunidadeId)) : ''],
    gestor() ? ['Executivo', nomeExec(v._carteira)] : null, ['Endereço', empresa(v.empresaId)?.endereco],
    ['Objetivo', v.objetivo], ['Local', /^https?:\/\//i.test(v.local || '') ? linkExt(v.local, v.local) : v.local],
    ['Resultado', v.resultado], ['Próximo passo', v.proximoPasso ? v.proximoPasso + (v.proximoPassoData ? ' – ' + D.fmtData(v.proximoPassoData) : '') : ''],
    ['Motivo do cancelamento', v.motivoCancelamento],
    ['Reagendada para', v.reagendadaPara && visita(v.reagendadaPara) ? lk(dt(visita(v.reagendadaPara).data), () => abrirPainel('visita', v.reagendadaPara)) : '']]))));
}
function detParceiro(p, c) {
  const linhas = R.linhasOportunidades(ST(), { executivo: exec(), parceiroId: p._id }).map(l => {
    const o = oport(l.id), meus = o ? partsDe(o).filter(x => x.parceiroId === p._id) : [];
    if (meus.length && o && Array.isArray(o.participantes) && o.participantes.length) {
      return { ...l, papelNome: meus.map(x => ROT_PAPEL_P[x.papel] || 'Parceiro').join(' + '),
        comissaoDela: D.round2(meus.reduce((sm, x) => sm + (Number(x.comissaoEstimada ?? D.round2((Number(o.honorarioEstimado) || 0) * (Number(x.comissaoPct) || 0) / 100)) || 0), 0)) };
    }
    const pap = l.parceiroId === p._id ? 'parceiro' : l.subparceiroId === p._id ? 'subparceiro' : 'indicador';
    const com = pap === 'parceiro' ? l.comissaoParceiroEstimada : pap === 'subparceiro' ? l.comissaoSubparceiroEstimada : l.comissaoIndicadorEstimada;
    return { ...l, papelNome: CAT_NOME[pap].replace(' de negócio', ''), comissaoDela: Number(com) || 0 };
  });
  const filhos = ST().parceiros.filter(x => catParc(x) === 'subparceiro' && x.parceiroPaiId === p._id);
  const abertas = linhas.filter(l => etapa(l.etapa).aberta !== false && l.etapa !== 'ganho' && l.etapa !== 'perdido');
  const ganhas = linhas.filter(l => l.etapa === 'ganho');
  const soma = (ls, k) => D.round2(ls.reduce((s, l) => s + (Number(l[k]) || 0), 0));
  const indic = ST().empresas.filter(e => e.parceiroOrigemId === p._id && daCarteira(e));
  const head = el('div', { class: 'fhead' },
    el('h2', null, p.nome),
    el('div', { class: 'rs' }, [p.empresa, [p.municipio, p.uf].filter(Boolean).join('/')].filter(Boolean).join(' · ')),
    el('div', { class: 'chips', style: { margin: '10px 0' } }, tagCat(p), p.tipo ? tag(p.tipo) : null,
      catParc(p) === 'subparceiro' && p.parceiroPaiId ? el('span', { class: 'tag' }, 'Ligado a ', lk(nomeParc(p.parceiroPaiId) || '(removido)', () => abrirPainel('parceiro', p.parceiroPaiId))) : null, p.ativo === false ? tag('Inativo', 'bad', true) : tag('Ativo', 'ok', true), tag('Comissão padrão ' + pct(p.comissaoPct))),
    el('div', { class: 'acts', style: { marginBottom: '16px' } }, (S.demo || D.podeEditarParceiro(p)) ? btn('Editar', () => formParceiro(p._id), 'pri w', { icone: 'lapis' }) : null,
      btn('Nova oportunidade', () => formOportunidade(null, catParc(p) === 'parceiro' ? { parceiroId: p._id } : catParc(p) === 'subparceiro' ? { subparceiroId: p._id } : { indicadorId: p._id }), 'w', { icone: 'mais' }),
      D.linkWhatsApp(p.telefone) ? linkExt(D.linkWhatsApp(p.telefone), 'WhatsApp', 'btn') : null,
      podeExclParc() ? btn('Excluir', () => excluir('parceiro', p._id), 'ghost perigo w', { icone: 'lixo' })
        : (p.ativo !== false && (S.demo || D.podeEditarParceiro(p)) ? btn('Inativar', () => inativarParceiro(p._id), 'ghost w', { title: 'Só o gestor exclui parceiros; inativar tira o parceiro das novas oportunidades.' }) : null)));
  c.append(head, el('div', { class: 'fbody' },
    el('div', { class: 'minis' },
      el('div', null, 'Empresas indicadas', el('b', null, String(indic.length))),
      el('div', null, 'Abertas', el('b', null, String(abertas.length))),
      el('div', null, 'Pipeline ponderado', el('b', null, brl(soma(abertas, 'valorPonderado')))),
      el('div', null, 'Contas fechadas', el('b', null, String(ganhas.length))),
      el('div', null, 'Honorário gerado', el('b', null, brl(soma(ganhas, 'honorarioEstimado')))),
      el('div', null, 'Mensal fechado', el('b', null, brl(soma(ganhas, 'valorMensal')))),
      el('div', null, 'Comissão prevista', el('b', null, brl(soma(ganhas, 'comissaoDela'))))),
    card('Contas e oportunidades', tabela([{ chave: 'empresa', titulo: 'Empresa' }, { chave: 'tese', titulo: 'Produtos' }, { chave: 'etapaNome', titulo: 'Etapa' }, { chave: 'papelNome', titulo: 'Papel' }, gestor() && !exec() ? { chave: 'executivo', titulo: 'Executivo' } : null,
      { chave: 'honorarioEstimado', titulo: 'Honorário', tipo: 'moeda' }, { chave: 'valorMensal', titulo: 'Mensal', tipo: 'moeda' }, { chave: 'comissaoDela', titulo: 'Comissão', tipo: 'moeda' }].filter(Boolean),
    linhas, l => abrirPainel('oportunidade', l.id), 'Nenhuma oportunidade com este parceiro.'), { flush: true, cnt: linhas.length, extra: botoesCSV('parceiro', () => R.gerarCSV(linhas, [...R.COLUNAS.oportunidades, { chave: 'papelNome', titulo: 'Papel de ' + p.nome, tipo: 'texto' }, { chave: 'comissaoDela', titulo: 'Comissão de ' + p.nome + ' (R$)', tipo: 'moeda' }]), D.hojeISO().slice(0, 7)) }),
    filhos.length ? card('Subparceiros ligados', el('div', { class: 'lista' }, filhos.map(x => el('div', { class: 'item' },
      el('button', { type: 'button', class: 'main', onclick: () => abrirPainel('parceiro', x._id) }, el('strong', null, x.nome), el('span', { class: 'sub' }, [x.empresa, 'comissão ' + pct(x.comissaoPct)].filter(Boolean).join(' · ')))))), { flush: true, cnt: filhos.length }) : null,
    card('Contato', dl([['Escritório / empresa', p.empresa], ['Telefone', p.telefone ? el('span', null, el('a', { href: D.linkLigar(p.telefone) }, D.fmtTelefone(p.telefone)), D.linkWhatsApp(p.telefone) ? [' · ', linkExt(D.linkWhatsApp(p.telefone), 'WhatsApp')] : null) : ''],
      ['E-mail', p.email], ['Cidade', [p.municipio, p.uf].filter(Boolean).join('/')], ['Comissão padrão', pct(p.comissaoPct)], ['Observações', p.observacoes]]))));
  if (podeHist()) c.lastChild.append(cardHistorico('parceiros', p._id));
}

// ───────────────────────── na rua: Ligar, WhatsApp e Mapa ─────────────────────────
// Um telefone: vai direto. Vários: escolhe. Nenhum: oferece cadastrar. WhatsApp só com número completo (DDD + número).
function botoesRua(emp, { mapa = true, cls = '' } = {}) {
  if (!emp) return null;
  const tels = D.telefonesDe(emp), zaps = tels.filter(t => D.linkWhatsApp(t.tel)), nome = D.nomeEmpresa(emp);
  const um = (rot, icone, lista, link, fora) => {
    if (lista.length === 1) return el('a', { class: 'btn sm', href: link(lista[0].tel), 'aria-label': `${rot}: ${nome}`, title: `${lista[0].rotulo} · ${D.fmtTelefone(lista[0].tel)}`, ...(fora ? { target: '_blank', rel: 'noopener' } : {}) }, ico(icone), rot);
    return btn(rot, ev => abrirMenu(ev.currentTarget, [], { conteudo: el('div', { class: 'esc-tel' }, el('div', { class: 'mh' }, rot + ' para quem?'),
      lista.map(t => el('a', { href: link(t.tel), role: 'menuitem', onclick: () => fecharMenu(), ...(fora ? { target: '_blank', rel: 'noopener' } : {}) }, ico(icone), el('span', null, el('b', null, t.rotulo), el('small', null, D.fmtTelefone(t.tel)))))) }), 'sm', { icone, 'aria-haspopup': 'menu', 'aria-label': `${rot}: ${nome}` });
  };
  const m = mapa ? D.linkMapa(emp) : '';
  return el('div', { class: 'rua ' + cls },
    tels.length ? um('Ligar', 'tel', tels, D.linkLigar, false) : btn('Cadastrar telefone', () => formTelefone(emp._id), 'sm w', { icone: 'tel' }),
    zaps.length ? um('WhatsApp', 'msg', zaps, D.linkWhatsApp, true) : null,
    m ? el('a', { class: 'btn sm', href: m, target: '_blank', rel: 'noopener', 'aria-label': 'Mapa: ' + nome, title: emp.endereco || 'Procura pelo nome e a cidade' }, ico('pin'), 'Mapa') : null);
}
const ruaDaVisita = (empresaId, tipo) => botoesRua(empresa(empresaId), { mapa: !tipo || tipo === 'Presencial' });
function formTelefone(id, ctx = null) {
  const e = empresa(id);
  if (!e) return aviso('Empresa', TRAD.nao_encontrado);
  novoForm();
  const corpo = el('div', { class: 'grid' }, el('p', { class: 'full', style: { margin: 0 } }, el('strong', null, D.nomeEmpresa(e))),
    campo({ k: 'telefone', l: 'Telefone / WhatsApp', t: 'tel', req: true, full: true }, ''), campo({ k: 'nome', l: 'De quem é (opcional)', max: 80, full: true, ph: 'Ex.: João, financeiro' }, ''));
  return modalForm({ titulo: 'Cadastrar telefone', kind: 'telefone', id, ctx, corpo, tamanho: 'sm', onSalvar: async form => {
    const r = lerRaw(corpo);
    if (!D.foneCompleto(r.telefone)) { setErros(form, { telefone: 'Telefone incompleto: informe o DDD e o número.' }); return false; }
    return await D.adicionarTelefone(id, { telefone: r.telefone, nome: r.nome.trim() }) ?? true;
  } });
}
// Próxima ação cumprida (ligação, mensagem, material enviado…): conta como contato e já pede o próximo passo.
function formContato(id, ctx = null) {
  const o = oport(id);
  if (!o) return aviso('Oportunidade', TRAD.nao_encontrado);
  novoForm();
  const novo = o.etapa === 'prospeccao';
  const fData = chipsDatas(campo({ k: 'proximaAcaoData', l: 'Data da próxima ação', t: 'date', full: true }, ''));
  const corpo = el('div', { class: 'grid' }, el('p', { class: 'full', style: { margin: 0 } }, el('strong', null, nomeEmp(o.empresaId)), o.proximaAcao ? ' · combinado: ' + o.proximaAcao + (o.proximaAcaoData ? ' (' + D.fmtData(o.proximaAcaoData) + ')' : '') : ''),
    campo({ k: 'feito', l: 'O que foi feito', t: 'textarea', req: true, max: 200, full: true, ph: 'Ex.: liguei para o João, vai mandar os SPEDs' }, ''),
    campo({ k: 'proximaAcao', l: 'Próxima ação', max: 200, full: true, ph: 'Ex.: ligar de novo', dica: 'Sem próxima ação, o negócio volta para as pendências.' }, ''), fData,
    novo ? campo({ k: 'avancar', l: `Mover para "${etapa('primeiro_contato').nome}"`, t: 'check', full: true }, true) : null);
  return modalForm({ titulo: 'Registrar contato', kind: 'contato', id, ctx, corpo, tamanho: 'sm', rotulo: 'Salvar contato', onSalvar: async form => {
    const r = lerRaw(corpo);
    try { return await D.registrarContato(id, { feito: r.feito.trim(), proximaAcao: r.proximaAcao.trim(), proximaAcaoData: r.proximaAcaoData, etapa: novo && r.avancar ? 'primeiro_contato' : null }); }
    catch (e) { if (e?.code !== 'validacao') throw e; setErros(form, errosDe(e), 'Confira os campos destacados.'); return false; }
  } });
}
// lista aberta por cima da tela (pendências iguais, primeiros contatos); acompanha os dados enquanto está aberta
function modalLista(titulo, pegar, linha, dica = '') {
  let lim = 50;
  const box = el('div', { class: 'lista no-modal' });
  const m = abrirModal({ titulo, corpo: el('div', null, dica ? el('p', { class: 'dica', style: { marginTop: 0 } }, dica) : null, box), tamanho: 'md', rodape: [btn('Fechar', () => m.fechar(), 'pri')] });
  m.atualizar = () => { const ls = pegar(); box.replaceChildren(...(ls.length ? ls.slice(0, lim).map(x => linha(x, () => m.fechar())) : [el('div', { class: 'vazio' }, 'Nada mais nesta lista.')]),
    ...(ls.length > lim ? [el('div', { class: 'tmais' }, btn(`Mostrar mais (${ls.length - lim})`, () => { lim += 50; m.atualizar(); }, 'sm ghost'))] : [])); };
  m.atualizar();
  return m;
}
// próximo passo com data (Agenda e Início)
function itemAcao(a, { comExec = gestor() && !exec() } = {}) {
  const at = a.data < D.hojeISO();
  return el('div', { class: 'item acao-it', 'data-acao': a.id },
    el('button', { type: 'button', class: 'main', onclick: () => abrirPainel(a.tipo, a.id) }, el('strong', null, a.empresa), el('span', { class: 'sub' }, [a.texto, semEmp(a.titulo, a.empresa), comExec ? a.executivo : ''].filter(Boolean).join(' · '))),
    at ? tag('Vencido', 'bad', true) : null,
    el('div', { class: 'ia' }, botoesRua(empresa(a.empresaId), { mapa: false }),
      a.tipo === 'oportunidade' ? btn('Feito', () => formContato(a.id), 'sm w', { icone: 'check', 'aria-label': 'Feito: ' + a.empresa }) : btn('Agendar retorno', () => formVisita(null, { empresaId: a.empresaId }), 'sm w')));
}
// muitos primeiros contatos no mesmo dia viram uma linha só, que abre a lista
function linhasAcoes(lista, pegar = () => lista) {
  const pri = lista.filter(a => a.primeiro), junta = pri.length > 3;
  return [...(junta ? [el('div', { class: 'item acao-it' }, el('button', { type: 'button', class: 'main', onclick: () => abrirPrimeiros(pegar) }, el('strong', null, plural(pri.length, 'empresa aguardando primeiro contato', 'empresas aguardando primeiro contato')), el('span', { class: 'sub' }, 'Prazo neste dia')),
    btn('Abrir lista', () => abrirPrimeiros(pegar), 'sm'))] : []), ...lista.filter(a => !junta || !a.primeiro).map(a => itemAcao(a))];
}
function abrirPrimeiros(pegar) { modalLista('Aguardando primeiro contato', () => pegar().filter(a => a.primeiro), (a, fechar) => itemPrimeiro(a, fechar), 'Ligou ou mandou mensagem? Toque em "Registrar contato".'); }
function itemPrimeiro(a, fechar, comExec = gestor() && !exec()) {
  const e = empresa(a.empresaId), h = D.hojeISO();
  return el('div', { class: 'item' }, el('button', { type: 'button', class: 'main', onclick: () => { fechar(); abrirPainel('oportunidade', a.id); } }, el('strong', null, a.empresa),
    el('span', { class: 'sub' }, [[e?.municipio, e?.uf].filter(Boolean).join('/'), a.data ? (a.data < h ? 'prazo venceu ' : 'prazo ') + quandoRel(a.data, h) : 'sem prazo', a.texto && a.texto !== R.ACAO_PRIMEIRO_CONTATO && a.texto !== 'Próxima ação' ? 'Ação: ' + a.texto : '', comExec ? a.executivo : ''].filter(Boolean).join(' · '))),
    el('div', { class: 'ia' }, botoesRua(e, { mapa: false }), btn('Registrar contato', () => formContato(a.id), 'sm w')));
}

// ───────────────────────── itens de lista ─────────────────────────
function seloStatus(s, data) {
  if (s === 'Agendada' && data && data < D.hojeISO()) return tag('Sem resultado', 'bad', true);
  return tag(s, s === 'Realizada' ? 'ok' : s === 'Agendada' ? 'info' : '', true);
}
function acoesVisita(id, status) {
  if (status !== 'Agendada') return null;
  return el('div', { class: 'ia' },
    btn('Registrar resultado', () => formConcluir(id), 'sm w'),
    btn('Reagendar', () => formReagendar(id), 'sm ghost w'),
    btn('Cancelar', () => formCancelar(id), 'sm ghost w'));
}
// LinhaVisita (relatorios.js)
function itemVisita(l, { comData = false } = {}) {
  const sub = [comData ? D.fmtData(l.data) : '', l.hora, l.tipo, l.oportunidade, (gestor() && !exec()) ? l.executivo : ''].filter(Boolean).join(' · ');
  return el('div', { class: 'item' },
    el('button', { type: 'button', class: 'main', onclick: () => abrirPainel('visita', l.id) },
      el('strong', null, l.empresa || nomeEmp(l.empresaId)), el('span', { class: 'sub' }, sub || '—')),
    seloStatus(l.status, l.data), l.status === 'Agendada' ? ruaDaVisita(l.empresaId, l.tipo) : null, acoesVisita(l.id, l.status));
}
function itemVisitaObj(v) {
  return itemVisita({ id: v._id, empresa: nomeEmp(v.empresaId), empresaId: v.empresaId, data: v.data, hora: v.hora, tipo: v.tipo, status: v.status,
    oportunidade: v.oportunidadeId ? (oport(v.oportunidadeId)?.titulo || '') : '', executivo: nomeExec(v._carteira) }, { comData: true });
}

// ───────────────────────── TELA: INÍCIO ─────────────────────────
const semEmp = (t, emp) => { const x = String(t || ''); const suf = ' – ' + (emp || ''); return emp && x.endsWith(suf) ? x.slice(0, -suf.length) : x; };
function kpiCard(rotulo, icone, valor, titulo, rodape) {
  return el('div', { class: 'kpi' }, el('span', { class: 'l' }, el('span', { class: 'ico' }, ico(icone)), rotulo),
    el('b', { class: 'v', title: titulo || '' }, valor), rodape);
}
const TIPOS_PEND = {
  tar: { rot: 'Tarefa vencida', cls: 'bad', ordem: -1 },
  atr: { rot: 'Visita sem resultado', cls: 'bad', ordem: 0 },
  fup: { rot: 'Follow-up vencido', cls: 'bad', ordem: 1 },
  prev: { rot: 'Previsão vencida', cls: 'warn', ordem: 2 },
  par: { rot: 'Parado', cls: 'warn', ordem: 3 },
  sem: { rot: 'Sem próxima ação', cls: 'info', ordem: 4 },
  pri: { rot: 'Primeiro contato', cls: 'info', ordem: 5 },
};
const MIN_IGUAIS = 3;   // a partir de quantas pendências iguais elas viram uma linha só
function pendencias(P, { agrupar = true } = {}) {
  const m = new Map();
  const add = (tipo, chave, base) => {
    let x = m.get(chave);
    if (!x) { x = { ...base, tipos: [], dias: 0 }; m.set(chave, x); }
    x.tipos.push(tipo); x.dias = Math.max(x.dias, Number(base.dias) || 0);
    if (base.texto && !x.texto) x.texto = base.texto;
  };
  const h = D.hojeISO();
  for (const l of P.visitasAtrasadas) add('atr', 'v' + l.id, { tipo: 'visita', id: l.id, empresaId: l.empresaId, empresa: l.empresa, titulo: [l.hora, l.tipo, l.oportunidade].filter(Boolean).join(' · '), data: l.data, dias: D.diasEntre(l.data, h), executivo: l.executivo });
  for (const [k, lista] of [['fup', P.followupsVencidos], ['prev', P.previsaoVencida], ['par', P.parados], ['sem', P.semProximaAcao]])
    for (const a of lista) add(k, (a.tipo === 'visita' ? 'v' : 'o') + a.id, { tipo: a.tipo, id: a.id, empresaId: a.empresaId, empresa: a.empresa, titulo: a.titulo && a.titulo !== a.empresa ? a.titulo : '', etapaNome: a.etapaNome, texto: k === 'par' || k === 'sem' ? '' : a.texto, data: a.data, dias: a.dias, executivo: a.executivo, primeiro: a.primeiro });
  let arr = [...m.values()];
  for (const x of arr) x.tipos.sort((a, b) => TIPOS_PEND[a].ordem - TIPOS_PEND[b].ordem);
  const ord = ls => ls.sort((a, b) => !!b.grupo - !!a.grupo || TIPOS_PEND[a.tipos[0]].ordem - TIPOS_PEND[b.tipos[0]].ordem || b.dias - a.dias);
  ord(arr);
  return agrupar ? ord(agruparPend(arr, P.primeiroContato || [])) : arr;
}
// Iguais viram uma linha: "50 empresas aguardando primeiro contato". Gestor/assistente vendo a equipe: uma linha por executivo e tipo.
// Executivo: juntam-se as que pedem a mesma coisa (primeiro contato, parado, sem próxima ação, mesmo follow-up); o resto fica um a um.
function agruparPend(arr, primeiros) {
  const equipe = gestor() && !exec(), gs = new Map(), fica = [];
  const por = (chave, base, x) => { if (!gs.has(chave)) gs.set(chave, { ...base, itens: [] }); gs.get(chave).itens.push(x); };
  // ação combinada (texto próprio) vencida ou previsão vencida nunca some dentro do grupo: fica à vista, com o próprio texto
  const propria = x => x.tipos.includes('prev') || x.tipos.includes('atr') || (!!x.texto && x.texto !== R.ACAO_PRIMEIRO_CONTATO);
  const soltas = new Set(arr.filter(x => x.primeiro && propria(x)).map(x => x.id)), paradas = new Set(arr.filter(x => x.tipos.includes('par')).map(x => x.id));
  for (const a of primeiros) if (!soltas.has(a.id)) por('pri|' + (equipe ? a.executivo : ''), { tipo0: 'pri', executivo: a.executivo }, a);
  for (const k of [...gs.keys()]) if (gs.get(k).itens.length < MIN_IGUAIS) gs.delete(k);
  for (const x of arr) {
    const t = x.tipos[0];
    if (x.primeiro && !soltas.has(x.id) && gs.has('pri|' + (equipe ? x.executivo : ''))) continue;   // já está na linha do primeiro contato
    if (equipe) por(t + '|' + x.executivo, { tipo0: t, executivo: x.executivo }, x);
    else if (t === 'par' || t === 'sem') por(t, { tipo0: t, executivo: x.executivo }, x);
    else if (t === 'fup' && x.texto) por('fup|' + normBusca(x.texto), { tipo0: 'fup', texto: x.texto, executivo: x.executivo }, x);
    else fica.push(x);
  }
  for (const [chave, g] of gs) {
    if (g.itens.length < MIN_IGUAIS) { fica.push(...g.itens); continue; }
    const venc = g.tipo0 === 'pri' ? g.itens.filter(a => a.data && a.data < D.hojeISO()).length : 0;
    fica.push({ grupo: chave, tipo0: g.tipo0, itens: g.itens, texto: g.texto, vencidos: venc, paradas: g.tipo0 === 'pri' ? g.itens.filter(a => paradas.has(a.id)).length : 0, executivo: g.executivo, dias: Math.max(0, ...g.itens.map(x => Number(x.dias) || 0)), tipos: [g.tipo0 === 'pri' ? (venc ? 'fup' : 'pri') : g.tipo0] });
  }
  return fica;
}
const ROT_GRUPO = { pri: ['empresa aguardando primeiro contato', 'empresas aguardando primeiro contato'], atr: ['visita sem resultado', 'visitas sem resultado'], fup: ['follow-up vencido', 'follow-ups vencidos'],
  prev: ['previsão de fechamento vencida', 'previsões de fechamento vencidas'], par: ['negócio parado', 'negócios parados'], sem: ['negócio sem próxima ação', 'negócios sem próxima ação'] };
function itemGrupoPend(g) {
  const t = TIPOS_PEND[g.tipos[0]], equipe = gestor() && !exec(), frase = plural(g.itens.length, ...ROT_GRUPO[g.tipo0]), titulo = frase[0].toUpperCase() + frase.slice(1);
  const prox = g.tipo0 === 'pri' ? g.itens.map(a => a.data).filter(d => d && d >= D.hojeISO()).sort()[0] : '';
  const sub = [equipe ? g.executivo : '', g.texto ? 'Ação: ' + g.texto : '', g.tipo0 === 'pri' ? [g.vencidos ? plural(g.vencidos, 'com prazo vencido', 'com prazo vencido') : '', g.paradas ? plural(g.paradas, 'parada', 'paradas') : '', prox ? 'próximo prazo ' + D.fmtData(prox) : ''].filter(Boolean).join(', ') : g.dias ? `o mais antigo há ${plural(g.dias, 'dia', 'dias')}` : ''].filter(Boolean).join(' · ');
  const abrir = () => {
    const pegar = () => { const P = R.painelHoje(ST(), D.hojeISO(), { executivo: exec() }); return (pendencias(P).find(x => x.grupo === g.grupo)?.itens) || (g.tipo0 === 'pri' ? P.primeiroContato : pendencias(P, { agrupar: false })).filter(x => g.itens.some(y => y.id === x.id)); };
    const cmp = (a, b) => (a.data || '9').localeCompare(b.data || '9') || String(a.empresa).localeCompare(String(b.empresa), 'pt-BR');
    modalLista(titulo + (equipe ? ' · ' + g.executivo : ''), () => g.tipo0 === 'pri' ? pegar().slice().sort(cmp) : pegar(), (x, fechar) => g.tipo0 === 'pri' ? itemPrimeiro(x, fechar, false) : itemPend(x, fechar),
      g.tipo0 === 'pri' ? 'Ligou ou mandou mensagem? Toque em "Registrar contato": a empresa sai desta lista.' : '');
  };
  return el('div', { class: 'item pgrupo', 'data-tipos': g.tipos[0], 'data-grupo': g.tipo0 },
    el('button', { type: 'button', class: 'main', onclick: abrir }, g.tipo0 === 'pri' ? el('span', { class: 'tipo chips' }, tag(g.vencidos ? 'Prazo vencido' : 'Primeiro contato', g.vencidos ? 'bad' : 'info')) : el('span', { class: 'tipo chips' }, tag(t.rot, t.cls)),
      el('strong', null, titulo), sub ? el('span', { class: 'sub' }, sub) : null), btn('Abrir lista', abrir, 'sm'));
}
function itemPend(x, fechar = null) {
  if (x.grupo) return itemGrupoPend(x);
  const abrir = () => { fechar?.(); abrirAlvo(); };
  const abrirAlvo = () => x.tipo === 'tarefa' ? (irRota('#tarefas')) : abrirPainel(x.tipo === 'visita' ? 'visita' : 'oportunidade', x.id);
  const t0 = x.tipos[0];
  const sub = [semEmp(x.titulo, x.empresa), x.etapaNome, x.texto ? 'Ação: ' + x.texto : '', (gestor() && !exec()) ? x.executivo : ''].filter(Boolean).join(' · ');
  let acao;
  if (t0 === 'tar') acao = gestor() ? btn('Ver tarefas', () => { irRota('#tarefas'); }, 'sm') : btn('Concluir', () => formConcluirTarefa(x.id), 'sm pri');
  else if (t0 === 'atr') acao = btn('Registrar resultado', () => formConcluir(x.id), (x.primeiro ? 'sm pri w' : 'sm w'));
  else if (x.tipo === 'visita') { const vv = visita(x.id); acao = btn('Agendar retorno', () => formVisita(null, { empresaId: vv?.empresaId || '', oportunidadeId: vv?.oportunidadeId || '' }), 'sm w'); }
  else acao = t0 === 'fup' || t0 === 'par' ? btn('Registrar contato', () => formContato(x.id), 'sm w') : btn(t0 === 'sem' ? 'Definir ação' : 'Atualizar', () => formOportunidade(x.id), 'sm w');
  const quando = t0 === 'sem' ? (x.dias ? `sem contato há ${x.dias} d` : '') : t0 === 'par' ? `${x.dias} dias parado` : x.data ? quandoRel(x.data, D.hojeISO()) : '';
  return el('div', { class: 'item', 'data-tipos': x.tipos.join(' ') },
    el('button', { type: 'button', class: 'main', onclick: abrir }, el('span', { class: 'tipo chips' }, x.tipos.slice(0, 3).map(t => tag(TIPOS_PEND[t].rot, TIPOS_PEND[t].cls))),
      el('strong', null, x.empresa || '—'), sub ? el('span', { class: 'sub' }, sub) : null),
    quando ? el('span', { class: 'quando' }, quando) : null, el('div', { class: 'ia' }, botoesRua(empresa(x.empresaId), { mapa: false }), acao));
}
function saudacao() { const h = new Date().getHours(); return h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'; }
function bancoVazio() {
  if (S.demo) return false;
  const st = ST();
  return carregadoCol('empresas', 'oportunidades', 'visitas') && !st.empresas.length && !st.oportunidades.length && !st.visitas.length;
}
function telaInicio() {
  const h = D.hojeISO();
  const P = S.ph || R.painelHoje(ST(), h, { executivo: exec() });
  const nome = (me() ? nomeExec(me().id) : '').split(' ')[0];
  const ex = exec();
  const sub = `${DSEML[diaSemana(h)]}, ${Number(h.slice(8, 10))} de ${MESES[Number(h.slice(5, 7)) - 1]} de ${h.slice(0, 4)}` + (gestor() ? ' · ' + (ex ? 'carteira de ' + nomeExec(ex) : 'todos os executivos') : '');
  const head = el('div', { class: 'phead saud' }, el('div', { class: 'tt' }, el('h1', null, `${saudacao()}${nome ? ', ' + nome : ''}`), el('div', { class: 'sub' }, sub)),
    el('div', { class: 'acts' },
      gestor() ? el('select', { id: 'ini-exec', class: 'fsel' + (ex ? ' on' : ''), 'aria-label': 'Executivo', onchange: ev => { S.exec = ev.target.value || null; render(); } }, opcoes(carteirasAtivas().map(c => [c.uid, c.nome]), ex || '', 'Equipe toda')) : null,
      btn('Agendar visita', () => formVisita(null, { data: h }), 'w', { icone: 'cal' }),
      btn('Nova empresa', () => formEmpresa(null, { carteira: ex }), 'pri w', { icone: 'mais' })));
  if (bancoVazio()) {
    return el('div', null, head, el('div', { class: 'boas' }, card(null, el('div', null,
      el('h2', null, 'Seu CRM está pronto'),
      el('p', { style: { color: 'var(--mut)', margin: 0 } }, 'Ainda não há empresas, oportunidades ou visitas. Comece cadastrando, ou veja como tudo fica preenchido com dados de exemplo.'),
      el('ol', null, el('li', null, 'Cadastre os parceiros que indicam clientes (contadores, representantes).'),
        el('li', null, 'Cadastre a empresa pelo CNPJ – os dados da Receita vêm depois, em lote.'),
        el('li', null, 'Crie a oportunidade com as estimativas e acompanhe no funil.'),
        el('li', null, 'Agende e registre as visitas: o relatório do mês sai sozinho.')),
      el('div', { class: 'acts' }, btn('Cadastrar empresa', () => formEmpresa(null, { carteira: exec() }), 'pri w', { icone: 'predio' }),
        btn('Cadastrar parceiro', () => formParceiro(), 'w', { icone: 'aperto' }),
        btn('Ver com dados de exemplo', () => entrarDemo(), 'ghost', { icone: 'play' }))))));
  }
  // agenda de hoje (linha do tempo)
  const acoesH = P.acoesHoje || [];
  const tl = P.visitasHoje.length ? el('div', { class: 'lista tl' }, P.visitasHoje.map(l => el('div', { class: 'item' },
    el('span', { class: 'hora' }, l.hora || '—'), el('span', { class: 'barra' }),
    el('div', { class: 'corpo' }, el('button', { type: 'button', class: 'main', onclick: () => abrirPainel('visita', l.id) },
      el('strong', null, l.empresa), el('span', { class: 'sub' }, [l.tipo, semEmp(l.oportunidade, l.empresa) || l.objetivo, (gestor() && !ex) ? l.executivo : ''].filter(Boolean).join(' · '))),
    ruaDaVisita(l.empresaId, l.tipo), acoesVisita(l.id, l.status)))))
    : acoesH.length ? el('div', { class: 'vazio' }, 'Nenhuma visita para hoje.') : vazioBonito(vz('Nenhuma visita para hoje', 'visitas'), 'Aproveite para agendar as próximas.', { icone: 'cal', neutro: true });
  const amanha = P.visitasAmanha.length ? el('div', { id: 'h-am' }, el('div', { class: 'subt' }, 'Amanhã', el('span', { class: 'cnum' }, String(P.visitasAmanha.length))),
    el('div', { class: 'lista' }, P.visitasAmanha.map(l => el('div', { class: 'item' }, el('button', { type: 'button', class: 'main', onclick: () => abrirPainel('visita', l.id) },
      el('strong', null, l.empresa), el('span', { class: 'sub' }, [l.hora, l.tipo, (gestor() && !ex) ? l.executivo : ''].filter(Boolean).join(' · '))))))) : el('div', { id: 'h-am' });
  const passosH = acoesH.length ? el('div', { id: 'h-passos' }, el('div', { class: 'subt' }, 'Próximos passos de hoje', el('span', { class: 'cnum' }, String(acoesH.length))), el('div', { class: 'lista' }, linhasAcoes(acoesH, () => R.acoesComData(ST(), { executivo: exec(), de: D.hojeISO(), ate: D.hojeISO() })))) : null;
  const cAgenda = card('Agenda de hoje', [tl, passosH, amanha], { id: 'h-hoje', flush: true, cnt: P.visitasHoje.length + acoesH.length, extra: el('a', { href: '#agenda', class: 'link' }, 'Abrir agenda') });
  // pendências (lista única priorizada)
  const M = R.painelMacro(ST(), h, { executivo: ex, P, extras: extrasG() });
  const todasP = pendencias(P, { agrupar: !S.pendTipo });   // tarefa vencida aparece no cartão Tarefas
  const pend = S.pendTipo ? todasP.filter(x => x.tipos.includes(S.pendTipo)) : todasP;
  const LIM = 5;
  const vis = S.pendTodas ? pend : pend.slice(0, LIM);
  if (pend[0] && pend[0].tipos[0] === 'atr') pend[0].primeiro = true;
  // tarefas delegadas: executivo vê as dele (com Concluir); gestor/assistente vê as abertas da equipe
  const abertasT = tarefas().filter(t => t.status === 'aberta' && (!ex || t._carteira === ex)).sort((a, b) => (a.prazo || '').localeCompare(b.prazo || ''));
  const minhasT = extrasG().filter(t => t.status === 'aberta').sort((a, b) => (a.prazo || '9').localeCompare(b.prazo || '9'));
  const cTar = (abertasT.length || gestor()) ? card(dono() ? 'Tarefas' : gestor() ? 'Tarefas da equipe' : 'Tarefas delegadas', abertasT.length || minhasT.length
    ? el('div', { class: 'lista' }, minhasT.slice(0, 2).map(t => itemTarefaG(t, { marcar: true })), abertasT.slice(0, gestor() ? 3 : abertasT.length).map(t => itemTarefa(t, { comExecutivo: gestor() && !ex })),
      gestor() && (abertasT.length > 3 || minhasT.length > 2) ? el('div', { class: 'mais', style: { padding: '10px 20px' } }, el('a', { href: '#tarefas', class: 'link' }, `Ver todas (${abertasT.length + minhasT.length})`)) : null)
    : vazioBonito('Nenhuma tarefa aberta', 'Delegue tarefas aos executivos; elas aparecem no Início deles.', { icone: 'check', neutro: true, acoes: verDelegar() ? [btn('Delegar tarefa', () => formTarefa(null, { carteira: ex || '' }), 'sm')] : [] }),
    { id: 'h-tar', flush: true, cnt: abertasT.length + minhasT.length, extra: gestor() ? el('a', { href: '#tarefas', class: 'link' }, 'Abrir tarefas') : null }) : null;
  const verTodas = () => { S.pendTipo = ''; render(); };
  const faixa = S.pendTipo ? el('div', { class: 'filtrado', role: 'status' }, ico('filtro'), el('span', null, 'Mostrando só ', el('strong', null, 'negócios parados'), todasP.length > pend.length ? `. Há mais ${plural(todasP.length - pend.length, 'pendência', 'pendências')}.` : '.'), btn('Ver todas', verTodas, 'sm')) : null;
  const cPend = card(S.pendTipo ? 'Negócios parados' : 'Pendências', [faixa, pend.length ? el('div', { class: 'lista pend' }, vis.map(itemPend),
    pend.length > LIM ? el('div', { class: 'mais' }, btn(S.pendTodas ? 'Mostrar menos' : `Ver todas (${pend.length})`, () => { S.pendTodas = !S.pendTodas; render(); }, 'sm ghost')) : null)
    : S.pendTipo ? vazioBonito(vz('Nenhum negócio parado', 'oportunidades'), todasP.length ? 'Mas há outras pendências: toque em "Ver todas".' : null)
    : vazioBonito(vz('Tudo em dia', 'oportunidades', 'visitas'), 'Nenhuma visita sem resultado, follow-up vencido ou negócio parado.')], { id: 'h-pend', flush: true, cnt: pend.length });
  // alterações feitas pela assistente na carteira de quem está logado (executivo dono / gestor na própria carteira)
  const cAlt = blocoAlteracoes();
  // conflitos (gestor)
  const cConf = gestor() && P.conflitosCnpj.length ? card('Conflitos de CNPJ', el('div', { class: 'lista' }, P.conflitosCnpj.map(cf => el('div', { class: 'item' },
    el('div', { style: { flex: '1 1 200px' } }, el('strong', { class: 'num' }, D.fmtCnpj(cf.cnpj)),
      el('div', { class: 'ia', style: { marginTop: '6px' } }, cf.empresas.map(x => btn(`${x.nome} · ${x.executivo}`, () => abrirPainel('empresa', x.id), 'sm'))))))),
  { id: 'h-conf', flush: true, cnt: P.conflitosCnpj.length }) : null;
  // ranking (gestor, todos)
  const rel = dono() && !ex ? R.relatorioMensal(ST(), { ano: Number(h.slice(0, 4)), mes: Number(h.slice(5, 7)), executivo: null, hoje: h }) : null;
  const cRank = rel ? card('Ranking do mês', el('div', { class: 'rank' }, (rel.porExecutivo || []).filter(x => x.visitas || x.fechados || x.pipelineAbertas || x.perdidos).map((x, i) => el('button', { type: 'button', class: 'rk', title: `Ver só ${x.nome}. Honorário ${brl(x.honorarioFechado)} · mensal ${brl(x.mensalFechado)}`, onclick: () => { S.exec = x.executivo; render(); scrollTo(0, 0); } },
    el('span', { class: 'pos' }, String(i + 1)),
    el('span', { class: 'nm' }, x.nome, el('small', null, `${plural(x.fechados, 'contrato', 'contratos')} · ${plural(x.visitasRealizadas, 'visita', 'visitas')}`)),
    el('span', { class: 'vl' }, curto(x.honorarioFechado), el('small', null, 'honorário'))))), { id: 'h-rank', flush: true }) : null;
  const irPara = id => requestAnimationFrame(() => $('#' + id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  const num5 = (k, rot, icone, valor, rodape, ir, ruim = false) => el('button', { type: 'button', class: 'kpi kbt', 'data-m': k, onclick: ir }, el('span', { class: 'l' }, el('span', { class: 'ico' }, ico(icone)), rot),
    el('b', { class: 'v' }, String(valor)), el('span', { class: 'd' + (ruim ? ' venc' : '') }, rodape));
  const macro = el('div', { class: 'kpis k5', 'aria-label': 'Resumo' },
    num5('neg', 'Em andamento', 'funil', M.negociacao, curto(M.negociacaoValor) + ' em honorários', () => { irRota('#funil'); }),
    num5('fec', 'Fechados no mês', 'trofeu', M.fechados, curto(M.fechadosValor) + ' em honorários', () => { Object.assign(S.rel, { tipo: 'mes', ano: Number(h.slice(0, 4)), mes: Number(h.slice(5, 7)) }); irRota('#relatorios'); }),
    num5('vis', 'Próximas visitas', 'cal', M.visitas, M.visitasHoje ? `em 7 dias · ${n0(M.visitasHoje)} hoje` : 'em 7 dias', () => { Object.assign(S.vis, { modo: 'lista', status: 'Agendada', de: h, ate: M.visitasAte }); irRota('#agenda'); }),
    num5('tar', 'Tarefas abertas', 'check', M.tarefas, M.tarefasVencidas ? plural(M.tarefasVencidas, 'vencida', 'vencidas') : 'nenhuma vencida', () => { if (gestor()) { S.tar = { f: 'abertas', aba: 'todas' }; irRota('#tarefas'); } else irPara('h-tar'); }, !!M.tarefasVencidas),
    num5('par', 'Negócios parados', 'relogio', M.parados, M.parados ? 'sem novidade há dias' : 'tudo andando', () => { S.pendTipo = 'par'; render(); irPara('h-pend'); }, !!M.parados));
  return el('div', null, head, macro,
    el('div', { class: 'grid2 ini' }, el('div', { class: 'stack' }, cAgenda, cTar), el('div', { class: 'stack' }, cPend, cAlt, cConf, cRank)));
}
// ───────── alterações da assistente (auditoria) ─────────
const ROT_TAB_ALT = { empresas: 'empresa', oportunidades: 'oportunidade', visitas: 'visita', parceiros: 'parceiro', delegacoes: 'tarefa', listas_status: 'lista',
  oportunidade_teses: 'produto da oportunidade', oportunidade_participantes: 'participante da oportunidade' };
const ROT_CAMPO = { endereco: 'endereço', ultimoContato: 'contato feito', ultimoContatoEm: 'data do contato', razaoSocial: 'razão social', nomeFantasia: 'nome fantasia', telefone: 'telefone', email: 'e-mail', municipio: 'município', uf: 'UF', segmento: 'segmento',
  regimeTributario: 'regime', contatos: 'contatos', observacoes: 'observações', etapa: 'etapa', probabilidade: 'probabilidade', creditoEstimado: 'crédito estimado',
  honorarioEstimado: 'honorário', valorMensal: 'valor mensal', previsaoFechamento: 'previsão', proximaAcao: 'próxima ação', proximaAcaoData: 'data da próxima ação',
  motivoPerda: 'motivo da perda', parceiroId: 'parceiro', subparceiroId: 'subparceiro', indicadorId: 'indicador', status: 'status', data: 'data', hora: 'hora',
  resultado: 'resultado', proximoPasso: 'próximo passo', motivoCancelamento: 'motivo do cancelamento', objetivo: 'objetivo', titulo: 'título', tese: 'produto', teses: 'produtos', teseId: 'produto', comissaoPct: '% comissão', papel: 'papel', creditoEstimado: 'crédito',
  cnpj: 'CNPJ', cnpjStatus: 'consulta CNPJ', parceiroOrigemId: 'parceiro de origem', cobrancas: 'cobrança', prazo: 'prazo', cnpjs: 'CNPJs', motivo: 'motivo', grupo: 'grupo de empresas' };
const IGN_CAMPO = new Set(['valorPonderado', 'valorMensalPonderado', 'comissaoParceiroEstimada', 'comissaoParceiroMensal', 'comissaoSubparceiroEstimada', 'comissaoSubparceiroMensal',
  'comissaoIndicadorEstimada', 'comissaoIndicadorMensal', 'comissaoTotalEstimada', 'comissaoTotalMensal', 'cnpjFonte', 'cnpjConsultadoEm', 'cnpjErro', 'id', 'carteiraId']);
function nomeRegistroAlt(a) {
  if (a.tabela === 'empresas') return empresa(a.registroId) ? D.nomeEmpresa(empresa(a.registroId)) : (a.depois.razaoSocial || a.depois.nomeFantasia || 'empresa');
  if (a.tabela === 'oportunidades') { const o = oport(a.registroId); return o ? (o.titulo || o.tese) + ' · ' + nomeEmp(o.empresaId) : 'oportunidade'; }
  if (a.tabela === 'visitas') { const v = visita(a.registroId); return v ? 'visita · ' + nomeEmp(v.empresaId) + ' · ' + dt(v.data) : 'visita'; }
  if (a.tabela === 'parceiros') return parceiro(a.registroId)?.nome || a.depois.nome || 'parceiro';
  if (a.tabela === 'delegacoes') return tarefa(a.registroId)?.titulo || a.depois.titulo || 'tarefa';
  if (a.tabela === 'listas_status') return 'lista ' + a.registroId;
  if (a.tabela === 'oportunidade_teses' || a.tabela === 'oportunidade_participantes') {
    const d = { ...a.antes, ...a.depois }, o = oport(d.oportunidadeId);
    const qual = a.tabela === 'oportunidade_teses' ? (produto(d.teseId)?.nome || d.teseId || '') : (nomeParc(d.parceiroId) || '');
    return [qual, o ? nomeEmp(o.empresaId) : ''].filter(Boolean).join(' · ');
  }
  return a.registroId;
}
function resumoAlt(a) {
  const cs = a.campos.filter(k => !IGN_CAMPO.has(k));
  const acao = a.acao === 'criar' ? 'cadastrou' : a.acao === 'descartar' ? 'descartou da' : a.acao === 'remover' ? 'removeu' : 'alterou';
  const det = a.acao === 'descartar' ? `${(a.depois.cnpjs || []).length} CNPJ(s) · motivo: ${a.depois.motivo || ''}`
    : a.acao === 'editar' && cs.length ? cs.slice(0, 5).map(k => ROT_CAMPO[k] || k).join(', ') + (cs.length > 5 ? '…' : '')
    : (a.depois.etapa && a.tabela === 'oportunidades' ? 'etapa ' + etapa(a.depois.etapa).nome + (a.depois.motivoEtapaInicial ? ' · motivo: ' + a.depois.motivoEtapaInicial : '') : '');
  return { acao, det };
}
function abrirAlt(a) {
  if (a.tabela === 'oportunidade_teses' || a.tabela === 'oportunidade_participantes') { const oid = (a.depois.oportunidadeId || a.antes.oportunidadeId); if (oport(oid)) return abrirPainel('oportunidade', oid); }
  const tipo = { empresas: 'empresa', oportunidades: 'oportunidade', visitas: 'visita', parceiros: 'parceiro' }[a.tabela];
  if (tipo && ({ empresa, oportunidade: oport, visita, parceiro })[tipo](a.registroId)) abrirPainel(tipo, a.registroId);
  else if (a.tabela === 'delegacoes') irRota('#tarefas');
}
function itemAlteracao(a, { comCarteira = false } = {}) {
  const { acao, det } = resumoAlt(a);
  const quando = a.em ? D.fmtData(D.isoParaDia(a.em)).slice(0, 5) + ' ' + new Date(a.em).toTimeString().slice(0, 5) : '';
  return el('div', { class: 'item alt', 'data-id': String(a.id) },
    el('button', { type: 'button', class: 'main', onclick: () => abrirAlt(a) },
      el('strong', null, `${(a.porNome || 'Assistente').split(' ')[0]} ${acao} ${ROT_TAB_ALT[a.tabela] || a.tabela}: ${nomeRegistroAlt(a)}`),
      el('span', { class: 'sub' }, [quando, det, comCarteira && a.carteira ? nomeExec(a.carteira) : ''].filter(Boolean).join(' · '))));
}
// ───────── histórico de alterações (gestor): quem, quando, campo, de → para, voltar ─────────
const podeHist = () => dono() && !S.demo && typeof D.historicoRegistro === 'function';
const ROT_HIST = { ...ROT_CAMPO, carteiraId: 'carteira', situacao: 'situação', cnae: 'CNAE', cnaeDescricao: 'descrição do CNAE', porte: 'porte', naturezaJuridica: 'natureza jurídica', anoRegime: 'ano do regime',
  regimeEcf: 'regime ECF', anoEcf: 'ano ECF', simples: 'Simples Nacional', mei: 'MEI', socios: 'sócios', dataIndicacao: 'data da indicação', conflitoCnpj: 'conflito de CNPJ', matrizFilial: 'matriz/filial',
  propostaLink: 'link da proposta', propostaValor: 'valor da proposta', dataFechamento: 'data do fechamento', dataPerda: 'data da perda', motivoPerdaTexto: 'descrição da perda', empresaId: 'empresa', oportunidadeId: 'oportunidade',
  tipo: 'tipo', local: 'local', proximoPassoData: 'data do próximo passo', reagendadaPara: 'reagendada para', nome: 'nome', categoria: 'categoria', parceiroPaiId: 'parceiro principal', empresa: 'escritório/empresa', ativo: 'ativo',
  descricao: 'descrição', prioridade: 'prioridade', comentarioConclusao: 'comentário da conclusão', honorarioPct: '% honorário', honorarioManual: 'honorário digitado à mão', observacao: 'observação', origemListaId: 'lista de origem', origemListaNome: 'lista de origem' };
const MOEDA_HIST = new Set(['creditoEstimado', 'honorarioEstimado', 'valorMensal', 'propostaValor']), PCT_HIST = new Set(['honorarioPct', 'comissaoPct', 'probabilidade']);
function valorHist(k, v) {
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return '(vazio)';
  if (typeof v === 'boolean') return v ? 'sim' : 'não';
  if (MOEDA_HIST.has(k)) return brl(Number(v));
  if (PCT_HIST.has(k)) return pct(Number(v));
  if (k === 'etapa') return etapa(v).nome;
  if (k === 'carteiraId') return nomeExec(v);
  if (k === 'teseId') return produto(v)?.nome || String(v);
  if (k === 'empresaId') return nomeEmp(v);
  if (k === 'oportunidadeId') return oport(v)?.titulo || oport(v)?.tese || '(oportunidade)';
  if (['parceiroId', 'parceiroOrigemId', 'parceiroPaiId'].includes(k)) return nomeParc(v) || '(removido)';
  if (k === 'telefone') return D.fmtTelefone(v);
  if (k === 'cnpj') return D.fmtCnpj(v);
  if (k === 'contatos') return v.map(c => [c.nome, c.cargo, c.telefone ? D.fmtTelefone(c.telefone) : '', c.email].filter(Boolean).join(', ')).join('; ');
  if (Array.isArray(v)) return v.map(x => typeof x === 'object' ? Object.values(x).join(' ') : x).join('; ');
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return D.fmtData(v);
  return String(v);
}
function textoHist(t) {   // texto longo: começa cortado, abre no toque
  if (t.length <= 140) return el('span', { class: 'hv' }, t);
  const sp = el('span', { class: 'hv' }, t.slice(0, 140) + '… '), b = lk('ver tudo', () => { sp.textContent = t; b.remove(); });
  return el('span', null, sp, b);
}
const quandoHist = em => D.fmtData(D.isoParaDia(em)) + ' ' + new Date(em).toTimeString().slice(0, 5);
function cardHistorico(tab, id, aberto = false) {
  if (!podeHist()) return null;
  const ch = tab + '|' + id, H = S.hist?.ch === ch ? S.hist : (S.hist = { ch, itens: null, erro: '', lendo: false, max: 20 });
  const ler = () => { if (H.lendo) return; H.lendo = true; H.erro = ''; D.historicoRegistro(tab, id, { limite: 200 }).then(r => { H.itens = r; }).catch(e => { H.erro = msgErro(e); }).finally(() => { H.lendo = false; if (S.hist === H) renderPainel(); }); };
  if (aberto && !H.itens && !H.erro) ler();
  const voltar = async (h, k) => {
    if (!podeEscrever()) return aviso('Voltar', msgBloq());
    if (!await confirmar('Voltar este valor', [el('span', { class: 'bloco' }, `O campo "${ROT_HIST[k] || k}" volta a ser:`), el('b', { class: 'bloco hv' }, valorHist(k, h.antes[k]))], { ok: 'Voltar este valor' })) return;
    try { await D.voltarValor(h.id, k); }
    catch (e) {
      if (e?.extra?.motivo !== 'valor_mudou') return aviso('Não foi possível voltar', msgErro(e));
      if (!await confirmar('O campo mudou de novo depois', 'Este campo foi alterado outra vez depois desta mudança. Voltar mesmo assim para o valor antigo?', { ok: 'Voltar mesmo assim', perigo: true })) return;
      try { await D.voltarValor(h.id, k, { forcar: true }); } catch (x) { return aviso('Não foi possível voltar', msgErro(x)); }
    }
    toast('Valor voltou'); ler();
  };
  const item = h => {
    const prod = h.tabela === 'oportunidade_teses' ? h.antes.teseId || D.STORE.oportunidades.flatMap(o => o.itens || []).find(i => i._id === h.registroId)?.teseId : '';
    const nome = prod ? valorHist('teseId', prod) : h.antes.titulo || oport(h.registroId)?.titulo || tarefa(h.registroId)?.titulo || (visita(h.registroId) ? 'de ' + dt(visita(h.registroId).data) : '');
    const oQue = tab === h.tabela && h.registroId === id ? '' : [ROT_TAB_ALT[h.tabela] || h.tabela, nome].filter(Boolean).join(' ');
    const acao = h.acao === 'excluir' ? 'excluiu ' + (oQue || 'o registro') : h.acao === 'restaurar' ? 'restaurou a empresa excluída' : 'alterou' + (oQue ? ' ' + oQue : '');
    return el('div', { class: 'hist', 'data-id': String(h.id) }, el('div', { class: 'hq' }, el('b', null, h.porNome || 'Sistema'), ' ' + acao, el('span', { class: 'sub' }, ' · ' + quandoHist(h.em))),
      h.acao !== 'editar' ? null : Object.keys(h.antes).map(k => el('div', { class: 'hc' }, el('div', { class: 'ht' }, el('span', { class: 'hk' }, ROT_HIST[k] || k), ': ', textoHist(valorHist(k, h.antes[k])), ' → ', textoHist(valorHist(k, h.depois[k]))),
        h.volta.includes(k) && !(k === 'cnpj' && !h.antes.cnpj) ? btn('Voltar este valor', () => voltar(h, k), 'sm ghost w') : null)));
  };
  const corpo = H.erro ? el('div', { class: 'geral', role: 'alert' }, H.erro)
    : !H.itens ? (H.lendo ? el('p', { class: 'vazio' }, 'Carregando…') : btn('Ver alterações', () => { ler(); renderPainel(); }, 'sm'))
    : H.itens.length ? el('div', null, H.itens.slice(0, H.max).map(item), H.itens.length > H.max ? btn('Mostrar mais', () => { H.max += 40; renderPainel(); }, 'sm ghost') : null)
    : el('p', { class: 'vazio' }, 'Nenhuma alteração registrada.');
  return card('Histórico de alterações', el('div', null, corpo, H.itens ? el('p', { class: 'dica' }, 'Edições ficam guardadas por 180 dias. Só o gestor vê.') : null), { cls: 'card-hist', cnt: H.itens?.length || null, extra: H.itens ? btn('Atualizar', () => ler(), 'sm ghost') : null });
}

// ───────── empresas excluídas (gestor) ─────────
function telaExcluidos() {
  const X = S.exc || (S.exc = { itens: null, erro: '', lendo: false });
  if (!X.itens && !X.erro && !X.lendo) {
    X.lendo = true;
    D.listarExcluidas().then(r => { X.itens = r; }).catch(e => { X.erro = msgErro(e); }).finally(() => { X.lendo = false; if (S.rota === 'excluidos' && S.exc === X) render(); });
  }
  const restaurar = async x => {
    if (!podeEscrever()) return aviso('Restaurar', msgBloq());
    let cart = null, escolha = null;
    if (!x.carteiraExiste) escolha = el('select', { id: 'exc-cart', 'aria-label': 'Carteira de destino' }, opcoes(carteirasAtivas().map(c => [c.uid, c.nome]), '', 'Escolha a carteira…'));
    const texto = [el('span', { class: 'bloco' }, 'Restaurar ', el('b', null, x.nome), x.oportunidades || x.visitas ? ` com ${plural(x.oportunidades, 'oportunidade', 'oportunidades')} e ${plural(x.visitas, 'visita', 'visitas')}` : '', '?'),
      x.carteiraExiste ? el('span', { class: 'bloco' }, 'Volta para a carteira de ' + (x.carteiraNome || 'origem') + '.') : el('span', { class: 'bloco' }, 'A carteira antiga não existe mais. Para qual vai?', escolha),
      x.cnpjEm ? el('span', { class: 'bloco venc' }, `O CNPJ já foi cadastrado de novo (carteira de ${x.cnpjEm}).`) : null];
    if (!await confirmar('Restaurar empresa', texto, { ok: 'Restaurar' })) return;
    if (escolha) { cart = escolha.value; if (!cart) return aviso('Restaurar', 'Escolha a carteira de destino.'); }
    try {
      const r = await D.restaurarEmpresa(x.id, { carteira: cart }); S.exc = null; render();
      if (r.avisos.length) aviso('Empresa restaurada', r.avisos.join(' ')); else toast('Empresa restaurada');
      abrirPainel('empresa', r.empresaId);
    } catch (e) { aviso('Não foi possível restaurar', msgErro(e)); }
  };
  const linha = x => el('div', { class: 'item exc', 'data-id': String(x.id) },
    el('div', { class: 'main', style: { cursor: 'default' } }, el('strong', null, x.nome), el('span', { class: 'sub' }, [D.fmtCnpj(x.cnpj || ''), [x.municipio, x.uf].filter(Boolean).join('/'), x.carteiraExiste ? 'carteira de ' + x.carteiraNome : ''].filter(Boolean).join(' · ')),
      el('span', { class: 'sub' }, `Excluída por ${x.porNome || 'sistema'} em ${quandoHist(x.em)}` + (x.oportunidades || x.visitas ? ` · ${plural(x.oportunidades, 'oportunidade', 'oportunidades')} e ${plural(x.visitas, 'visita', 'visitas')}` : ' · sem vínculos'))),
    el('div', { class: 'ia' }, btn('Restaurar', () => restaurar(x), 'sm pri w')));
  return el('div', null, el('div', { class: 'phead' }, el('div', { class: 'tt' }, el('h1', null, 'Empresas excluídas'), el('div', { class: 'sub' }, 'Últimos 90 dias. Restaurar traz de volta a empresa com as oportunidades e visitas apagadas junto.')),
    el('div', { class: 'acts' }, btn('Atualizar', () => { S.exc = null; render(); }, 'ghost'))),
    X.erro ? el('div', { class: 'geral', role: 'alert' }, X.erro) : !X.itens ? el('p', { class: 'vazio' }, 'Carregando…')
      : X.itens.length ? el('div', { class: 'card' }, el('div', { class: 'lista' }, X.itens.map(linha))) : el('div', { class: 'card' }, vazioBonito('Nenhuma empresa excluída', 'Nada foi excluído nos últimos 90 dias.', { icone: 'check', neutro: true })));
}
function blocoAlteracoes() {
  if (S.demo || assistente() || !me()) return null;
  const ls = (D.STORE.alteracoes || []);
  if (!ls.length) return null;
  return card('Alterações na sua carteira', el('div', { class: 'lista' }, ls.slice(0, 8).map(a => itemAlteracao(a)),
    ls.length > 8 ? el('div', { class: 'mais', style: { padding: '10px 20px' } }, `+ ${ls.length - 8} alterações`) : null),
  { id: 'h-alt', flush: true, cnt: ls.length, extra: btn('Marcar como visto', async ev => { const b = ev?.currentTarget; if (b) b.disabled = true; try { await D.marcarAlteracoesVistas(); toast('Alterações marcadas como vistas'); } catch (e) { aviso('Alterações', msgErro(e)); if (b) b.disabled = false; } }, 'sm ghost', { icone: 'check' }) });
}

// ───────────────────────── TELA: FUNIL ─────────────────────────
let arrastando = null;
function opsFunil() {
  return ST().oportunidades.filter(daCarteira)
    .filter(o => !S.fun.parceiro || (S.fun.parceiro === '_sem' ? !o.parceiroId : o.parceiroId === S.fun.parceiro))
    .filter(o => !S.fun.tese || itensDe(o).some(it => it.teseId === S.fun.tese));
}
function abrirFiltrosFunil(ancora) {
  const pop = el('div', { class: 'filtros-pop' },
    el('label', { class: 'fl' }, 'Parceiro', el('select', { id: 'fun-parc', onchange: ev => { S.fun.parceiro = ev.target.value; render(); } },
      opcoes([['_sem', 'Sem parceiro'], ...ST().parceiros.slice().sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR')).map(p => [p._id, p.nome])], S.fun.parceiro, 'Todos os parceiros'))),
    el('label', { class: 'fl' }, 'Produto', el('select', { id: 'fun-tese', onchange: ev => { S.fun.tese = ev.target.value; render(); } }, opcoes(produtosUI().map(t => [t._id, t.nome]), S.fun.tese, 'Todos os produtos'))),
    el('label', { class: 'chk' }, el('input', { type: 'checkbox', id: 'fun-todos', checked: S.fun.todos, onchange: ev => { S.fun.todos = ev.target.checked; render(); } }), 'Ganhos e perdidos de todos os meses'),
    btn('Limpar filtros', () => { S.fun = { parceiro: '', tese: '', todos: false }; fecharMenu(); render(); }, 'sm ghost'));
  abrirMenu(ancora, [], { conteudo: pop });
}
function telaFunil() {
  const h = D.hojeISO(), mesAtual = h.slice(0, 7);
  const ops = opsFunil();
  const abertas = ops.filter(o => etapa(o.etapa).aberta !== false && o.etapa !== 'ganho' && o.etapa !== 'perdido');
  const nF = (S.fun.parceiro ? 1 : 0) + (S.fun.tese ? 1 : 0) + (S.fun.todos ? 1 : 0);
  const head = el('div', { class: 'phead' },
    el('div', { class: 'tt' }, el('h1', null, 'Funil'), el('div', { class: 'sub' }, `${abertas.length} oportunidade${abertas.length === 1 ? '' : 's'} em aberto · ${curto(abertas.reduce((s, o) => s + (Number(o.honorarioEstimado) || 0), 0))} em honorários · ponderado ${curto(abertas.reduce((s, o) => s + (Number(o.valorPonderado) || 0), 0))}`)),
    el('div', { class: 'acts' },
      el('button', { type: 'button', class: 'btn' + (nF ? ' on' : ''), id: 'funFiltros', onclick: ev => abrirFiltrosFunil(ev.currentTarget) }, ico('filtro'), 'Filtros', nF ? el('span', { class: 'cnum', style: { background: 'var(--pri-soft)', color: 'var(--pri)' } }, String(nF)) : null),
      el('button', { type: 'button', class: 'btn ghost', id: 'funExp', onclick: ev => menuExportar(ev.currentTarget, [{ bloco: 'funil', rotulo: 'Oportunidades do funil', gerar: () => R.gerarCSV(R.linhasOportunidades(ST(), { executivo: exec(), parceiroId: S.fun.parceiro && S.fun.parceiro !== '_sem' ? S.fun.parceiro : null })
        .filter(l => !S.fun.tese || (l.produtos || []).includes(produto(S.fun.tese)?.nome)).filter(l => S.fun.parceiro !== '_sem' || !l.parceiroId), R.COLUNAS.oportunidades) }], h.slice(0, 7)) }, ico('down'), 'Exportar'),
      btn('Oportunidade', () => formOportunidade(), 'pri w', { icone: 'mais' })));
  const kb = el('div', { class: 'kanban' });
  D.ETAPAS.forEach((et, i) => {
    let cs = ops.filter(o => o.etapa === et.id);
    if (!S.fun.todos && et.id === 'ganho') cs = cs.filter(o => (o.dataFechamento || '').slice(0, 7) === mesAtual);
    if (!S.fun.todos && et.id === 'perdido') cs = cs.filter(o => (o.dataPerda || '').slice(0, 7) === mesAtual);
    cs.sort((a, b) => (Number(b.honorarioEstimado) || 0) - (Number(a.honorarioEstimado) || 0));
    const soma = k => D.round2(cs.reduce((s, o) => s + (Number(o[k]) || 0), 0));
    const prox = D.ETAPAS[i + 1] && et.id !== 'ganho' && et.id !== 'perdido' ? D.ETAPAS[i + 1] : null;
    const fim = et.id === 'ganho' || et.id === 'perdido';
    const col = el('section', { class: 'col', 'aria-label': et.nome, dataset: { etapa: et.id }, style: { '--etc': corEtapa(et.id) } },
      el('header', { 'data-count': String(cs.length), title: et.nome },
        el('div', { class: 'cht' }, el('span', { class: 'dot', style: { background: corEtapa(et.id) } }), el('span', { class: 'nm' }, CURTO[et.id] || et.nome), el('span', { class: 'cnum' }, String(cs.length))),
        el('div', { class: 'cs' },
          el('span', { 'data-v': 'hon', title: 'Honorário estimado: ' + brl(soma('honorarioEstimado')) }, 'Hon. ', el('b', { class: 'money' }, curto(soma('honorarioEstimado')))),
          fim ? null : el('span', { 'data-v': 'pond', title: `Ponderado pela probabilidade da etapa (${et.prob}%): ${brl(soma('valorPonderado'))}` }, 'Pond. ', el('b', { class: 'money' }, curto(soma('valorPonderado')))))),
      fim && !S.fun.todos ? el('div', { class: 'nota' }, 'Só o mês atual') : null,
      cs.length ? el('div', { class: 'cards-col' }, cs.map(o => cartaoOp(o, prox))) : el('div', { class: 'vazio-col' }, fim ? 'Nada neste mês' : 'Arraste um cartão para cá'));
    col.addEventListener('dragover', ev => { if (arrastando) { ev.preventDefault(); col.classList.add('over'); } });
    col.addEventListener('dragleave', ev => { if (!col.contains(ev.relatedTarget)) col.classList.remove('over'); });
    col.addEventListener('drop', ev => { ev.preventDefault(); col.classList.remove('over'); const id = arrastando || ev.dataTransfer.getData('text/plain'); arrastando = null; if (id) moverEtapa(id, et.id); });
    kb.append(col);
  });
  const wrap = el('div', { class: 'kwrap' }, kb,
    el('button', { type: 'button', class: 'kseta dir', 'aria-label': 'Ver mais etapas à direita', title: 'Ver mais etapas', onclick: () => kb.scrollBy({ left: 460, behavior: 'smooth' }) }, ico('chevr')),
    el('button', { type: 'button', class: 'kseta esq', 'aria-label': 'Ver etapas à esquerda', title: 'Voltar', onclick: () => kb.scrollBy({ left: -460, behavior: 'smooth' }) }, ico('chevl')));
  const marca = () => { const fimD = kb.scrollLeft + kb.clientWidth >= kb.scrollWidth - 4; wrap.classList.toggle('mais-dir', !fimD); wrap.classList.toggle('mais-esq', kb.scrollLeft > 4); };
  kb.addEventListener('scroll', marca, { passive: true });
  requestAnimationFrame(marca); new ResizeObserver(marca).observe(kb);
  return el('div', null, head, ops.length ? null : el('div', { class: 'card', style: { marginBottom: '16px' } }, vazioBonito(vz(nF ? 'Nenhuma oportunidade com estes filtros' : 'Nenhuma oportunidade ainda', 'oportunidades'), nF ? 'Ajuste ou limpe os filtros.' : 'Crie a primeira e acompanhe cada etapa até o contrato.', { icone: 'etapa', neutro: true })), wrap);
}
function menuCartao(ancora, o, prox) {
  const travado = o.etapa === 'ganho' && !podeReabrir();
  const itens = [
    { texto: 'Abrir', icone: 'seta', acao: () => abrirPainel('oportunidade', o._id) },
    { texto: 'Editar', icone: 'lapis', acao: () => formOportunidade(o._id) },
    { texto: 'Agendar visita', icone: 'cal', acao: () => formVisita(null, { empresaId: o.empresaId, oportunidadeId: o._id }) },
    { texto: 'Ver empresa', icone: 'predio', acao: () => abrirPainel('empresa', o.empresaId) },
    gestor() ? { texto: 'Delegar tarefa', icone: 'check', acao: () => formTarefa(null, { carteira: o._carteira, empresaId: o.empresaId, oportunidadeId: o._id }) } : null,
    '-'];
  if (travado) itens.push({ texto: 'Contrato fechado: só o gestor altera a etapa', icone: 'info', desab: true });
  else {
    itens.push({ titulo: 'Mover para' });
    for (const x of D.ETAPAS) if (x.id !== o.etapa) {
      if (x.id === 'ganho' && !podeGanho()) itens.push({ texto: x.nome + ' (só o gestor)', icone: 'info', desab: true });
      else itens.push({ texto: x.nome, ponto: corEtapa(x.id), dataset: { etapa: x.id }, acao: () => moverEtapa(o._id, x.id) });
    }
  }
  abrirMenu(ancora, itens);
}
// chips dos participantes da conta (parceiro, subparceiro, indicador); compacto = 1º nome + "+N"
function participantes(o) {
  return partsDe(o).map(p => ({ id: p.parceiroId, papel: ROT_PAPEL_P[p.papel] || 'Parceiro', nome: nomeParc(p.parceiroId) || '(removido)' }));
}
function chipsParticipantes(o, compacto = false) {
  const ps = participantes(o);
  if (!ps.length) return el('span', { class: 'pchip', style: { background: 'transparent', paddingLeft: 0 } }, 'Sem parceiro');
  const titulo = ps.map(x => `${x.papel}: ${x.nome}`).join(' · ');
  const curtoNome = n => { const w = String(n).trim().split(/\s+/); return w.length > 1 ? `${w[0]} ${w[w.length - 1][0]}.` : w[0]; };
  if (compacto) return el('span', { class: 'pchips', title: titulo }, el('span', { class: 'pchip' }, ico('aperto'), el('span', { class: 'pn' }, curtoNome(ps[0].nome))), ps.length > 1 ? el('span', { class: 'tag pmais' }, '+' + (ps.length - 1)) : null);
  return el('span', { class: 'chips' }, ps.map(x => el('button', { type: 'button', class: 'pchip lkchip', title: x.papel, onclick: () => abrirPainel('parceiro', x.id) }, el('span', { class: 'pap' }, x.papel), x.nome)));
}
function cartaoOp(o, prox) {
  const pode = podeEscrever();
  const travado = o.etapa === 'ganho' && !podeReabrir();
  const h = D.hojeISO();
  const et = etapa(o.etapa), aberta = et.aberta !== false && o.etapa !== 'ganho' && o.etapa !== 'perdido';
  const alerts = [];
  if (aberta) {
    if (o.proximaAcaoData && o.proximaAcaoData < h) alerts.push(['bad', 'Follow-up vencido']);
    if (o.previsaoFechamento && o.previsaoFechamento < h) alerts.push(['bad', 'Previsão vencida']);
    if (acomp().parado(o)) alerts.push(['warn', 'Parado']);
  }
  const sub = [o.titulo && o.titulo !== nomeEmp(o.empresaId) && !o.titulo.startsWith(o.tese + ' – ') ? o.titulo : nomesProdutos(o), (gestor() && !exec()) ? nomeExec(o._carteira) : ''].filter(Boolean).join(' · ');
  let quando = null;
  if (o.etapa === 'ganho' && o.dataFechamento) quando = el('span', { class: 'quando' }, ico('trofeu'), D.fmtData(o.dataFechamento).slice(0, 5));
  else if (o.etapa === 'perdido') quando = el('span', { class: 'quando motivo', title: o.motivoPerda || '' }, o.motivoPerda ? o.motivoPerda : '');
  else if (o.proximaAcaoData) quando = el('span', { class: 'quando' + (o.proximaAcaoData < h ? ' atr' : ''), title: 'Próxima ação: ' + (o.proximaAcao || '') }, ico('relogio'), D.fmtData(o.proximaAcaoData).slice(0, 5));
  else if (aberta && acomp().visitaMarcada(o)) quando = el('span', { class: 'quando', title: 'Visita marcada' }, ico('cal'), D.fmtData(acomp().visitaMarcada(o)).slice(0, 5));
  else if (aberta && acomp().tarefaPrazo(o)) quando = el('span', { class: 'quando', title: 'Tarefa aberta com prazo' }, ico('check'), D.fmtData(acomp().tarefaPrazo(o)).slice(0, 5));
  else if (aberta) quando = el('span', { class: 'quando', title: 'Sem próxima ação' }, ico('relogio'), 'sem ação');
  const c = el('article', { class: 'cartao', draggable: pode && S.st.estado === 'pronto' && !travado, dataset: { id: o._id } },
    el('div', { class: 'top' },
      alerts.length ? el('span', { class: 'alertas', title: alerts.map(a => a[1]).join(' · '), 'aria-label': alerts.map(a => a[1]).join(', ') }, alerts.slice(0, 2).map(a => el('span', { class: 'dot ' + a[0] }))) : null,
      el('button', { type: 'button', class: 't', onclick: () => abrirPainel('oportunidade', o._id) }, nomeEmp(o.empresaId)),
      el('button', { type: 'button', class: 'ibtn mais', 'aria-label': 'Ações', 'aria-haspopup': 'menu', title: 'Ações', onclick: ev => { ev.stopPropagation(); menuCartao(ev.currentTarget, o, prox); } }, ico('dots'))),
    sub ? el('div', { class: 'l', title: sub }, sub) : null,
    el('div', { class: 'vals' }, el('span', { class: 'vl' }, o.etapa === 'ganho' ? 'Honorário' : 'Hon.'), el('b', { title: 'Honorário estimado: ' + brl(o.honorarioEstimado) }, curto(o.honorarioEstimado)), o.valorMensal ? el('span', { title: brl(o.valorMensal) + ' por mês' }, '+ ' + curto(o.valorMensal) + '/mês') : null),
    o.creditoEstimado ? el('div', { class: 'cred', title: 'Crédito estimado: ' + brl(o.creditoEstimado) + (itensDe(o).length > 1 ? ' · ' + itensDe(o).length + ' produtos: ' + nomesProdutos(o) : o.honorarioPct ? ' · honorário de ' + pct(o.honorarioPct) : '') }, 'Crédito ' + curto(o.creditoEstimado) + (o.honorarioPct && itensDe(o).length <= 1 ? ' · ' + pct(o.honorarioPct) : (itensDe(o).length > 1 ? ' · ' + itensDe(o).length + ' produtos' : ''))) : null,
    el('div', { class: 'rod' },
      chipsParticipantes(o, true),
      quando),
    el('div', { class: 'gp' }, botoesDesfecho(o, 'sm'), !travado && prox && (podeGanho() || prox.id !== 'ganho') ? el('button', { type: 'button', class: 'btn sm av', title: 'Avançar para ' + prox.nome, 'aria-label': 'Avançar para ' + prox.nome, onclick: () => moverEtapa(o._id, prox.id) }, el('span', { class: 'rc' }, 'Avançar '), '›') : null));
  c.addEventListener('dragstart', ev => { arrastando = o._id; ev.dataTransfer.setData('text/plain', o._id); ev.dataTransfer.effectAllowed = 'move'; });
  c.addEventListener('dragend', () => { arrastando = null; $$('.col.over').forEach(x => x.classList.remove('over')); });
  return c;
}

// ───────────────────────── TELA: EMPRESAS ─────────────────────────
function telaEmpresas() {
  const f = S.emp, q = normBusca(f.q), qd = digitos(f.q);
  const todas = ST().empresas.filter(daCarteira);
  const es = todas.filter(e => !q || casaEmpresa(e, q, qd))
    
    .filter(e => !f.semCnpj || !e.cnpj).filter(e => !f.pendente || (e.cnpj && (e.cnpjStatus || 'pendente') === 'pendente'))
    .filter(e => !f.erro || ['erro', 'invalido', 'nao_encontrado'].includes(e.cnpjStatus))
    .filter(e => !f.segmento || e.segmento === f.segmento).filter(e => !f.regime || e.regimeTributario === f.regime).filter(e => !f.uf || e.uf === f.uf)
    .sort((a, b) => D.nomeEmpresa(a).localeCompare(D.nomeEmpresa(b), 'pt-BR'));
  const upd = k => ev => { S.emp[k] = ev.target.type === 'checkbox' ? ev.target.checked : ev.target.value; render(); };
  const nPend = todas.filter(e => e.cnpj && (e.cnpjStatus || 'pendente') === 'pendente').length, nSem = todas.filter(e => !e.cnpj).length;
  const nErro = todas.filter(e => ['erro', 'invalido', 'nao_encontrado'].includes(e.cnpjStatus)).length;
  const ger = gestor() && !exec();
  const head = el('div', { class: 'phead' }, el('div', { class: 'tt' }, el('h1', null, 'Empresas'), el('div', { class: 'sub' }, `${todas.length} empresa${todas.length === 1 ? '' : 's'} ${gestor() && !exec() ? 'em todas as carteiras' : 'na carteira'}`)),
    el('div', { class: 'acts' }, todas.length > 1 ? btn('Juntar em grupo', () => formGrupo(), 'w', { icone: 'aperto' }) : null, btn('Lead rápido', () => formLead(), 'w', { icone: 'tel' }), btn('Empresa', () => formEmpresa(null, { carteira: exec() }), 'pri w', { icone: 'mais' })));
  const fsel = (id, rot, op, val, k) => el('select', { id, class: 'fsel' + (val ? ' on' : ''), 'aria-label': rot, onchange: upd(k) }, opcoes(op, val, rot));
  const tb = el('div', { class: 'tbar' },
    el('div', { class: 'busca' }, el('span', { class: 'ico' }, ico('busca')), el('input', { type: 'search', id: 'emp-q', placeholder: innerWidth <= 760 ? 'Nome, CNPJ, cidade ou telefone' : 'Buscar por nome, contato, CNPJ, cidade ou telefone', 'aria-label': 'Buscar empresas', value: f.q, oninput: upd('q') })));
  const chips = el('div', { class: 'tbar fil scroll' },
    el('label', { class: 'fchip' }, el('input', { type: 'checkbox', id: 'emp-pend', checked: f.pendente, onchange: upd('pendente') }), 'CNPJ pendente', el('span', { class: 'cnum' }, String(nPend))),
    nSem || f.semCnpj ? el('label', { class: 'fchip' }, el('input', { type: 'checkbox', id: 'emp-sem', checked: !!f.semCnpj, onchange: upd('semCnpj') }), 'Falta CNPJ', el('span', { class: 'cnum' }, String(nSem))) : null,
    nErro || f.erro ? el('label', { class: 'fchip' }, el('input', { type: 'checkbox', id: 'emp-erro', checked: f.erro, onchange: upd('erro') }), 'Erro na consulta', el('span', { class: 'cnum' }, String(nErro))) : null,
    fsel('emp-reg', 'Regime', D.REGIMES, f.regime, 'regime'),
    fsel('emp-uf', 'UF', D.UFS, f.uf, 'uf'),
    fsel('emp-seg', 'Segmento', D.SEGMENTOS, f.segmento, 'segmento'),
    gestor() ? el('select', { id: 'emp-exec', class: 'fsel' + (S.exec ? ' on' : ''), 'aria-label': 'Executivo', onchange: ev => { S.exec = ev.target.value || null; render(); } }, opcoes(carteirasVis().map(c => [c.uid, c.nome]), S.exec || '', 'Executivo')) : null,
    (f.pendente || f.semCnpj || f.erro || f.regime || f.uf || f.segmento || f.q) ? btn('Limpar', () => { S.emp = { q: '', pendente: false, erro: false, segmento: '', regime: '', uf: '' }; render(); }, 'sm ghost') : null,
    el('span', { class: 'contagem' }, es.length !== todas.length ? `${es.length} de ${todas.length}` : ''));
  const cols = 'cols-emp' + (ger ? ' ger' : '');
  garantirContagem();
  const achou = new Set(es.map(e => e._id));
  const grupos = agruparEmpresas(todas).filter(g => g.membros.some(e => achou.has(e._id))).sort((a, b) => (a.grupo?.nome || D.nomeEmpresa(a.cabeca)).localeCompare(b.grupo?.nome || D.nomeEmpresa(b.cabeca), 'pt-BR'));
  const linhas = grupos.slice(0, 300).map(g => {
    const chB = q + '|' + g.id, pelaBusca = !!g.grupo && q.length >= 3 && !S.grp.abertos.has(g.id) && S.grp.fechouBusca !== chB;   // buscou uma empresa do grupo: já abre nela
    const e = g.cabeca, n = outrasDoGrupo(g), aberto = pelaBusca || S.grp.abertos.has(g.id), execs = [...new Set(g.membros.map(x => x._carteira))];
    const alternar = () => { if (pelaBusca) { S.grp.fechouBusca = chB; render(); } else { S.grp.fechouBusca = chB; alternarGrupo(g); } };
    const outra = achou.has(e._id) ? null : g.membros.find(x => achou.has(x._id));   // o filtro achou a filial: mostra qual
    return el('div', { class: 'emp-g' + (aberto ? ' aberto' : ''), 'data-raiz': g.id }, el('div', { class: 'item ' + cols },
      el('div', { class: 'k emp-1' }, el('button', { type: 'button', class: 'main', onclick: () => g.grupo ? alternar() : abrirPainel('empresa', e._id) },
        el('strong', null, g.grupo ? g.grupo.nome : D.nomeEmpresa(e)), el('span', { class: 'sub num' }, g.grupo ? D.nomeEmpresa(e) + ' · ' + D.fmtCnpj(e.cnpj) : e.cnpj ? D.fmtCnpj(e.cnpj) : D.fmtTelefone(D.telefonesDe(e)[0]?.tel))),
        g.grupo || (e.cnpj && !D.ehMatriz(e.cnpj)) || n > 0 || outra ? el('div', { class: 'chips' }, n > 0 || g.grupo ? botaoGrupo(g, n, null, { aberto, alternar }) : null, g.grupo ? tag('Grupo', 'pri') : !e.cnpj || D.ehMatriz(e.cnpj) ? null : tag('Matriz não cadastrada', ''),
          outra ? el('span', { class: 'sub' }, 'Achado em: ' + D.nomeEmpresa(outra) + (outra.municipio ? ' · ' + outra.municipio : '')) : null) : null),
      el('span', { class: 'c' }, [e.municipio, e.uf].filter(Boolean).join('/') || '—'),
      el('span', { class: 'c' }, e.regimeTributario || '—'),
      el('span', { class: 'c xm' }, e.segmento || '—'),
      el('span', { class: 'c k chips' }, (e.simples || e.mei) ? tag('Simples/MEI', 'bad') : seloCnpj(e), g.membros.some(x => x.conflitoCnpj) ? tag('Conflito', 'bad') : null),
      ger ? el('span', { class: 'c', title: execs.map(nomeExec).join(', ') }, nomeExec(e._carteira) + (execs.length > 1 ? ` +${execs.length - 1}` : '')) : null),
    aberto ? el('div', { class: 'grupo-corpo' }, linhasGrupo(g, null, { achadas: q && g.grupo ? achou : null, soCadastradas: pelaBusca })) : null);
  });
  const tab = es.length ? el('div', { class: 'tabela' },
    el('div', { class: 'thead ' + cols }, el('span', null, 'Empresa'), el('span', null, 'Cidade'), el('span', null, 'Regime'), el('span', { class: 'xm' }, 'Segmento'), el('span', null, 'Cartão CNPJ'), ger ? el('span', null, 'Executivo') : null),
    el('div', { class: 'lista' }, linhas))
    : el('div', { class: 'card' }, vazioBonito(vz(todas.length ? 'Nenhuma empresa com estes filtros' : 'Nenhuma empresa cadastrada ainda', 'empresas'),
      todas.length ? 'Ajuste a busca ou limpe os filtros.' : 'Cadastre pelo CNPJ: os dados da Receita entram depois, em lote.', { icone: 'predio', neutro: true, acoes: todas.length ? [] : [btn('Cadastrar empresa', () => formEmpresa(null, { carteira: exec() }), 'pri w')] }));
  return el('div', null, head, tb, chips, tab, grupos.length > 300 ? el('p', { class: 'vazio' }, `Mostrando 300 de ${grupos.length}. Refine a busca.`) : null);
}

// ───────────────────────── TELA: AGENDA ─────────────────────────
function telaAgenda() {
  const V = S.vis, h = D.hojeISO(), ex = exec();
  const seg = el('div', { class: 'seg', role: 'group', 'aria-label': 'Visualização' }, [['dia', 'Dia'], ['semana', 'Semana'], ['lista', 'Lista']].map(([m, l]) =>
    el('button', { type: 'button', 'aria-pressed': String(V.modo === m), onclick: () => { V.modo = m; render(); } }, l)));
  const passo = V.modo === 'semana' ? 7 : 1;
  const nav = V.modo === 'lista' ? null : el('div', { class: 'acts' },
    ibtn('chevl', 'Anterior', () => { V.dia = D.somarDias(V.dia, -passo); render(); }),
    btn('Hoje', () => { V.dia = h; render(); }, 'sm'),
    ibtn('chevr', 'Próximo', () => { V.dia = D.somarDias(V.dia, passo); render(); }));
  const segunda = D.somarDias(V.dia, -((diaSemana(V.dia) + 6) % 7)), domingo = D.somarDias(segunda, 6);
  const titulo = V.modo === 'semana' ? `${Number(segunda.slice(8, 10))} ${MES3[Number(segunda.slice(5, 7)) - 1]} – ${Number(domingo.slice(8, 10))} ${MES3[Number(domingo.slice(5, 7)) - 1]} ${domingo.slice(0, 4)}`
    : V.modo === 'dia' ? `${DSEML[diaSemana(V.dia)]}, ${D.fmtData(V.dia)}${V.dia === h ? ' (hoje)' : ''}` : 'Todas as visitas';
  const head = el('div', { class: 'phead' }, el('div', { class: 'tt' }, el('h1', null, 'Agenda'), el('div', { class: 'sub' }, titulo)),
    el('div', { class: 'acts' }, seg, nav, btn('Visita', () => formVisita(null, { data: V.modo === 'lista' ? h : (V.dia >= h ? V.dia : h) }), 'pri w', { icone: 'mais' })));
  const wrap = el('div', null, head);
  if (V.modo === 'dia') {
    const ls = R.linhasVisitas(ST(), { executivo: ex, de: V.dia, ate: V.dia }).sort((a, b) => (a.hora || '99').localeCompare(b.hora || '99'));
    const acs = R.acoesComData(ST(), { executivo: ex, de: V.dia, ate: V.dia }), pegar = () => R.acoesComData(ST(), { executivo: exec(), de: V.dia, ate: V.dia });
    wrap.append(card(null, ls.length ? el('div', { class: 'lista tl' }, ls.map(l => el('div', { class: 'item' },
      el('span', { class: 'hora' }, l.hora || '—'), el('span', { class: 'barra', style: { background: l.status === 'Realizada' ? 'var(--ok)' : l.status === 'Agendada' ? (l.data < h ? 'var(--bad)' : 'var(--pri)') : 'var(--mut2)' } }),
      el('div', { class: 'corpo' }, el('button', { type: 'button', class: 'main', onclick: () => abrirPainel('visita', l.id) }, el('strong', null, l.empresa),
        el('span', { class: 'sub' }, [l.tipo, l.oportunidade || l.objetivo, (gestor() && !ex) ? l.executivo : ''].filter(Boolean).join(' · '))),
      seloStatus(l.status, l.data), l.status === 'Agendada' ? ruaDaVisita(l.empresaId, l.tipo) : null, acoesVisita(l.id, l.status))))) : vazioBonito(vz('Nenhuma visita neste dia', 'visitas'), null, { icone: 'cal', neutro: true, acoes: [btn('Agendar visita', () => formVisita(null, { data: V.dia >= h ? V.dia : h }), 'w')] }), { flush: true }),
      acs.length ? card('Próximos passos', el('div', { class: 'lista' }, linhasAcoes(acs, pegar)), { id: 'ag-passos', flush: true, cnt: acs.length }) : '');
  } else if (V.modo === 'semana') {
    const ls = R.linhasVisitas(ST(), { executivo: ex, de: segunda, ate: domingo }), acs = R.acoesComData(ST(), { executivo: ex, de: segunda, ate: domingo });
    wrap.append(el('div', { class: 'semana' }, Array.from({ length: 7 }, (_, i) => {
      const d = D.somarDias(segunda, i);
      const dv = ls.filter(l => l.data === d).sort((a, b) => (a.hora || '99').localeCompare(b.hora || '99'));
      const da = acs.filter(a => a.data === d), pri = da.filter(a => a.primeiro), junta = pri.length > 3;
      return el('div', { class: 'dia' + (d === h ? ' hoje' : '') + (i >= 5 ? ' fds' : '') + (dv.length || da.length ? '' : ' vaz') },
        el('h4', null, DSEM[diaSemana(d)], el('span', null, String(Number(d.slice(8, 10))))),
        el('div', { class: 'evs' }, dv.map(l => el('button', { type: 'button', class: 'ev ' + l.status + (l.status === 'Agendada' && l.data < h ? ' atr' : ''), onclick: () => abrirPainel('visita', l.id), title: `${l.hora || ''} ${l.empresa} – ${l.status}` },
          el('b', null, l.hora || 'sem hora'), el('span', { class: 'en' }, l.empresa), el('small', null, [l.tipo, (gestor() && !ex) ? l.executivo : ''].filter(Boolean).join(' · ')))),
          junta ? el('button', { type: 'button', class: 'ev acao', onclick: () => abrirPrimeiros(() => R.acoesComData(ST(), { executivo: exec(), de: d, ate: d })) }, el('b', null, 'Primeiro contato'), el('span', { class: 'en' }, plural(pri.length, 'empresa', 'empresas'))) : null,
          da.filter(a => !junta || !a.primeiro).map(a => el('button', { type: 'button', class: 'ev acao' + (a.data < h ? ' atr' : ''), onclick: () => abrirPainel(a.tipo, a.id), title: `${a.texto} – ${a.empresa}` }, el('b', null, 'Próximo passo'), el('span', { class: 'en' }, a.empresa), el('small', null, [a.texto, (gestor() && !ex) ? a.executivo : ''].filter(Boolean).join(' · '))))));
    })),
    el('div', { class: 'legenda' }, el('span', null, el('i', { style: { background: 'var(--pri)' } }), 'Agendada'), el('span', null, el('i', { style: { background: 'var(--ok)' } }), 'Realizada'),
      el('span', null, el('i', { style: { background: 'var(--bad)' } }), 'Sem resultado'), el('span', null, el('i', { style: { background: 'var(--mut2)' } }), 'Cancelada / reagendada'),
      el('span', null, el('i', { style: { background: 'var(--warn)' } }), 'Próximo passo'),
      el('span', { style: { marginLeft: 'auto' } }, plural(ls.filter(l => l.status !== 'Reagendada').length, 'visita', 'visitas') + ' na semana')));
  } else {
    const upd = k => ev => { V[k] = ev.target.value; render(); };
    let ls = R.linhasVisitas(ST(), { executivo: ex, de: V.de, ate: V.ate }).filter(l => !V.status || l.status === V.status)
      .sort((a, b) => (b.data + (b.hora || '')).localeCompare(a.data + (a.hora || '')));
    const todos = ls;
    wrap.append(el('div', { class: 'tbar' },
      el('select', { id: 'vis-st', class: 'fsel' + (V.status ? ' on' : ''), 'aria-label': 'Status', onchange: upd('status') }, opcoes(D.STATUS_VISITA, V.status, 'Todos os status')),
      el('label', { class: 'chk', style: { gap: '6px' } }, 'De', el('input', { type: 'date', id: 'vis-de', value: V.de, onchange: upd('de'), style: { width: 'auto' } })),
      el('label', { class: 'chk', style: { gap: '6px' } }, 'Até', el('input', { type: 'date', id: 'vis-ate', value: V.ate, onchange: upd('ate'), style: { width: 'auto' } })),
      el('span', { class: 'contagem' }, plural(ls.length, 'visita', 'visitas')),
      botoesCSV('visitas', () => R.gerarCSV(todos, R.COLUNAS.visitas), h.slice(0, 7))));
    const tot = ls.length; ls = ls.slice(0, 300);
    wrap.append(card(null, ls.length ? el('div', { class: 'lista' }, ls.map(l => itemVisita(l, { comData: true }))) : vazioBonito(vz('Nenhuma visita com estes filtros', 'visitas'), null, { icone: 'cal', neutro: true }), { flush: true }),
      tot > 300 ? el('p', { class: 'vazio' }, `Mostrando 300 de ${tot}. Use o período.`) : '');
  }
  return wrap;
}

// ───────────────────────── TELA: PARCEIROS ─────────────────────────
function telaParceiros() {
  const f = S.par, q = normBusca(f.q), ex = exec();
  const ps = ST().parceiros.filter(p => !q || normBusca([p.nome, p.empresa, p.municipio, p.tipo].join(' ')).includes(q))
    .filter(p => f.ativo === 'todos' || (f.ativo === 'ativos' ? p.ativo !== false : p.ativo === false))
    .filter(p => !f.cat || catParc(p) === f.cat);
  const { porPessoa: est, total: tot } = R.resumoParceiros(ST(), { executivo: ex });   // no total, cada contrato conta uma vez
  ps.sort((a, b) => (est.get(b._id).hon - est.get(a._id).hon) || String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
  const head = el('div', { class: 'phead' }, el('div', { class: 'tt' }, el('h1', null, 'Parceiros'), el('div', { class: 'sub' }, 'Quem indica clientes, quanto já gerou e a comissão prevista')),
    el('div', { class: 'acts' }, btn(f.cat === 'subparceiro' ? 'Subparceiro' : f.cat === 'indicador' ? 'Indicador' : 'Parceiro', () => formParceiro(null, { categoria: f.cat || 'parceiro' }), 'pri w', { icone: 'mais' })));
  const mets = ST().parceiros.length ? el('div', { class: 'mets' },
    el('div', { class: 'met' }, el('div', { class: 'ml' }, 'Ativos'), el('div', { class: 'mv' }, String(ST().parceiros.filter(p => p.ativo !== false).length)),
      el('small', null, [['parceiro', 'parceiro', 'parceiros'], ['subparceiro', 'subparceiro', 'subparceiros'], ['indicador', 'indicador', 'indicadores']].map(([c, um, v]) => plural(ST().parceiros.filter(p => p.ativo !== false && catParc(p) === c).length, um, v)).join(' · '))),
    el('div', { class: 'met' }, el('div', { class: 'ml' }, 'Contas fechadas com parceiro'), el('div', { class: 'mv' }, String(tot.gn))),
    el('div', { class: 'met' }, el('div', { class: 'ml' }, 'Honorário gerado por parceiros'), el('div', { class: 'mv', title: brl(tot.hon) }, curto(tot.hon)), el('small', null, 'cada contrato contado uma vez')),
    el('div', { class: 'met' }, el('div', { class: 'ml' }, 'Comissão prevista'), el('div', { class: 'mv', title: brl(tot.com) }, curto(tot.com))),
    el('div', { class: 'met' }, el('div', { class: 'ml' }, 'Abertas com parceiro'), el('div', { class: 'mv' }, String(tot.ab)))) : null;
  const tb = el('div', { class: 'tbar' },
    el('div', { class: 'busca' }, el('span', { class: 'ico' }, ico('busca')), el('input', { type: 'search', id: 'par-q', placeholder: 'Buscar parceiro, escritório ou cidade', 'aria-label': 'Buscar parceiros', value: f.q, oninput: ev => { f.q = ev.target.value; render(); } })),
    el('div', { class: 'seg', role: 'group', 'aria-label': 'Categoria', id: 'par-cat' }, [['', 'Todos'], ['parceiro', 'Parceiros'], ['subparceiro', 'Subparceiros'], ['indicador', 'Indicadores']].map(([c, l]) =>
      el('button', { type: 'button', 'aria-pressed': String((f.cat || '') === c), dataset: { cat: c }, onclick: () => { f.cat = c; render(); } }, l))),
    el('select', { id: 'par-at', class: 'fsel', 'aria-label': 'Situação', onchange: ev => { f.ativo = ev.target.value; render(); } }, opcoes([['ativos', 'Ativos'], ['inativos', 'Inativos'], ['todos', 'Todos']], f.ativo, null)));
  const tab = ps.length ? el('div', { class: 'tabela' },
    el('div', { class: 'thead cols-par' }, el('span', null, 'Nome'), el('span', null, 'Categoria'), el('span', { class: 'n', title: 'Contas (oportunidades) em que participa, em qualquer papel' }, 'Contas'), el('span', { class: 'n' }, 'Abertas'), el('span', { class: 'n' }, 'Fechadas'), el('span', { class: 'n' }, 'Honorário gerado'), el('span', { class: 'n xl' }, 'Comissão')),
    el('div', { class: 'lista' }, ps.map(p => { const x = est.get(p._id); return el('div', { class: 'item cols-par' },
      el('button', { type: 'button', class: 'main k', onclick: () => abrirPainel('parceiro', p._id) }, el('strong', null, p.nome),
        el('span', { class: 'sub' }, [p.empresa, [p.municipio, p.uf].filter(Boolean).join('/'), catParc(p) === 'subparceiro' && p.parceiroPaiId ? 'ligado a ' + (nomeParc(p.parceiroPaiId) || '—') : ''].filter(Boolean).join(' · '))),
      el('span', { class: 'c chips' }, tagCat(p)),
      el('span', { class: 'c n' }, String(x.ind)), el('span', { class: 'c n' }, String(x.ab)), el('span', { class: 'c n' }, String(x.gn)),
      el('span', { class: 'c n k' }, el('b', { title: brl(x.hon) }, x.hon ? curto(x.hon) : '—'), p.ativo === false ? el('span', null, ' ', tag('Inativo', 'bad')) : null),
      el('span', { class: 'c n xl', title: brl(x.com) }, x.com ? curto(x.com) : '—')); })),
    el('p', { class: 'semmov', id: 'par-nota' }, 'Um contrato pode ter mais de um participante: ele aparece para cada um, então as linhas não somam. O total certo está nos cartões de cima.'))
    : el('div', { class: 'card' }, vazioBonito(vz(ST().parceiros.length ? 'Nenhum parceiro com estes filtros' : 'Nenhum parceiro cadastrado ainda', 'parceiros'),
      ST().parceiros.length ? null : 'Cadastre contadores, escritórios e representantes que indicam clientes.', { icone: 'aperto', neutro: true }));
  return el('div', null, head, mets, tb, tab);
}

// ───────────────────────── TELA: RELATÓRIOS ─────────────────────────
// Cada bloco vira o mesmo desenho na tela e no papel (graficosBI / kpisBI); a impressão monta as páginas em #impressao.
const MIN_CONV = 5;   // com poucos negócios decididos a porcentagem engana: mostra "3 de 4"
const convTxt = (f, d) => !d ? '—' : d < MIN_CONV ? `${f} de ${d}` : pct(Math.round(f / d * 1000) / 10);
const COLS_EXEC_BI = [{ chave: 'rotulo', titulo: 'Executivo', tipo: 'texto' }, { chave: 'visitasRealizadas', titulo: 'Visitas feitas', tipo: 'numero' }, { chave: 'fechados', titulo: 'Fechados', tipo: 'numero' },
  { chave: 'honorarioFechado', titulo: 'Honorário', tipo: 'moeda' }, { chave: 'mensalFechado', titulo: 'Valor mensal', tipo: 'moeda' }, { chave: 'conv', titulo: 'Conversão', tipo: 'texto' },
  { chave: 'pipelineAbertas', titulo: 'Em aberto', tipo: 'numero' }, { chave: 'pipelinePonderado', titulo: 'Previsto*', tipo: 'moeda' }, { chave: 'destravar', titulo: 'A destravar', tipo: 'numero' }];
const colsDestravar = comExec => [{ chave: 'empresa', titulo: 'Empresa', tipo: 'texto' }, comExec ? { chave: 'executivo', titulo: 'Executivo', tipo: 'texto' } : null, { chave: 'etapa', titulo: 'Etapa', tipo: 'texto' },
  { chave: 'motivo', titulo: 'Situação', tipo: 'texto' }, { chave: 'honorario', titulo: 'Honorário', tipo: 'moeda' }].filter(Boolean);
// nome do executivo na tabela: só leva o e-mail quando há dois com o mesmo nome
const nomeLinha = (l, todas) => todas.filter(x => x.nome === l.nome).length > 1 ? (rotuloExec(l.executivo) || l.nome) : l.nome;
const NOTA_PREV = () => `* Honorário em aberto multiplicado pela chance de fechar. Em aberto, previsto e a destravar: posição em ${D.fmtData(D.hojeISO())}.`;
const rotComp = p => (p.parcial ? `${p.curto} até ${D.fmtData(p.fim).slice(0, 5)}` : p.curto);
function tabelaExec(linhas, T, { papel = false } = {}) {
  const ls = linhas.map(l => ({ ...l, conv: convTxt(l.fechados, l.fechados + l.perdidos) }));
  if (!papel && BI_ESTREITO()) return ls.length ? el('div', { class: 'bicart' }, ls.map(l => el('div', null,
    el('strong', null, l.rotulo), el('b', null, brl(l.honorarioFechado)),
    el('span', null, `${plural(l.fechados, 'contrato', 'contratos')}, ${plural(l.visitasRealizadas, 'visita feita', 'visitas feitas')}, conversão ${l.conv}. Em aberto: ${l.pipelineAbertas}, previsto ${curto(l.pipelinePonderado)}*${l.destravar ? `, ${l.destravar} a destravar` : ''}.`)))) : el('div', { class: 'vazio' }, 'Nada neste período.');
  if (ls.length > 1) ls.push({ rotulo: 'Total', visitasRealizadas: T.visitasRealizadas, fechados: T.fechados, honorarioFechado: T.honorarioFechado, mensalFechado: T.mensalFechado, conv: convTxt(T.fechados, T.decididos),
    pipelineAbertas: T.pipelineAbertas, pipelinePonderado: T.pipelinePonderado, destravar: linhas.reduce((a, l) => a + (l.destravar || 0), 0) });
  const tb = tabela(COLS_EXEC_BI, ls); if (linhas.length > 1) tb.classList.add('comtotal');
  return tb;
}
function listaDestravar(r, comExec) {
  const abrir = l => abrirPainel('oportunidade', l.id), vazio = 'Nada parado. Todos os negócios têm próxima ação.';
  if (!BI_ESTREITO() || !r.destravar.itens.length) return tabela(colsDestravar(comExec), r.destravar.itens, abrir, vazio);
  return el('div', { class: 'bicart' }, r.destravar.itens.map(l => el('button', { type: 'button', onclick: () => abrir(l) },
    el('strong', null, l.empresa), el('b', null, curto(l.honorario)), el('span', null, [l.motivo, l.etapa, comExec ? l.executivo : ''].filter(Boolean).join(' · ')))));
}
function deltaBI(cur, ant, p) {
  const c = Number(cur) || 0, a = Number(ant) || 0, rot = rotComp(p);
  if (!a && !c) return el('span', { class: 'd' }, `${rot}: também zero`);
  if (!a) return el('span', { class: 'd' }, `nada em ${rot}`);
  const v = Math.round((c - a) / a * 100);
  return el('span', { class: 'd' }, el('span', { class: 'delta ' + (v > 0 ? 'up' : v < 0 ? 'down' : 'eq') }, (v > 0 ? '+' : '') + v + '%'), `vs. ${rot}`);
}
function kpisBI(r) {
  const T = r.totais, comps = [r.anterior, r.anoAnterior].filter(Boolean);
  const ds = k => r.futuro ? null : comps.map(c => deltaBI(T[k], c.totais[k], c.periodo));
  const conv = kpiCard('Conversão', 'check', convTxt(T.fechados, T.decididos), '', [el('span', { class: 'd' }, T.decididos ? `${plural(T.fechados, 'contrato fechado', 'contratos fechados')} de ${plural(T.decididos, 'negócio decidido', 'negócios decididos')}` : 'Nenhum negócio decidido'),
    r.futuro || !r.anterior.totais.decididos ? null : el('span', { class: 'd' }, `${rotComp(r.anterior.periodo)}: ${convTxt(r.anterior.totais.fechados, r.anterior.totais.decididos)}`)]);
  conv.id = 'rel-conv';
  return el('div', { class: 'kpis' },
    kpiCard('Contratos fechados', 'trofeu', String(T.fechados), '', ds('fechados')),
    kpiCard('Honorário fechado', 'moeda', curto(T.honorarioFechado), brl(T.honorarioFechado), ds('honorarioFechado')),
    kpiCard('Valor mensal fechado', 'repete', curto(T.mensalFechado), brl(T.mensalFechado) + ' por mês', ds('mensalFechado')), conv);
}
const BI_ESTREITO = () => matchMedia('(max-width:760px)').matches;
const nomeMes = (a, m) => MES3[m - 1] + (m === 1 ? '/' + String(a).slice(2) : '');
const milhar = v => { const x = (Number(v) || 0) / 1000; return x.toLocaleString('pt-BR', { maximumFractionDigits: x < 10 && x % 1 ? 1 : 0 }); };
function graficosBI(r, serie, { papel = false } = {}) {
  const ch = serie === 'mensal' ? 'mensal' : 'honorario', estreito = !papel && BI_ESTREITO();
  const pts = (estreito ? r.evolucao.slice(-6) : r.evolucao).map(x => ({ rot: nomeMes(x.ano, x.mes), rotLongo: `${MESES[x.mes - 1]}/${x.ano}`, valor: x[ch], rotulo: milhar(x[ch]), titulo: `${brl(x[ch])}, ${plural(x.fechados, 'contrato', 'contratos')}`, atual: x.noPeriodo }));
  const P = r.previsao, solto = [[P.vencida, 'com a previsão vencida'], [P.semData, 'sem data prevista'], [P.depois, 'para depois disso']].filter(([x]) => x.quantidade);
  const nota = tx => el('p', { class: 'dica nota-bi' }, tx);
  return {
    evolucao: pts.some(p => p.valor) ? [colunas(pts, { largura: estreito ? 560 : 960, altura: papel ? 190 : 230 }), nota(`Em milhares de reais${ch === 'mensal' ? ' por mês' : ''}. ${r.futuro || !r.totais.fechados ? `${r.periodo.rotulo[0].toUpperCase() + r.periodo.rotulo.slice(1)} ainda sem contratos fechados.` : `Em verde-escuro, ${r.periodo.rotulo}.`}`)] : el('div', { class: 'vazio' }, 'Nenhum contrato fechado nestes 12 meses.'),
    previsao: r.totais.pipelineAbertas ? [barrasH([...P.meses.map(x => ({ nome: estreito ? `${MES3[x.mes - 1][0].toUpperCase() + MES3[x.mes - 1].slice(1)}/${x.ano}` : `${MESES[x.mes - 1][0].toUpperCase() + MESES[x.mes - 1].slice(1)}/${x.ano}`, valor: x.ponderado, rotulo: curto(x.ponderado), titulo: brl(x.ponderado), sub: plural(x.quantidade, 'negócio', 'negócios') }))], { vazio: 'Nenhum negócio com previsão para os próximos 3 meses.' }),
      solto.length ? nota('Fora do gráfico: ' + solto.map(([x, t]) => `${plural(x.quantidade, 'negócio', 'negócios')} ${t} (${curto(x.ponderado)})`).join('; ') + '.') : null, nota(`Total previsto: ${curto(r.totais.pipelinePonderado)}, contando o que está fora do gráfico. É o honorário multiplicado pela chance de fechar.`)] : el('div', { class: 'vazio' }, 'Nenhum negócio em aberto.'),
    etapas: [barrasH(r.porEtapa.map(x => ({ nome: x.nome, valor: x.honorario, rotulo: curto(x.honorario), titulo: brl(x.honorario), sub: plural(x.quantidade, 'negócio', 'negócios') })), { vazio: 'Nenhum negócio em aberto com valor.' }), r.totais.pipelineAbertas ? nota(`Total: ${plural(r.totais.pipelineAbertas, 'negócio', 'negócios')}, ${curto(r.totais.pipelineHonorario)} em honorários.`) : null],
    produtos: [barrasH(r.porProduto.filter(x => x.honorarioFechado > 0).slice(0, 8).map(x => ({ nome: x.nome, valor: x.honorarioFechado, rotulo: curto(x.honorarioFechado), titulo: brl(x.honorarioFechado), sub: x.pipelineHonorario ? curto(x.pipelineHonorario) + ' em aberto' : 'nada em aberto' })), { vazio: 'Nenhum contrato fechado no período.' })],
    motivos: barrasH(r.motivosPerda.map(x => ({ nome: x.motivo, valor: x.quantidade, rotulo: String(x.quantidade), titulo: plural(x.quantidade, 'negócio', 'negócios'), sub: curto(x.honorario) })), { vazio: 'Nenhum negócio perdido no período.' }),
  };
}
// três frases calculadas para abrir o relatório impresso
function frasesBI(r) {
  const T = r.totais, A = r.anterior, out = [];
  if (!r.futuro && (T.honorarioFechado || A.totais.honorarioFechado)) {
    const v = A.totais.honorarioFechado ? Math.round((T.honorarioFechado - A.totais.honorarioFechado) / A.totais.honorarioFechado * 100) : null;
    out.push(`${T.fechados === 1 ? 'Foi fechado 1 contrato' : `Foram fechados ${T.fechados} contratos`}, com ${brl(T.honorarioFechado)} em honorários` + (v == null ? '.' : v === 0 ? `, igual a ${rotComp(A.periodo)}.` : `, ${v > 0 ? 'alta' : 'queda'} de ${Math.abs(v)}% em relação a ${rotComp(A.periodo)}.`));
  }
  const ca = A.totais.decididos ? A.totais.fechados / A.totais.decididos : null, c = T.decididos ? T.fechados / T.decididos : null;
  if (!r.futuro && c != null) out.push(`Conversão de ${T.fechados} em ${T.decididos} negócios decididos` + (T.decididos >= MIN_CONV ? ` (${convTxt(T.fechados, T.decididos)})` : '') + (ca == null || Math.abs(c - ca) < .005 ? '.' : `, ${c > ca ? 'acima' : 'abaixo'} de ${rotComp(A.periodo)} (${A.totais.fechados} de ${A.totais.decididos}).`));
  if (r.destravar.quantidade) out.push(`${plural(r.destravar.quantidade, 'negócio está parado ou sem próxima ação', 'negócios estão parados ou sem próxima ação')}, somando ${brl(r.destravar.honorario)} em honorários.`);
  const m = r.motivosPerda[0]; if (m) out.push(`Motivo de perda mais comum: ${m.motivo} (${m.quantidade} de ${T.perdidos}).`);
  return out;
}
function montarImpressao(r) {
  document.getElementById('impressao')?.remove();
  const ger = gestor() && !exec(), g = graficosBI(r, 'honorario', { papel: true });
  const bl = (titulo, ...c) => el('section', { class: 'ib' }, el('h2', null, titulo), c);
  const quem = [gestor() ? (exec() ? 'Carteira de ' + nomeExec(exec()) : 'Todos os executivos') : 'Carteira de ' + (me()?.nome || ''), S.rel.parceiro ? 'Parceiro: ' + nomeParc(S.rel.parceiro) : ''].filter(Boolean).join(' · ');
  const agora = new Date(), emissao = `${D.fmtData(r.hoje)} às ${String(agora.getHours()).padStart(2, '0')}:${String(agora.getMinutes()).padStart(2, '0')}`;
  const ex = r.porExecutivo.filter(l => l.visitasRealizadas || l.fechados || l.perdidos || l.pipelineAbertas).map(l => ({ ...l, rotulo: nomeLinha(l, r.porExecutivo) }));
  const C = (chave, titulo, tipo = 'texto') => ({ chave, titulo, tipo });
  const fr = frasesBI(r), pos = `posição em ${D.fmtData(r.hoje)}`;
  const no = el('div', { id: 'impressao' },
    el('header', null, el('img', { src: './img/assinatura_horizontal.svg?v=20270101e', alt: 'CKS⁴ CRM', height: '34' }), el('div', null, el('h1', null, 'Resultados: ' + r.periodo.rotulo), el('p', null, quem + (r.emAndamento ? ` · em andamento, até ${D.fmtData(r.hoje)}` : '') + (S.demo ? ' · DADOS DE EXEMPLO' : '')), el('p', { class: 'em' }, `Emitido em ${emissao}${me()?.nome ? ' por ' + me().nome : ''}`))),
    fr.length ? el('ul', { class: 'ifr' }, fr.map(x => el('li', null, x))) : null,
    kpisBI(r),
    bl(`O que destravar primeiro (${pos})`, tabela(colsDestravar(ger), r.destravar.itens, null, 'Nada parado.')),
    bl('Evolução em 12 meses: honorário fechado', g.evolucao), bl(`Previsão de fechamento (${pos})`, g.previsao),
    bl(`Negócios em aberto por etapa (${pos})`, g.etapas),
    ger ? bl('Desempenho por executivo', tabelaExec(ex, r.totais, { papel: true }), el('p', { class: 'dica' }, NOTA_PREV())) : null,
    bl('Honorário por produto', g.produtos), bl('Por que perdemos', g.motivos),
    bl(`Contratos fechados (${r.fechados.length})`, tabela([C('dataFechamento', 'Data', 'data'), C('empresa', 'Empresa'), ger ? C('executivo', 'Executivo') : null, C('tese', 'Produtos'), C('honorarioEstimado', 'Honorário', 'moeda'), C('valorMensal', 'Valor mensal', 'moeda')].filter(Boolean), r.fechados)),
    el('p', { class: 'dica ifim' }, 'Os honorários são os valores estimados no fechamento de cada contrato, não o que já foi recebido.'));
  document.body.append(no);
  return no;
}
let _tituloAntes = null;
function imprimirRelatorio(r) {
  const no = montarImpressao(r), img = no.querySelector('img');
  const abrir = () => { _tituloAntes = document.title; document.title = `CKS4 - Resultados - ${r.periodo.rotulo.replace('/', '-').replace('º', 'o')}`; window.print(); };
  if (img.complete) abrir(); else { img.onload = img.onerror = abrir; }
}
addEventListener('afterprint', () => { document.getElementById('impressao')?.remove(); if (_tituloAntes != null) { document.title = _tituloAntes; _tituloAntes = null; } });
// Ctrl+P na tela de relatórios também sai no formato de papel
addEventListener('beforeprint', () => {
  if (S.rota === 'relatorios' && me()) montarImpressao(R.painelBI(ST(), { tipo: S.rel.tipo, ano: S.rel.ano, mes: S.rel.mes, executivo: exec(), parceiroId: S.rel.parceiro || null, hoje: D.hojeISO() }));
  else document.getElementById('impressao')?.remove();   // nunca reaproveita uma folha antiga (outra carteira ou outro usuário)
});
function telaRelatorios() {
  const F = S.rel, h = D.hojeISO(), ex = exec();
  const r = R.painelBI(ST(), { tipo: F.tipo, ano: F.ano, mes: F.mes, executivo: ex, parceiroId: F.parceiro || null, hoje: h });
  const noPer = { mes: 'no mês', tri: 'no trimestre', ano: 'no ano' }[r.periodo.tipo];
  const T = r.totais;
  const anoAt = Number(h.slice(0, 4));
  const anos = []; for (let a = anoAt + 1; a >= anoAt - 4; a--) anos.push([a, String(a)]);
  const ger = gestor() && !ex;
  const C = (chave, titulo, tipo = 'texto') => ({ chave, titulo, tipo });
  const linhasExec = (r.porExecutivo || []).map(l => ({ ...l, rotulo: rotuloExec(l.executivo) || l.nome }));
  const temNum = (l, ks) => ks.some(k => Number(l[k]) > 0);
  const linhasExecVis = linhasExec.filter(l => temNum(l, ['visitas', 'visitasRealizadas', 'fechados', 'honorarioFechado', 'mensalFechado', 'perdidos', 'pipelineAbertas', 'pipelinePonderado']));
  const linhasParcVis = (r.porParceiro || []).filter(l => l.parceiroId ? temNum(l, ['contasComoParceiro', 'contasComoSubparceiro', 'contasComoIndicador', 'fechados', 'honorarioFechado', 'comissaoPrevista', 'comissaoMensalPrevista', 'pipelineAbertas', 'indicacoes']) : temNum(l, ['fechados', 'honorarioFechado']));
  const blocos = [
    { bloco: 'resumo', rotulo: 'Resumo do período (indicadores)', gerar: () => R.gerarCSV(R.linhasTotais(T), R.COLUNAS_TOTAIS) },
    gestor() ? { bloco: 'executivos', rotulo: 'Por executivo', gerar: () => R.gerarCSV(linhasExec, R.COLUNAS.porExecutivo) } : null,
    { bloco: 'parceiros', rotulo: 'Por parceiro', gerar: () => R.csvPorParceiro(r) },
    { bloco: 'produtos', rotulo: 'Por produto', gerar: () => R.gerarCSV(r.porProduto || [], R.COLUNAS.porProduto) },
    { bloco: 'fechados', rotulo: 'Contratos fechados', gerar: () => R.gerarCSV(r.fechados || [], R.COLUNAS.oportunidades) },
    { bloco: 'visitas', rotulo: 'Visitas do período', gerar: () => R.gerarCSV(r.visitas || [], R.COLUNAS.visitas) },
    { bloco: 'etapas', rotulo: 'Pipeline por etapa', gerar: () => R.gerarCSV(r.porEtapa || [], R.COLUNAS.porEtapa || [C('nome', 'Etapa'), C('quantidade', 'Qtde', 'numero'), C('credito', 'Crédito', 'moeda'), C('honorario', 'Honorário', 'moeda'), C('ponderado', 'Ponderado', 'moeda'), C('mensal', 'Mensal', 'moeda')]) },
    { bloco: 'perdidos', rotulo: 'Perdidos', gerar: () => R.gerarCSV(r.perdidos || [], R.COLUNAS.oportunidades) },
    { bloco: 'motivos', rotulo: 'Motivos de perda', gerar: () => R.gerarCSV(r.motivosPerda || [], R.COLUNAS.motivosPerda) }].filter(Boolean);
  const head = el('div', { class: 'phead' },
    el('div', { class: 'tt' }, el('h1', null, 'Resultados: ' + r.periodo.rotulo),
      el('div', { class: 'sub' }, [gestor() ? (ex ? 'Carteira de ' + nomeExec(ex) : 'Todos os executivos') : 'Sua carteira', F.parceiro ? 'parceiro ' + (nomeParc(F.parceiro) || '') : '', r.emAndamento ? `em andamento, até ${D.fmtData(h)}` : ''].filter(Boolean).join(' · '))),
    el('div', { class: 'acts' },
      el('div', { class: 'seg', role: 'group', 'aria-label': 'Período', id: 'rel-tipo' }, [['mes', 'Mês'], ['tri', 'Trimestre'], ['ano', 'Ano']].map(([k, l]) => el('button', { type: 'button', 'data-tipo': k, 'aria-pressed': String(r.periodo.tipo === k), onclick: () => { F.tipo = k; render(); } }, l))),
      r.periodo.tipo === 'ano' ? null : r.periodo.tipo === 'tri'
        ? el('select', { id: 'rel-tri', class: 'fsel', 'aria-label': 'Trimestre', onchange: ev => { F.mes = Number(ev.target.value); render(); } }, opcoes([1, 4, 7, 10].map((m, i) => [m, `${i + 1}º trimestre`]), r.periodo.mes, null))
        : el('select', { id: 'rel-mes', class: 'fsel', 'aria-label': 'Mês', onchange: ev => { F.mes = Number(ev.target.value); render(); } }, opcoes(MESES.map((m, i) => [i + 1, m[0].toUpperCase() + m.slice(1)]), F.mes, null)),
      el('select', { id: 'rel-ano', class: 'fsel', 'aria-label': 'Ano', onchange: ev => { F.ano = Number(ev.target.value); render(); } }, opcoes(anos, F.ano, null)),
      el('select', { id: 'rel-parc', class: 'fsel' + (F.parceiro ? ' on' : ''), 'aria-label': 'Parceiro', onchange: ev => { F.parceiro = ev.target.value; render(); } },
        opcoes(ST().parceiros.slice().sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR')).map(p => [p._id, p.nome]), F.parceiro, 'Todos os parceiros')),
      el('button', { type: 'button', class: 'btn', id: 'relExp', 'aria-haspopup': 'menu', onclick: ev => menuExportar(ev.currentTarget, blocos) }, ico('down'), 'Exportar', ico('chevd')),
      btn('Imprimir ou PDF', () => imprimirRelatorio(r), 'pri', { icone: 'imprimir' })));
  const g = graficosBI(r, F.serie === 'mensal' ? 'mensal' : 'honorario');
  const serie = el('div', { class: 'seg', role: 'group', 'aria-label': 'Valor do gráfico', id: 'rel-serie' }, [['honorario', 'Honorário'], ['mensal', 'Valor mensal']].map(([k, l]) => el('button', { type: 'button', 'aria-pressed': String((F.serie || 'honorario') === k), onclick: () => { F.serie = k; render(); } }, l)));
  const hoje = el('span', { class: 'posicao' }, `posição em ${D.fmtData(h)}`);
  const charts = el('div', { class: 'charts' },
    card('O que destravar primeiro', [r.destravar.quantidade ? el('p', { class: 'semmov' }, `${plural(r.destravar.quantidade, 'negócio parado ou sem próxima ação', 'negócios parados ou sem próxima ação')}, somando ${brl(r.destravar.honorario)} em honorários.${r.destravar.quantidade > 10 ? ' Abaixo, os 10 maiores.' : ''}`) : null,
      listaDestravar(r, ger)], { id: 'bi-destravar', cls: 'larga', flush: true, extra: hoje.cloneNode(true) }),
    card(BI_ESTREITO() ? 'Últimos 6 meses' : 'Evolução em 12 meses', g.evolucao, { id: 'bi-evolucao', cls: 'larga', extra: serie }),
    card('Previsão de fechamento', g.previsao, { id: 'bi-previsao', extra: hoje }),
    card('Negócios em aberto por etapa', g.etapas, { id: 'bi-etapas', extra: hoje.cloneNode(true) }),
    gestor() && !ex ? card('Desempenho por executivo', [tabelaExec(linhasExecVis.map(l => ({ ...l, rotulo: nomeLinha(l, linhasExec) })), T),
      linhasExec.length > linhasExecVis.length ? el('div', { class: 'semmov' }, 'Sem movimento no período: ', linhasExec.filter(l => !linhasExecVis.includes(l)).map(l => l.nome).join(', ')) : null, el('div', { class: 'semmov' }, NOTA_PREV())], { id: 'executivos', cls: 'larga', flush: true }) : null,
    card('Honorário por produto', g.produtos, { id: 'bi-produtos' }),
    card('Por que perdemos', g.motivos, { id: 'bi-motivos' }));
  const met = (l, v, sub, tit) => el('div', { class: 'met' }, el('div', { class: 'ml' }, l), el('div', { class: 'mv', title: tit || '' }, v), sub ? el('small', null, sub) : null);
  const mets = el('div', { class: 'mets' },
    met('Mensal × 12', curto(T.arrFechado), null, brl(T.arrFechado)),
    met('Comissões (total)', curto(T.comissaoTotalFechada), T.comissaoParceiroMensalFechada ? curto(T.comissaoParceiroMensalFechada) + '/mês' : null, brl(T.comissaoTotalFechada)),
    met('Comissão de parceiros', curto(T.comissaoPorPapel.parceiro), null, brl(T.comissaoPorPapel.parceiro)),
    met('Comissão de subparceiros', curto(T.comissaoPorPapel.subparceiro), null, brl(T.comissaoPorPapel.subparceiro)),
    met('Comissão de indicadores', curto(T.comissaoPorPapel.indicador), null, brl(T.comissaoPorPapel.indicador)),
    met('Visitas realizadas', String(T.visitasRealizadas), `${T.visitasAgendadas} agendadas, ${T.visitasCanceladas} canceladas`),
    met('Taxa de realização', pct(T.taxaRealizacao), `${T.visitasRealizadas} de ${T.visitasBaseTaxa} visitas já vencidas`),
    met('Propostas enviadas', String(T.propostasEnviadas)),
    met('Ticket médio', curto(T.ticketMedio), null, brl(T.ticketMedio)), met('Ciclo médio', T.cicloMedioDias == null ? '—' : T.cicloMedioDias + ' dias'),
    met('Novas empresas / oportunidades', `${T.novasEmpresas} / ${T.novasOportunidades}`));
  const LIMT = 10;
  const bloco = (id, titulo, cols, linhas, onRow, semMov = []) => {
    const aberto = S.relAbertos?.has(id), corta = linhas.length > LIMT && !aberto;
    const nota = { parceiros: 'Um contrato pode ter mais de um participante: ele aparece para cada um, então as linhas não somam.', produtos: 'Um contrato com mais de um produto aparece em cada produto; o honorário é só a parte daquele produto.' }[id];
    return el('section', { class: 'sec', id }, card(titulo, [nota && linhas.length ? el('div', { class: 'semmov' }, nota) : null, tabela(cols, corta ? linhas.slice(0, LIMT) : linhas, onRow),
      semMov.length ? el('div', { class: 'semmov' }, 'Sem movimento no período: ', semMov.join(', ')) : null,
      linhas.length > LIMT ? el('div', { class: 'tmais' }, btn(aberto ? 'Mostrar menos' : `Ver todas (${linhas.length})`, () => { (S.relAbertos ||= new Set())[aberto ? 'delete' : 'add'](id); render(); }, 'sm ghost')) : null], { flush: true, cnt: linhas.length }));
  };
  const abrirOp = l => abrirPainel('oportunidade', l.id);
  return el('div', { class: 'bi' }, head, kpisBI(r), charts,
    el('h2', { style: { margin: '28px 0 12px', fontSize: '16px' } }, 'Detalhes ' + noPer), mets,
    T.fechadosComParceiro ? el('p', { class: 'dica', id: 'rel-hon-parc', style: { margin: '0 0 16px' } }, el('strong', null, brl(T.honorarioComParceiro)), ` em ${plural(T.fechadosComParceiro, 'contrato', 'contratos')} com parceiro, cada um contado uma vez.`) : null,
    bloco('produtos', 'Por produto', [C('nome', 'Produto'), C('fechados', 'Fechados', 'numero'), C('creditoFechado', 'Crédito fechado', 'moeda'), C('honorarioFechado', 'Honorário fechado', 'moeda'),
      C('mensalFechado', 'Mensal fechado', 'moeda'), C('pipelineAbertas', 'Em aberto', 'numero'), C('pipelineHonorario', 'Honorário em aberto', 'moeda'), C('perdidos', 'Perdidos', 'numero')], r.porProduto || []),
    bloco('parceiros', 'Por parceiro, subparceiro e indicador', [C('nome', 'Nome'), C('categoriaNome', 'Categoria'), C('contasComoParceiro', 'Como parceiro', 'numero'), C('contasComoSubparceiro', 'Como subparc.', 'numero'),
      C('contasComoIndicador', 'Como indicador', 'numero'), C('fechados', 'Fechados', 'numero'), C('honorarioFechado', 'Honorário das contas', 'moeda'),
      C('pipelineAbertas', 'Abertas', 'numero'), C('comissaoPrevista', 'Comissão total', 'moeda'), C('comissaoMensalPrevista', 'Comissão mensal', 'moeda')],
    linhasParcVis, l => l.parceiroId && abrirPainel('parceiro', l.parceiroId), (r.porParceiro || []).filter(l => l.parceiroId && !linhasParcVis.includes(l)).map(l => l.nome)),
    bloco('fechados', 'Contratos fechados', [C('dataFechamento', 'Data', 'data'), C('empresa', 'Empresa'), ger ? C('executivo', 'Executivo') : null, C('tese', 'Produtos'), C('participantesTexto', 'Participantes'),
      C('honorarioEstimado', 'Honorário', 'moeda'), C('valorMensal', 'Mensal', 'moeda'), C('comissaoVista', F.parceiro ? 'Comissão da pessoa' : 'Comissão total', 'moeda'), C('comissaoDetalhe', 'Por papel')].filter(Boolean), r.fechados || [], abrirOp),
    bloco('visitas', 'Visitas do período', [C('data', 'Data', 'data'), C('hora', 'Hora'), C('empresa', 'Empresa'), ger ? C('executivo', 'Executivo') : null, C('tipo', 'Tipo'), C('status', 'Status'),
      C('resultado', 'Resultado'), C('proximoPasso', 'Próximo passo')].filter(Boolean), r.visitas || [], l => abrirPainel('visita', l.id)),
    bloco('perdidos', 'Perdidos', [C('dataPerda', 'Data', 'data'), C('empresa', 'Empresa'), ger ? C('executivo', 'Executivo') : null, C('tese', 'Produtos'), C('motivoPerda', 'Motivo'),
      C('honorarioEstimado', 'Honorário', 'moeda')].filter(Boolean), r.perdidos || [], abrirOp),
    cardFeitoAssistente());
}

// gestor: filtro "Feito pela assistente" (auditoria), respeitando o seletor de executivo
function cardFeitoAssistente() {
  if (!dono() || S.demo || typeof D.listarAlteracoesAssistente !== 'function') return null;
  const ex = exec() || '', F = S.fpa || (S.fpa = { chave: null, itens: null, erro: '', carregando: false });
  if (F.chave !== ex && !F.carregando) {
    F.carregando = true; F.erro = '';
    D.listarAlteracoesAssistente({ carteira: ex || null, limite: 200 })
      .then(r => { F.itens = r; F.chave = ex; }).catch(e => { F.erro = msgErro(e); F.chave = ex; })
      .finally(() => { F.carregando = false; if (S.rota === 'relatorios') agendarRender(); });
  }
  const atualizar = btn('Atualizar', () => { F.chave = null; render(); }, 'sm ghost');
  const corpo = F.erro ? el('div', { class: 'geral', role: 'alert' }, F.erro)
    : !F.itens ? el('p', { class: 'dica', style: { padding: '12px 20px' } }, 'Carregando…')
    : F.itens.length ? el('div', { class: 'lista' }, F.itens.slice(0, 60).map(a => itemAlteracao(a, { comCarteira: !ex })))
    : vazioBonito('Nada feito pela assistente', ex ? 'Nenhuma alteração da assistente nesta carteira.' : 'Quando a assistente cadastrar ou editar algo, aparece aqui.', { icone: 'check', neutro: true });
  return card('Feito pela assistente', corpo, { id: 'rel-assist', flush: true, cnt: F.itens ? F.itens.length : null, extra: atualizar });
}
// ───────────────────────── PRODUTOS (cadastro: gestor grava; todos consultam) ─────────────────────────
function formProduto(id = null) {
  if (!S.demo && !D.podeGerenciarProdutos()) return aviso('Produtos', 'Só o gestor cadastra e altera produtos.');
  novoForm();
  const t = id ? produto(id) : null;
  if (id && !t) return aviso('Produto', TRAD.nao_encontrado);
  const v = t || { ambito: 'Federal', regimes: [], ativo: true, ordem: 100 };
  const regs = el('div', { class: 'fld full', 'data-row': 'regimes' }, el('label', null, 'Vale para os regimes *'),
    el('div', { class: 'chips regs' }, REG_PROD().map(r => el('label', { class: 'fchip' }, el('input', { type: 'checkbox', 'data-reg': r, checked: (v.regimes || []).includes(r) }), rotReg(r)))),
    el('div', { class: 'dica' }, 'Marque um ou mais. MEI não é atendido. "Sem fins lucrativos" = imunes/isentas da Receita.'),
    el('div', { class: 'err', 'data-err': 'regimes', id: 'eregimes' }));
  const corpo = el('div', { class: 'grid' },
    campo({ k: 'nome', l: 'Nome do produto', req: true, max: 60, full: true }, v.nome),
    campo({ k: 'ambito', l: 'Âmbito', t: 'select', req: true, vazio: null, op: AMB() }, v.ambito),
    campo({ k: 'ordem', l: 'Ordem na lista', t: 'pct', dica: 'Menor aparece primeiro.' }, String(v.ordem ?? 100)),
    regs,
    campo({ k: 'descricao', l: 'Descrição (opcional)', t: 'textarea', max: 500, full: true }, v.descricao),
    campo({ k: 'ativo', l: 'Produto ativo (aparece nas oportunidades novas)', t: 'check', full: true }, v.ativo !== false));
  return modalForm({ titulo: t ? 'Editar produto' : 'Novo produto', kind: 'produto', id, corpo, tamanho: 'sm', permitir: () => D.podeGerenciarProdutos(),
    onSalvar: async form => {
      const raw = lerRaw(corpo);
      const dados = { nome: raw.nome.trim(), ambito: raw.ambito, ordem: Math.round(nParse(raw.ordem) || 0), descricao: raw.descricao.trim(), ativo: !!raw.ativo,
        regimes: $$('[data-reg]', corpo).filter(i => i.checked).map(i => i.dataset.reg) };
      const val = D.validarProduto(dados);
      if (!val.ok) { setErros(form, val.erros, 'Confira os campos destacados.'); return false; }
      return await D.salvarProduto(dados, id);
    } });
}
async function excluirProdutoUi(id) {
  const t = produto(id);
  if (!await confirmar('Excluir produto', `Excluir "${t?.nome || 'produto'}"? Só dá para excluir produto que nunca foi usado.`, { ok: 'Excluir', perigo: true })) return;
  try { await D.excluirProduto(id); toast('Produto excluído'); } catch (e) { aviso('Não foi possível excluir', msgErro(e)); }
}
async function ativarProduto(id, ativo) {
  try { await D.salvarProduto({ ativo }, id); toast(ativo ? 'Produto ativado' : 'Produto desativado'); } catch (e) { aviso('Produtos', msgErro(e)); }
}
function telaProdutos() {
  const F = S.prod || (S.prod = { ambito: '', inativos: false });
  const pode = !S.demo && typeof D.podeGerenciarProdutos === 'function' && D.podeGerenciarProdutos() && podeEscrever();
  const todos = produtosUI();
  const lista = todos.filter(t => (!F.ambito || t.ambito === F.ambito) && (F.inativos || t.ativo !== false));
  const uso = id => (S.demo || typeof D.usoProduto !== 'function') ? 0 : D.usoProduto(id);
  const head = el('div', { class: 'phead' }, el('div', { class: 'tt' }, el('h1', null, 'Produtos'),
    el('div', { class: 'sub' }, `${plural(todos.filter(t => t.ativo !== false).length, 'produto ativo', 'produtos ativos')} · cada produto vale para um ou mais regimes`)),
    el('div', { class: 'acts' }, pode ? btn('Produto', () => formProduto(), 'pri', { icone: 'mais' }) : null));
  const tb = el('div', { class: 'tbar' },
    el('select', { id: 'prod-amb', class: 'fsel' + (F.ambito ? ' on' : ''), 'aria-label': 'Âmbito', onchange: ev => { F.ambito = ev.target.value; render(); } }, opcoes(AMB(), F.ambito, 'Todos os âmbitos')),
    el('label', { class: 'fchip' }, el('input', { type: 'checkbox', checked: F.inativos, onchange: ev => { F.inativos = ev.target.checked; render(); } }), 'Mostrar desativados'));
  const grupos = AMB().filter(a => !F.ambito || a === F.ambito).map(a => {
    const ts = lista.filter(t => (t.ambito || 'Federal') === a);
    if (!ts.length) return null;
    return card(a, el('div', { class: 'lista' }, ts.map(t => el('div', { class: 'item prod-item', 'data-id': t._id },
      el('div', { class: 'main' }, el('strong', null, t.nome, t.ativo === false ? el('span', { class: 'tag', style: { marginLeft: '8px' } }, 'Desativado') : null),
        el('span', { class: 'chips', style: { marginTop: '4px' } }, (t.regimes || []).map(r => tag(rotReg(r), 'info'))),
        t.descricao ? el('span', { class: 'sub' }, t.descricao) : null),
      el('span', { class: 'sub', title: 'Oportunidades que usam este produto' }, plural(uso(t._id), 'oportunidade', 'oportunidades')),
      pode ? el('div', { class: 'ia' }, btn('Editar', () => formProduto(t._id), 'sm ghost', { icone: 'lapis' }),
        btn(t.ativo === false ? 'Ativar' : 'Desativar', () => ativarProduto(t._id, t.ativo === false), 'sm ghost'),
        uso(t._id) ? null : btn('Excluir', () => excluirProdutoUi(t._id), 'sm ghost perigo')) : null))), { flush: true, cnt: ts.length, cls: 'grupo-prod' });
  }).filter(Boolean);
  return el('div', null, head, tb, grupos.length ? el('div', { class: 'stack' }, grupos)
    : el('div', { class: 'card' }, vazioBonito(vz('Nenhum produto', 'teses'), pode ? 'Cadastre o primeiro produto.' : 'O gestor cadastra os produtos.', { icone: 'moeda', neutro: true })),
    !pode && !S.demo ? el('p', { class: 'dica' }, 'Consulta: só o gestor cadastra e altera produtos.') : null);
}
const TELAS = { excluidos: () => telaExcluidos(), produtos: telaProdutos, listas: () => telaListas(), usuarios: () => telaUsuarios(), tarefas: telaTarefas, inicio: telaInicio, funil: telaFunil, empresas: telaEmpresas, agenda: telaAgenda, parceiros: telaParceiros, relatorios: telaRelatorios };


// ───────────────────────── TAREFAS DELEGADAS (gestor/assistente delegam; executivo conclui) ─────────────────────────
const tarefas = () => (ST().delegacoes || []);
const tarefa = id => tarefas().find(t => t._id === id) || null;
const verDelegar = () => gestor();                                                   // mostra os botões de delegar
const podeGravarTarefa = () => typeof D.podeDelegar === 'function' ? D.podeDelegar() : false;
// conclui só o executivo da carteira ou o gestor (a assistente delega, edita e cancela, mas não conclui)
const podeConcluirTarefa = t => t?.status === 'aberta' && (S.demo ? !assistente() : (typeof D.podeConcluirDelegacao === 'function' ? D.podeConcluirDelegacao(t) : false));
const podeExcluirTarefa = () => S.demo ? dono() : (typeof D.podeExcluirDelegacao === 'function' ? D.podeExcluirDelegacao() : false);
function vencidasT(executivo) {
  if (typeof D.tarefasVencidas === 'function') return D.tarefasVencidas(ST(), D.hojeISO(), { executivo });
  return [];
}
function statusTarefa(t) {
  const h = D.hojeISO();
  if (t.status === 'concluida') return tag('Concluída', 'ok', true);
  if (t.status === 'cancelada') return tag('Cancelada', '', true);
  if (t.prazo && t.prazo < h) return tag('Vencida ' + quandoRel(t.prazo, h), 'bad', true);
  return tag(t.prazo === h ? 'Vence hoje' : 'Prazo ' + D.fmtData(t.prazo), t.prazo === h ? 'warn' : 'info', true);
}
function formTarefa(id = null, ctx = null) {
  novoForm();
  const t = id ? tarefa(id) : null;
  if (id && !t) return aviso('Tarefa', TRAD.nao_encontrado);
  const v = t || { carteira: ctx?.carteira || exec() || '', empresaId: ctx?.empresaId || '', oportunidadeId: ctx?.oportunidadeId || '', prioridade: 'normal', prazo: D.somarDias(D.hojeISO(), 3) };
  const cart0 = t ? t._carteira : v.carteira;
  const empsDe = uid => ST().empresas.filter(e => e._carteira === uid).sort((a, b) => D.nomeEmpresa(a).localeCompare(D.nomeEmpresa(b), 'pt-BR'));
  const opsDe = idE => ST().oportunidades.filter(o => o.empresaId === idE && etapa(o.etapa).aberta !== false).map(o => [o._id, (o.titulo || o.tese) + ' · ' + etapa(o.etapa).nome]);
  const fOp = campo({ k: 'oportunidadeId', l: 'Oportunidade (opcional)', t: 'select', op: opsDe(v.empresaId), vazio: 'Nenhuma', full: true }, v.oportunidadeId || '');
  const fEmp = campoEmpresa(v.empresaId, { req: false, listaInicial: cart0 ? empsDe(cart0) : [], onChange: idE => { const sel2 = $('select', fOp); sel2.replaceChildren(...opcoes(opsDe(idE), '', 'Nenhuma')); } });
  fEmp.querySelector('label').textContent = 'Empresa (opcional)';
  fEmp.querySelector('.btn.plain')?.remove();  // delegar não cadastra empresa
  const cs = carteirasAtivas().filter(c => c.uid !== (me()?.papel === 'assistente' ? me().id : ''));
  const fCart = campo({ k: 'carteira', l: 'Executivo responsável', t: 'select', req: true, op: cs.map(c => [c.uid, c.rotulo || c.nome]), vazio: 'Selecione o executivo…', full: true }, cart0 || '');
  if (t) $('select', fCart).disabled = true;
  $('select', fCart).addEventListener('change', ev => { fEmp.setLista(empsDe(ev.target.value)); $('select', fOp).replaceChildren(...opcoes([], '', 'Nenhuma')); });
  const corpo = el('div', null,
    secao('Para quem', 'user', el('div', { class: 'grid' }, fCart)),
    secao('O que fazer', 'check', el('div', { class: 'grid' },
      campo({ k: 'titulo', l: 'Tarefa', req: true, max: 120, full: true, ph: 'Ex.: Visitar o financeiro e levar a proposta revisada' }, v.titulo),
      campo({ k: 'descricao', l: 'Detalhes', t: 'textarea', max: 1000, full: true }, v.descricao),
      campo({ k: 'prazo', l: 'Prazo', t: 'date', req: true }, v.prazo),
      campo({ k: 'prioridade', l: 'Prioridade', t: 'select', vazio: null, op: [['normal', 'Normal'], ['alta', 'Alta']] }, v.prioridade || 'normal'))),
    secao('Vincular (opcional)', 'predio', el('div', { class: 'grid' }, fEmp, fOp)));
  return modalForm({ titulo: t ? 'Editar tarefa' : 'Delegar tarefa', kind: 'tarefa', id, ctx, corpo, rotulo: t ? 'Salvar' : 'Delegar', permitir: podeGravarTarefa,
    onSalvar: async form => {
      const raw = lerRaw(corpo);
      const dados = { titulo: raw.titulo.trim(), descricao: raw.descricao.trim(), prazo: raw.prazo, prioridade: raw.prioridade || 'normal', empresaId: raw.empresaId || null, oportunidadeId: raw.oportunidadeId || null };
      const er = {};
      if (!t && !raw.carteira) er.carteira = 'Escolha o executivo.';
      const val = typeof D.validarDelegacao === 'function' ? D.validarDelegacao(dados) : { ok: true, erros: {} };
      Object.assign(er, val.erros || {});
      if (Object.keys(er).length) { setErros(form, er, 'Confira os campos destacados.'); return false; }
      return t ? await D.salvarDelegacao(dados, id) : await D.criarDelegacao(dados, { carteira: raw.carteira });
    } });
}
function formConcluirTarefa(id) {
  const t = tarefa(id);
  if (!t) return aviso('Tarefa', TRAD.nao_encontrado);
  novoForm();
  const grid = el('div', { class: 'grid' }, el('p', { class: 'full', style: { margin: 0 } }, el('strong', null, t.titulo), t.prazo ? ' · prazo ' + D.fmtData(t.prazo) : ''),
    campo({ k: 'comentarioConclusao', l: 'Comentário (opcional)', t: 'textarea', max: 500, full: true, ph: 'O que foi feito' }, ''));
  return modalForm({ titulo: 'Concluir tarefa', kind: 'concluirTarefa', id, corpo: grid, tamanho: 'sm', rotulo: 'Concluir', permitir: () => podeConcluirTarefa(t),
    onSalvar: async () => (await D.concluirDelegacao(id, lerRaw(grid).comentarioConclusao.trim())) ?? true });
}
const podeCobrarTarefa = t => !S.demo && typeof D.podeCobrarDelegacao === 'function' && D.podeCobrarDelegacao(t) && podeGravarTarefa();
function formCobrarTarefa(id) {
  const t = tarefa(id);
  if (!t) return aviso('Tarefa', TRAD.nao_encontrado);
  novoForm();
  const grid = el('div', { class: 'grid' }, el('p', { class: 'full', style: { margin: 0 } }, 'Cobrar ', el('strong', null, nomeExec(t._carteira)), ': ', el('strong', null, t.titulo), t.prazo ? ' · prazo ' + D.fmtData(t.prazo) : ''),
    campo({ k: 'nota', l: 'Lembrete (opcional)', t: 'textarea', max: 300, full: true, ph: 'Ex.: o cliente ligou pedindo retorno' }, ''),
    el('p', { class: 'dica full' }, 'A cobrança fica registrada na tarefa com data e quem cobrou; o executivo vê no Início dele.'));
  return modalForm({ titulo: 'Cobrar tarefa', kind: 'cobrarTarefa', id, corpo: grid, tamanho: 'sm', rotulo: 'Registrar cobrança', permitir: () => podeCobrarTarefa(t),
    onSalvar: async () => (await D.cobrarDelegacao(id, lerRaw(grid).nota.trim())) ?? true });
}
function textoCobrancas(t) {
  const cs = typeof D.cobrancasDelegacao === 'function' ? D.cobrancasDelegacao(t) : [];
  if (!cs.length) return '';
  const u = cs[cs.length - 1], quem = S.demo ? '' : nomeExec(u.por).split(' ')[0];
  return `Cobrada ${cs.length > 1 ? cs.length + '× · última ' : ''}${quem ? 'por ' + quem + ' ' : ''}em ${D.fmtData(D.isoParaDia(u.em)).slice(0, 5)}${u.nota ? ' – ' + u.nota : ''}`;
}
async function cancelarTarefa(id) {
  if (S.demo) return aviso('Cancelar tarefa', MSG_DEMO);
  if (!await confirmar('Cancelar tarefa', 'Cancelar esta tarefa? Ela continua no histórico como cancelada.', { ok: 'Cancelar tarefa', cancelar: 'Voltar', ler: true })) return;
  try { await D.cancelarDelegacao(id); toast('Tarefa cancelada'); } catch (e) { aviso('Não foi possível cancelar', msgErro(e)); }
}
async function excluirTarefa(id) {
  if (S.demo) return aviso('Excluir tarefa', MSG_DEMO);
  if (!await confirmar('Excluir tarefa', 'Excluir esta tarefa? Esta ação não pode ser desfeita.', { ok: 'Excluir', perigo: true })) return;
  try { await D.excluirDelegacao(id); toast('Tarefa excluída'); } catch (e) { aviso('Não foi possível excluir', msgErro(e)); }
}
function itemTarefa(t, { comExecutivo = false } = {}) {
  const sub = [t.empresaId ? nomeEmp(t.empresaId) : '', t.oportunidadeId ? (oport(t.oportunidadeId)?.tese || '') : '', comExecutivo ? nomeExec(t._carteira) : '',
    t.status === 'concluida' && t.concluidaPor ? 'Concluída por ' + (S.demo ? (S.demo.nomes[t.concluidaPor]?.nome || nomeExec(t.concluidaPor)) : nomeExec(t.concluidaPor)) : '',
    t.status === 'concluida' && t.comentarioConclusao ? 'Comentário: ' + t.comentarioConclusao : '', t.descricao && t.status === 'aberta' ? t.descricao : '',
    t.status === 'aberta' ? textoCobrancas(t) : ''].filter(Boolean).join(' · ');
  const aberta = t.status === 'aberta';
  return el('div', { class: 'item tarefa', 'data-id': t._id, 'data-status': t.status },
    el('button', { type: 'button', class: 'main', onclick: () => t.empresaId ? abrirPainel('empresa', t.empresaId) : (verDelegar() && aberta ? formTarefa(t._id) : null) },
      el('span', { class: 'chips', style: { marginBottom: '3px' } }, statusTarefa(t), t.prioridade === 'alta' ? tag('Alta prioridade', 'bad') : null),
      el('strong', null, t.titulo), sub ? el('span', { class: 'sub' }, sub) : null),
    el('div', { class: 'ia' },
      aberta && podeConcluirTarefa(t) ? btn('Concluir', () => formConcluirTarefa(t._id), verDelegar() ? 'sm' : 'sm pri') : null,
      aberta && podeCobrarTarefa(t) ? btn('Cobrar', () => formCobrarTarefa(t._id), 'sm', { title: 'Registrar cobrança (data e autor) nesta tarefa' }) : null,
      aberta && verDelegar() ? btn('Editar', () => formTarefa(t._id), 'sm ghost') : null,
      aberta && verDelegar() ? btn('Cancelar', () => cancelarTarefa(t._id), 'sm ghost') : null,
      podeExcluirTarefa() ? btn('Excluir', () => excluirTarefa(t._id), 'sm ghost perigo') : null));
}
// ───────── tarefas administrativas: só o gestor vê (tabela própria, RLS por dono) ─────────
const tarefasG = () => dono() ? (ST().tarefasGestor || []) : [];
const vencidaG = t => t.status === 'aberta' && t.prazo && t.prazo < D.hojeISO();
const extrasG = () => dono() && (!exec() || exec() === me()?.id) ? tarefasG() : [];   // entram nas contas dele, não nas de um executivo filtrado
function formTarefaGestor(id = null, ctx = null) {
  if (!dono()) return;
  novoForm();
  const t = id ? tarefasG().find(x => x._id === id) : null;
  if (id && !t) return aviso('Tarefa', TRAD.nao_encontrado);
  const v = t || { prioridade: 'normal', prazo: '', empresaId: ctx?.empresaId || '' };
  const fCli = campo({ k: 'cliente', l: 'Cliente (texto livre, opcional)', max: 120, full: true, ph: 'Quando o cliente não está no CRM' }, v.empresaId ? '' : v.cliente);   // com empresa ligada, o banco guarda o nome dela em cliente (fica se a empresa for excluída)
  const fEmp = campoEmpresa(v.empresaId || '', { req: false, listaInicial: [...ST().empresas].sort((a, b) => D.nomeEmpresa(a).localeCompare(D.nomeEmpresa(b), 'pt-BR')), onChange: x => { fCli.hidden = !!x; } });
  fEmp.querySelector('label').textContent = 'Empresa cadastrada (opcional)'; fEmp.querySelector('.btn.plain')?.remove(); fCli.hidden = !!v.empresaId;
  const corpo = el('div', null, el('p', { class: 'dica', style: { marginTop: 0 } }, 'Só você vê esta tarefa.'), el('div', { class: 'grid' },
    campo({ k: 'titulo', l: 'Tarefa', req: true, max: 120, full: true, ph: 'Ex.: Conferir o contrato do novo cliente' }, v.titulo),
    campo({ k: 'descricao', l: 'Detalhes', t: 'textarea', max: 1000, full: true }, v.descricao),
    campo({ k: 'prazo', l: 'Prazo (opcional)', t: 'date' }, v.prazo),
    campo({ k: 'prioridade', l: 'Prioridade', t: 'select', vazio: null, op: [['normal', 'Normal'], ['alta', 'Alta']] }, v.prioridade), fEmp, fCli));
  return modalForm({ titulo: t ? 'Editar tarefa administrativa' : 'Nova tarefa administrativa', kind: 'tarefaGestor', id, ctx, corpo, onSalvar: async form => {
    const raw = lerRaw(corpo), dados = { titulo: raw.titulo.trim(), descricao: raw.descricao.trim(), prazo: raw.prazo, prioridade: raw.prioridade, empresaId: raw.empresaId || null, cliente: raw.cliente.trim() };
    const val = D.validarTarefaGestor(dados);
    if (!val.ok) { setErros(form, val.erros, 'Confira os campos destacados.'); return false; }
    return await D.salvarTarefaGestor(dados, id);
  } });
}
async function acaoTarefaG(fn, msg) { if (S.demo) return aviso('Tarefa', MSG_DEMO); try { await fn(); toast(msg); } catch (e) { aviso('Tarefa', msgErro(e)); } }
function itemTarefaG(t, { marcar = false } = {}) {
  const aberta = t.status === 'aberta', st = aberta && !t.prazo ? tag('Sem prazo', '') : statusTarefa(t);
  const sub = [t.empresaId ? nomeEmp(t.empresaId) : t.cliente, t.descricao].filter(Boolean).join(' · ');
  return el('div', { class: 'item tarefa', 'data-tg': t._id, 'data-status': t.status },
    el('button', { type: 'button', class: 'main', onclick: () => formTarefaGestor(t._id) }, el('span', { class: 'chips', style: { marginBottom: '3px' } }, st, t.prioridade === 'alta' && aberta ? tag('Alta prioridade', 'bad') : null, marcar ? tag('Só você vê', 'pri') : null),
      el('strong', null, t.titulo), sub ? el('span', { class: 'sub' }, sub) : null),
    el('div', { class: 'ia' }, aberta ? btn('Concluir', () => acaoTarefaG(() => D.concluirTarefaGestor(t._id), 'Tarefa concluída'), 'sm') : btn('Reabrir', () => acaoTarefaG(() => D.concluirTarefaGestor(t._id, false), 'Tarefa reaberta'), 'sm'),
      marcar ? null : btn('Editar', () => formTarefaGestor(t._id), 'sm ghost'),
      marcar ? null : btn('Excluir', async () => { if (!S.demo && !await confirmar('Excluir tarefa', `Excluir "${t.titulo}"? Esta ação não pode ser desfeita.`, { ok: 'Excluir', perigo: true })) return; acaoTarefaG(() => D.excluirTarefaGestor(t._id), 'Tarefa excluída'); }, 'sm ghost perigo')));
}
const abaTar = F => dono() ? (F.aba || 'todas') : 'equipe';
const abasTarefas = F => dono() ? el('div', { class: 'abas-tar' }, abas([['todas', 'Todas', [...tarefas().filter(t => !exec() || t._carteira === exec()), ...extrasG()].filter(t => t.status === 'aberta').length],
  ['equipe', [el('span', { class: 'rl' }, 'Delegadas à equipe'), el('span', { class: 'rc' }, 'Delegadas')], tarefas().filter(t => t.status === 'aberta' && (!exec() || t._carteira === exec())).length], ['minhas', [el('span', { class: 'rl' }, 'Minhas tarefas administrativas'), el('span', { class: 'rc' }, 'Administrativas')], tarefasG().filter(t => t.status === 'aberta').length]], abaTar(F), k => { S.tar = { f: 'abertas', aba: k }; render(); })) : null;
function telaMinhasTarefas(F) {
  const filtro = { abertas: t => t.status === 'aberta', vencidas: vencidaG, concluidas: t => t.status === 'concluida' };
  if (!filtro[F.f]) F.f = 'abertas';
  const cont = Object.fromEntries(Object.entries(filtro).map(([k, f]) => [k, tarefasG().filter(f).length]));
  const lista = tarefasG().filter(filtro[F.f]).sort((a, b) => (a.prazo || '9').localeCompare(b.prazo || '9') || (a.prioridade === 'alta' ? -1 : 1));
  const nova = () => btn('Nova tarefa', () => formTarefaGestor(), 'pri w', { icone: 'mais' });
  return el('div', null, el('div', { class: 'phead' }, el('div', { class: 'tt' }, el('h1', null, 'Tarefas'), el('div', { class: 'sub' }, `${plural(cont.abertas, 'aberta', 'abertas')}, ${cont.vencidas ? 'sendo ' + plural(cont.vencidas, 'vencida', 'vencidas') : 'nenhuma vencida'} · só você vê`)), el('div', { class: 'acts' }, nova())),
    abasTarefas(F),
    el('div', { class: 'tbar' }, el('div', { class: 'seg', role: 'group', 'aria-label': 'Situação', id: 'targ-f' }, [['abertas', 'Abertas'], ['vencidas', 'Vencidas'], ['concluidas', 'Concluídas']].map(([k, l]) =>
      el('button', { type: 'button', 'aria-pressed': String(F.f === k), dataset: { f: k }, onclick: () => { F.f = k; render(); } }, l, ' ', el('span', { class: 'cnum' }, String(cont[k])))))),
    lista.length ? card(null, el('div', { class: 'lista' }, lista.map(t => itemTarefaG(t))), { flush: true }) : el('div', { class: 'card' }, vazioBonito({ abertas: 'Nenhuma tarefa aberta', vencidas: 'Nenhuma tarefa vencida', concluidas: 'Nenhuma tarefa concluída' }[F.f], F.f === 'abertas' ? 'Anote aqui o que é só seu: nem a assistente nem os executivos veem.' : null, { icone: 'check', neutro: F.f !== 'vencidas', acoes: F.f === 'abertas' ? [nova()] : [] })));
}
function telaTarefas() {
  const h = D.hojeISO(), ex = exec();
  if (!gestor()) { location.replace('#inicio'); return el('div'); }   // troca a entrada: voltar não cai aqui de novo
  const F = S.tar || (S.tar = { f: 'abertas' });
  if (F.aba === 'minhas' && dono()) return telaMinhasTarefas(F);
  const minhas = abaTar(F) === 'todas' ? extrasG() : [], todas = tarefas().filter(t => !ex || t._carteira === ex);   // "Todas" = o que o número do Início soma
  const filtro = { abertas: t => t.status === 'aberta', vencidas: t => t.status === 'aberta' && t.prazo && t.prazo < h, concluidas: t => t.status === 'concluida', canceladas: t => t.status === 'cancelada' };
  const cont = Object.fromEntries(Object.entries(filtro).map(([k, f]) => [k, todas.filter(f).length + minhas.filter(f).length]));
  const lista = todas.filter(filtro[F.f]).sort((a, b) => (a.prazo || '').localeCompare(b.prazo || '') || (a.prioridade === 'alta' ? -1 : 1));
  const head = el('div', { class: 'phead' }, el('div', { class: 'tt' }, el('h1', null, dono() ? 'Tarefas' : 'Tarefas delegadas'),
    el('div', { class: 'sub' }, `${plural(cont.abertas, 'aberta', 'abertas')}, ${cont.vencidas ? 'sendo ' + plural(cont.vencidas, 'vencida', 'vencidas') : 'nenhuma vencida'}` + (ex ? ' · ' + nomeExec(ex) : ' · toda a equipe'))),
    el('div', { class: 'acts' }, verDelegar() ? btn('Delegar tarefa', () => formTarefa(null, { carteira: ex || '' }), 'pri', { icone: 'mais' }) : null));
  const seg = el('div', { class: 'tbar' }, el('div', { class: 'seg', role: 'group', 'aria-label': 'Situação', id: 'tar-f' },
    [['abertas', 'Abertas'], ['vencidas', 'Vencidas'], ['concluidas', 'Concluídas'], ['canceladas', 'Canceladas']].map(([k, l]) =>
      el('button', { type: 'button', 'aria-pressed': String(F.f === k), dataset: { f: k }, onclick: () => { F.f = k; render(); } }, l, ' ', el('span', { class: 'cnum' }, String(cont[k]))))));
  const grupos = new Map();
  for (const t of lista) { if (!grupos.has(t._carteira)) grupos.set(t._carteira, []); grupos.get(t._carteira).push(t); }
  const cards = [...grupos.entries()].sort((a, b) => nomeExec(a[0]).localeCompare(nomeExec(b[0]), 'pt-BR')).map(([uid, ts]) =>
    card(nomeExec(uid) + (carteirasVis().find(c => c.uid === uid)?.gerenciada ? ' (gerenciada)' : ''), el('div', { class: 'lista' }, ts.map(t => itemTarefa(t))), { flush: true, cnt: ts.length, cls: 'grupo-tar' }));
  const minhasF = minhas.filter(filtro[F.f]).sort((a, b) => (a.prazo || '9').localeCompare(b.prazo || '9'));
  if (minhasF.length) cards.unshift(card('Minhas tarefas administrativas', el('div', { class: 'lista' }, minhasF.map(t => itemTarefaG(t))), { flush: true, cnt: minhasF.length, cls: 'grupo-tar' }));
  return el('div', null, head, abasTarefas(F), seg, cards.length ? el('div', { class: 'stack' }, cards)
    : el('div', { class: 'card' }, vazioBonito(vz({ abertas: 'Nenhuma tarefa aberta', vencidas: 'Nenhuma tarefa vencida', concluidas: 'Nenhuma tarefa concluída', canceladas: 'Nenhuma tarefa cancelada' }[F.f], 'delegacoes'),
      F.f === 'abertas' ? 'Delegue uma tarefa a um executivo: ela aparece no Início dele.' : null, { icone: 'check', neutro: F.f !== 'vencidas', acoes: F.f === 'abertas' && verDelegar() ? [btn('Delegar tarefa', () => formTarefa(null, { carteira: ex || '' }), 'pri')] : [] })));
}

// ───────────────────────── busca global (Ctrl+K) ─────────────────────────
function abrirBusca() {
  if (!S.pronto || pilha.some(m => m.busca)) return;
  fecharMenu(); fecharSide();
  const inp = el('input', { type: 'search', placeholder: 'Buscar empresa, CNPJ, parceiro ou oportunidade…', 'aria-label': 'Busca global', autocomplete: 'off' });
  const res = el('div', { class: 'gres', role: 'listbox' });
  let itens = [], selI = 0;
  const m = { busca: true, form: null, fechar: null, root: null };
  const fechar = () => { const i = pilha.indexOf(m); if (i >= 0) pilha.splice(i, 1); m.root.remove(); avisarCamadas(); };
  m.fechar = fechar;
  function buscar() {
    const q = normBusca(inp.value), qd = digitos(inp.value);
    const out = [];
    const es = ST().empresas.filter(daCarteira).filter(e => !q || casaEmpresa(e, q, qd)).slice(0, q ? 8 : 5);
    if (es.length) { out.push({ h: q ? 'Empresas' : 'Empresas' }); es.forEach(e => out.push({ ic: 'predio', t: D.nomeEmpresa(e), s: [D.fmtCnpj(e.cnpj) || 'Falta CNPJ', [e.municipio, e.uf].filter(Boolean).join('/')].filter(Boolean).join(' · '), go: () => abrirPainel('empresa', e._id) })); }
    if (q) {
      const ps = ST().parceiros.filter(p => normBusca([p.nome, p.empresa, p.municipio].join(' ')).includes(q)).slice(0, 5);
      if (ps.length) { out.push({ h: 'Parceiros' }); ps.forEach(p => out.push({ ic: 'aperto', t: p.nome, s: [p.empresa, p.tipo].filter(Boolean).join(' · '), go: () => abrirPainel('parceiro', p._id) })); }
      const os = ST().oportunidades.filter(daCarteira).filter(o => normBusca([o.titulo, nomesProdutos(o), nomeEmp(o.empresaId)].join(' ')).includes(q)).slice(0, 5);
      if (os.length) { out.push({ h: 'Oportunidades' }); os.forEach(o => out.push({ ic: 'etapa', t: o.titulo || o.tese, s: etapa(o.etapa).nome + ' · ' + brl(o.honorarioEstimado), go: () => abrirPainel('oportunidade', o._id) })); }
    } else {
      out.push({ h: 'Ir para' });
      [['inicio', 'Início', 'home'], ['agenda', 'Agenda', 'cal'], ['funil', 'Funil', 'funil'], ['empresas', 'Empresas', 'predio'], ['parceiros', 'Parceiros', 'aperto'], ['relatorios', 'Relatórios', 'grafico']]
        .forEach(([r, t, ic]) => out.push({ ic, t, s: '', go: () => { irRota('#' + r); } }));
    }
    itens = out.filter(x => !x.h); selI = 0;
    res.replaceChildren(...(out.length ? out.map(x => x.h ? el('div', { class: 'gh' }, x.h) : el('button', { type: 'button', class: 'gi', role: 'option', onclick: () => { fechar(); x.go(); } },
      el('span', { class: 'ico' }, ico(x.ic)), el('span', { class: 't' }, el('strong', null, x.t), x.s ? el('small', null, x.s) : null), ico('chevr'))) : [el('div', { class: 'gv' }, 'Nada encontrado.')]));
    marca();
  }
  function marca() { $$('.gi', res).forEach((b, i) => b.classList.toggle('sel', i === selI)); $$('.gi', res)[selI]?.scrollIntoView({ block: 'nearest' }); }
  inp.addEventListener('input', buscar);
  inp.addEventListener('keydown', ev => {
    if (ev.key === 'ArrowDown') { ev.preventDefault(); selI = Math.min(itens.length - 1, selI + 1); marca(); }
    else if (ev.key === 'ArrowUp') { ev.preventDefault(); selI = Math.max(0, selI - 1); marca(); }
    else if (ev.key === 'Enter') { ev.preventDefault(); const x = itens[selI]; if (x) { fechar(); x.go(); } }
  });
  const box = el('div', { class: 'gbusca', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Busca' }, el('div', { class: 'gin' }, ico('busca'), inp, el('kbd', null, 'Esc')), res);
  m.root = el('div', { class: 'overlay', onclick: ev => { if (ev.target === m.root) fechar(); } }, box);
  pilha.push(m); $('#modais').append(m.root); avisarCamadas();
  buscar(); setTimeout(() => inp.focus(), 0);
}

// ───────────────────────── modo demonstração ─────────────────────────
function entrarDemo(papelDemo = null) {
  const m = me();
  const pp = typeof papelDemo === 'string' ? papelDemo : (m?.papel || (m?.isOwner ? 'gestor' : 'executivo'));
  if (pp === 'assistente') {
    // visão da assistente: dados da equipe inteira (gerados como gestor) e o nome dela no rodapé
    S.demo = gerarDemo({ meId: 'demo-sergio', isOwner: true, meNome: 'Sérgio', hoje: D.hojeISO() });
    S.demo.nomes[m?.id || 'demo-me'] = { nome: 'Jaqueline', email: '' };
  } else S.demo = gerarDemo({ meId: m?.id || 'demo-me', isOwner: pp === 'gestor', meNome: m ? D.nomeExecutivo(m.id) : '', hoje: D.hojeISO() });
  S.demo.papel = pp;
  S.exec = null; S.ph = null; S.pendTodas = false; S.pendTipo = ''; limparGrupos(); fecharPainel(); fecharMenu(); fecharSide(); scrollTo(0, 0);
  toast('Modo demonstração: dados de exemplo, nada é salvo');
  render();
}
function sairDemo() {
  S.demo = null; S.exec = null; S.ph = null; S.pendTipo = ''; limparGrupos(); fecharPainel(); fecharMenu();
  while (pilha.length) pilha[pilha.length - 1].fechar();
  render();
}
function renderDemoBar() {
  const b = $('#demoBar');
  if (!S.demo) { b.hidden = true; b.replaceChildren(); return; }
  const chave = 'on|' + (S.demo.papel || '');
  if (b.dataset.on === chave && !b.hidden) return;
  b.dataset.on = chave;
  b.replaceChildren(ico('info'), el('span', { class: 'rl' }, 'Dados de exemplo — nada é salvo' + (S.demo.papel === 'assistente' ? ' · vendo como assistente (Jaqueline)' : '')), el('span', { class: 'rc' }, 'Exemplo – nada é salvo'),
    el('button', { type: 'button', class: 'btn sm sairdemo', onclick: sairDemo, 'aria-label': 'Sair da demonstração' }, el('span', { class: 'rl' }, 'Sair da demonstração'), el('span', { class: 'rc' }, 'Sair')));
  b.hidden = false;
}

const n0 = v => Number(v || 0).toLocaleString('pt-BR');

// ───────────────────────── FASE 2: login, senha, aprovação (telas de acesso) ─────────────────────────
// Estados novos do data.js: sem_login · redefinir_senha · sem_acesso (motivo: aguardando_aprovacao | inativo | config_ausente | sem_perfil)
const EST_AUTH = ['sem_login', 'redefinir_senha'];
S.auth = { modo: 'entrar', info: '', email: '' };
// campo de senha com o "olhinho": mostra/esconde o que está sendo digitado; ao enviar volta a esconder
function comOlho(inp) {
  const b = el('button', { type: 'button', class: 'olho', 'aria-pressed': 'false' });
  const por = ver => { inp.type = ver ? 'text' : 'password'; b.setAttribute('aria-pressed', String(ver)); b.setAttribute('aria-label', 'Mostrar senha'); b.title = ver ? 'Esconder senha' : 'Mostrar senha'; b.replaceChildren(ico(ver ? 'olhoFechado' : 'olho')); };
  por(false);
  b.addEventListener('mousedown', ev => ev.preventDefault());   // não tira o cursor do campo
  b.addEventListener('click', () => { const p = inp.selectionStart; por(inp.type === 'password'); try { inp.setSelectionRange(p, p); } catch { /* ok */ } });
  inp.setAttribute('autocapitalize', 'none'); inp.setAttribute('spellcheck', 'false');
  queueMicrotask(() => inp.form?.addEventListener('submit', () => por(false), true));
  return el('div', { class: 'senha' }, inp, b);
}
function campoAuth(k, l, tipo, ac, extra = {}) {
  const id = 'auth-' + k, inp = el('input', { id, 'data-k': k, name: k, type: tipo, autocomplete: ac, required: true, 'aria-describedby': 'e' + id, ...extra });
  return el('div', { class: 'fld' }, el('label', { for: id }, l), tipo === 'password' ? comOlho(inp) : inp,
    el('div', { class: 'err', id: 'e' + id, 'data-err': k }));
}
// Telas de acesso: painel verde só com o símbolo (sem texto) + formulário com o wordmark "CKS⁴ | CRM" (logo aprovada).
const imgMarca = (claro, escuro, alt, w, h, cls = '') => [
  el('img', { class: 'marca-claro ' + cls, src: './img/' + claro, alt, width: w, height: h }),
  el('img', { class: 'marca-escuro ' + cls, src: './img/' + escuro, alt, width: w, height: h })];
function caixaAuth(titulo, sub, corpo, rodape = null) {
  return el('div', { class: 'auth' },
    el('div', { class: 'auth-arte' }, el('img', { src: './img/simbolo_fundo_escuro.svg', alt: 'Símbolo CKS⁴', width: 240, height: 240 })),
    el('div', { class: 'auth-lado' }, el('section', { class: 'card auth-card' },
      el('div', { class: 'auth-logo' }, imgMarca('wordmark.svg', 'wordmark_fundo_escuro.svg', 'CKS⁴', 141, 45), el('span', { class: 'auth-crm' }, 'CRM')),
      el('h1', null, titulo), sub ? el('p', { class: 'auth-sub' }, sub) : null, corpo, rodape ? el('div', { class: 'auth-pe' }, rodape) : null)));
}
function formAuth(campos, rotulo, enviar) {
  const geral = el('div', { class: 'geral', role: 'alert', hidden: true });
  const info = S.auth.info ? el('div', { class: 'auth-info', role: 'status' }, S.auth.info) : null;
  const b = el('button', { type: 'submit', class: 'btn pri w auth-ok' }, rotulo);
  const f = el('form', { novalidate: true, class: 'auth-form' }, info, geral, ...campos, b);
  f.addEventListener('submit', async ev => {
    ev.preventDefault();
    limparErros(f); geral.hidden = true;
    const raw = lerRaw(f);
    b.disabled = true; const t = b.textContent; b.textContent = 'Aguarde…';
    try { await enviar(raw, f); }
    catch (e) { if (e?.code === 'validacao') setErros(f, errosDe(e), e.message); else { geral.hidden = false; geral.textContent = msgErro(e); } }
    finally { b.disabled = false; b.textContent = t; }
  });
  return f;
}
function irAuth(modo, info = '') { S.auth.modo = modo; S.auth.info = info; S.authChave = null; render(); setTimeout(() => $('.auth input')?.focus(), 0); }
const linkAuth = (txt, modo) => el('button', { type: 'button', class: 'lk', onclick: () => irAuth(modo) }, txt);
function telaLogin() {
  const m = S.auth.modo;
  if (m === 'cadastrar') {
    return caixaAuth('Criar conta', 'Use o seu e-mail de trabalho. O gestor libera o acesso depois do cadastro.',
      formAuth([campoAuth('nome', 'Nome', 'text', 'name', { maxlength: 80 }), campoAuth('email', 'E-mail', 'email', 'email', { value: S.auth.email }),
        campoAuth('senha', 'Senha (mínimo 8 caracteres)', 'password', 'new-password', { minlength: 8 }), campoAuth('senha2', 'Repita a senha', 'password', 'new-password')],
      'Criar conta', async (raw, f) => {
        if (raw.senha !== raw.senha2) { setErros(f, { senha2: 'As senhas não conferem.' }, 'Confira os campos destacados.'); return; }
        S.auth.email = raw.email.trim();
        const r = await D.cadastrar({ email: raw.email.trim(), senha: raw.senha, nome: raw.nome.trim() });
        if (r?.precisaConfirmarEmail) irAuth('entrar', r.mensagem);
      }), el('span', null, 'Já tem conta? ', linkAuth('Entrar', 'entrar')));
  }
  if (m === 'esqueci') {
    return caixaAuth('Esqueci a senha', 'Enviamos um link para você criar uma nova senha.',
      formAuth([campoAuth('email', 'E-mail', 'email', 'email', { value: S.auth.email })], 'Enviar link', async raw => {
        S.auth.email = raw.email.trim();
        const r = await D.recuperarSenha(raw.email.trim());
        irAuth('entrar', r.mensagem + ' Abra o link neste aparelho ou em outro.');
      }), linkAuth('Voltar para entrar', 'entrar'));
  }
  return caixaAuth('Entrar', S.st.mensagem && S.st.estado === 'sem_login' ? S.st.mensagem : 'Acesse com o seu e-mail e senha.',
    formAuth([campoAuth('email', 'E-mail', 'email', 'username', { value: S.auth.email }), campoAuth('senha', 'Senha', 'password', 'current-password')],
      'Entrar', async raw => { S.auth.email = raw.email.trim(); S.auth.info = ''; await D.entrar(raw.email.trim(), raw.senha); }),
    [linkAuth('Esqueci a senha', 'esqueci'), el('span', null, 'Primeiro acesso? ', linkAuth('Criar conta', 'cadastrar'))]);
}
function telaRedefinir() {
  const conv = S.st.motivo === 'convite', email = D.sessao?.()?.usuario?.email;
  return caixaAuth(conv ? 'Bem-vindo ao CKS⁴' : 'Nova senha',
    conv ? `Crie a sua senha para acessar o CRM${email ? ' com ' + email : ''}. Você vai usá-la sempre que entrar.` : 'Crie a sua nova senha para entrar no CRM.',
    formAuth([campoAuth('senha', (conv ? 'Senha' : 'Nova senha') + ' (mínimo 8 caracteres)', 'password', 'new-password', { minlength: 8 }), campoAuth('senha2', conv ? 'Repita a senha' : 'Repita a nova senha', 'password', 'new-password')],
      conv ? 'Criar senha e entrar' : 'Salvar nova senha', async (raw, f) => {
        if (raw.senha !== raw.senha2) { setErros(f, { senha2: 'As senhas não conferem.' }, 'Confira os campos destacados.'); return; }
        const r = await D.redefinirSenha(raw.senha); toast(r?.mensagem || 'Senha alterada');
      }), linkAuth('Cancelar e sair', 'entrar'));
}
async function sairConta() { fecharSide(); fecharMenu(); try { await D.sair(); } catch (e) { console.error(e); } S.exec = null; S.pronto = false; S.auth = { modo: 'entrar', info: '', email: S.auth.email }; fecharPainel(); render(); }
function telaSemAcesso() {
  const mot = S.st.motivo, ses = D.sessao?.();
  const tit = { aguardando_aprovacao: 'Cadastro aguardando aprovação', inativo: 'Acesso desativado', config_ausente: 'CRM não configurado' }[mot] || 'Sem acesso aos dados';
  const txt = S.st.mensagem || 'Peça ao gestor para liberar o seu acesso.';
  return caixaAuth(tit, null, el('div', null,
    el('p', { class: 'auth-txt' }, txt),
    ses?.usuario?.email ? el('p', { class: 'auth-txt mut' }, 'Conta: ' + ses.usuario.email) : null,
    mot === 'aguardando_aprovacao' ? el('div', { class: 'load-mini' }, el('div', { class: 'spin' }), el('span', null, 'Esta tela atualiza sozinha quando o gestor aprovar.')) : null),
    mot === 'config_ausente' ? null : btn('Sair', sairConta, 'ghost'));
}

// ───────────────────────── FASE 2: USUÁRIOS (gestor aprova, define papel e desativa) ─────────────────────────
const ROT_PAPEL = { gestor: 'Gestor', assistente: 'Assistente', executivo: 'Executivo' };
const usuarios = () => (D.STORE.usuarios || []);
const pendentesU = () => usuarios().filter(u => !u.aprovado && u.ativo);
async function acaoUsuario(fn, okMsg) { try { await fn(); toast(okMsg); } catch (e) { aviso('Usuários', msgErro(e)); } render(); }
function menuAprovar(ancora, u) {
  abrirMenu(ancora, [{ titulo: 'Aprovar ' + (u.nome || u.email) + ' como' },
    ...['executivo', 'assistente', 'gestor'].map(p => ({ texto: ROT_PAPEL[p], icone: p === 'executivo' ? 'user' : 'users', acao: () => acaoUsuario(() => D.aprovarUsuario(u.id, p), 'Acesso liberado') }))]);
}
function telaUsuarios() {
  if (!S.usuariosLidos) { S.usuariosLidos = true; D.listarUsuarios().then(() => render()).catch(() => {}); }
  const pode = dono() && !S.demo;
  const souEu = u => u.id === me()?.id;
  const status = u => !u.ativo ? tag('Inativo', 'bad') : !u.aprovado ? tag('Aguardando', 'warn') : tag('Ativo', 'ok');
  const linha = u => el('div', { class: 'item cols-usu' },
    el('div', { class: 'main' }, el('strong', null, u.nome || '(sem nome)'), el('span', { class: 'sub' }, u.email)),
    el('span', { class: 'c' }, pode && u.aprovado && u.ativo && !souEu(u)
      ? el('select', { class: 'fsel', 'aria-label': 'Papel de ' + (u.nome || u.email), onchange: ev => acaoUsuario(() => D.definirPapel(u.id, ev.target.value), 'Papel alterado') }, opcoes(Object.entries(ROT_PAPEL), u.papel))
      : (u.aprovado ? ROT_PAPEL[u.papel] : '—')),
    el('span', { class: 'c' }, status(u)),
    el('span', { class: 'c xm' }, u.criadoEm ? D.fmtData(u.criadoEm) : ''),
    el('span', { class: 'c acts' }, !pode || souEu(u) ? null
      : !u.ativo ? btn('Reativar', () => acaoUsuario(() => D.desativarUsuario(u.id, true), 'Usuário reativado'), 'sm')
      : !u.aprovado ? [btn('Aprovar', ev => menuAprovar(ev.currentTarget, u), 'sm pri'), btn('Recusar', async () => { if (await confirmar('Recusar cadastro', `Desativar o cadastro de ${u.email}?`, { ok: 'Recusar', perigo: true })) acaoUsuario(() => D.desativarUsuario(u.id, false), 'Cadastro recusado'); }, 'sm ghost')]
      : btn('Desativar', async () => { if (await confirmar('Desativar usuário', `${u.nome || u.email} perde o acesso ao CRM na hora. Os dados da carteira continuam.`, { ok: 'Desativar', perigo: true })) acaoUsuario(() => D.desativarUsuario(u.id, false), 'Usuário desativado'); }, 'sm ghost')));
  const grupo = (titulo, lista, vazio) => card(titulo, lista.length ? el('div', { class: 'tabela' },
    el('div', { class: 'thead cols-usu' }, el('span', null, 'Nome / e-mail'), el('span', null, 'Papel'), el('span', null, 'Situação'), el('span', { class: 'xm' }, 'Cadastro'), el('span', null, '')),
    el('div', { class: 'lista' }, lista.map(linha))) : el('p', { class: 'vazio' }, vazio), { cnt: lista.length, flush: !!lista.length });
  const pend = pendentesU(), ativos = usuarios().filter(u => u.aprovado && u.ativo), inat = usuarios().filter(u => !u.ativo);
  return el('div', null,
    el('div', { class: 'phead' }, el('div', { class: 'tt' }, el('h1', null, 'Usuários'),
      el('div', { class: 'sub' }, pode ? 'Cada pessoa cria a própria conta em "Criar conta" na tela de entrada; aqui você libera o acesso e escolhe o papel.' : 'Somente o gestor aprova e altera usuários.'))),
    el('div', { class: 'grade-usu' },
      grupo('Aguardando aprovação', pend, 'Nenhum cadastro aguardando.'),
      grupo('Com acesso', ativos, 'Ninguém aprovado ainda.'),
      inat.length ? grupo('Sem acesso (desativados)', inat, '') : null,
      card('Papéis', el('ul', { class: 'papeis' },
        el('li', null, el('strong', null, 'Gestor: '), 'vê e altera tudo, aprova usuários, distribui listas, transfere empresas.'),
        el('li', null, el('strong', null, 'Assistente: '), 'vê todas as carteiras; lança e edita empresas, oportunidades, visitas e parceiros em nome dos executivos; marca Perdido, descarta das Listas e cria em etapa avançada sempre com motivo; delega e cobra tarefas. Não marca Ganho, não altera %, não transfere, não distribui, não gerencia usuários e não exclui.'),
        el('li', null, el('strong', null, 'Executivo: '), 'vê e trabalha só a própria carteira.')))));
}

// ───────────────────────── FASE 2: LISTAS de prospecção (seção G) ─────────────────────────
S.lis = { lista: '', uf: '', municipio: '', regime: '', porte: '', texto: '', status: 'livre', pagina: 0, sel: new Set(), res: null, carregando: false, erro: '', muns: null, ind: null, chave: '' };
const POR_PAG = 50;
const PORTES = ['MICRO EMPRESA', 'EMPRESA DE PEQUENO PORTE', 'DEMAIS', 'NÃO INFORMADO'];
const ROT_STATUS_L = { livre: 'Livres', distribuida: 'Distribuídas', descartada: 'Descartadas' };
function filtrosLista() { const f = S.lis; return { uf: f.uf, municipio: f.municipio, regimes: f.regime ? [f.regime] : null, porte: f.porte, texto: f.texto, status: f.status || null }; }
async function abrirListaUi(id) {
  const f = S.lis;
  Object.assign(f, { lista: id, uf: '', municipio: '', pagina: 0, sel: new Set(), res: null, muns: null, ind: null, erro: '' });
  render();
  if (!id) { try { D.fecharLista(); } catch {} return; }
  try { if (id === D.TODAS_LISTAS) D.fecharLista(); else D.abrirLista(id); } catch {}
  try { const [muns, ind] = await Promise.all([D.municipiosDaLista(id), D.indicadoresListaServidor(id)]); if (S.lis.lista === id) { f.muns = muns; f.ind = ind; } } catch (e) { f.erro = msgErro(e); }
  buscarListaUi();
}
let seqLista = 0;
async function buscarListaUi() {
  const f = S.lis; if (!f.lista) return;
  const meu = ++seqLista; f.carregando = true; f.erro = ''; render();
  try { const r = await D.buscarNaLista(f.lista, filtrosLista(), { pagina: f.pagina, porPagina: POR_PAG }); if (meu === seqLista) f.res = r; }
  catch (e) { if (meu === seqLista) f.erro = msgErro(e); }
  finally { if (meu === seqLista) { f.carregando = false; render(); } }
}
async function atualizarIndicadoresLista() { const f = S.lis; try { f.ind = await D.indicadoresListaServidor(f.lista); f.muns = await D.municipiosDaLista(f.lista, f.uf); } catch {} }
// a seleção guarda "lista|cnpj": cada ação volta para a lista de origem da linha
const chaveL = i => (i.listaId || S.lis.lista) + '|' + i.cnpj;
const itensSel = () => [...S.lis.sel].map(k => { const p = k.lastIndexOf('|'); return { listaId: k.slice(0, p), cnpj: k.slice(p + 1) }; });
async function trocarUfLista(uf) {
  const f = S.lis; Object.assign(f, { uf, municipio: '', pagina: 0, sel: new Set(), muns: null });
  buscarListaUi();
  try { const m = await D.municipiosDaLista(f.lista, uf); if (f.uf === uf) { f.muns = m; render(); } } catch { /* o filtro por cidade fica sem opções */ }
}
function formDistribuir() {
  const cnpjs = itensSel();
  novoForm();
  const corpo = el('div', { class: 'grid' },
    campo({ k: 'carteira', l: 'Executivo (carteira de destino)', t: 'select', req: true, full: true, op: carteirasAtivas().map(c => [c.uid, c.rotulo || c.nome]), vazio: 'Selecione…' }, exec() || ''),
    campo({ k: 'tese', l: 'Produto da oportunidade', t: 'select', req: true, full: true, op: produtosUI().filter(t => t.ativo).map(t => [t._id, t.nome]) }, produtosUI().some(t => t._id === 'revisao-geral' && t.ativo) ? 'revisao-geral' : (produtosUI().find(t => t.ativo)?._id || '')),
    chipsDatas(campo({ k: 'prazo', l: 'Prazo para o primeiro contato', t: 'date', req: true, full: true, dica: 'Vira a próxima ação de cada empresa e aparece na agenda do executivo.' }, D.somarDias(D.hojeISO(), 7))),
    el('p', { class: 'dica full' }, `${plural(cnpjs.length, 'empresa vai', 'empresas vão')} para a carteira escolhida, cada uma com uma oportunidade em "Prospecção". CNPJs que já estão em alguma carteira são pulados.`));
  modalForm({ titulo: 'Distribuir para executivo', kind: 'distribuir', corpo, rotulo: `Distribuir ${cnpjs.length}`, permitir: () => dono(), onSalvar: async form => {
    const raw = lerRaw(form);
    if (!raw.carteira) { setErros(form, { carteira: 'Escolha o executivo.' }, 'Escolha o executivo.'); return false; }
    if (!raw.prazo || raw.prazo < D.hojeISO()) { setErros(form, { prazo: 'Escolha um prazo de hoje em diante.' }, 'Confira o prazo.'); return false; }
    const r = await D.distribuirItens(cnpjs, raw.carteira, { tese: raw.tese, prazo: raw.prazo });
    const pul = r.puladas.length;
    S.lis.sel = new Set(); await atualizarIndicadoresLista(); buscarListaUi();
    setTimeout(() => aviso('Distribuição concluída', `${plural(r.criadas.length, 'empresa distribuída', 'empresas distribuídas')} para ${nomeExec(raw.carteira)}.` +
      (pul ? ` ${plural(pul, 'pulada', 'puladas')}: ` + [...new Set(r.puladas.map(p => ({ grupo_em_atendimento: 'grupo em atendimento' + (p.executivo ? ' (' + p.executivo + ')' : ''), ja_em_carteira: 'já em carteira' + (p.executivo ? ' (' + p.executivo + ')' : ''), ja_distribuida: 'já distribuída', descartada: 'descartada', cnpj_invalido: 'CNPJ inválido' }[p.motivo] || p.motivo)))].join('; ') + '.' : '') +
      (r.interrompido ? ' A distribuição foi interrompida; tente de novo.' : '')), 50);
    return true;
  } });
}
// descarte com motivo (obrigatório para a assistente; o gestor pode reativar depois)
function descartarSel() {
  const cnpjs = itensSel();
  const exige = assistente();
  novoForm();
  const corpo = el('div', { class: 'grid' },
    el('p', { class: 'full', style: { margin: 0 } }, `Marcar ${plural(cnpjs.length, 'empresa', 'empresas')} como descartada${cnpjs.length === 1 ? '' : 's'}? Elas saem das "livres"` + (exige ? ' (o gestor pode reativar).' : ' (dá para reativar depois).')),
    campo({ k: 'motivo', l: exige ? 'Motivo do descarte' : 'Motivo do descarte (opcional)', req: exige, max: 200, full: true, ph: 'Ex.: empresa fechou / já atendida pelo contador' }, ''));
  modalForm({ titulo: 'Descartar da lista', kind: 'descartar', corpo, rotulo: `Descartar ${cnpjs.length}`, tamanho: 'sm', permitir: () => D.podeDescartarLista(),
    onSalvar: async form => {
      const motivo = lerRaw(corpo).motivo.trim();
      if (exige && motivo.length < MIN_MOTIVO()) { const msg = `Informe o motivo do descarte (mínimo ${MIN_MOTIVO()} letras).`; setErros(form, { motivo: msg }, msg); return false; }
      const r = await D.descartarItens(cnpjs, { motivo });
      S.lis.sel = new Set(); await atualizarIndicadoresLista(); buscarListaUi();
      setTimeout(() => toast(`${r.descartadas} descartada(s)`), 0);
      return true;
    } });
}
async function reativarSel() {
  try { const n = await D.reativarItens(itensSel()); toast(`${n} reativada(s)`); S.lis.sel = new Set(); await atualizarIndicadoresLista(); buscarListaUi(); }
  catch (e) { aviso('Listas', msgErro(e)); }
}
const TETO_EXPORT = 10000;   // linhas por arquivo: acima disso o celular trava e ninguém usa a planilha
async function exportarLista() {
  const f = S.lis, linhas = [], total = f.res?.total || 0;
  if (!total) return aviso('Exportar', 'Nenhuma empresa com estes filtros.');
  if ((total > TETO_EXPORT || f.res.maisDe) && !await confirmar(f.res.maisDe ? 'Exportar?' : 'Exportar só uma parte?', `O filtro tem ${f.res.maisDe ? 'mais de ' : ''}${n0(total)} empresas e cada arquivo leva no máximo ${n0(TETO_EXPORT)} (as primeiras, por cidade). Para levar tudo, filtre por estado, cidade ou regime e exporte em partes.`, { ok: f.res.maisDe ? 'Exportar' : `Exportar as primeiras ${n0(TETO_EXPORT)}` })) return;
  toast('Preparando o arquivo…');
  try {
    for (let p = 0; p < TETO_EXPORT / 500; p++) { const r = await D.buscarNaLista(f.lista, filtrosLista(), { pagina: p, porPagina: 500 }); linhas.push(...r.itens); if (r.itens.length < 500) break; }
  } catch (e) { aviso('Exportar', msgErro(e)); return; }
  const cols = [['cnpj', 'CNPJ'], ['razaoSocial', 'Razão social'], ['nomeFantasia', 'Nome fantasia'], ['matrizFilial', 'Matriz/Filial'], ['cnae', 'CNAE'], ['cnaeDescricao', 'Atividade'], ['porte', 'Porte'],
    ['municipio', 'Município'], ['uf', 'UF'], ['telefone', 'Telefone'], ['email', 'E-mail'], ['regimeTributario', 'Regime'], ['anoRegime', 'Ano regime'], ['status', 'Situação na lista'], ['exec', 'Executivo']];
  const q = v => { let s = String(v ?? ''); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
  const txt = '\ufeff' + [cols.map(c => c[1]).join(';'), ...linhas.map(l => cols.map(([k]) => q(k === 'cnpj' ? D.fmtCnpj(l.cnpj) : k === 'exec' ? (l.carteira ? nomeExec(l.carteira) : '') : l[k])).join(';'))].join('\r\n');
  exportarCSV(`cks4-lista-${f.lista === D.TODAS_LISTAS ? 'todas' : f.lista}${f.uf ? '-' + f.uf.toLowerCase() : ''}${f.municipio ? '-' + f.municipio.toLowerCase().replace(/\s+/g, '-') : ''}.csv`, txt);
}
// ───────────────────────── importar lista (CSV) — só gestor ─────────────────────────
// Lê os CSVs no navegador e envia em lotes. Se cair, é só escolher os mesmos arquivos: continua de onde parou (e reenviar não duplica).
const CHAVE_IMP = 'cks4-importacao';
const impLer = () => { try { return JSON.parse(localStorage.getItem(CHAVE_IMP)) || {}; } catch { return {}; } };
const impGravar = (id, v) => { try { const o = impLer(); if (v) o[id] = v; else delete o[id]; localStorage.setItem(CHAVE_IMP, JSON.stringify(o)); } catch { /* sem localStorage: recomeça do zero, sem duplicar */ } };
function formImportarLista() {
  novoForm();
  const hoje = D.hojeISO(), arqs = [], sinal = { parar: false };
  let enviando = false, lendo = 0;
  const inp = el('input', { type: 'file', accept: '.csv,text/csv', multiple: true, id: fid('arquivos'), 'data-k-arq': '1', onchange: () => ler([...inp.files]) });
  const quadro = el('div', { class: 'imp-lista full', 'aria-live': 'polite' });
  const barra = el('progress', { max: 100, value: 0, 'aria-label': 'Andamento da importação' }), txt = el('div', { class: 'num', role: 'status' });
  const bParar = btn('Parar', () => { sinal.parar = true; bParar.disabled = true; txt.textContent = 'Parando…'; }, 'sm');
  const andamento = el('div', { class: 'imp-and full', hidden: true }, barra, txt, el('div', { class: 'dica' }, 'Só termina quando aparecer “Importação concluída”. Não feche esta tela e não deixe o computador dormir. Se fechar, abra neste mesmo computador e navegador, escolha os mesmos arquivos e clique em Importar: continua de onde parou, sem duplicar.'), bParar);
  const fBase = campo({ k: 'base', l: 'Mês da base da Receita', req: true, max: 7, ph: 'AAAA-MM', dica: 'Aparece no passo 3 do caderno do Colab ("Mês mais recente").' }, hoje.slice(0, 7));
  $('input', fBase).type = 'month';
  const corpo = el('div', { class: 'grid' },
    el('div', { class: 'fld full' }, el('label', { for: inp.id }, 'Arquivos CSV gerados pelo caderno *'), inp,
      el('div', { class: 'dica' }, 'Um arquivo por estado (Lista_GO_….csv). Pode escolher vários de uma vez. Faça pelo computador, não pelo celular.'), el('div', { class: 'err', 'data-err': 'arquivos' })),
    quadro, fBase, andamento);
  let esp = null;   // espaço no banco, conferido antes de gravar
  const conferir = async () => { const boas = arqs.filter(a => a.csv && !a.erro && !a.feito); esp = boas.length ? await D.espacoParaListas(boas.map(a => ({ id: a.meta.id, total: a.csv.total }))) : null; return esp; };
  const msgNaoCabe = e => `Não cabe: o banco está com ${n0(e.bancoMb)} MB e iria para cerca de ${n0(e.previstoMb)} MB (limite seguro: ${n0(e.limiteMb)} MB dos 500 MB do plano grátis). Cabem mais ${n0(e.maxNovas)} empresas: escolha menos estados ou gere as listas só com matrizes.`;
  function pintar() {
    const boas = arqs.filter(a => a.csv && !a.erro), tot = boas.reduce((s, a) => s + a.csv.total, 0);
    quadro.replaceChildren(...arqs.map(a => el('div', { class: 'imp-arq' + (a.erro ? ' ruim' : '') }, el('strong', null, a.erro ? a.file.name : a.meta.nome),
      el('small', null, a.erro || [plural(a.csv.total, 'empresa', 'empresas').replace(String(a.csv.total), n0(a.csv.total)), a.csv.invalidas ? n0(a.csv.invalidas) + ' com CNPJ inválido (ignoradas)' : '', a.csv.repetidas ? n0(a.csv.repetidas) + ' repetidas' : '',
        a.feito ? 'importada' : a.retomar ? 'continua de ' + n0(a.retomar) : a.existe ? 'atualiza a lista que já existe' : 'lista nova'].filter(Boolean).join(' · ')))),
      ...(boas.length ? [el('div', { class: esp && !esp.cabe ? 'err' : 'dica' }, `Total: ${n0(tot)} empresas. ` + (!esp ? '' : esp.cabe ? `O banco vai de ${n0(esp.bancoMb)} para cerca de ${n0(esp.previstoMb)} MB (limite seguro: ${n0(esp.limiteMb)} MB).` : msgNaoCabe(esp)))] : []), ...(lendo ? [el('div', { class: 'dica' }, 'Lendo os arquivos…')] : []));
  }
  async function ler(files) {
    if (enviando) return;
    const meu = ++lendo; arqs.length = 0; esp = null; $('[data-err=arquivos]', corpo).textContent = ''; pintar();
    for (const file of files) {
      const a = { file }; let csv = null;
      try { csv = D.lerCsvLista(await file.text()); } catch { a.erro = 'Não consegui ler este arquivo.'; }
      if (meu !== lendo) return;
      if (csv) {
        if (csv.faltam.length) a.erro = 'Não é uma lista de empresas (use os arquivos que começam com "Lista_").';
        else if (!csv.linhas.length) a.erro = 'Nenhuma empresa com CNPJ válido.';
        else {
          a.meta = D.metaDaLista(csv); a.csv = { total: csv.linhas.length, invalidas: csv.invalidas, repetidas: csv.repetidas };
          if (arqs.some(b => b.meta?.id === a.meta.id)) a.erro = 'Mesma lista de outro arquivo escolhido (' + a.meta.nome + ').';
          a.existe = (D.STORE.listas || []).some(l => l._id === a.meta.id);
          const g = a.existe && impLer()[a.meta.id]; if (g && g.nome === file.name && g.tam === file.size && g.mod === file.lastModified && g.feitas < a.csv.total) a.retomar = g.feitas;
        }
      }
      arqs.push(a); pintar();
    }
    try { await conferir(); } catch { esp = null; }   // confere de novo ao importar
    if (meu !== lendo) return;
    lendo = 0; pintar();
  }
  const sair = ev => { ev.preventDefault(); ev.returnValue = ''; };
  const m = modalForm({ titulo: 'Importar lista (CSV)', kind: 'importarLista', corpo, rotulo: 'Importar', permitir: () => D.podeImportarLista(),
    aoSalvar: r => { aviso('Importação concluída', r.texto); if (S.rota === 'listas' || location.hash.startsWith('#listas')) abrirListaUi(r.id); },
    onSalvar: async form => {
      const boas = arqs.filter(a => a.csv && !a.erro), base = String(lerRaw(corpo).base || '').trim();
      if (lendo || !boas.length) { setErros(form, { arquivos: lendo ? 'Espere terminar de ler os arquivos.' : 'Escolha pelo menos um arquivo de lista.' }, lendo ? 'Ainda lendo os arquivos.' : 'Escolha os arquivos.'); return false; }
      if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(base) || base > hoje.slice(0, 7)) { setErros(form, { base: 'Informe o mês da base (ano e mês, até o mês atual).' }, 'Confira o mês da base.'); return false; }
      const e2 = await conferir(); pintar();
      if (e2 && !e2.cabe) { setErros(form, { arquivos: 'Nada foi gravado.' }, msgNaoCabe(e2)); return false; }
      enviando = true; sinal.parar = false; bParar.disabled = false; inp.disabled = true; andamento.hidden = false; window.addEventListener('beforeunload', sair);
      const partes = [];
      try {
        for (const a of boas) {
          if (a.feito) continue;
          const csv = D.lerCsvLista(await a.file.text());
          const marca = { nome: a.file.name, tam: a.file.size, mod: a.file.lastModified }, t0 = Date.now(), ini = a.retomar || 0;
          const passo = p => {
            const q = Math.floor(p.enviadas / p.total * 100), falta = p.enviadas > ini ? (Date.now() - t0) / (p.enviadas - ini) * (p.total - p.enviadas) / 1000 : 0;
            barra.value = q; a.retomar = p.enviadas; impGravar(a.meta.id, { ...marca, feitas: p.enviadas });
            txt.textContent = `Arquivo ${boas.indexOf(a) + 1} de ${boas.length} · ${a.meta.nome}: ${n0(p.enviadas)} de ${n0(p.total)} (${q}%)` + (p.tentando ? ' · sem resposta, tentando de novo…' : falta > 90 ? ` · faltam cerca de ${Math.ceil(falta / 60)} min neste arquivo` : falta > 5 ? ' · falta pouco' : '');
          };
          passo({ enviadas: ini, total: csv.linhas.length });
          const r = await D.importarLista({ ...D.metaDaLista(csv, { dataBase: base + '-01' }) }, csv.linhas, { inicio: ini, sinal, onProgresso: passo });
          if (r.parada) { setErros(form, {}, `Importação parada em ${n0(r.enviadas)} de ${n0(csv.linhas.length)}. Clique em "Importar" para continuar daí.`); pintar(); return false; }
          impGravar(a.meta.id, null); a.feito = true; a.retomar = 0; a.existe = true; partes.push(`${a.meta.nome}: ${n0(r.total)} empresas`); pintar();
          a.bancoMb = r.bancoMb;
        }
        const u = boas[boas.length - 1];
        return { id: u.meta.id, texto: partes.join('. ') + `. O banco está com cerca de ${n0(u.bancoMb || 0)} MB de 500 MB. A equipe já pode procurar essas empresas ao cadastrar.` };
      } catch (err) { pintar(); err.message = msgErro(err) + (/(offline|desconhecido|limite)/.test(err.code || '') ? ' Clique em "Importar" para continuar de onde parou.' : ''); throw err; }
      finally { enviando = false; inp.disabled = false; andamento.hidden = true; window.removeEventListener('beforeunload', sair); }
    } });
  let perguntando = false;
  m.antesDeFechar = () => {   // X, Cancelar ou Esc no meio do envio: pergunta antes de parar
    if (!enviando) return true;
    if (!perguntando) { perguntando = true; confirmar('Parar a importação?', 'A importação ainda não terminou. O que já foi enviado fica gravado, e você pode continuar depois.', { ok: 'Parar', perigo: true, cancelar: 'Continuar importando' }).then(sim => { perguntando = false; if (sim && enviando) bParar.click(); }); }
    return false;
  };
  m.onFechar = () => { sinal.parar = true; };
  return m;
}
function telaListas() {
  const f = S.lis, listas = [...(D.STORE.listas || [])].sort((a, b) => String(a.nome).localeCompare(String(b.nome), 'pt-BR'));
  const TODAS = D.TODAS_LISTAS, todas = f.lista === TODAS;
  if (f.lista && !todas && !listas.some(l => l._id === f.lista)) f.lista = '';
  if (!f.lista && listas.length && !f.auto) { f.auto = true; setTimeout(() => abrirListaUi(listas.length === 1 ? listas[0]._id : TODAS), 0); }
  const somaTot = listas.reduce((s2, l) => s2 + (Number(l.total) || 0), 0);
  const meta = listas.find(l => l._id === f.lista) || null;
  const podeImp = !S.demo && podeEscrever() && D.podeImportarLista();
  const head = el('div', { class: 'phead' }, el('div', { class: 'tt' }, el('h1', null, 'Listas de prospecção'),
    el('div', { class: 'sub' }, meta ? `${meta.nome} · ${n0(meta.total)} empresas${meta.dataBase ? ' · base da Receita de ' + D.fmtData(meta.dataBase) : ''}` : todas ? `Todas as listas · ${n0(f.ind?.total ?? somaTot)} empresas de ${plural(listas.length, 'lista', 'listas')}` : 'Empresas da Receita (dados abertos) por estado, para distribuir aos executivos.')),
    podeImp || f.lista ? el('div', { class: 'acts' }, podeImp ? btn('Importar lista (CSV)', formImportarLista, '', { icone: 'mais' }) : null, f.lista ? btn('Exportar CSV', exportarLista, '', { icone: 'down' }) : null) : null);
  if (!listas.length) return el('div', null, head, el('div', { class: 'card' }, vazioBonito(vz('Nenhuma lista importada ainda', 'listas'),
    podeImp ? 'Rode o caderno do Colab, baixe os arquivos "Lista_…csv" e envie por aqui.' : 'O gestor importa as listas por estado.', { icone: 'doc', neutro: true, acoes: podeImp ? [btn('Importar lista (CSV)', formImportarLista, 'pri')] : [] })));
  const fsel = (id, rot, op, val, k, vazio = rot) => el('select', { id, class: 'fsel' + (val ? ' on' : ''), 'aria-label': rot, onchange: ev => { f[k] = ev.target.value; f.pagina = 0; f.sel = new Set(); buscarListaUi(); } }, opcoes(op, val, vazio));
  const muns = f.muns || [];
  const regs = todas ? [...new Set(listas.flatMap(l => l.regimes || []))].sort() : (meta?.regimes || []);
  const ufs = [...new Set(listas.flatMap(l => { const u = Object.keys(l.totaisPorUf || {}); return u.length ? u : String(l.uf || '').split(/[^A-Z]+/); }))].filter(u => D.UFS.includes(u)).sort();
  const tb = el('div', { class: 'tbar' },
    el('select', { id: 'lis-lista', class: 'fsel on', 'aria-label': 'Lista', onchange: ev => abrirListaUi(ev.target.value) }, opcoes([...(listas.length > 1 ? [[TODAS, `Todas as listas (${n0(f.ind && todas ? f.ind.total : somaTot)})`]] : []), ...listas.map(l => [l._id, `${l.nome} (${n0(l.total)})`])], f.lista, f.lista ? null : 'Escolha a lista…')),
    f.lista ? el('form', { class: 'busca', onsubmit: ev => { ev.preventDefault(); f.texto = $('#lis-q').value.trim(); f.pagina = 0; buscarListaUi(); } },
      el('span', { class: 'ico' }, ico('busca')), el('input', { type: 'search', id: 'lis-q', placeholder: 'Nome ou CNPJ (Enter para buscar)', 'aria-label': 'Buscar na lista', value: f.texto,
        onsearch: ev => { if (!ev.target.value && f.texto) { f.texto = ''; f.pagina = 0; buscarListaUi(); } } })) : null);
  if (!f.lista) return el('div', null, head, tb);
  const fil = el('div', { class: 'tbar fil scroll' },
    todas ? el('select', { id: 'lis-uf', class: 'fsel' + (f.uf ? ' on' : ''), 'aria-label': 'Estado', onchange: ev => trocarUfLista(ev.target.value) }, opcoes(ufs, f.uf, 'Todos os estados')) : null,
    todas && !f.uf ? el('select', { id: 'lis-mun', class: 'fsel', 'aria-label': 'Município', disabled: true, title: 'Escolha o estado primeiro' }, opcoes([], '', 'Cidade (escolha o estado)'))
      : fsel('lis-mun', 'Município', muns.map(m => [m.municipio, todas ? `${m.municipio} (${n0(m.total)})` : `${m.municipio}${m.uf ? '/' + m.uf : ''} (${n0(m.livres)} livres de ${n0(m.total)})`]), f.municipio, 'municipio', 'Todos os municípios'),
    fsel('lis-reg', 'Regime', regs.length ? regs : D.REGIMES, f.regime, 'regime'),
    fsel('lis-porte', 'Porte', PORTES, f.porte, 'porte'),
    fsel('lis-st', 'Situação', Object.entries(ROT_STATUS_L), f.status, 'status', 'Todas'),
    (f.uf || f.municipio || f.regime || f.porte || f.texto || f.status !== 'livre') ? btn('Limpar', () => { if (todas) f.muns = null; Object.assign(f, { uf: '', municipio: '', regime: '', porte: '', texto: '', status: 'livre', pagina: 0, sel: new Set() }); buscarListaUi(); }, 'sm ghost') : null);
  const ind = f.ind;
  const pe = x => x ? el('span', { class: 'd' }, x) : '';   // no celular (faixa) o rodapé some
  const kp = ind ? el('div', { class: 'kpis kfaixa' },
    kpiCard(todas ? 'Empresas nas listas' : 'Empresas na lista', 'doc', n0(ind.total), '', ''),
    kpiCard('Distribuídas', 'users', n0(ind.distribuidas), '', pe(ind.total ? pct(Math.round(ind.distribuidas / ind.total * 1000) / 10) + (todas ? ' do total' : ' da lista') : '')),
    kpiCard('Viraram proposta', 'etapa', n0(ind.comProposta), '', pe(ind.distribuidas ? pct(Math.round(ind.comProposta / ind.distribuidas * 1000) / 10) + ' das distribuídas' : '')),
    kpiCard('Contratos', 'trofeu', n0(ind.contratos), '', pe(ind.honorarioFechado ? brl(ind.honorarioFechado) + ' de honorário' : ''))) : null;
  const res = f.res, itens = res?.itens || [];
  const podeDist = dono() && !S.demo && podeEscrever();
  const podeDesc = !S.demo && podeEscrever() && typeof D.podeDescartarLista === 'function' && D.podeDescartarLista();
  const podeSel = podeDist || podeDesc;   // assistente: seleciona só para descartar (com motivo)
  const selecionaveis = itens.filter(i => i.status === 'livre' || (podeDist && i.status === 'descartada'));
  const todasSel = selecionaveis.length > 0 && selecionaveis.every(i => f.sel.has(chaveL(i)));
  const marcar = (i, v) => { if (v) f.sel.add(chaveL(i)); else f.sel.delete(chaveL(i)); render(); };
  const stTag = i => i.status === 'distribuida' ? tag(i.carteira ? nomeExec(i.carteira) : 'Distribuída', 'ok') : i.status === 'descartada' ? tag('Descartada', 'bad') : tag('Livre', 'info');
  const linhas = itens.map(i => el('div', { class: 'item cols-lis' + (podeSel ? ' sel' : '') },
    podeSel ? el('span', { class: 'c k' }, selecionaveis.includes(i) ? el('input', { type: 'checkbox', 'aria-label': 'Selecionar ' + (i.razaoSocial || i.cnpj), checked: f.sel.has(chaveL(i)), onchange: ev => marcar(i, ev.target.checked) }) : null) : null,
    el('div', { class: 'main' }, el('strong', null, i.nomeFantasia || i.razaoSocial || D.fmtCnpj(i.cnpj)),
      el('span', { class: 'sub num' }, [D.fmtCnpj(i.cnpj), i.nomeFantasia && i.razaoSocial ? i.razaoSocial : '', i.matrizFilial].filter(Boolean).join(' · ')),
      el('span', { class: 'sub so-cel' }, i.uf ? tag(i.uf, 'pri') : null, ' ' + (i.municipio || ''))),
    el('span', { class: 'c' }, i.uf ? tag(i.uf, 'pri') : null, ' ' + (i.municipio || '')),
    el('span', { class: 'c' }, (i.regimeTributario || '—') + (i.anoRegime ? ' (' + i.anoRegime + ')' : '')),
    el('span', { class: 'c xm', title: i.cnaeDescricao || '' }, i.cnaeDescricao || i.cnae || '—'),
    el('span', { class: 'c xm' }, i.telefone ? D.fmtTelefone(i.telefone) : (i.email || '—')),
    el('span', { class: 'c k' }, stTag(i))));
  const nSel = f.sel.size;
  const barraSel = podeSel ? el('div', { class: 'tbar' },
    el('label', { class: 'fchip' }, el('input', { type: 'checkbox', checked: todasSel, disabled: !selecionaveis.length, onchange: ev => { for (const i of selecionaveis) { if (ev.target.checked) f.sel.add(chaveL(i)); else f.sel.delete(chaveL(i)); } render(); } }), 'Selecionar a página'),
    podeDist ? btn(`Distribuir${nSel ? ' (' + nSel + ')' : ''}`, formDistribuir, 'pri', { disabled: !nSel, icone: 'users' }) : null,
    f.status === 'descartada' ? (podeDist ? btn(`Reativar${nSel ? ' (' + nSel + ')' : ''}`, reativarSel, '', { disabled: !nSel }) : null) : btn(`Descartar${nSel ? ' (' + nSel + ')' : ''}`, descartarSel, 'ghost', { disabled: !nSel }),
    nSel ? btn('Limpar seleção', () => { f.sel = new Set(); render(); }, 'sm ghost') : null) : null;
  const total = res?.total || 0, ini = f.pagina * POR_PAG, mais = !!res?.maisDe, fim = mais ? !res.temMais : ini + POR_PAG >= total;   // mais: a contagem parou no teto
  const pag = total > POR_PAG ? el('div', { class: 'tbar pag' },
    btn('Primeira', () => { f.pagina = 0; buscarListaUi(); }, 'sm ghost so-pc', { disabled: f.pagina === 0 }),
    btn('Anterior', () => { f.pagina--; buscarListaUi(); }, 'sm', { disabled: f.pagina === 0 }),
    el('span', { class: 'contagem' }, `${n0(ini + 1)}–${n0(mais ? ini + itens.length : Math.min(ini + POR_PAG, total))} de ${mais ? 'mais de ' : ''}${n0(total)}`),
    btn('Próxima', () => { f.pagina++; buscarListaUi(); }, 'sm', { disabled: fim }),
    mais ? el('span', { class: 'contagem' }, 'Filtre por estado ou cidade para ver o total exato.') : btn('Última', () => { f.pagina = Math.ceil(total / POR_PAG) - 1; buscarListaUi(); }, 'sm ghost so-pc', { disabled: fim })) : (total ? el('p', { class: 'contagem' }, plural(total, 'empresa', 'empresas')) : null);
  const corpo = f.erro ? el('div', { class: 'geral', role: 'alert' }, f.erro)
    : (!res && f.carregando) ? el('div', { class: 'load' }, el('div', { class: 'spin' }), el('p', null, 'Buscando…'))
    : res?.curto ? el('div', { class: 'card' }, vazioBonito('Digite ao menos 3 letras do nome da empresa', 'Palavras comuns, como "ltda", "me" e "brasil", não contam. Também dá para buscar pelos números do CNPJ.', { icone: 'busca', neutro: true }))
    : !itens.length ? el('div', { class: 'card' }, vazioBonito('Nenhuma empresa com estes filtros', 'Troque o município, o regime ou a situação.', { icone: 'filtro', neutro: true }))
    : el('div', { class: 'tabela' + (f.carregando ? ' carregando' : '') },
      el('div', { class: 'thead cols-lis' + (podeSel ? ' sel' : '') }, podeSel ? el('span', null, '') : null, el('span', null, 'Empresa'), el('span', null, 'Cidade'), el('span', null, 'Regime'), el('span', { class: 'xm' }, 'Atividade'), el('span', { class: 'xm' }, 'Contato'), el('span', null, 'Situação')),
      el('div', { class: 'lista' }, linhas));
  return el('div', null, head, tb, fil, kp, barraSel, corpo, pag,
    !podeDist && !S.demo ? el('p', { class: 'dica' }, assistente() ? 'Assistente: consulte, exporte e descarte (com motivo). A distribuição e a reativação são feitas pelo gestor.' : '') : null);
}

// ───────────────────────── render geral ─────────────────────────
function telaCarregando() {
  const lento = S.st.lento || S.conexaoLenta;
  return el('div', { class: 'load', role: 'status' }, el('div', { class: 'spin' }),
    el('p', null, S.st.estado === 'conectando' ? 'Conectando…' : 'Carregando dados…'),
    (lento || S.st.mensagem) ? el('p', null, el('strong', null, S.st.mensagem || 'Os dados ainda não carregaram. Verifique a conexão.')) : null,
    el('div', { class: 'skel' }), el('div', { class: 'skel' }), el('div', { class: 'skel' }));
}
function salvarFoco() {
  const a = document.activeElement;
  if (!a || !a.id || !$('#main').contains(a)) return null;
  let s = null; try { s = [a.selectionStart, a.selectionEnd]; } catch {}
  return { id: a.id, s };
}
function restaurarFoco(f) {
  if (!f) return; const e = document.getElementById(f.id); if (!e) return;
  e.focus({ preventScroll: true }); if (f.s && f.s[0] != null) try { e.setSelectionRange(f.s[0], f.s[1]); } catch {}
}
// I-7: coleções que cada tela usa (snapshot de outra coleção não redesenha a tela)
const DEP = { produtos: ['teses', 'oportunidades'], listas: ['listas', 'listaStatus', 'carteiras'], usuarios: ['usuarios', 'carteiras'], inicio: null, relatorios: null, tarefas: ['tarefasGestor', 'delegacoes', 'empresas', 'oportunidades', 'carteiras'], funil: ['oportunidades', 'empresas', 'parceiros', 'carteiras', 'visitas', 'delegacoes'], empresas: ['empresas', 'carteiras', 'grupos'],
  agenda: ['visitas', 'empresas', 'oportunidades', 'carteiras'], parceiros: ['parceiros', 'oportunidades', 'empresas'] };
DEP.excluidos = ['carteiras'];
const DEP_HOJE = ['visitas', 'oportunidades', 'empresas', 'carteiras', 'delegacoes'];
let rafPend = false, mudou = new Set(), forcar = false, esperaMenu = false;
function selectAberto() { const a = document.activeElement; return a && a.tagName === 'SELECT' && (a.closest('#main') || a.closest('#painel')) ? a : null; }
// onChange do data.js: guarda quais coleções mudaram; não fecha um <select> nem um menu "⋯" aberto
function aoMudarDados(_store, info) {
  const c = info?.colecao; (Array.isArray(c) ? c : [c || '*']).forEach(x => mudou.add(x));
  if (S.demo) return; // demonstração: dados reais mudaram, mas a tela mostra o exemplo
  const a = selectAberto();
  if (a) { if (!a.dataset.espera) { a.dataset.espera = '1'; const f = () => { delete a.dataset.espera; agendarRender(true, true); }; a.addEventListener('blur', f, { once: true }); } return; }
  if (menuEstaAberto()) { esperaMenu = true; return; }
  agendarRender(true, true);
}
document.addEventListener('menufechado', () => { if (esperaMenu) { esperaMenu = false; agendarRender(true, true); } });
function agendarRender(_x, dados = false) {
  if (!dados) forcar = true;
  if (rafPend) return; rafPend = true;
  requestAnimationFrame(() => { rafPend = false; render(true); });
}
function render(viaAgenda = false) {
  const muds = mudou, forc = forcar || !viaAgenda; mudou = new Set(); forcar = false;
  document.body.classList.toggle('ro', S.st.estado === 'somente_leitura');
  renderBanner();
  document.body.classList.toggle('off', S.st.estado === 'offline');
  // painelHoje: uma vez por render, e só se dados relevantes, executivo, dia ou modo mudaram
  const phKey = exec() + '|' + D.hojeISO() + '|' + (S.demo ? 'demo' : 'real');
  if (S.pronto && me()) { if (!S.ph || S.phKey !== phKey || muds.has('*') || DEP_HOJE.some(k => muds.has(k))) { try { S.ph = R.painelHoje(ST(), D.hojeISO(), { executivo: exec() }); } catch (e) { console.error(e); S.ph = null; } S.phKey = phKey; } }
  else S.ph = null;
  renderTopo(); renderDemoBar();
  for (const m of pilha) try { m.atualizar?.(); } catch (e) { console.error(e); }
  const main = $('#main');
  const eAuth = EST_AUTH.includes(S.st.estado) || S.st.estado === 'sem_acesso';
  document.body.classList.toggle('auth-on', eAuth);
  if (eAuth) {
    fecharPainel();
    const chave = S.st.estado + '|' + S.auth.modo + '|' + S.auth.info + '|' + (S.st.motivo || '') + '|' + (S.st.mensagem || '');
    if (S.authChave === chave && $('.auth', main)) return;
    S.authChave = chave; S.telaOk = false;
    main.replaceChildren(S.st.estado === 'sem_login' ? telaLogin() : S.st.estado === 'redefinir_senha' ? telaRedefinir() : telaSemAcesso());
    return;
  }
  S.authChave = null;
  if (!S.pronto) { main.replaceChildren(telaCarregando()); S.telaOk = false; return; }
  const dep = DEP[S.rota];
  if (!forc && S.telaOk && S.telaRota === S.rota && dep && !muds.has('*') && !dep.some(k => muds.has(k))) { renderPainel(); return; }
  S.telaOk = true; S.telaRota = S.rota;
  const foco = salvarFoco(), y = scrollY;
  const kbs = $('.kanban', main)?.scrollLeft || 0;
  let tela;
  if ((S.rota === 'listas' || S.rota === 'usuarios') && !gestor()) S.rota = 'inicio';
  if (S.rota === 'excluidos' && !podeHist()) S.rota = 'inicio';
  try { tela = TELAS[S.rota](); }
  catch (e) { console.error(e); tela = el('div', { class: 'load', role: 'alert' }, el('p', null, 'Não foi possível montar esta tela: ' + (e?.message || e))); }
  main.replaceChildren(tela);
  const kb = $('.kanban', main); if (kb) kb.scrollLeft = kbs;
  restaurarFoco(foco); if (Math.abs(scrollY - y) > 1) scrollTo(0, y);
  renderPainel();
}
function renderTopo() {
  const m = me();
  for (const a of $$('[data-r]')) { if (a.dataset.r === S.rota) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
  const n = (S.pronto && m && S.ph) ? pendencias(S.ph).length + (gestor() ? (S.ph.conflitosCnpj || []).length : 0) : 0;
  const nTarAb = (S.pronto && m && !gestor()) ? tarefas().filter(t => t.status === 'aberta' && t._carteira === m.id).length : 0;
  const nTot = n + nTarAb;
  for (const c of $$('[data-r=inicio] .cnt')) { c.hidden = !nTot; c.textContent = nTot > 99 ? '99+' : String(nTot); }
  for (const a of $$('[data-r=tarefas]')) a.hidden = !(S.pronto && m && gestor());
  for (const a of $$('[data-r=listas], [data-r=usuarios]')) a.hidden = !(S.pronto && m && gestor() && !S.demo);
  for (const a of $$('[data-r=produtos]')) a.hidden = !(S.pronto && m);
  const nPendU = (S.pronto && m && dono() && !S.demo) ? pendentesU().length : 0;
  for (const c of $$('[data-r=usuarios] .cnt')) { c.hidden = !nPendU; c.textContent = String(nPendU); }
  const nVenc = (S.pronto && m && gestor()) ? vencidasT(exec()).length + extrasG().filter(vencidaG).length : 0;
  for (const c of $$('[data-r=tarefas] .cnt')) { c.hidden = !nVenc; c.textContent = String(nVenc); }
  // seletor de executivo (gestor)
  const es = $('#execSel');
  if (m && gestor() && S.pronto) {
    const todas = carteirasVis();
    const cs = todas.filter(c => c.ativo !== false || S.mostrarInativas || c.uid === S.exec);
    if (S.exec && !todas.some(c => c.uid === S.exec)) S.exec = null;
    const chave = JSON.stringify(cs) + '|' + S.exec;
    if (es.dataset.k !== chave) { es.replaceChildren(...opcoes(cs.map(c => [c.uid, (c.rotulo || c.nome) + (c.ativo === false ? ' – inativa' : '')]), S.exec || '', 'Todos os executivos')); es.dataset.k = chave; }
    es.hidden = false; $('#execBox').hidden = false;
  } else { es.hidden = true; $('#execBox').hidden = true; }
  $('#novaCartBtn').hidden = !(m && S.pronto && podeCarteiras());
  $('#renBtn').hidden = !(m && S.pronto && podeApelido() && !S.demo);
  const mb = $('#meBtn');
  if (m && S.pronto) { const nm = nomeExec(m.id); mb.hidden = false; mb.textContent = nm + (dono() ? ' · gestor' : assistente() ? ' · assistente' : ''); mb.title = rotuloExec(m.id); $('#avatar').textContent = iniciais(nm); }
  else mb.hidden = true;
  $('#novoBtn').hidden = !(m && S.pronto && !['sem_acesso', 'sem_login', 'redefinir_senha'].includes(S.st.estado));
}
function renderBanner() {
  const b = $('#banner'); let { txt = '', cls = '' } = S.bannerSt || {};
  if (!txt && S.pronto && assistente() && !S.demo) { txt = 'Visão unificada: você cadastra e edita em qualquer carteira. Ganho, % de comissão, transferências e exclusões ficam com o gestor.'; cls = 'info'; }
  b.className = 'banner' + (txt ? ' on ' + cls : ''); b.textContent = txt;
}
const ROT_EST = { conectando: 'Conectando…', carregando: 'Carregando…', pronto: 'Conectado', offline: 'Sem conexão', somente_leitura: 'Somente leitura', sem_acesso: 'Sem acesso', sem_login: 'Desconectado', redefinir_senha: 'Nova senha' };
function renderStatus(st) {
  S.st = { estado: st?.estado || 'carregando', lento: !!st?.lento, mensagem: st?.mensagem || '', motivo: st?.motivo || '' };
  if (['sem_login', 'redefinir_senha', 'sem_acesso'].includes(S.st.estado)) { S.pronto = false; S.restaurado = true; S.usuariosLidos = false; limparGrupos(); S.lis.lista = ''; S.lis.auto = false; S.fpa = null; }
  // I-1: só considera os dados prontos depois que o data.js passou por "pronto" (nunca por erro de rede na carga)
  if (!S.pronto && S.conectado && (typeof D.jaPronto === 'function' ? D.jaPronto() : ['pronto', 'offline', 'somente_leitura'].includes(S.st.estado))) S.pronto = true;
  const e = S.st.estado;
  $('#status').dataset.e = e; $('#statusTxt').textContent = ROT_EST[e] || e;
  const b = $('#banner');
  let txt = '', cls = '';
  if (e === 'offline') { txt = 'Sem conexão – alterações bloqueadas.'; cls = 'warn'; }
  else if (e === 'somente_leitura') { txt = 'Somente leitura – você pode consultar, mas não alterar os dados.'; cls = 'warn'; }
  else if ((e === 'carregando' || e === 'conectando') && (S.st.lento || S.conexaoLenta || S.st.mensagem)) { txt = S.st.mensagem || 'Os dados ainda não carregaram. Verifique a conexão.'; cls = 'warn'; }
  else if (S.st.mensagem && e === 'pronto') { txt = S.st.mensagem; cls = 'warn'; }
  if (EST_AUTH.includes(e) || e === 'sem_acesso') { txt = ''; cls = ''; }
  S.bannerSt = { txt, cls };
  renderBanner();
  agendarRender();
  if (S.pronto && !S.restaurado) restaurarHot();
}

// ───────────────────────── hot reload (claude.hot) ─────────────────────────
function snapshot() {
  const top = [...pilha].reverse().find(m => m.form && m.formEl);
  return {
    ui: { rota: S.rota, exec: S.exec, painel: S.painel, emp: S.emp, fun: S.fun, vis: S.vis, par: S.par, rel: S.rel, demo: !!S.demo, tema: S.tema },
    form: top && !S.demo ? { ...top.form, raw: lerRaw(top.formEl), extra: top.extraSnap?.() ?? null } : null,
  };
}
function aplicarUi(ui) {
  if (!ui || typeof ui !== 'object') return;
  for (const k of ['emp', 'fun', 'vis', 'par', 'rel']) if (ui[k] && typeof ui[k] === 'object') Object.assign(S[k], ui[k]);
  if (typeof ui.exec === 'string' || ui.exec === null) S.exec = ui.exec;
  if (ui.painel && typeof ui.painel === 'object') S.painel = ui.painel;
  if (typeof ui.tema === 'string') aplicarTema(ui.tema);
  S.querDemo = !!ui.demo;
}
function restaurarHot() {
  S.restaurado = true;
  if (S.querDemo) { entrarDemo(); return; }
  const f = S.hot?.form;
  if (!f || !FORMS[f.kind]) return;
  try {
    const m = FORMS[f.kind](f.id ?? null, f.ctx ?? null);
    if (m && m.formEl) { m.extraRestore?.(f.extra); setRaw(m.formEl, f.raw); m.extraRestore?.(f.extra); }
  } catch (e) { console.warn('Não foi possível restaurar o formulário', e); }
}

// ───────────────────────── casca, eventos e início ─────────────────────────
function aplicarTema(t) {
  // claro é o padrão da casa (não segue o modo escuro do aparelho); escuro só se a pessoa escolher no menu
  S.tema = t === 'dark' ? 'dark' : 'light';
  document.documentElement.dataset.theme = S.tema;
}
function lerRota() { let r = (location.hash || '').replace('#', ''); r = ALIAS[r] || r; S.rota = ROTAS.includes(r) ? r : 'inicio'; }
function menuNovo(ev) {
  ev.stopPropagation();
  fecharSide();
  abrirMenu(ev.currentTarget, [
    { texto: 'Lead rápido', icone: 'tel', acao: () => formLead() },
    { texto: 'Registrar visita feita', icone: 'check', acao: () => formVisita(null, { realizada: true }) },
    '-',
    { texto: 'Empresa', icone: 'predio', acao: () => formEmpresa(null, { carteira: exec() }) },
    { texto: 'Oportunidade', icone: 'etapa', acao: () => formOportunidade() },
    { texto: 'Visita', icone: 'cal', acao: () => formVisita() },
    { texto: 'Parceiro', icone: 'aperto', acao: () => formParceiro() }], { alinhar: innerWidth > 760 ? 'esquerda' : 'direita' });
}
function menuUsuario(ev) {
  ev.stopPropagation();
  const escuro = S.tema === 'dark';
  abrirMenu(ev.currentTarget, [
    me() ? { titulo: rotuloExec(me().id) } : null,
    S.demo ? { texto: 'Sair da demonstração', icone: 'sair', acao: sairDemo } : { texto: 'Ver com dados de exemplo', icone: 'play', acao: () => entrarDemo() },
    S.demo && me()?.isOwner ? (S.demo.papel === 'assistente' ? { texto: 'Exemplo: ver como gestor', icone: 'user', acao: () => entrarDemo('gestor') } : { texto: 'Exemplo: ver como assistente', icone: 'users', acao: () => entrarDemo('assistente') }) : null,
    { texto: escuro ? 'Tema claro' : 'Tema escuro', icone: escuro ? 'sol' : 'lua', acao: () => { aplicarTema(escuro ? 'light' : 'dark'); } },
    { texto: 'Buscar (Ctrl+K)', icone: 'busca', acao: abrirBusca },
    podeApelido() && !S.demo ? { texto: 'Renomear carteira', icone: 'lapis', acao: () => formApelido(null, { uid: exec() }) } : null,
    podeCarteiras() ? { texto: 'Carteiras gerenciadas', icone: 'users', acao: modalCarteiras } : null,
    gestor() ? { texto: S.mostrarInativas ? 'Ocultar carteiras inativas' : 'Mostrar carteiras inativas', icone: 'filtro', acao: () => { S.mostrarInativas = !S.mostrarInativas; render(); } } : null,
    dono() && !S.demo ? { texto: 'Usuários e acessos', icone: 'users', acao: () => { irRota('#usuarios'); } } : null,
    podeHist() ? { texto: 'Empresas excluídas', icone: 'lixo', acao: () => { S.exc = null; irRota('#excluidos'); } } : null,
    me() && !S.demo ? { texto: 'Alterar meu nome', icone: 'lapis', acao: formMeuNome } : null,
    me() && !S.demo ? { texto: 'Trocar senha', icone: 'repete', acao: formTrocarSenha } : null,
    me() ? '-' : null,
    me() ? { texto: 'Sair', icone: 'sair', acao: sairConta } : null,
  ].filter((x, i, arr) => x !== '-' || (i > 0 && arr[i - 1])), { alinhar: 'esquerda' });
}
const sideAberto = () => $('#side').classList.contains('open');
function abrirSide() { $('#side').classList.add('open'); $('#sideVeu').hidden = false; avisarCamadas(); }
function fecharSide() { if (sideAberto()) avisarCamadas(); $('#side').classList.remove('open'); $('#sideVeu').hidden = true; }

// ───────── botão voltar (navegador, gesto do Android e do iPhone) ─────────
// Cada camada aberta (menu, busca, confirmação, formulário, menu lateral, ficha) ocupa UMA entrada do histórico, com o mesmo endereço.
// Voltar sai dessa entrada e fecha só a camada de cima. Fechar pela tela devolve a entrada, então abrir e fechar não acumula histórico.
// Cada entrada leva {i: posição, d: camadas}. NAV.base = posição da tela; o lugar certo é sempre base + nº de camadas abertas (acertarHistorico).
const NAV = { i: 0, base: 0, esperando: 0, refazer: 0, destino: null, t: 0 };
const nCamadas = () => (menuEstaAberto() ? 1 : 0) + pilha.length + (sideAberto() ? 1 : 0) + (S.painel && S.pronto ? 1 : 0);
function fecharTopo() {   // fecha (ou pergunta) só o que está por cima
  if (menuEstaAberto()) fecharMenu();
  else if (pilha.length) { const m = pilha[pilha.length - 1]; (m.pedirFechar || m.fechar)(); }
  else if (sideAberto()) fecharSide();
  else if (S.painel) fecharPainel();
}
const carimbar = (i, d, nova) => { history[nova ? 'pushState' : 'replaceState']({ cks: { i, d } }, ''); NAV.i = i; };
function andar(k) {
  NAV.esperando = setTimeout(() => { lerHistorico(); NAV.esperando = 0; agendarHistorico(); }, 1500);   // se o navegador não responder, confere onde está
  history.go(k);
}
function agendarHistorico() { if (!NAV.t) NAV.t = setTimeout(() => { NAV.t = 0; acertarHistorico(); }, 0); }   // no fim da ação: fechar o menu e abrir o formulário conta como uma troca
function acertarHistorico() {
  if (NAV.esperando) return;
  if (NAV.destino != null) {   // ir para outra tela: primeiro devolve as entradas das camadas
    if (NAV.i !== NAV.base) return andar(NAV.base - NAV.i);
    const h = NAV.destino; NAV.destino = null;
    if (location.hash !== h) { location.hash = h; return; }
  }
  const alvo = NAV.base + nCamadas(), ate = NAV.refazer; NAV.refazer = 0;
  if (NAV.i > alvo) andar(alvo - NAV.i);
  else if (NAV.i < alvo && ate > NAV.i) andar(Math.min(alvo, ate) - NAV.i);   // a pessoa voltou, mas a camada continua (ex.: a pergunta do formulário): retoma a entrada dela
  else while (NAV.i < alvo) carimbar(NAV.i + 1, NAV.i + 1 - NAV.base, true);
}
function lerHistorico() {
  const s = history.state?.cks;
  if (!s) { carimbar(NAV.i + 1, 0); NAV.base = NAV.i; NAV.refazer = 0; clearTimeout(NAV.esperando); NAV.esperando = 0; agendarHistorico(); return; }   // endereço novo (#tela)
  if (s.i === NAV.i) return;
  const antes = NAV.i; NAV.i = s.i;
  if (NAV.esperando) { clearTimeout(NAV.esperando); NAV.esperando = 0; }
  else if (s.i < antes && nCamadas()) { NAV.refazer = antes; fecharTopo(); }   // voltar com algo aberto
  else NAV.base = s.i - s.d;
  agendarHistorico();
}
function irRota(h) { fecharMenu(); fecharSide(); fecharPainel(); if (NAV.i === NAV.base && !NAV.esperando) location.hash = h; else { NAV.destino = h; agendarHistorico(); } }
function montarHistorico() {
  const s = history.state?.cks;
  if (s) { NAV.i = s.i; NAV.base = s.i - s.d; } else carimbar(0, 0);   // F5 mantém a posição
  history.scrollRestoration = 'manual'; addEventListener('pagehide', () => { history.scrollRestoration = 'auto'; });   // fechar uma ficha não mexe na rolagem da tela
  addEventListener('popstate', lerHistorico);
  document.addEventListener('camadas', agendarHistorico);
  document.addEventListener('click', ev => {   // links do menu com algo aberto
    const a = ev.target.closest?.('a[href^="#"]');
    if (!a || ev.defaultPrevented || ev.button || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey || (NAV.i === NAV.base && !nCamadas())) return;
    ev.preventDefault(); irRota(a.getAttribute('href'));
  });
  agendarHistorico();
}
function montarCasca() {
  preencherIcones();
  $('#renBtn').append(ico('lapis')); $('#userBtn').append(ico('dotsv')); $('#menuBtn').append(ico('menu')); $('#buscaBtnM').append(ico('busca')); $('#sideClose').append(ico('x'));
  $('.ico-busca').append(ico('busca'));
  montarHistorico();
  addEventListener('hashchange', () => { lerHistorico(); if (NAV.refazer) return; const ant = S.rota; lerRota(); fecharSide(); if (ant !== S.rota) { S.pendTipo = ''; S.pendTodas = false; fecharPainel(); fecharMenu(); scrollTo(0, 0); } render(); });
  $('#execSel').addEventListener('change', ev => { S.exec = ev.target.value || null; render(); });
  $('#novoBtn').addEventListener('click', menuNovo);
  $('#renBtn').addEventListener('click', () => formApelido(null, { uid: exec() }));
  $('#novaCartBtn').addEventListener('click', () => formCarteira());
  $('#userBtn').addEventListener('click', menuUsuario);
  $('#buscaBtn').addEventListener('click', abrirBusca); $('#buscaBtnM').addEventListener('click', abrirBusca);
  $('#veuPainel').addEventListener('click', fecharPainel);
  $('#menuBtn').addEventListener('click', abrirSide); $('#sideClose').addEventListener('click', fecharSide); $('#sideVeu').addEventListener('click', fecharSide);
  addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) { e.preventDefault(); abrirBusca(); return; }
    if (e.key !== 'Escape') return;
    fecharTopo();
  });
}

let iniciado = false;
async function start(data) {
  if (iniciado) return; iniciado = true;
  S.hot = (data && typeof data === 'object') ? data : {};
  aplicarUi(S.hot.ui);
  try { window.claude?.hot?.snapshot?.(() => snapshot()); } catch {}
  lerRota();
  montarCasca();
  renderStatus({ estado: 'conectando' });
  render();
  const lentoT = setTimeout(() => { if (!S.pronto && !['sem_acesso', 'sem_login', 'redefinir_senha'].includes(S.st.estado)) { S.conexaoLenta = true; renderStatus(S.st); } }, 10000);
  try {
    S.conectado = true; // init chamado: a partir daqui D.jaPronto() decide
    const r = await D.init({ onChange: aoMudarDados, onStatus: st => { if (st?.estado === 'pronto') { clearTimeout(lentoT); S.conexaoLenta = false; } renderStatus(st); } });
    S.conectado = true;
    renderStatus(D.estado());
  } catch (e) {
    console.error(e);
    renderStatus({ estado: 'sem_acesso', mensagem: msgErro(e) });
  }
}
window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {});
}
