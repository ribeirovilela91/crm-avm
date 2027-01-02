// relatorios.js – CKS⁴ CRM (Fase 1) – DESENVOLVEDOR
// Funções PURAS: relatório mensal, KPIs, painel Hoje, CSV, colunas de exportação.
// Não acessa banco, não acessa DOM, não chama init. Recebe o STORE por parâmetro.
//
// DECISÃO: diasEntre/somarDias/hoje não estão na lista de imports permitidos (SPEC §0) -> implementados localmente
//          (mesma semântica do §4.8: datas "AAAA-MM-DD", cálculo em UTC para não sofrer horário de verão).
// DECISÃO: lista `visitas` do relatório exclui status "Reagendada" (igual a totais.visitas; a visita nova é que conta).
// DECISÃO: follow-up de visita Realizada só entra se a visita NÃO tem oportunidade vinculada existente no store
//          (concluirVisita já copia o próximo passo para a oportunidade -> evitaria alerta duplicado).
//          "Visita posterior" = mesma carteira+empresa, data/hora posterior, status Agendada ou Realizada.
// DECISÃO (etapa uso): "parado" conta do último CONTATO: o mais recente entre mudança de etapa, visita realizada e próxima ação
//          cumprida (ultimoContatoEm). Editar o cadastro não conta. Sem nenhum deles, vale a criação.
// DECISÃO (etapa uso): "sem próxima ação" só quando não há data de próxima ação, nem visita agendada de hoje em diante na empresa,
//          nem tarefa aberta com prazo para a oportunidade ou a empresa.
// DECISÃO (etapa uso): contrato com vários participantes conta UMA vez nos totais (totais.*ComParceiro). Por pessoa, o mesmo contrato
//          aparece para cada um: essas linhas NÃO somam. Conversão do mês = ganhos ÷ (ganhos + perdidos) do mês, de 0 a 100%.
// DECISÃO: contagem.total soma os itens das 8 listas (conflitos contam por grupo); cnpjPendentes não entra.
// DECISÃO: CSV também protege texto iniciado por TAB ou CR (além de = + - @), recomendação OWASP.
// DECISÃO: linhasOportunidades aceita `hoje` opcional (para diasNaEtapa); padrão = dia local atual.
// REVISÃO 1.1 (DECISAO.md itens 7–11): CNPJ formatado nas linhas (fmtCnpj); taxaRealizacao = realizadas ÷ visitas
//   com data ≤ hoje (sem canceladas/reagendadas; filtro.hoje opcional); conversaoVisitaProposta = empresas visitadas que
//   receberam proposta no mês ÷ empresas visitadas (≤ 100%); painelHoje O(V) por mapa; dedup por _id (I-8);
//   e-mail do executivo (store.carteiras[].email) em linhas, alertas, porExecutivo e CSV.
// SPEC v3 §C: parceiro + subparceiro + indicador por conta (comissões SOMAM; calculado ausente -> % × honorário/mensal,
//   só se o participante existe). porParceiro = 1 linha por pessoa com todos os papéis; contasComo* = contas FECHADAS
//   no mês em cada papel. Filtro parceiroId casa qualquer papel. comissaoParceiroFechada = total dos 3 papéis.
//   Carteira gerenciada (gerenciada:true): nome = rotulo || nome + " (gerenciada)"; sem e-mail.

import { ETAPAS, ETAPA_POR_ID, MOTIVOS_PERDA, nomeEmpresa, isoParaDia, round2, fmtData, fmtBRL, fmtCnpj } from './data.js';

// ---------------------------------------------------------------- utilitários internos
const MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro',
  'outubro', 'novembro', 'dezembro'];
const RE_DIA = /^\d{4}-\d{2}-\d{2}$/;

function num(n) { const x = Number(n); return Number.isFinite(x) ? x : 0; }
function str(s) { return s == null ? '' : String(s); }
function pct1(a, b) { return b ? Math.round((a / b) * 1000) / 10 : null; }
function div2(a, b) { return b ? round2(a / b) : null; }
function pad2(n) { return String(n).padStart(2, '0'); }
function hojeLocal(d = new Date()) { return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
const _memoDia = new Map(); // memo puro (string -> nº do dia); limitado para não crescer sem fim
function diaUTC(dia) {
  let v = _memoDia.get(dia);
  if (v === undefined) {
    v = Date.UTC(+dia.slice(0, 4), +dia.slice(5, 7) - 1, +dia.slice(8, 10)) / 86400000;
    if (_memoDia.size > 20000) _memoDia.clear();
    _memoDia.set(dia, v);
  }
  return v;
}
function diasEntre(a, b) {
  if (!ehDia(a) || !ehDia(b)) return null;
  return Math.round(diaUTC(b) - diaUTC(a));
}
function somarDias(dia, n) {
  const t = new Date((diaUTC(dia) + n) * 86400000);
  return `${t.getUTCFullYear()}-${pad2(t.getUTCMonth() + 1)}-${pad2(t.getUTCDate())}`;
}
// ISO -> dia local; aceita também "AAAA-MM-DD" já pronto.
const _memoIso = new Map();
function dia(v) {
  const s = str(v);
  if (!s) return '';
  if (s.length === 10 && RE_DIA.test(s)) return s;
  let r = _memoIso.get(s);
  if (r === undefined) {
    try { r = isoParaDia(s) || ''; } catch { r = ''; }
    if (_memoIso.size > 20000) _memoIso.clear();
    _memoIso.set(s, r);
  }
  return r;
}
function ehDia(x) { return typeof x === 'string' && x.length === 10 && RE_DIA.test(x); }
function noPeriodo(d, p) { return !!d && d >= p.inicio && d <= p.fim; }
function etapaDe(op) { return ETAPA_POR_ID[op && op.etapa] || null; }
function aberta(op) { const e = etapaDe(op); return !!(e && e.aberta); }
const COLL = new Intl.Collator('pt-BR');
function cmpTxt(a, b) { const x = str(a), y = str(b); return x === y ? 0 : COLL.compare(x, y); }
function cmpRaw(a, b) { const x = str(a), y = str(b); return x < y ? -1 : x > y ? 1 : 0; } // datas/horas ASCII
function cnpjFmt(c) { const s = str(c); if (!s) return ''; try { return fmtCnpj(s) || s; } catch { return s; } }

function ponderado(op) {
  const v = Number(op.valorPonderado);
  return Number.isFinite(v) ? v : round2(num(op.honorarioEstimado) * num(op.probabilidade) / 100);
}
function mensalPonderado(op) {
  const v = Number(op.valorMensalPonderado);
  return Number.isFinite(v) ? v : round2(num(op.valorMensal) * num(op.probabilidade) / 100);
}
function comissao(op) {
  const v = Number(op.comissaoParceiroEstimada);
  return Number.isFinite(v) ? v : round2(num(op.honorarioEstimado) * num(op.comissaoParceiroPct) / 100);
}
function comissaoMensal(op) {
  const v = Number(op.comissaoParceiroMensal);
  return Number.isFinite(v) ? v : round2(num(op.valorMensal) * num(op.comissaoParceiroPct) / 100);
}
// SPEC v3 §B: subparceiro e indicador têm % própria sobre honorário e mensal; as comissões SOMAM.
// Usa o calculado gravado pelo data.js; se ausente, calcula (só quando o participante existe).
function comissaoPapel(op, papel, mensal) {
  const C = papel === 'subparceiro' ? 'Subparceiro' : 'Indicador';
  const v = op[mensal ? `comissao${C}Mensal` : `comissao${C}Estimada`];
  if (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v))) return Number(v);
  if (!op[papel === 'subparceiro' ? 'subparceiroId' : 'indicadorId']) return 0;
  return round2(num(mensal ? op.valorMensal : op.honorarioEstimado) * num(op[`comissao${C}Pct`]) / 100);
}
const comissaoSub = (op) => comissaoPapel(op, 'subparceiro', false);
const comissaoSubMensal = (op) => comissaoPapel(op, 'subparceiro', true);
const comissaoInd = (op) => comissaoPapel(op, 'indicador', false);
const comissaoIndMensal = (op) => comissaoPapel(op, 'indicador', true);
// Total = soma dos 3 papéis (recalculada; não depende de comissaoTotalEstimada estar coerente).
function comissaoTotal(op) { return round2(comissao(op) + comissaoSub(op) + comissaoInd(op)); }
function comissaoTotalMensal(op) { return round2(comissaoMensal(op) + comissaoSubMensal(op) + comissaoIndMensal(op)); }
// Participantes de uma oportunidade: [{pid, papel, com, comMensal}]
const PAPEIS = ['parceiro', 'subparceiro', 'indicador'];
function participantes(op) {
  // vários participantes por oportunidade (oportunidade_participantes): comissão de cada um calculada no banco
  if (Array.isArray(op.participantes) && op.participantes.length) {
    return op.participantes.map((p) => ({ pid: p.parceiroId, papel: PAPEIS.includes(p.papel) ? p.papel : 'parceiro',
      com: Number.isFinite(Number(p.comissaoEstimada)) ? num(p.comissaoEstimada) : round2(num(op.honorarioEstimado) * num(p.comissaoPct) / 100),
      comMensal: Number.isFinite(Number(p.comissaoMensal)) ? num(p.comissaoMensal) : round2(num(op.valorMensal) * num(p.comissaoPct) / 100) }));
  }
  const out = [];
  if (op.parceiroId) out.push({ pid: op.parceiroId, papel: 'parceiro', com: comissao(op), comMensal: comissaoMensal(op) });
  if (op.subparceiroId) out.push({ pid: op.subparceiroId, papel: 'subparceiro', com: comissaoSub(op), comMensal: comissaoSubMensal(op) });
  if (op.indicadorId) out.push({ pid: op.indicadorId, papel: 'indicador', com: comissaoInd(op), comMensal: comissaoIndMensal(op) });
  return out;
}
function temParticipante(op, pid) {
  return op.parceiroId === pid || op.subparceiroId === pid || op.indicadorId === pid || (Array.isArray(op.participantes) && op.participantes.some((p) => p.parceiroId === pid));
}
// Produtos de uma oportunidade: [{teseId, nome, credito, honorario, mensal}] (sem itens: a tese antiga como 1 produto)
function produtosOp(ix, op) {
  if (Array.isArray(op.itens) && op.itens.length) {
    return op.itens.map((it) => ({ teseId: str(it.teseId), nome: ix.nomeProduto(it.teseId) || str(it.teseId),
      credito: num(it.creditoEstimado), honorario: it.honorarioManual ? num(it.honorarioEstimado) : round2(num(it.creditoEstimado) * num(it.honorarioPct) / 100),
      mensal: num(it.valorMensal) }));
  }
  return [{ teseId: str(op.tese), nome: str(op.tese) || '(sem produto)', credito: num(op.creditoEstimado), honorario: num(op.honorarioEstimado), mensal: num(op.valorMensal) }];
}
export const CATEGORIAS_PARCEIRO = Object.freeze({ parceiro: 'Parceiro', subparceiro: 'Subparceiro', indicador: 'Indicador de negócio' });
function categoriaDe(p) { const c = p && p.categoria; return CATEGORIAS_PARCEIRO[c] ? c : 'parceiro'; }

