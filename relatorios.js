// relatorios.js – CRM AVM (Fase 1) – DESENVOLVEDOR
// Funções PURAS: relatório mensal, KPIs, painel Hoje, CSV, colunas de exportação.
// Não acessa banco, não acessa DOM, não chama init. Recebe o STORE por parâmetro.
//
// DECISÃO: diasEntre/somarDias/hoje não estão na lista de imports permitidos (SPEC §0) -> implementados localmente
//          (mesma semântica do §4.8: datas "AAAA-MM-DD", cálculo em UTC para não sofrer horário de verão).
// DECISÃO: lista `visitas` do relatório exclui status "Reagendada" (igual a totais.visitas; a visita nova é que conta).
// DECISÃO: follow-up de visita Realizada só entra se a visita NÃO tem oportunidade vinculada existente no store
//          (concluirVisita já copia o próximo passo para a oportunidade -> evitaria alerta duplicado).
//          "Visita posterior" = mesma carteira+empresa, data/hora posterior, status Agendada ou Realizada.
// DECISÃO: "parado" usa dia(atualizadoEm); se ausente, dia(etapaEm); se ausente, dia(criadoEm).
// DECISÃO: semProximaAcao.dias = dias desde a última atualização; data = "".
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

function linhaOportunidade(ix, op, hoje) {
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
    .map((o) => linhaOportunidade(ix, o, h));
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
  const periodo = periodoDe(f.ano, f.mes);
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
    // SPEC v3 §C: comissaoParceiroFechada = TOTAL dos 3 papéis (igual ao antigo quando não há sub/indicador).
    comissaoParceiroFechada: somar(fechados, comissaoTotal),
    comissaoParceiroMensalFechada: somar(fechados, comissaoTotalMensal),
    comissaoTotalFechada: somar(fechados, comissaoTotal),
    comissaoTotalMensalFechada: somar(fechados, comissaoTotalMensal),
    comissaoPapelParceiro: somar(fechados, comissao),
    comissaoPapelSubparceiro: somar(fechados, comissaoSub),
    comissaoPapelIndicador: somar(fechados, comissaoInd),
    comissaoPorPapel: { parceiro: somar(fechados, comissao), subparceiro: somar(fechados, comissaoSub),
      indicador: somar(fechados, comissaoInd) },
    comissaoMensalPorPapel: { parceiro: somar(fechados, comissaoMensal), subparceiro: somar(fechados, comissaoSubMensal),
      indicador: somar(fechados, comissaoIndMensal) },
    ticketMedio: div2(honorarioFechado, fechados.length),
    cicloMedioDias: ciclos.length ? Math.round((ciclos.reduce((a, b) => a + b, 0) / ciclos.length) * 10) / 10 : null,
    perdidos: perdidos.length,
    winRate: pct1(fechados.length, fechados.length + perdidos.length),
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
    fechados: fechados.map((o) => linhaOportunidade(ix, o, hoje))
      .sort((a, b) => cmpRaw(a.dataFechamento, b.dataFechamento) || cmpTxt(a.empresa, b.empresa)),
    perdidos: perdidos.map((o) => linhaOportunidade(ix, o, hoje))
      .sort((a, b) => cmpRaw(a.dataPerda, b.dataPerda) || cmpTxt(a.empresa, b.empresa)),
    motivosPerda,
  };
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
// Os 5 números do Início (mesmas regras do painelHoje; P pode vir pronto). "Em negociação" = todas as oportunidades abertas do funil.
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
        titulo: tituloOp(op, e), etapaNome: et ? et.nome : '' };
      baseOp.set(op, b);
    }
    return { tipo: 'oportunidade', id: b.id, carteira: b.carteira, executivo: b.executivo, executivoEmail: b.executivoEmail,
      empresaId: b.empresaId, empresa: b.empresa, titulo: b.titulo, etapaNome: b.etapaNome,
      data: str(data), dias: num(dias), texto: str(texto) };
  };
  const refAtualizacao = (op) => dia(op.atualizadoEm) || dia(op.etapaEm) || dia(op.criadoEm);
  const ordAlerta = ordenadorAlertas;

  // Follow-ups vencidos
  const followupsVencidos = [];
  for (const op of abertas) {
    const d = str(op.proximaAcaoData);
    if (RE_DIA.test(d) && d < h) followupsVencidos.push(itemOp(op, d, diasEntre(d, h), op.proximaAcao));
  }
  const chaveVis = (v) => `${str(v.data)} ${str(v.hora)}`;
  // I-7: O(V) – maior "data hora" de visita Agendada/Realizada por carteira|empresa (mapa, sem laço aninhado).
  const ultimaVisita = new Map();
  for (const w of ix.visitas) {
    if (w.status !== 'Agendada' && w.status !== 'Realizada') continue;
    const k = `${w._carteira}|${w.empresaId}`, c = chaveVis(w), atual = ultimaVisita.get(k);
    if (atual === undefined || c > atual) ultimaVisita.set(k, c);
  }
  for (const v of vis) {
    const d = str(v.proximoPassoData);
    if (v.status !== 'Realizada' || !RE_DIA.test(d) || d >= h) continue;
    if (v.oportunidadeId && ix.oportunidade(v._carteira, v.oportunidadeId)) continue; // coberto pela oportunidade
    if (ultimaVisita.get(`${v._carteira}|${v.empresaId}`) > chaveVis(v)) continue; // há visita posterior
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
    const et = etapaDe(op);
    const ref = refAtualizacao(op);
    const desde = ref ? diasEntre(ref, h) : null;
    if (et && et.diasParado != null && desde != null && desde > et.diasParado) {
      parados.push(itemOp(op, ref, desde, `Sem atualização há ${desde} dias em "${et.nome}"`));
    }
    const pf = str(op.previsaoFechamento);
    if (RE_DIA.test(pf) && pf < h) {
      previsaoVencida.push(itemOp(op, pf, diasEntre(pf, h), 'Previsão de fechamento vencida'));
    }
    if (!str(op.proximaAcaoData)) {
      semProximaAcao.push(itemOp(op, '', desde == null ? 0 : Math.max(0, desde), 'Sem próxima ação definida'));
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

  const cnpjPendentes = ix.empresas.filter((e) => ex(e) && e.cnpjStatus === 'pendente').length;
  const total = visitasHoje.length + visitasAmanha.length + visitasAtrasadas.length + followupsVencidos.length
    + parados.length + previsaoVencida.length + semProximaAcao.length + conflitosCnpj.length;

  return {
    visitasHoje, visitasAmanha, visitasAtrasadas, followupsVencidos, parados, previsaoVencida, semProximaAcao,
    conflitosCnpj, cnpjPendentes, contagem: { total },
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
    T('winRate', 'Taxa de ganho (%)', 'pct'), T('pipelineAbertas', 'Oportunidades abertas', 'numero'),
    T('pipelinePonderado', 'Pipeline ponderado (R$)', 'moeda'),
    T('pipelineMensalPonderado', 'Mensal ponderado (R$)', 'moeda'),
  ],
  porParceiro: [
    T('nome', 'Parceiro'), T('categoriaNome', 'Categoria'), T('indicacoes', 'Indicações no mês', 'numero'),
    T('contasComoParceiro', 'Contas como parceiro', 'numero'), T('contasComoSubparceiro', 'Contas como subparceiro', 'numero'),
    T('contasComoIndicador', 'Contas como indicador', 'numero'), T('fechados', 'Contratos fechados', 'numero'),
    T('honorarioFechado', 'Honorário das contas (R$)', 'moeda'), T('mensalFechado', 'Mensal fechado (R$)', 'moeda'),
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

// Totais do relatório como linhas {indicador, valor} (para exibir/exportar o bloco de cards). Usa fmtBRL só p/ exibição.
export const ROTULOS_TOTAIS = Object.freeze({
  visitas: 'Visitas no mês', visitasRealizadas: 'Visitas realizadas', visitasCanceladas: 'Visitas canceladas',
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
  ticketMedio: 'Ticket médio (R$)', cicloMedioDias: 'Ciclo médio (dias)', perdidos: 'Perdidos',
  winRate: 'Taxa de ganho (%)', pipelineAbertas: 'Oportunidades abertas', pipelineCredito: 'Pipeline – crédito (R$)',
  pipelineHonorario: 'Pipeline – honorário (R$)', pipelinePonderado: 'Pipeline ponderado (R$)',
  pipelineMensal: 'Pipeline – mensal (R$)', pipelineMensalPonderado: 'Pipeline mensal ponderado (R$)',
  previstosNoMes: 'Previstos para o mês', previstosNoMesPonderado: 'Previstos no mês – ponderado (R$)',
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