// Índices do store (empresas/oportunidades por carteira+id, com fallback por id).
// I-8: transferência interrompida deixa o MESMO _id em 2 carteiras. Fica 1 só:
//  empresa -> a carteira apontada por store.cnpjs (se o back-end expuser), senão a de atualizadoEm mais recente
//            (a cópia da transferência recebe carimbo novo); empate -> a que aparece por último no array.
//  oportunidade/visita -> a da mesma carteira da empresa escolhida; senão atualizadoEm mais recente.
function indiceCnpjs(cnpjs) {
  const m = new Map();
  if (Array.isArray(cnpjs)) { for (const c of cnpjs) if (c && c.uid) m.set(str(c._id || c.cnpj).replace(/\D/g, ''), c.uid); }
  else if (cnpjs && typeof cnpjs === 'object') { for (const [k, v] of Object.entries(cnpjs)) if (v && v.uid) m.set(k.replace(/\D/g, ''), v.uid); }
  return m;
}
function maisNovo(a, b) { return str(b.atualizadoEm) >= str(a.atualizadoEm) ? b : a; }
function dedup(arr, escolher) {
  const vistos = new Set();
  let dup = false, nulos = false;
  for (const x of arr) {
    if (!x || x._id == null) { nulos = true; continue; }
    if (vistos.has(x._id)) { dup = true; break; }
    vistos.add(x._id);
  }
  if (!dup) return nulos ? arr.filter((x) => x && x._id != null) : arr;
  const porId = new Map();
  for (const x of arr) {
    if (!x) continue;
    const id = x._id;
    if (id == null) continue;
    const g = porId.get(id);
    if (g) { g.push(x); dup = true; } else porId.set(id, [x]);
  }
  if (!dup) return arr.filter((x) => x && x._id != null);
  const out = [];
  for (const g of porId.values()) out.push(g.length === 1 ? g[0] : escolher(g));
  return out;
}

function indices(store) {
  const s = store || {};
  const carteiras = Array.isArray(s.carteiras) ? s.carteiras : [];
  const parceiros = Array.isArray(s.parceiros) ? s.parceiros : [];
  const produtos = new Map((Array.isArray(s.teses) ? s.teses : []).map((t) => [t._id, str(t.nome)]));
  const idxCnpj = indiceCnpjs(s.cnpjs);
  const empresas = dedup(Array.isArray(s.empresas) ? s.empresas : [], (g) => {
    const uid = idxCnpj.get(str(g[0].cnpj).replace(/\D/g, ''));
    const alvo = uid && g.find((e) => e._carteira === uid);
    return alvo || g.reduce(maisNovo);
  });
  const empCart = new Map(empresas.map((e) => [e._id, e._carteira]));
  const escolherFilho = (g) => {
    const uid = empCart.get(g[0].empresaId);
    const alvo = uid !== undefined && g.find((x) => x._carteira === uid);
    return alvo || g.reduce(maisNovo);
  };
  const oportunidades = dedup(Array.isArray(s.oportunidades) ? s.oportunidades : [], escolherFilho);
  const visitas = dedup(Array.isArray(s.visitas) ? s.visitas : [], escolherFilho);
  // Após o dedup o _id é único por coleção: índice só por id (O(1)).
  const map = (arr) => {
    const byId = new Map();
    for (const x of arr) byId.set(x._id, x);
    return (_carteira, id) => (id == null || id === '') ? null : (byId.get(id) || null);
  };
  const parcById = new Map(parceiros.map((p) => [p._id, p]));
  const cartById = new Map(carteiras.map((c) => [c._id, c]));
  const emailExec = (uid) => { const c = cartById.get(uid); return c && c.email && !c.gerenciada ? str(c.email) : ''; };
  return {
    nomeProduto: (id) => produtos.get(str(id)) || '',
    carteiras, empresas, oportunidades, visitas, parceiros,
    empresa: map(empresas),
    oportunidade: map(oportunidades),
    parceiro: (id) => (id ? parcById.get(id) || null : null),
    emailExec,
    // I-9: nome do perfil; se vazio (ou só o fallback "Executivo xxxx" do data.js) -> apelido -> e-mail -> fallback.
    nomeExec: (uid) => {
      if (!uid) return '';
      const c = cartById.get(uid);
      const fallback = 'Executivo ' + String(uid).slice(-4);
      if (c && c.gerenciada) return str(c.rotulo) || ((c.nome || c.apelido || fallback) + ' (gerenciada)');
      const nome = c && c.nome && c.nome !== fallback ? c.nome : '';
      return nome || (c && c.rotulo) || (c && c.apelido) || emailExec(uid) || fallback;
    },
  };
}

function nomeEmp(e) {
  if (!e) return '(empresa não encontrada)';
  try { return nomeEmpresa(e) || ''; } catch { return e.nomeFantasia || e.razaoSocial || e.cnpj || ''; }
}
function nomeParceiro(ix, id) {
  if (!id) return '';
  const p = ix.parceiro(id);
  return p ? str(p.nome) : '(parceiro excluído)';
}
function tituloOp(op, emp) {
  return str(op.titulo) || [op.tese, nomeEmp(emp)].filter(Boolean).join(' – ');
}

// Parceiro "efetivo" de uma visita: o da oportunidade vinculada; sem oportunidade, o de origem da empresa.
function parceiroDaVisita(ix, v) {
  const op = v.oportunidadeId ? ix.oportunidade(v._carteira, v.oportunidadeId) : null;
  if (op) return op.parceiroId || op.subparceiroId || op.indicadorId || null;
  const e = ix.empresa(v._carteira, v.empresaId);
  return (e && e.parceiroOrigemId) || null;
}

function visitaDoParceiro(ix, v, pid) {
  const op = v.oportunidadeId ? ix.oportunidade(v._carteira, v.oportunidadeId) : null;
  if (op) return temParticipante(op, pid);
  const e = ix.empresa(v._carteira, v.empresaId);
  return !!e && e.parceiroOrigemId === pid;
}
function filtroPredicados(ix, executivo, parceiroId) {
  const ex = (x) => !executivo || x._carteira === executivo;
  return {
    op: (o) => ex(o) && (!parceiroId || temParticipante(o, parceiroId)),
    emp: (e) => ex(e) && (!parceiroId || e.parceiroOrigemId === parceiroId),
    vis: (v) => ex(v) && (!parceiroId || visitaDoParceiro(ix, v, parceiroId)),
  };
}

// ---------------------------------------------------------------- linhas padrão
function linhaVisita(ix, v) {
  const e = ix.empresa(v._carteira, v.empresaId);
  const op = v.oportunidadeId ? ix.oportunidade(v._carteira, v.oportunidadeId) : null;
  return {
    id: str(v._id), carteira: str(v._carteira), executivo: ix.nomeExec(v._carteira), executivoEmail: ix.emailExec(v._carteira),
    data: str(v.data), hora: str(v.hora), empresaId: str(v.empresaId), empresa: nomeEmp(e),
    cnpj: cnpjFmt(e && e.cnpj), municipio: str(e && e.municipio), uf: str(e && e.uf),
    tipo: str(v.tipo), status: str(v.status), objetivo: str(v.objetivo), resultado: str(v.resultado),
    proximoPasso: str(v.proximoPasso), proximoPassoData: str(v.proximoPassoData),
    oportunidadeId: str(v.oportunidadeId), oportunidade: op ? tituloOp(op, e) : '',
    parceiro: nomeParceiro(ix, parceiroDaVisita(ix, v)),
  };
}

// comissão por papel em texto: "Parceiro R$ 9.000,00 + Indicador R$ 1.000,00" (pid: só a da pessoa filtrada)
function detalheComissao(op, pid = null) {
  const m = new Map();
  for (const p of participantes(op)) if (!pid || p.pid === pid) m.set(p.papel, round2((m.get(p.papel) || 0) + p.com));
  return PAPEIS.filter((k) => m.has(k)).map((k) => `${CATEGORIAS_PARCEIRO[k].split(' ')[0]} ${fmtBRL(m.get(k))}`).join(' + ');
}
// com filtro de parceiro, as comissões são só as da pessoa; sem filtro, as de todos os participantes
function comissaoVista(op, pid, papel = null, mensal = false) {
  return round2(participantes(op).reduce((t, p) => t + ((!pid || p.pid === pid) && (!papel || p.papel === papel) ? (mensal ? p.comMensal : p.com) : 0), 0));
}
function linhaOportunidade(ix, op, hoje, pid = null) {
  const e = ix.empresa(op._carteira, op.empresaId);
  const et = etapaDe(op);
  const etapaEm = dia(op.etapaEm);
  const dne = etapaEm ? diasEntre(etapaEm, hoje) : null;
  return {
    id: str(op._id), carteira: str(op._carteira), executivo: ix.nomeExec(op._carteira), executivoEmail: ix.emailExec(op._carteira),
    empresaId: str(op.empresaId), empresa: nomeEmp(e), cnpj: cnpjFmt(e && e.cnpj),
    municipio: str(e && e.municipio), uf: str(e && e.uf), segmento: str(e && e.segmento),
    regimeTributario: str(e && e.regimeTributario),
    titulo: tituloOp(op, e), tese: produtosOp(ix, op).map((p) => p.nome).join(' + '), produtos: produtosOp(ix, op).map((p) => p.nome),
    participantesTexto: participantes(op).map((p) => `${nomeParceiro(ix, p.pid)} (${p.papel})`).join('; '),
    etapa: str(op.etapa), etapaNome: et ? et.nome : str(op.etapa),
    parceiroId: str(op.parceiroId), parceiro: nomeParceiro(ix, op.parceiroId),
    creditoEstimado: num(op.creditoEstimado), honorarioPct: num(op.honorarioPct),
    honorarioEstimado: num(op.honorarioEstimado), valorMensal: num(op.valorMensal),
    comissaoParceiroPct: num(op.comissaoParceiroPct), comissaoParceiroEstimada: comissao(op),
    comissaoParceiroMensal: comissaoMensal(op),
    subparceiroId: str(op.subparceiroId), subparceiro: nomeParceiro(ix, op.subparceiroId),
    comissaoSubparceiroPct: num(op.comissaoSubparceiroPct), comissaoSubparceiroEstimada: comissaoSub(op),
    comissaoSubparceiroMensal: comissaoSubMensal(op),
    indicadorId: str(op.indicadorId), indicador: nomeParceiro(ix, op.indicadorId),
    comissaoIndicadorPct: num(op.comissaoIndicadorPct), comissaoIndicadorEstimada: comissaoInd(op),
    comissaoIndicadorMensal: comissaoIndMensal(op),
    comissaoTotalEstimada: comissaoTotal(op), comissaoTotalMensal: comissaoTotalMensal(op),
    comissaoVista: comissaoVista(op, pid), comissaoDetalhe: detalheComissao(op, pid), qtdParticipantes: new Set(participantes(op).map((p) => p.pid)).size,
    probabilidade: num(op.probabilidade),
    valorPonderado: ponderado(op), valorMensalPonderado: mensalPonderado(op),
    previsaoFechamento: str(op.previsaoFechamento), dataFechamento: str(op.dataFechamento),
    dataPerda: str(op.dataPerda), motivoPerda: str(op.motivoPerda), motivoPerdaTexto: str(op.motivoPerdaTexto),
    propostaLink: str(op.propostaLink), proximaAcao: str(op.proximaAcao), proximaAcaoData: str(op.proximaAcaoData),
    criadoEm: dia(op.criadoEm), etapaEm, diasNaEtapa: dne == null ? null : Math.max(0, dne),
  };
}


export function linhasOportunidades(store, { executivo = null, parceiroId = null, etapas = null, hoje = null } = {}) {
  const ix = indices(store);
  const h = hoje && RE_DIA.test(hoje) ? hoje : hojeLocal();
  const P = filtroPredicados(ix, executivo, parceiroId);
  const set = Array.isArray(etapas) && etapas.length ? new Set(etapas) : null;
  const ordem = (op) => (etapaDe(op) ? etapaDe(op).ordem : 99);
  return ix.oportunidades
    .filter((o) => P.op(o) && (!set || set.has(o.etapa)))
    .sort((a, b) => ordem(a) - ordem(b) || cmpRaw(a.previsaoFechamento, b.previsaoFechamento)
      || cmpTxt(nomeEmp(ix.empresa(a._carteira, a.empresaId)), nomeEmp(ix.empresa(b._carteira, b.empresaId))))
    .map((o) => linhaOportunidade(ix, o, h, parceiroId));
}

export function linhasVisitas(store, { executivo = null, de = '', ate = '' } = {}) {
  const ix = indices(store);
  return ordenarVisitas(ix.visitas
    .filter((v) => (!executivo || v._carteira === executivo)
      && (!de || str(v.data) >= de) && (!ate || (str(v.data) !== '' && str(v.data) <= ate)))
    .map((v) => linhaVisita(ix, v)));
}

// ---------------------------------------------------------------- relatório mensal
function periodoDe(ano, mes) {
  let a = Number(ano), m = Number(mes);
  if (!Number.isInteger(a) || !Number.isInteger(m) || m < 1 || m > 12 || a < 1900 || a > 9999) {
    const d = new Date(); a = d.getFullYear(); m = d.getMonth() + 1;
  }
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return { ano: a, mes: m, inicio: `${a}-${pad2(m)}-01`, fim: `${a}-${pad2(m)}-${pad2(ultimo)}`, rotulo: `${MESES[m - 1]}/${a}` };
}

function somar(arr, f) { let s = 0; for (const x of arr) s += num(f(x)); return round2(s); }

function blocoPipeline(abertas, periodo) {
  const prev = abertas.filter((o) => noPeriodo(str(o.previsaoFechamento), periodo));
  return {
    pipelineAbertas: abertas.length,
    pipelineCredito: somar(abertas, (o) => o.creditoEstimado),
    pipelineHonorario: somar(abertas, (o) => o.honorarioEstimado),
    pipelinePonderado: somar(abertas, ponderado),
    pipelineMensal: somar(abertas, (o) => o.valorMensal),
    pipelineMensalPonderado: somar(abertas, mensalPonderado),
    previstosNoMes: prev.length,
    previstosNoMesPonderado: somar(prev, ponderado),
  };
}

export function relatorioMensal(store, filtro = {}) {
  const f = filtro || {};
  const executivo = f.executivo || null;
  const parceiroId = f.parceiroId || null;
  const periodo = f.periodo && f.periodo.inicio && f.periodo.fim ? f.periodo : periodoDe(f.ano, f.mes);
  const hoje = f.hoje && RE_DIA.test(f.hoje) ? f.hoje : hojeLocal();
  const ix = indices(store);
  const P = filtroPredicados(ix, executivo, parceiroId);

  const ops = ix.oportunidades.filter(P.op);
  const emps = ix.empresas.filter(P.emp);
  const visMes = ix.visitas.filter((v) => P.vis(v) && noPeriodo(str(v.data), periodo));
  const vis = visMes.filter((v) => v.status !== 'Reagendada');
  const realizadas = vis.filter((v) => v.status === 'Realizada');
  const fechados = ops.filter((o) => o.etapa === 'ganho' && noPeriodo(str(o.dataFechamento), periodo));
  const perdidos = ops.filter((o) => o.etapa === 'perdido' && noPeriodo(str(o.dataPerda), periodo));
  const abertas = ops.filter(aberta);
  const novasOps = ops.filter((o) => noPeriodo(dia(o.criadoEm), periodo));
  const propostas = ops.filter((o) => Array.isArray(o.historico)
    && o.historico.some((h) => h && h.etapa === 'apresentacao' && noPeriodo(dia(h.em), periodo)));
  const visitadas = new Set(realizadas.map((v) => `${v._carteira}|${v.empresaId}`));
  const empresasVisitadas = visitadas.size;
  // B3: empresas visitadas no mês que também receberam proposta no mês (nunca passa de 100%).
  const comProposta = new Set();
  for (const o of propostas) { const k = `${o._carteira}|${o.empresaId}`; if (visitadas.has(k)) comProposta.add(k); }
  // I-5: taxa de realização = realizadas ÷ visitas já vencidas (data ≤ hoje), sem canceladas e sem reagendadas.
  const baseTaxa = vis.filter((v) => v.status !== 'Cancelada' && str(v.data) <= hoje);
  const realizadasBase = baseTaxa.filter((v) => v.status === 'Realizada').length;

  const ciclos = fechados.map((o) => diasEntre(dia(o.criadoEm), str(o.dataFechamento))).filter((d) => d != null);
  const honorarioFechado = somar(fechados, (o) => o.honorarioEstimado);
  const mensalFechado = somar(fechados, (o) => o.valorMensal);

  const com = (papel = null, mensal = false) => somar(fechados, (o) => comissaoVista(o, parceiroId, papel, mensal));
  const comParc = fechados.filter((o) => participantes(o).length);
  const totais = {
    visitas: vis.length,
    visitasRealizadas: realizadas.length,
    visitasCanceladas: vis.filter((v) => v.status === 'Cancelada').length,
    visitasAgendadas: vis.filter((v) => v.status === 'Agendada').length,
    visitasReagendadas: visMes.length - vis.length,
    visitasBaseTaxa: baseTaxa.length,
    taxaRealizacao: pct1(realizadasBase, baseTaxa.length),
    empresasVisitadas,
    propostasEnviadas: propostas.length,
    empresasVisitadasComProposta: comProposta.size,
    conversaoVisitaProposta: pct1(comProposta.size, empresasVisitadas),
    novasEmpresas: emps.filter((e) => noPeriodo(dia(e.criadoEm), periodo)).length,
    novasOportunidades: novasOps.length,
    fechados: fechados.length,
    honorarioFechado,
    mensalFechado,
    arrFechado: round2(mensalFechado * 12),
    creditoFechado: somar(fechados, (o) => o.creditoEstimado),
    // comissões dos contratos fechados no mês, pelos participantes (com filtro de parceiro: só as dessa pessoa)
    comissaoParceiroFechada: com(), comissaoParceiroMensalFechada: com(null, true),
    comissaoTotalFechada: com(), comissaoTotalMensalFechada: com(null, true),
    comissaoPapelParceiro: com('parceiro'), comissaoPapelSubparceiro: com('subparceiro'), comissaoPapelIndicador: com('indicador'),
    comissaoPorPapel: { parceiro: com('parceiro'), subparceiro: com('subparceiro'), indicador: com('indicador') },
    comissaoMensalPorPapel: { parceiro: com('parceiro', true), subparceiro: com('subparceiro', true), indicador: com('indicador', true) },
    // cada contrato contado UMA vez, tenha 1, 2 ou 3 participantes
    fechadosComParceiro: comParc.length, honorarioComParceiro: somar(comParc, (o) => o.honorarioEstimado), mensalComParceiro: somar(comParc, (o) => o.valorMensal),
    fechadosSemParceiro: fechados.length - comParc.length, abertasComParceiro: abertas.filter((o) => participantes(o).length).length,
    ticketMedio: div2(honorarioFechado, fechados.length),
    cicloMedioDias: ciclos.length ? Math.round((ciclos.reduce((a, b) => a + b, 0) / ciclos.length) * 10) / 10 : null,
    perdidos: perdidos.length,
    decididos: fechados.length + perdidos.length,
    winRate: pct1(fechados.length, fechados.length + perdidos.length),   // conversão do mês
    ...blocoPipeline(abertas, periodo),
  };

  // Por executivo: uma linha por carteira de store.carteiras (respeitando filtro de executivo).
  const porExecutivo = ix.carteiras
    .filter((c) => !executivo || c._id === executivo)
    .map((c) => {
      const uid = c._id;
      const mine = (x) => x._carteira === uid;
      const fx = fechados.filter(mine), px = perdidos.filter(mine), ax = abertas.filter(mine), vx = vis.filter(mine);
      return {
        executivo: uid, nome: ix.nomeExec(uid), email: ix.emailExec(uid), gerenciada: !!c.gerenciada,
        visitas: vx.length, visitasRealizadas: vx.filter((v) => v.status === 'Realizada').length,
        fechados: fx.length, honorarioFechado: somar(fx, (o) => o.honorarioEstimado),
        mensalFechado: somar(fx, (o) => o.valorMensal), perdidos: px.length,
        winRate: pct1(fx.length, fx.length + px.length),
        pipelineAbertas: ax.length, pipelinePonderado: somar(ax, ponderado),
        pipelineMensalPonderado: somar(ax, mensalPonderado),
      };
    })
    .sort((a, b) => b.honorarioFechado - a.honorarioFechado || cmpTxt(a.nome, b.nome));

  // Por parceiro (SPEC v3 §C): uma linha por PESSOA, somando todos os papéis em que participou.
  // contasComo* = contas FECHADAS no mês em cada papel; fechados = contas fechadas distintas; honorário = das contas;
  // comissaoPrevista = comissão dela (só a do papel dela em cada conta). Linha "Sem parceiro" = contas sem nenhum dos 3.
  const linhasP = new Map();
  const linhaP = (pid) => {
    let r = linhasP.get(pid);
    if (!r) {
      const cad = pid ? ix.parceiro(pid) : null;
      const cat = pid ? categoriaDe(cad) : '';
      r = { parceiroId: pid, nome: pid ? nomeParceiro(ix, pid) : 'Sem parceiro', categoria: cat,
        categoriaNome: pid ? CATEGORIAS_PARCEIRO[cat] : '',
        indicacoes: 0, contasComoParceiro: 0, contasComoSubparceiro: 0, contasComoIndicador: 0,
        fechados: 0, honorarioFechado: 0, mensalFechado: 0, comissaoPrevista: 0, comissaoMensalPrevista: 0,
        comissaoComoParceiro: 0, comissaoComoSubparceiro: 0, comissaoComoIndicador: 0,
        pipelineAbertas: 0, pipelinePonderado: 0 };
      linhasP.set(pid, r);
    }
    return r;
  };
  const papeisDe = (o) => {
    const ps = participantes(o);
    return ps.length ? ps : [{ pid: null, papel: null, com: 0, comMensal: 0 }];
  };
  const CAP = { parceiro: 'Parceiro', subparceiro: 'Subparceiro', indicador: 'Indicador' };
  const novasSet = new Set(novasOps), fechSet = new Set(fechados);
  for (const o of ops) {
    const ehFech = fechSet.has(o), ehNova = novasSet.has(o), ehAberta = aberta(o);
    if (!ehFech && !ehNova && !ehAberta) continue;
    const vistos = new Set();
    for (const pp of papeisDe(o)) {
      if (parceiroId && pp.pid !== parceiroId) continue; // com filtro, só a linha da pessoa filtrada
      const r = linhaP(pp.pid), primeira = !vistos.has(pp.pid);
      vistos.add(pp.pid);
      if (ehNova && primeira) r.indicacoes++;
      if (ehFech) {
        if (pp.papel) { r['contasComo' + CAP[pp.papel]]++; r['comissaoComo' + CAP[pp.papel]] += pp.com; }
        r.comissaoPrevista += pp.com; r.comissaoMensalPrevista += pp.comMensal;
        if (primeira) { r.fechados++; r.honorarioFechado += num(o.honorarioEstimado); r.mensalFechado += num(o.valorMensal); }
      }
      if (ehAberta && primeira) { r.pipelineAbertas++; r.pipelinePonderado += ponderado(o); }
    }
  }
  const DIN = ['honorarioFechado', 'mensalFechado', 'comissaoPrevista', 'comissaoMensalPrevista', 'comissaoComoParceiro',
    'comissaoComoSubparceiro', 'comissaoComoIndicador', 'pipelinePonderado'];
  const porParceiro = [...linhasP.values()]
    .map((r) => { for (const k of DIN) r[k] = round2(r[k]); return r; })
    .filter((r) => r.indicacoes > 0 || r.fechados > 0 || r.honorarioFechado > 0 || r.mensalFechado > 0
      || r.comissaoPrevista > 0 || r.comissaoMensalPrevista > 0 || r.pipelineAbertas > 0 || r.pipelinePonderado > 0)
    .sort((a, b) => b.honorarioFechado - a.honorarioFechado
      || (a.parceiroId === null) - (b.parceiroId === null) || cmpTxt(a.nome, b.nome));

  const porEtapa = ETAPAS.filter((e) => e.aberta).sort((a, b) => a.ordem - b.ordem).map((e) => {
    const xs = abertas.filter((o) => o.etapa === e.id);
    return {
      etapa: e.id, nome: e.nome, quantidade: xs.length,
      credito: somar(xs, (o) => o.creditoEstimado), honorario: somar(xs, (o) => o.honorarioEstimado),
      ponderado: somar(xs, ponderado), mensal: somar(xs, (o) => o.valorMensal),
    };
  });

  const contMotivos = new Map();
  for (const o of perdidos) {
    const m = str(o.motivoPerda) || 'Não informado';
    contMotivos.set(m, (contMotivos.get(m) || 0) + 1);
  }
  const ordemMotivo = (m) => { const i = MOTIVOS_PERDA.indexOf(m); return i < 0 ? 999 : i; };
  const motivosPerda = [...contMotivos.entries()]
    .map(([motivo, quantidade]) => ({ motivo, quantidade, pct: pct1(quantidade, perdidos.length) }))
    .sort((a, b) => b.quantidade - a.quantidade || ordemMotivo(a.motivo) - ordemMotivo(b.motivo));

  // Por produto: contratos fechados no mês e pipeline aberto, somando os produtos de cada oportunidade
  const mapaProd = new Map();
  const linhaProd = (pr) => { if (!mapaProd.has(pr.teseId)) mapaProd.set(pr.teseId, { teseId: pr.teseId, nome: pr.nome, fechados: 0, honorarioFechado: 0, mensalFechado: 0,
    creditoFechado: 0, pipelineAbertas: 0, pipelineHonorario: 0, pipelineCredito: 0, perdidos: 0 }); return mapaProd.get(pr.teseId); };
  for (const o of fechados) for (const pr of produtosOp(ix, o)) { const r = linhaProd(pr); r.fechados++; r.honorarioFechado += pr.honorario; r.mensalFechado += pr.mensal; r.creditoFechado += pr.credito; }
  for (const o of abertas) for (const pr of produtosOp(ix, o)) { const r = linhaProd(pr); r.pipelineAbertas++; r.pipelineHonorario += pr.honorario; r.pipelineCredito += pr.credito; }
  for (const o of perdidos) for (const pr of produtosOp(ix, o)) linhaProd(pr).perdidos++;
  const porProduto = [...mapaProd.values()].map((r) => ({ ...r, honorarioFechado: round2(r.honorarioFechado), mensalFechado: round2(r.mensalFechado),
    creditoFechado: round2(r.creditoFechado), pipelineHonorario: round2(r.pipelineHonorario), pipelineCredito: round2(r.pipelineCredito) }))
    .sort((a, b) => b.honorarioFechado - a.honorarioFechado || b.pipelineHonorario - a.pipelineHonorario || cmpTxt(a.nome, b.nome));

  return {
    periodo,
    filtro: { executivo, parceiroId },
    totais,
    porProduto,
    porExecutivo,
    porParceiro,
    porEtapa,
    visitas: ordenarVisitas(vis.map((v) => linhaVisita(ix, v))),
    fechados: fechados.map((o) => linhaOportunidade(ix, o, hoje, parceiroId))
      .sort((a, b) => cmpRaw(a.dataFechamento, b.dataFechamento) || cmpTxt(a.empresa, b.empresa)),
    perdidos: perdidos.map((o) => linhaOportunidade(ix, o, hoje, parceiroId))
      .sort((a, b) => cmpRaw(a.dataPerda, b.dataPerda) || cmpTxt(a.empresa, b.empresa)),
    motivosPerda,
  };
}

// Tela Parceiros (todo o período): por pessoa e no total. No total cada contrato entra uma vez; por pessoa, para cada participante.
export function resumoParceiros(store, { executivo = null } = {}) {
  const ix = indices(store), por = new Map(ix.parceiros.map((p) => [p._id, { ind: 0, ab: 0, gn: 0, hon: 0, men: 0, com: 0, comMen: 0 }]));
  const tot = { ab: 0, gn: 0, hon: 0, men: 0, com: 0, comMen: 0, variosParticipantes: 0 };
  for (const o of ix.oportunidades) {
    if (executivo && o._carteira !== executivo) continue;
    const ps = participantes(o), vistos = new Set();
    if (!ps.length) continue;
    const ganho = o.etapa === 'ganho', ab = aberta(o);
    if (ganho) { tot.gn++; tot.hon += num(o.honorarioEstimado); tot.men += num(o.valorMensal); } else if (ab) tot.ab++;
    for (const p of ps) {
      const x = por.get(p.pid), primeira = !vistos.has(p.pid); vistos.add(p.pid);
      if (ganho) { tot.com += p.com; tot.comMen += p.comMensal; }
      if (!x) continue;
      if (primeira) { x.ind++; if (ab) x.ab++; if (ganho) { x.gn++; x.hon += num(o.honorarioEstimado); x.men += num(o.valorMensal); } }
      if (ganho) { x.com += p.com; x.comMen += p.comMensal; }
    }
    if (ganho && vistos.size > 1) tot.variosParticipantes++;
  }
  for (const x of [tot, ...por.values()]) for (const k of ['hon', 'men', 'com', 'comMen']) x[k] = round2(x[k]);
  return { porPessoa: por, total: tot };
}

// ---------------------------------------------------------------- BI: mês, trimestre e ano
const ultimoDiaMes = (a, m) => new Date(Date.UTC(a, m, 0)).getUTCDate();
// soma n meses a uma data, sem passar do último dia do mês de destino (31/03 - 1 mês = 28/02)
function somarMesesData(d, n) {
  const a = Number(d.slice(0, 4)), m = Number(d.slice(5, 7)) - 1 + n, dd = Number(d.slice(8, 10));
  const a2 = a + Math.floor(m / 12), m2 = ((m % 12) + 12) % 12 + 1;
  return `${a2}-${pad2(m2)}-${pad2(Math.min(dd, ultimoDiaMes(a2, m2)))}`;
}
const TAM_BI = { mes: 1, tri: 3, ano: 12 };
const ABREV = (m) => MESES[m - 1].slice(0, 3);
export function periodoBI(tipo, ano, mes) {
  const tp = TAM_BI[tipo] ? tipo : 'mes', b = periodoDe(ano, mes);
  if (tp === 'mes') return { ...b, tipo: tp, curto: `${ABREV(b.mes)}/${b.ano}` };
  const m0 = tp === 'ano' ? 1 : Math.floor((b.mes - 1) / 3) * 3 + 1, m1 = m0 + TAM_BI[tp] - 1, tri = (m0 + 2) / 3;
  return { tipo: tp, ano: b.ano, mes: m0, inicio: `${b.ano}-${pad2(m0)}-01`, fim: `${b.ano}-${pad2(m1)}-${pad2(ultimoDiaMes(b.ano, m1))}`,
    rotulo: tp === 'ano' ? String(b.ano) : `${tri}º trimestre de ${b.ano}`, curto: tp === 'ano' ? String(b.ano) : `${tri}º tri/${b.ano}` };
}
// período de n meses atrás. Com o período atual em andamento, para no mesmo dia (1 a 12/mar × 1 a 12/fev): nunca compara parte com inteiro.
function comparavel(per, n, hoje) {
  const d = somarMesesData(per.inicio, -n), ref = periodoBI(per.tipo, Number(d.slice(0, 4)), Number(d.slice(5, 7)));
  const parcial = hoje >= per.inicio && hoje < per.fim;
  return parcial ? { ...ref, fim: somarMesesData(hoje, -n), parcial } : { ...ref, parcial };
}
export function painelBI(store, { tipo = 'mes', ano, mes, executivo = null, parceiroId = null, hoje } = {}) {
  const h = hoje && RE_DIA.test(hoje) ? hoje : hojeLocal(), per = periodoBI(tipo, ano, mes), base = { executivo, parceiroId, hoje: h };
  const r = relatorioMensal(store, { ...base, periodo: per });
  const comparar = (n) => { const p = comparavel(per, n, h); return { periodo: p, totais: relatorioMensal(store, { ...base, periodo: p }).totais }; };
  const anterior = comparar(TAM_BI[per.tipo]), anoAnterior = per.tipo === 'tri' ? comparar(12) : null;
  const ix = indices(store), ops = ix.oportunidades.filter(filtroPredicados(ix, executivo, parceiroId).op), abertas = ops.filter(aberta);
  // evolução: 12 meses até o fim do período (ou até o mês atual, se o período ainda não acabou)
  const ultimo = per.fim > h && per.inicio <= h ? h.slice(0, 7) : per.fim.slice(0, 7), evolucao = [];
  for (let k = 11; k >= 0; k--) {
    const d = somarMesesData(ultimo + '-01', -k), x = { ano: Number(d.slice(0, 4)), mes: Number(d.slice(5, 7)), honorario: 0, mensal: 0, fechados: 0, noPeriodo: d >= per.inicio && d <= per.fim };
    for (const o of ops) if (o.etapa === 'ganho' && str(o.dataFechamento).slice(0, 7) === d.slice(0, 7)) { x.fechados++; x.honorario += num(o.honorarioEstimado); x.mensal += num(o.valorMensal); }
    x.honorario = round2(x.honorario); x.mensal = round2(x.mensal); evolucao.push(x);
  }
  // previsão: abertas pelo mês da previsão de fechamento, valor ponderado pela chance (posição de hoje)
  const grupo = (id, xs, extra = {}) => ({ id, quantidade: xs.length, honorario: somar(xs, (o) => o.honorarioEstimado), ponderado: somar(xs, ponderado), ...extra });
  const pf = (o) => (RE_DIA.test(str(o.previsaoFechamento)) ? str(o.previsaoFechamento) : ''), meses3 = [0, 1, 2].map((k) => somarMesesData(h.slice(0, 7) + '-01', k).slice(0, 7));
  const previsao = { meses: meses3.map((m) => grupo(m, abertas.filter((o) => pf(o) >= h && pf(o).slice(0, 7) === m), { ano: Number(m.slice(0, 4)), mes: Number(m.slice(5, 7)) })),
    vencida: grupo('vencida', abertas.filter((o) => pf(o) && pf(o) < h)), semData: grupo('semData', abertas.filter((o) => !pf(o))), depois: grupo('depois', abertas.filter((o) => pf(o).slice(0, 7) > meses3[2])) };
  // o que destravar: parado ou sem próxima ação, do maior honorário para o menor (posição de hoje)
  const ac = acompanhamento(store, h), presas = abertas.filter((o) => ac.parado(o) || ac.semProximaAcao(o));
  const destravar = { quantidade: presas.length, honorario: somar(presas, (o) => o.honorarioEstimado),
    itens: presas.slice().sort((a, b) => num(b.honorarioEstimado) - num(a.honorarioEstimado)).slice(0, 10).map((o) => {
      const e = ix.empresa(o._carteira, o.empresaId), et = etapaDe(o), d = ac.diasSemContato(o);
      return { id: str(o._id), empresa: nomeEmp(e), executivo: ix.nomeExec(o._carteira), etapa: et ? et.nome : '', honorario: num(o.honorarioEstimado), dias: d,
        motivo: ac.parado(o) ? `${d} dias sem contato` : 'Sem próxima ação' };
    }) };
  const presasDe = new Map(); for (const o of presas) presasDe.set(o._carteira, (presasDe.get(o._carteira) || 0) + 1);
  for (const l of r.porExecutivo) l.destravar = presasDe.get(l.executivo) || 0;
  const valorMotivo = new Map();
  for (const o of ops) if (o.etapa === 'perdido' && noPeriodo(str(o.dataPerda), per)) { const m = str(o.motivoPerda) || 'Não informado'; valorMotivo.set(m, (valorMotivo.get(m) || 0) + num(o.honorarioEstimado)); }
  for (const m of r.motivosPerda) m.honorario = round2(valorMotivo.get(m.motivo) || 0);
  return { ...r, emAndamento: h >= per.inicio && h < per.fim, futuro: per.inicio > h, hoje: h, anterior, anoAnterior, evolucao, previsao, destravar };
}

export function kpis(store, filtro) {
  return relatorioMensal(store, filtro).totais;
}

// ---------------------------------------------------------------- painel Hoje
// Ordena ItemAlerta por dias desc, empresa, título. Nomes de empresa são colacionados UMA vez (rank), não a cada comparação.
function ordenadorAlertas(arr) {
  if (arr.length < 2) return arr;
  const re = rankDe(arr, 'empresa');
  const r = arr.map((x) => re.get(x.empresa));
  const ord = arr.map((_, i) => i).sort((i, j) => arr[j].dias - arr[i].dias || r[i] - r[j] || cmpTxt(arr[i].titulo, arr[j].titulo));
  const copia = ord.map((i) => arr[i]);
  for (let i = 0; i < copia.length; i++) arr[i] = copia[i];
  return arr;
}
function rankDe(arr, campo) {
  const vals = [...new Set(arr.map((x) => x[campo]))].sort(cmpTxt);
  return new Map(vals.map((n, i) => [n, i]));
}
// Linhas de visita: data, hora (texto ASCII), empresa (rank colacionado 1 vez).
function ordenarVisitas(arr, soHora = false) {
  if (arr.length < 2) return arr;
  const re = rankDe(arr, 'empresa');
  return arr.sort((a, b) => (soHora ? 0 : cmpRaw(a.data, b.data)) || cmpRaw(a.hora, b.hora) || re.get(a.empresa) - re.get(b.empresa));
}
// Situação de acompanhamento de cada oportunidade aberta (contato, próximo compromisso). Monta 1 vez; cada consulta é O(1).
export const ACAO_PRIMEIRO_CONTATO = 'Fazer o primeiro contato';
export function acompanhamento(store, hoje) {
  const h = hoje && RE_DIA.test(hoje) ? hoje : hojeLocal();
  const realOp = new Map(), realEmp = new Map(), agEmp = new Map(), tarOp = new Map(), tarEmp = new Map();
  const maior = (m, k, d) => { if (k && d > (m.get(k) || '')) m.set(k, d); }, menor = (m, k, d) => { if (k && d && (!m.has(k) || d < m.get(k))) m.set(k, d); };
  for (const v of (store.visitas || [])) {
    const d = str(v.data); if (!RE_DIA.test(d)) continue;
    if (v.status === 'Realizada' && d <= h) { if (v.oportunidadeId) maior(realOp, v.oportunidadeId, d); else maior(realEmp, v.empresaId, d); }
    else if (v.status === 'Agendada' && d >= h) menor(agEmp, v.empresaId, d);
  }
  for (const t of (store.delegacoes || [])) if (t.status === 'aberta' && t.prazo) { if (t.oportunidadeId) menor(tarOp, t.oportunidadeId, str(t.prazo)); else menor(tarEmp, t.empresaId, str(t.prazo)); }
  const contato = (o) => [dia(o.ultimoContatoEm), realOp.get(o._id) || '', realEmp.get(o.empresaId) || ''].reduce((a, b) => (b > a ? b : a), '');
  const ref = (o) => [contato(o), dia(o.etapaEm)].reduce((a, b) => (b > a ? b : a), '') || dia(o.criadoEm) || dia(o.atualizadoEm);
  return {
    visitaMarcada: (o) => agEmp.get(o.empresaId) || '', tarefaPrazo: (o) => tarOp.get(o._id) || tarEmp.get(o.empresaId) || '',
    ultimoContato: contato, desde: ref, diasSemContato: (o) => { const d = ref(o); return d ? Math.max(0, diasEntre(d, h)) : null; },
    parado(o) { const et = etapaDe(o), n = this.diasSemContato(o); return !!(et && et.aberta && et.diasParado != null && n != null && n > et.diasParado); },
    semProximaAcao(o) { return !str(o.proximaAcaoData) && !this.visitaMarcada(o) && !this.tarefaPrazo(o); },
    // em Prospecção, sem nenhum contato e sem visita marcada: está esperando o primeiro contato
    primeiroContato(o) { return o.etapa === 'prospeccao' && !contato(o) && !this.visitaMarcada(o); },
  };
}
// Próximos passos com data (próxima ação da oportunidade; próximo passo de visita sem oportunidade) para a Agenda e o Início.
export function acoesComData(store, { executivo = null, de = '', ate = '' } = {}) {
  const ix = indices(store), ac = acompanhamento(store, null), out = [];
  const cabe = (d) => RE_DIA.test(d) && (!de || d >= de) && (!ate || d <= ate);
  const item = (x, tipo, data, texto, titulo, primeiro = false) => ({ tipo, id: str(x._id), carteira: str(x._carteira), executivo: ix.nomeExec(x._carteira), empresaId: str(x.empresaId),
    empresa: nomeEmp(ix.empresa(x._carteira, x.empresaId)), data, texto: texto || 'Próxima ação', titulo, primeiro });
  for (const o of ix.oportunidades) {
    if ((executivo && o._carteira !== executivo) || !aberta(o) || !cabe(str(o.proximaAcaoData))) continue;
    out.push(item(o, 'oportunidade', str(o.proximaAcaoData), str(o.proximaAcao), tituloOp(o, ix.empresa(o._carteira, o.empresaId)), ac.primeiroContato(o)));
  }
  const ult = ultimasVisitas(ix.visitas);
  for (const v of ix.visitas) {
    if ((executivo && v._carteira !== executivo) || !passoSolto(ix, ult, v) || !cabe(str(v.proximoPassoData))) continue;
    out.push(item(v, 'visita', str(v.proximoPassoData), str(v.proximoPasso), 'Combinado na visita de ' + fmtData(str(v.data))));
  }
  return out.sort((a, b) => cmpRaw(a.data, b.data) || cmpTxt(a.empresa, b.empresa));
}
const chaveVis = (v) => `${str(v.data)} ${str(v.hora)}`;
// I-7: O(V) – maior "data hora" de visita Agendada/Realizada por carteira|empresa (mapa, sem laço aninhado).
function ultimasVisitas(visitas) {
  const m = new Map();
  for (const w of visitas) {
    if (w.status !== 'Agendada' && w.status !== 'Realizada') continue;
    const k = `${w._carteira}|${w.empresaId}`, c = chaveVis(w), atual = m.get(k);
    if (atual === undefined || c > atual) m.set(k, c);
  }
  return m;
}
// próximo passo que só está na visita: realizada, sem oportunidade e sem visita posterior na empresa
function passoSolto(ix, ult, v) {
  return v.status === 'Realizada' && RE_DIA.test(str(v.proximoPassoData)) && !(v.oportunidadeId && ix.oportunidade(v._carteira, v.oportunidadeId))
    && !(ult.get(`${v._carteira}|${v.empresaId}`) > chaveVis(v));
}
// Os 5 números do Início (mesmas regras do painelHoje; P pode vir pronto). "Em andamento" = todas as oportunidades abertas do funil.
export function painelMacro(store, hoje, { executivo = null, P = null, extras = [] } = {}) {
  const h = hoje && RE_DIA.test(hoje) ? hoje : hojeLocal(), fim = somarDias(h, 6), mes = h.slice(0, 7);
  const ex = (x) => !executivo || x._carteira === executivo;
  const soma = (ls, k) => round2(ls.reduce((s, o) => s + (Number(o[k]) || 0), 0));
  const ops = (store.oportunidades || []).filter(ex);
  const abertas = ops.filter(aberta), fechados = ops.filter((o) => o.etapa === 'ganho' && str(o.dataFechamento).slice(0, 7) === mes);
  const vis = (store.visitas || []).filter((v) => ex(v) && v.status === 'Agendada' && str(v.data) >= h && str(v.data) <= fim);
  const tar = [...(store.delegacoes || []).filter(ex), ...extras].filter((t) => t.status === 'aberta');   // extras: tarefas administrativas do gestor
  const p = P || painelHoje(store, h, { executivo });
  return { negociacao: abertas.length, negociacaoValor: soma(abertas, 'honorarioEstimado'), fechados: fechados.length, fechadosValor: soma(fechados, 'honorarioEstimado'), fechadosMensal: soma(fechados, 'valorMensal'),
    visitas: vis.length, visitasHoje: vis.filter((v) => v.data === h).length, visitasAte: fim,
    tarefas: tar.length, tarefasVencidas: tar.filter((t) => t.prazo && str(t.prazo) < h).length, parados: p.parados.length };
}
export function painelHoje(store, hoje, { executivo = null } = {}) {
  const h = hoje && RE_DIA.test(hoje) ? hoje : hojeLocal();
  const amanha = somarDias(h, 1);
  const ix = indices(store);
  const ex = (x) => !executivo || x._carteira === executivo;
  const vis = ix.visitas.filter(ex);
  const ops = ix.oportunidades.filter(ex);
  const abertas = ops.filter(aberta);
  const agendadas = vis.filter((v) => v.status === 'Agendada' && RE_DIA.test(str(v.data)));

  const visitasHoje = ordenarVisitas(agendadas.filter((v) => v.data === h).map((v) => linhaVisita(ix, v)), true);
  const visitasAmanha = ordenarVisitas(agendadas.filter((v) => v.data === amanha).map((v) => linhaVisita(ix, v)), true);
  const visitasAtrasadas = ordenarVisitas(agendadas.filter((v) => v.data < h).map((v) => linhaVisita(ix, v)));

  const baseOp = new Map(); // campos fixos por oportunidade, calculados 1 vez por chamada
  const itemOp = (op, data, dias, texto) => {
    let b = baseOp.get(op);
    if (!b) {
      const e = ix.empresa(op._carteira, op.empresaId);
      const et = etapaDe(op);
      b = { id: str(op._id), carteira: str(op._carteira), executivo: ix.nomeExec(op._carteira),
        executivoEmail: ix.emailExec(op._carteira), empresaId: str(op.empresaId), empresa: nomeEmp(e),
        titulo: tituloOp(op, e), etapaNome: et ? et.nome : '', primeiro: ac.primeiroContato(op) };
      baseOp.set(op, b);
    }
    return { tipo: 'oportunidade', id: b.id, carteira: b.carteira, executivo: b.executivo, executivoEmail: b.executivoEmail,
      empresaId: b.empresaId, empresa: b.empresa, titulo: b.titulo, etapaNome: b.etapaNome, primeiro: b.primeiro,
      data: str(data), dias: num(dias), texto: str(texto) };
  };
  const ac = acompanhamento(store, h);
  const ordAlerta = ordenadorAlertas;

  // Follow-ups vencidos
  const followupsVencidos = [];
  for (const op of abertas) {
    const d = str(op.proximaAcaoData);
    if (RE_DIA.test(d) && d < h) followupsVencidos.push(itemOp(op, d, diasEntre(d, h), op.proximaAcao));
  }
  const ultimaVisita = ultimasVisitas(ix.visitas);
  for (const v of vis) {
    const d = str(v.proximoPassoData);
    if (d >= h || !passoSolto(ix, ultimaVisita, v)) continue;
    const e = ix.empresa(v._carteira, v.empresaId);
    followupsVencidos.push({
      tipo: 'visita', id: str(v._id), carteira: str(v._carteira), executivo: ix.nomeExec(v._carteira), executivoEmail: ix.emailExec(v._carteira),
      empresaId: str(v.empresaId), empresa: nomeEmp(e),
      titulo: str(v.objetivo) || ('Visita de ' + (fmtData(str(v.data)) || str(v.data))), etapaNome: '',
      data: d, dias: num(diasEntre(d, h)), texto: str(v.proximoPasso),
    });
  }
  ordAlerta(followupsVencidos);

  const parados = [];
  const semProximaAcao = [];
  const previsaoVencida = [];
  for (const op of abertas) {
    const desde = ac.diasSemContato(op);
    if (ac.parado(op)) parados.push(itemOp(op, ac.desde(op), desde, `Sem contato há ${desde} dias em "${etapaDe(op).nome}"`));
    const pf = str(op.previsaoFechamento);
    if (RE_DIA.test(pf) && pf < h) {
      previsaoVencida.push(itemOp(op, pf, diasEntre(pf, h), 'Previsão de fechamento vencida'));
    }
    if (ac.semProximaAcao(op)) {
      semProximaAcao.push(itemOp(op, '', desde || 0, 'Sem próxima ação definida'));
    }
  }
  ordAlerta(parados); ordAlerta(previsaoVencida); ordAlerta(semProximaAcao);

  // Conflitos de CNPJ (calculados sobre o store inteiro; com filtro, só grupos que envolvem a carteira)
  const grupos = new Map();
  for (const e of ix.empresas) {
    const c = str(e.cnpj).replace(/\D/g, '');
    if (!c) continue;
    if (!grupos.has(c)) grupos.set(c, []);
    grupos.get(c).push(e);
  }
  const conflitosCnpj = [];
  const itemEmp = (e) => ({ id: str(e._id), carteira: str(e._carteira), executivo: ix.nomeExec(e._carteira), executivoEmail: ix.emailExec(e._carteira), nome: nomeEmp(e) });
  for (const [cnpj, lista] of grupos) {
    const nCart = new Set(lista.map((e) => e._carteira)).size;
    let membros = null;
    if (nCart > 1) membros = lista;
    else { const marcadas = lista.filter((e) => e.conflitoCnpj === true); if (marcadas.length) membros = marcadas; }
    if (!membros) continue;
    if (executivo && !membros.some((e) => e._carteira === executivo)) continue;
    conflitosCnpj.push({ cnpj, empresas: membros.map(itemEmp).sort((a, b) => cmpTxt(a.executivo, b.executivo)) });
  }
  conflitosCnpj.sort((a, b) => cmpRaw(a.cnpj, b.cnpj));

  const cnpjPendentes = ix.empresas.filter((e) => ex(e) && e.cnpj && e.cnpjStatus === 'pendente').length;
  const total = visitasHoje.length + visitasAmanha.length + visitasAtrasadas.length + followupsVencidos.length
    + parados.length + previsaoVencida.length + semProximaAcao.length + conflitosCnpj.length;

  return {
    visitasHoje, visitasAmanha, visitasAtrasadas, followupsVencidos, parados, previsaoVencida, semProximaAcao,
    conflitosCnpj, cnpjPendentes, faltaCnpj: ix.empresas.filter((e) => ex(e) && !e.cnpj).length,
    primeiroContato: abertas.filter((o) => ac.primeiroContato(o)).map((o) => itemOp(o, str(o.proximaAcaoData), 0, o.proximaAcao)),
    acoesHoje: acoesComData(store, { executivo, de: h, ate: h }), contagem: { total },
  };
}

// ---------------------------------------------------------------- CSV
function numeroCSV(v) {
  if (v === null || v === undefined || v === '') return '';
  const n = Number(v);
  if (!Number.isFinite(n)) return '';
  const r = round2(n);
  return String(Object.is(r, -0) ? 0 : r).replace('.', ',');
}
function dataCSV(v) {
  const s = str(v);
  if (!s) return '';
  const d = RE_DIA.test(s) ? s : dia(s);
  if (!d) return s;
  try { return fmtData(d) || d; } catch { return d; }
}
function celula(v, tipo) {
  let s;
  switch (tipo) {
    case 'numero': case 'moeda': case 'pct': s = numeroCSV(v); break;
    case 'data': s = dataCSV(v); break;
    default:
      if (v === null || v === undefined) s = '';
      else if (Array.isArray(v)) s = v.map(str).join(', ');
      else if (typeof v === 'boolean') s = v ? 'Sim' : 'Não';
      else s = String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // anti-injeção de fórmula
  }
  if (/[;"\n\r]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
  return s;
}

export function gerarCSV(linhas, colunas) {
  const cols = Array.isArray(colunas) ? colunas : [];
  const rows = Array.isArray(linhas) ? linhas : [];
  const out = [cols.map((c) => celula(c.titulo, 'texto')).join(';')];
  for (const l of rows) out.push(cols.map((c) => celula(l == null ? undefined : l[c.chave], c.tipo || 'texto')).join(';'));
  return '\uFEFF' + out.join('\r\n') + '\r\n';
}

const T = (chave, titulo, tipo = 'texto') => ({ chave, titulo, tipo });

export const COLUNAS = Object.freeze({
  visitas: [
    T('data', 'Data', 'data'), T('hora', 'Hora'), T('executivo', 'Executivo'), T('executivoEmail', 'E-mail do executivo'),
    T('empresa', 'Empresa'),
    T('cnpj', 'CNPJ'), T('municipio', 'Município'), T('uf', 'UF'), T('tipo', 'Tipo'), T('status', 'Status'),
    T('objetivo', 'Objetivo'), T('resultado', 'Resultado'), T('proximoPasso', 'Próximo passo'),
    T('proximoPassoData', 'Data do próximo passo', 'data'), T('oportunidade', 'Oportunidade'), T('parceiro', 'Parceiro'),
  ],
  oportunidades: [
    T('executivo', 'Executivo'), T('executivoEmail', 'E-mail do executivo'), T('empresa', 'Empresa'), T('cnpj', 'CNPJ'),
    T('municipio', 'Município'), T('uf', 'UF'),
    T('segmento', 'Segmento'), T('regimeTributario', 'Regime tributário'), T('titulo', 'Título'), T('tese', 'Produtos'),
    T('participantesTexto', 'Participantes'),
    T('etapaNome', 'Etapa'), T('parceiro', 'Parceiro'), T('creditoEstimado', 'Crédito estimado (R$)', 'moeda'),
    T('honorarioPct', 'Honorário (%)', 'pct'), T('honorarioEstimado', 'Honorário estimado (R$)', 'moeda'),
    T('valorMensal', 'Valor mensal (R$)', 'moeda'), T('comissaoParceiroPct', 'Comissão parceiro (%)', 'pct'),
    T('comissaoParceiroEstimada', 'Comissão parceiro estimada (R$)', 'moeda'),
    T('comissaoParceiroMensal', 'Comissão parceiro mensal (R$)', 'moeda'),
    T('subparceiro', 'Subparceiro'), T('comissaoSubparceiroPct', '% sub', 'pct'),
    T('comissaoSubparceiroEstimada', 'Comissão sub (R$)', 'moeda'),
    T('indicador', 'Indicador'), T('comissaoIndicadorPct', '% ind', 'pct'),
    T('comissaoIndicadorEstimada', 'Comissão ind (R$)', 'moeda'),
    T('comissaoTotalEstimada', 'Comissão total (R$)', 'moeda'), T('comissaoTotalMensal', 'Comissão total mensal (R$)', 'moeda'),
    T('comissaoDetalhe', 'Comissão por papel'), T('qtdParticipantes', 'Nº de participantes', 'numero'),
    T('probabilidade', 'Probabilidade (%)', 'pct'),
    T('valorPonderado', 'Valor ponderado (R$)', 'moeda'), T('valorMensalPonderado', 'Mensal ponderado (R$)', 'moeda'),
    T('previsaoFechamento', 'Previsão de fechamento', 'data'), T('dataFechamento', 'Data de fechamento', 'data'),
    T('dataPerda', 'Data da perda', 'data'), T('motivoPerda', 'Motivo da perda'),
    T('motivoPerdaTexto', 'Detalhe do motivo'), T('propostaLink', 'Link da proposta'),
    T('proximaAcao', 'Próxima ação'), T('proximaAcaoData', 'Data da próxima ação', 'data'),
    T('criadoEm', 'Criada em', 'data'), T('etapaEm', 'Na etapa desde', 'data'), T('diasNaEtapa', 'Dias na etapa', 'numero'),
  ],
  porExecutivo: [
    T('nome', 'Executivo'), T('email', 'E-mail'), T('visitas', 'Visitas', 'numero'), T('visitasRealizadas', 'Visitas realizadas', 'numero'),
    T('fechados', 'Contratos fechados', 'numero'), T('honorarioFechado', 'Honorário fechado (R$)', 'moeda'),
    T('mensalFechado', 'Mensal fechado (R$)', 'moeda'), T('perdidos', 'Perdidos', 'numero'),
    T('winRate', 'Conversão: ganhos ÷ decididos (%)', 'pct'), T('pipelineAbertas', 'Oportunidades abertas', 'numero'),
    T('pipelinePonderado', 'Pipeline ponderado (R$)', 'moeda'),
    T('pipelineMensalPonderado', 'Mensal ponderado (R$)', 'moeda'),
  ],
  porParceiro: [
    T('nome', 'Parceiro'), T('categoriaNome', 'Categoria'), T('indicacoes', 'Indicações no período', 'numero'),
    T('contasComoParceiro', 'Contas como parceiro', 'numero'), T('contasComoSubparceiro', 'Contas como subparceiro', 'numero'),
    T('contasComoIndicador', 'Contas como indicador', 'numero'), T('fechados', 'Contratos fechados', 'numero'),
    T('honorarioFechado', 'Honorário das contas em que participa (R$)', 'moeda'), T('mensalFechado', 'Mensal fechado (R$)', 'moeda'),
    T('comissaoPrevista', 'Comissão estimada total (R$)', 'moeda'),
    T('comissaoMensalPrevista', 'Comissão mensal prevista (R$)', 'moeda'),
    T('pipelineAbertas', 'Oportunidades abertas', 'numero'), T('pipelinePonderado', 'Pipeline ponderado (R$)', 'moeda'),
  ],
  porProduto: [
    T('nome', 'Produto'), T('fechados', 'Contratos fechados', 'numero'), T('creditoFechado', 'Crédito fechado (R$)', 'moeda'),
    T('honorarioFechado', 'Honorário fechado (R$)', 'moeda'), T('mensalFechado', 'Mensal fechado (R$)', 'moeda'),
    T('pipelineAbertas', 'Em aberto', 'numero'), T('pipelineHonorario', 'Honorário em aberto (R$)', 'moeda'), T('perdidos', 'Perdidos', 'numero'),
  ],
  porEtapa: [
    T('nome', 'Etapa'), T('quantidade', 'Quantidade', 'numero'), T('credito', 'Crédito estimado (R$)', 'moeda'),
    T('honorario', 'Honorário estimado (R$)', 'moeda'), T('ponderado', 'Valor ponderado (R$)', 'moeda'),
    T('mensal', 'Valor mensal (R$)', 'moeda'),
  ],
  motivosPerda: [T('motivo', 'Motivo da perda'), T('quantidade', 'Quantidade', 'numero'), T('pct', 'Percentual (%)', 'pct')],
});

// CSV "Por parceiro" com a linha do total certo: o mesmo contrato aparece em cada participante, então as linhas não somam.
export function csvPorParceiro(r) {
  const t = r.totais, ls = (r.porParceiro || []).map((l) => ({ ...l, parceiroId: undefined }));
  ls.push({ nome: 'TOTAL DO MÊS (cada contrato contado 1 vez, não some as linhas acima)', fechados: t.fechados, honorarioFechado: t.honorarioFechado, mensalFechado: t.mensalFechado,
    comissaoPrevista: t.comissaoTotalFechada, comissaoMensalPrevista: t.comissaoTotalMensalFechada, pipelineAbertas: t.pipelineAbertas, pipelinePonderado: t.pipelinePonderado, indicacoes: t.novasOportunidades });
  return gerarCSV(ls, COLUNAS.porParceiro);
}

// Totais do relatório como linhas {indicador, valor} (para exibir/exportar o bloco de cards). Usa fmtBRL só p/ exibição.
export const ROTULOS_TOTAIS = Object.freeze({
  visitas: 'Visitas no período', visitasRealizadas: 'Visitas realizadas', visitasCanceladas: 'Visitas canceladas',
  visitasAgendadas: 'Agendadas (pendentes)', visitasReagendadas: 'Visitas reagendadas',
  visitasBaseTaxa: 'Visitas já vencidas (base da taxa)', taxaRealizacao: 'Taxa de realização (%)',
  empresasVisitadas: 'Empresas visitadas', propostasEnviadas: 'Propostas enviadas',
  empresasVisitadasComProposta: 'Visitadas que receberam proposta',
  conversaoVisitaProposta: 'Visitadas que receberam proposta (%)', novasEmpresas: 'Novas empresas',
  novasOportunidades: 'Novas oportunidades', fechados: 'Contratos fechados', honorarioFechado: 'Honorário fechado (R$)',
  mensalFechado: 'Valor mensal fechado (R$)', arrFechado: 'Mensal fechado × 12 (R$)', creditoFechado: 'Crédito fechado (R$)',
  comissaoParceiroFechada: 'Comissões totais – 3 papéis (R$)', comissaoParceiroMensalFechada: 'Comissões mensais totais (R$)',
  comissaoTotalFechada: 'Comissão total (R$)', comissaoTotalMensalFechada: 'Comissão total mensal (R$)',
  comissaoPapelParceiro: 'Comissão – parceiros (R$)', comissaoPapelSubparceiro: 'Comissão – subparceiros (R$)',
  comissaoPapelIndicador: 'Comissão – indicadores (R$)',
  ticketMedio: 'Ticket médio (R$)', cicloMedioDias: 'Ciclo médio (dias)', perdidos: 'Perdidos', decididos: 'Decididos no período (ganhos + perdidos)',
  fechadosComParceiro: 'Contratos fechados com parceiro (cada um contado 1 vez)', honorarioComParceiro: 'Honorário gerado com parceiros (R$)',
  mensalComParceiro: 'Mensal fechado com parceiros (R$)', fechadosSemParceiro: 'Contratos fechados sem parceiro', abertasComParceiro: 'Oportunidades abertas com parceiro',
  winRate: 'Conversão do período: ganhos ÷ (ganhos + perdidos) (%)', pipelineAbertas: 'Oportunidades abertas', pipelineCredito: 'Pipeline – crédito (R$)',
  pipelineHonorario: 'Pipeline – honorário (R$)', pipelinePonderado: 'Pipeline ponderado (R$)',
  pipelineMensal: 'Pipeline – mensal (R$)', pipelineMensalPonderado: 'Pipeline mensal ponderado (R$)',
  previstosNoMes: 'Previstos para o mês', previstosNoMesPonderado: 'Previstos no período – ponderado (R$)',
});
const TIPO_TOTAL = (k) => (/\(R\$\)/.test(ROTULOS_TOTAIS[k]) ? 'moeda' : /\(%\)/.test(ROTULOS_TOTAIS[k]) ? 'pct' : 'numero');

export function linhasTotais(totais) {
  const t = totais || {};
  return Object.keys(ROTULOS_TOTAIS).map((k) => {
    const v = t[k];
    const tipo = TIPO_TOTAL(k);
    let exibicao = '—';
    if (v != null && Number.isFinite(Number(v))) {
      exibicao = tipo === 'moeda' ? fmtBRL(v) : String(v).replace('.', ',') + (tipo === 'pct' ? '%' : '');
    }
    return { chave: k, indicador: ROTULOS_TOTAIS[k], valor: v == null ? null : v, tipo, exibicao };
  });
}
export const COLUNAS_TOTAIS = Object.freeze([T('indicador', 'Indicador'), T('valor', 'Valor', 'numero')]);
