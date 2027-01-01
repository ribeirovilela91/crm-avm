// data.js — CKS⁴ CRM (Fase 2: Supabase) — camada de dados (BACK-END)
// ES module, JS puro, sem DOM. Mesma API pública da Fase 1 (mesmos nomes, formatos do STORE e codes de ErroCRM),
// agora sobre Supabase (Postgres + Auth e-mail/senha + RLS + Realtime). A tela (ui.js, ui-kit.js, relatorios.js)
// continua lendo STORE e chamando as mesmas funções.
//
// Carregamento: supabase-js 2.121.0 vem do próprio site (vendor/supabase-js-2.121.0.umd.js, <script> no index.html), sem CDN.
// config.js (mesma pasta) exporta SUPABASE_URL e SUPABASE_ANON_KEY (chave pública "anon"/"publishable").
// NUNCA colocar a chave service_role no front.
//
// ------------------------------------------------------------------ CONTRATO NOVO PARA A TELA (Fase 2)
// estado().estado ganha:  "sem_login"       -> mostrar tela de login/cadastro/esqueci a senha
//                         "redefinir_senha" -> usuário veio do link do e-mail: mostrar "Nova senha" e chamar redefinirSenha()
//                         "sem_acesso"      -> com estado().motivo = "aguardando_aprovacao" | "inativo" | "config_ausente" |
//                                              "sem_perfil"; mostrar estado().mensagem (texto pronto em pt-BR)
// estado().motivo (string) e estado().sessao (= sessao()) são novos.
// Fluxo de e-mail: PKCE (?code=) — o link de nova senha precisa ser aberto no mesmo navegador em que foi pedido.
// Autenticação:  entrar(email, senha) · sair() · cadastrar(email, senha, nome) (ou cadastrar({email, senha, nome}))
//                recuperarSenha(email) · redefinirSenha(novaSenha) · sessao() · alterarMeuNome(nome)
// Usuários (gestor): listarUsuarios() · aprovarUsuario(id, papel) · definirPapel(id, papel) · desativarUsuario(id, ativo=false)
//                    STORE.usuarios (gestor/assistente; ao vivo)
// CNPJ:          consultarCnpj(cnpj, { empresaId }) — BrasilAPI -> Minha Receita; com empresaId grava na empresa.
//                Empresa nova é consultada sozinha logo após salvar (config CONSULTAR_CNPJ_AO_SALVAR, padrão true).
//                consultarPendentes({ limite }) preenche em sequência as empresas com cnpjStatus "pendente".
// Listas:        municipiosDaLista(listaId) · buscarNaLista(listaId, filtros, {pagina, porPagina}) ·
//                indicadoresListaServidor(listaId) · reativarDaLista(listaId, cnpjs). carregarMunicipio continua igual.
//                buscarProspect(termo) · obterProspect(cnpj, listaId): busca do cadastro, para todos os papéis (máx. 20).
//                lerCsvLista(texto) · metaDaLista(csv, {dataBase}) · importarLista(meta, linhas, {...}): importação pelo gestor.
// Outros:        ressincronizar() relê tudo do servidor (também automático a cada 5 min, ao voltar a conexão e
//                quando a aba volta a ficar visível).
// Simplest UI: após entrar() / sair() / redefinirSenha() pode-se só chamar location.reload(); data.js também
// recarrega sozinho e avisa por onStatus/onChange.
//
// DECISÕES (Fase 2):
// - Caminhos "virtuais" da Fase 1 continuam em item._path (ex.: carteiras/{uid}/empresas/{id}) e são traduzidos para
//   tabela + id + carteira_id. carteiras.id = id do usuário (auth.uid) para carteiras com login; gerenciadas = uuid.
// - O índice cnpjs/ deixou de existir: o banco tem UNIQUE (carteira_id, cnpj) e um "dono oficial" por CNPJ
//   (UNIQUE cnpj WHERE NOT conflito_cnpj). checarConflitoCnpj usa a RPC checar_conflito_cnpj.
// - Carimbos (criado*/atualizado*) e o histórico de etapa são garantidos por gatilhos no banco; o front ainda os
//   calcula para a prévia local, mas eles não são enviados (exceto historico/etapaEm da oportunidade).
// - Erro de RLS (42501) vira ErroCRM('sem_permissao', ..., {motivo}) e NÃO muda o estado para somente_leitura.
// - Transferir, distribuir/descartar da lista e aprovar usuário são RPC transacionais no banco.
// - Realtime: eventos INSERT/UPDATE/DELETE de cada tabela (a RLS filtra). Um registro que deixa de ser visível
//   (ex.: transferido para outra carteira) só some na próxima ressincronização (automática, ver acima).

// ============================================================ constantes
export const ETAPAS = [
  { id: 'prospeccao', nome: 'Prospecção', ordem: 1, prob: 5, diasParado: 15, aberta: true },
  { id: 'primeiro_contato', nome: 'Primeiro contato / 1ª visita', ordem: 2, prob: 10, diasParado: 7, aberta: true },
  { id: 'aguardando_material', nome: 'Aguardando material', ordem: 3, prob: 20, diasParado: 10, aberta: true },
  { id: 'aguardando_calculo', nome: 'Material enviado / Aguardando cálculo', ordem: 4, prob: 30, diasParado: 15, aberta: true },
  { id: 'calculo_pronto', nome: 'Cálculo pronto', ordem: 5, prob: 40, diasParado: 7, aberta: true },
  { id: 'apresentacao', nome: 'Apresentação da solução', ordem: 6, prob: 55, diasParado: 10, aberta: true },
  { id: 'negociacao', nome: 'Negociação', ordem: 7, prob: 75, diasParado: 10, aberta: true },
  { id: 'ganho', nome: 'Fechamento – ganho', ordem: 8, prob: 100, diasParado: null, aberta: false },
  { id: 'perdido', nome: 'Perdido', ordem: 9, prob: 0, diasParado: null, aberta: false },
];
export const ETAPA_POR_ID = Object.fromEntries(ETAPAS.map((e) => [e.id, e]));
// TESES = nomes da semente (demonstração/compatibilidade). Os PRODUTOS de verdade vêm da tabela teses (STORE.teses).
export const TESES = ['PIS/COFINS', 'INSS/Previdenciário', 'IRPJ/CSLL', 'ICMS', 'ICMS-ST', 'Revisão geral', 'Planejamento', 'Outro'];
export const AMBITOS = ['Federal', 'Estadual', 'Municipal'];
// regimes que um produto pode atender ("Imune/Isenta" da Receita aparece como "Sem fins lucrativos"); MEI fica fora
export const REGIMES_PRODUTO = ['Lucro Real', 'Lucro Presumido', 'Lucro Arbitrado', 'Simples Nacional', 'Imune/Isenta'];
export const rotuloRegime = (r) => (r === 'Imune/Isenta' ? 'Sem fins lucrativos' : String(r || ''));
// Espelho da semente da tabela teses (schema.sql) — usado só no modo demonstração. A fonte de verdade é o banco.
const _RLPA = ['Lucro Real', 'Lucro Presumido', 'Lucro Arbitrado'];
export const SEMENTE_PRODUTOS = Object.freeze([
  { _id: 'pis-cofins', nome: 'PIS/COFINS', ambito: 'Federal', regimes: ['Lucro Real'], ordem: 10 },
  { _id: 'inss', nome: 'INSS/Previdenciário', ambito: 'Federal', regimes: _RLPA, ordem: 20 },
  { _id: 'irpj-csll', nome: 'IRPJ/CSLL', ambito: 'Federal', regimes: _RLPA, ordem: 30 },
  { _id: 'icms', nome: 'ICMS', ambito: 'Estadual', regimes: [..._RLPA, 'Simples Nacional'], ordem: 40 },
  { _id: 'icms-st', nome: 'ICMS-ST', ambito: 'Estadual', regimes: [..._RLPA, 'Simples Nacional'], ordem: 50 },
  { _id: 'revisao-geral', nome: 'Revisão geral', ambito: 'Federal', regimes: [..._RLPA, 'Simples Nacional'], ordem: 60 },
  { _id: 'planejamento', nome: 'Planejamento', ambito: 'Federal', regimes: [..._RLPA, 'Simples Nacional'], ordem: 70 },
  { _id: 'outro', nome: 'Outro', ambito: 'Federal', regimes: [..._RLPA, 'Simples Nacional'], ordem: 80 },
].map((t) => Object.freeze({ ...t, ativo: true, descricao: '' })));
// mensagem quando nenhum produto vale para o regime da empresa
export function msgSemProduto(emp) {
  const r = String(emp?.regimeTributario || '');
  if (r === 'MEI') return 'MEI não é atendido: não há produtos para este regime.';
  if (r && r !== 'Desconhecido') return `Nenhum produto ativo vale para o regime ${rotuloRegime(r)}. O gestor pode marcar o regime na tela Produtos.`;
  return 'Nenhum produto ativo cadastrado. O gestor cadastra na tela Produtos.';
}
export const MOTIVOS_PERDA = ['Sem crédito relevante', 'Simples/MEI ou regime inadequado', 'Já atendido por concorrente',
  'Preço/honorário', 'Contador do cliente barrou', 'Receio de fiscalização/risco', 'Sem retorno', 'Sem decisor/timing',
  'Documentos não enviados', 'Outro'];
export const TIPOS_VISITA = ['Presencial', 'Online', 'Telefone'];
export const STATUS_VISITA = ['Agendada', 'Realizada', 'Cancelada', 'Reagendada'];
export const TIPOS_PARCEIRO = ['Contador', 'Escritório contábil', 'Representante', 'Advogado', 'Indicador', 'Outro'];
export const SEGMENTOS = ['Agronegócio', 'Posto de combustível', 'Supermercado', 'Indústria', 'Comércio', 'Serviços',
  'Transporte', 'Saúde', 'Órgão público', 'Outro'];
export const REGIMES = ['Lucro Real', 'Lucro Presumido', 'Lucro Arbitrado', 'Imune/Isenta', 'Simples Nacional', 'MEI', 'Desconhecido'];
export const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
export const CATEGORIAS_PARCEIRO = [
  { id: 'parceiro', nome: 'Parceiro' },
  { id: 'subparceiro', nome: 'Subparceiro' },
  { id: 'indicador', nome: 'Indicador de negócio' },
];
export const CATEGORIA_PARCEIRO_POR_ID = Object.fromEntries(CATEGORIAS_PARCEIRO.map((c) => [c.id, c]));
// papel na oportunidade: campo do id, campo da %, categoria esperada
export const PAPEIS_OPORTUNIDADE = [
  { papel: 'parceiro', campoId: 'parceiroId', campoPct: 'comissaoParceiroPct', categoria: 'parceiro', nome: 'Parceiro' },
  { papel: 'subparceiro', campoId: 'subparceiroId', campoPct: 'comissaoSubparceiroPct', categoria: 'subparceiro', nome: 'Subparceiro' },
  { papel: 'indicador', campoId: 'indicadorId', campoPct: 'comissaoIndicadorPct', categoria: 'indicador', nome: 'Indicador de negócio' },
];
export const TIPOS_CARTEIRA_GERENCIADA = [
  { id: 'executivo', nome: 'Executivo' },
  { id: 'parceiro-executivo', nome: 'Parceiro-executivo' },
];
export const PAPEIS_USUARIO = ['gestor', 'assistente', 'executivo'];
export const HONORARIO_PCT_PADRAO = 30;
export const COMISSAO_PCT_PADRAO = 10;
export const MAX_CONTATOS = 5, MAX_HISTORICO = 50;

const CNPJ_STATUS = ['pendente', 'consultado', 'erro', 'invalido', 'nao_encontrado'];

// ============================================================ erros
export class ErroCRM extends Error {
  constructor(code, mensagem, extra = {}) {
    super(mensagem || code);
    this.name = 'ErroCRM';
    this.code = code;
    this.extra = extra || {};
  }
}

// ============================================================ utilitários puros
export function round2(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Math.round(x * 100) / 100;
}
const pad2 = (n) => String(n).padStart(2, '0');
export function hojeISO(d = new Date()) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
const RE_DIA = /^\d{4}-\d{2}-\d{2}$/;
const RE_HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
function diaValido(s) {
  if (!RE_DIA.test(s)) return false;
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
export function isoParaDia(iso) {
  if (!iso) return '';
  if (typeof iso === 'string' && RE_DIA.test(iso)) return iso;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : hojeISO(d);
}
export function somarDias(diaISO, n) {
  if (!diaISO || !RE_DIA.test(diaISO)) return '';
  const [y, m, d] = diaISO.split('-').map(Number);
  return hojeISO(new Date(y, m - 1, d + Number(n || 0), 12));
}
export function diasEntre(a, b) {
  if (!a || !b || !RE_DIA.test(a) || !RE_DIA.test(b)) return 0;
  const [y1, m1, d1] = a.split('-').map(Number);
  const [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}
export function fmtBRL(n) {
  if (n === null || n === undefined || n === '' || typeof n === 'boolean') return '—';
  const x = Number(n);
  if (!Number.isFinite(x)) return '—';
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(x).replace(/\u00a0/g, ' ');
}
export function fmtPct(n) {
  const x = Number(n);
  if (n === null || n === undefined || n === '' || !Number.isFinite(x)) return '—';
  return x.toLocaleString('pt-BR', { maximumFractionDigits: 2 }) + '%';
}
export function fmtData(dia) {
  if (!dia || typeof dia !== 'string') return '';
  const d = RE_DIA.test(dia) ? dia : isoParaDia(dia);
  if (!d) return '';
  const [y, m, dd] = d.split('-');
  return `${dd}/${m}/${y}`;
}
export function normalizarCnpj(s) {
  return String(s ?? '').replace(/\D/g, '');
}
export function fmtCnpj(c) {
  const d = normalizarCnpj(c);
  if (d.length !== 14) return d;
  return `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}`;
}
export function fmtTelefone(t) {
  let d = String(t ?? '').replace(/\D/g, '');
  if (!d) return '';
  let pre = '';
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) { pre = '+55 '; d = d.slice(2); }
  if (d.length === 11) return `${pre}(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `${pre}(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  if (d.length === 9) return `${d.slice(0, 5)}-${d.slice(5)}`;
  if (d.length === 8) return `${d.slice(0, 4)}-${d.slice(4)}`;
  return pre + d;
}
export function parseNumero(s) {
  if (typeof s === 'number') return Number.isFinite(s) ? s : 0;
  if (s === null || s === undefined) return 0;
  let t = String(s).trim().replace(/[^\d,.\-]/g, '');
  if (!t) return 0;
  const neg = t.startsWith('-');
  t = t.replace(/-/g, '');
  if (t.includes(',')) {
    t = t.replace(/\./g, '').replace(',', '.').replace(/,/g, '');
  } else {
    const partes = t.split('.');
    if (partes.length > 2) t = partes.join('');
    else if (partes.length === 2 && partes[1].length === 3 && partes[0] !== '0' && partes[0] !== '') t = partes.join(''); // "1.234" pt-BR
  }
  const x = Number(t);
  if (!Number.isFinite(x)) return 0;
  return neg ? -x : x;
}
export function validarCnpj(s) {
  const d = normalizarCnpj(s);
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const dv = (base, pesos) => {
    let soma = 0;
    for (let i = 0; i < pesos.length; i++) soma += Number(base[i]) * pesos[i];
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const p1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const p2 = [6, ...p1];
  const d1 = dv(d.slice(0, 12), p1);
  const d2 = dv(d.slice(0, 12) + d1, p2);
  return d.slice(12) === `${d1}${d2}`;
}
export function nomeEmpresa(e) {
  if (!e) return '';
  return e.nomeFantasia || e.razaoSocial || (!e.cnpj ? 'Empresa sem nome' : 'CNPJ ' + fmtCnpj(e.cnpj || ''));
}
export function linksCnpj(cnpj) {
  return {
    minhaReceita: 'https://minhareceita.org/' + normalizarCnpj(cnpj),
    receita: 'https://solucoes.receita.fazenda.gov.br/Servicos/cnpjreva/Cnpjreva_Solicitacao.aspx',
  };
}
// Telefone brasileiro completo -> "55" + DDD + número; '' se faltar DDD ou o número não existir. Celular antigo (8 dígitos) ganha o 9.
const DDDS = new Set(('11 12 13 14 15 16 17 18 19 21 22 24 27 28 31 32 33 34 35 37 38 41 42 43 44 45 46 47 48 49 51 53 54 55 61 62 63 64 65 66 67 68 69 '
  + '71 73 74 75 77 79 81 82 83 84 85 86 87 88 89 91 92 93 94 95 96 97 98 99').split(' '));
export function foneCompleto(tel) {
  let d = String(tel ?? '').replace(/\D/g, '').replace(/^0+/, '');
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  if (d.length === 10 && /[6-9]/.test(d[2])) d = d.slice(0, 2) + '9' + d.slice(2);
  if (!DDDS.has(d.slice(0, 2)) || /^(\d)\1+$/.test(d.slice(2))) return '';
  return (d.length === 11 && d[2] === '9') || (d.length === 10 && /[2-5]/.test(d[2])) ? '55' + d : '';
}
export function linkWhatsApp(tel) { const d = foneCompleto(tel); return d ? 'https://wa.me/' + d : ''; }
export function linkLigar(tel) { const d = foneCompleto(tel), c = String(tel ?? '').replace(/\D/g, ''); return d ? 'tel:+' + d : c ? 'tel:' + c : ''; }
// telefones da empresa sem repetir: os das pessoas de contato primeiro, depois o da empresa
export function telefonesDe(e) {
  const out = [], vistos = new Set();
  for (const [tel, rot] of [...(e?.contatos || []).map((c) => [c.telefone, c.nome]), [e?.telefone, 'Telefone da empresa']]) {
    const k = foneCompleto(tel) || digitos(tel);
    if (!k || vistos.has(k)) continue;
    vistos.add(k); out.push({ tel: digitos(tel), rotulo: rot || 'Contato' });
  }
  return out;
}
// endereço (ou nome) + cidade: o celular abre no aplicativo de mapas
export function linkMapa(e) {
  if (!e) return '';
  const q = [e.endereco || nomeEmpresa(e), e.municipio, e.uf].filter(Boolean).join(', ');
  return q ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(q) : '';
}
// possível repetida (mesmo telefone ou nome parecido) entre as empresas dadas -> [{empresa, motivo}], no máximo 5
const SEM_PESO = new Set('ltda me epp eireli sa s a e de da do das dos o os as cia comercio comercial servicos industria'.split(' '));
const pedacosNome = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^a-z0-9]+/).filter((x) => x && !SEM_PESO.has(x));
export function empresasParecidas(lista, { nome = '', telefone = '' } = {}, ignorar = null) {
  const tel = foneCompleto(telefone), ps = [...new Set(pedacosNome(nome))], out = [];
  for (const e of lista || []) {
    if (e._id === ignorar) continue;
    if (tel && telefonesDe(e).some((x) => foneCompleto(x.tel) === tel)) { out.push({ empresa: e, motivo: 'mesmo telefone' }); continue; }
    if (!ps.length || ps.join('').length < 4) continue;
    for (const n of [e.nomeFantasia, e.razaoSocial]) {
      const qs = [...new Set(pedacosNome(n))], comuns = ps.filter((x) => qs.includes(x)).length;
      if (!qs.length) continue;
      if (ps.join('') === qs.join('') || (comuns >= 2 && comuns >= Math.min(ps.length, qs.length) * 0.6) || (comuns === 1 && Math.min(ps.length, qs.length) === 1 && ps.find((x) => qs.includes(x)).length >= 5)) { out.push({ empresa: e, motivo: 'nome parecido' }); break; }
    }
  }
  return out.sort((a, b) => (b.motivo === 'mesmo telefone') - (a.motivo === 'mesmo telefone')).slice(0, 5);
}
// Sem CNPJ a empresa vai até "Cálculo pronto"; da Apresentação em diante (menos Perdido) ele é obrigatório. O banco também confere.
export const MSG_FALTA_CNPJ = 'Informe o CNPJ da empresa para entrar em Apresentação, Negociação ou Ganho.';
export function etapaExigeCnpj(etapa) { const et = ETAPA_POR_ID[etapa]; return !!et && et.ordem >= 6 && etapa !== 'perdido'; }
export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ------------------------------------------------------------ cálculo
const num0 = (v) => { const x = typeof v === 'number' ? v : parseNumero(v); return Number.isFinite(x) ? x : 0; };
// honorário de um produto da oportunidade (manual ou crédito × %)
export function honorarioItem(it) {
  return it && it.honorarioManual ? round2(num0(it.honorarioEstimado)) : round2(num0(it?.creditoEstimado) * num0(it?.honorarioPct) / 100);
}
// Com o.itens (produtos) e/ou o.participantes, soma como o banco (crm_derivados); sem eles, usa os campos antigos.
export function calcularEstimativas(op) {
  const o = op || {};
  const temItens = Array.isArray(o.itens) && o.itens.length > 0;
  const credito = temItens ? round2(o.itens.reduce((s, it) => s + num0(it.creditoEstimado), 0)) : num0(o.creditoEstimado);
  const mensal = temItens ? round2(o.itens.reduce((s, it) => s + num0(it.valorMensal), 0)) : num0(o.valorMensal);
  const pct = temItens ? (o.itens.length === 1 ? num0(o.itens[0].honorarioPct) : null) : num0(o.honorarioPct);
  let prob;
  if (o.etapa === 'ganho') prob = 100;
  else if (o.etapa === 'perdido') prob = 0;
  else if (o.probabilidade === null || o.probabilidade === undefined || o.probabilidade === '') prob = ETAPA_POR_ID[o.etapa]?.prob ?? 0;
  else prob = num0(o.probabilidade);
  const honorarioEstimado = temItens ? round2(o.itens.reduce((s, it) => s + honorarioItem(it), 0))
    : (o.honorarioManual ? round2(num0(o.honorarioEstimado)) : round2(credito * pct / 100));
  const extra = temItens ? { creditoEstimado: credito, valorMensal: mensal, honorarioManual: o.itens.some((it) => it.honorarioManual === true),
    honorarioPct: pct !== null ? pct : (credito > 0 ? Math.min(100, round2(honorarioEstimado * 100 / credito)) : num0(o.itens[0].honorarioPct)) } : {};
  if (Array.isArray(o.participantes)) {
    const soma = (papel, base) => round2(o.participantes.filter((p) => p.papel === papel).reduce((s, p) => s + round2(base * num0(p.comissaoPct) / 100), 0));
    const pri = (papel) => o.participantes.find((p) => p.papel === papel) || null;
    const r = {};
    for (const pp of PAPEIS_OPORTUNIDADE) {
      const C = pp.papel === 'parceiro' ? 'Parceiro' : pp.papel === 'subparceiro' ? 'Subparceiro' : 'Indicador';
      r[pp.campoId] = pri(pp.papel)?.parceiroId || null;
      r[pp.campoPct] = num0(pri(pp.papel)?.comissaoPct);
      r[`comissao${C}Estimada`] = soma(pp.papel, honorarioEstimado);
      r[`comissao${C}Mensal`] = soma(pp.papel, mensal);
    }
    return { ...extra, honorarioEstimado, ...r,
      comissaoTotalEstimada: round2(r.comissaoParceiroEstimada + r.comissaoSubparceiroEstimada + r.comissaoIndicadorEstimada),
      comissaoTotalMensal: round2(r.comissaoParceiroMensal + r.comissaoSubparceiroMensal + r.comissaoIndicadorMensal),
      valorPonderado: round2(honorarioEstimado * prob / 100), valorMensalPonderado: round2(mensal * prob / 100) };
  }
  const comPct = num0(o.comissaoParceiroPct);
  const subPct = num0(o.comissaoSubparceiroPct);
  const indPct = num0(o.comissaoIndicadorPct);
  return { ...extra,
    honorarioEstimado,
    comissaoParceiroEstimada: round2(honorarioEstimado * comPct / 100),
    comissaoParceiroMensal: round2(mensal * comPct / 100),
    comissaoSubparceiroEstimada: round2(honorarioEstimado * subPct / 100),
    comissaoSubparceiroMensal: round2(mensal * subPct / 100),
    comissaoIndicadorEstimada: round2(honorarioEstimado * indPct / 100),
    comissaoIndicadorMensal: round2(mensal * indPct / 100),
    comissaoTotalEstimada: round2(round2(honorarioEstimado * comPct / 100) + round2(honorarioEstimado * subPct / 100) + round2(honorarioEstimado * indPct / 100)),
    comissaoTotalMensal: round2(round2(mensal * comPct / 100) + round2(mensal * subPct / 100) + round2(mensal * indPct / 100)),
    valorPonderado: round2(honorarioEstimado * prob / 100),
    valorMensalPonderado: round2(mensal * prob / 100),
  };
}

// ============================================================ normalização (privado)
const str = (v, max) => {
  const s = (v === null || v === undefined) ? '' : String(v).trim();
  return max ? s.slice(0, max) : s;
};
const digitos = (v, max) => String(v ?? '').replace(/\D/g, '').slice(0, max || undefined);
const numOuNull = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const x = Number(v);
  return Number.isFinite(x) ? x : null;
};
const numero = (v) => (v === null || v === undefined || v === '') ? 0 : parseNumero(v);
const idOuNull = (v) => { const s = str(v); return s ? s : null; };

function contatosNorm(lista) {
  if (!Array.isArray(lista)) return [];
  return lista.map((c) => ({
    nome: str(c?.nome, 80), cargo: str(c?.cargo, 60), telefone: digitos(c?.telefone, 13), email: str(c?.email, 120).toLowerCase(),
  })).filter((c) => c.nome || c.cargo || c.telefone || c.email);
}

const CAMPOS_EMPRESA = ['cnpj', 'cnpjStatus', 'cnpjErro', 'cnpjFonte', 'cnpjConsultadoEm', 'razaoSocial', 'nomeFantasia',
  'situacao', 'cnae', 'cnaeDescricao', 'porte', 'naturezaJuridica', 'municipio', 'uf', 'telefone', 'email', 'regimeTributario',
  'anoRegime', 'regimeEcf', 'anoEcf', 'simples', 'mei', 'socios', 'segmento', 'contatos', 'parceiroOrigemId', 'dataIndicacao',
  'observacoes', 'conflitoCnpj', 'matrizFilial', 'origemListaId', 'origemListaNome', 'endereco'];
function normEmpresa(e) {
  e = e || {};
  return {
    cnpj: normalizarCnpj(e.cnpj),
    cnpjStatus: CNPJ_STATUS.includes(e.cnpjStatus) ? e.cnpjStatus : 'pendente',
    cnpjErro: str(e.cnpjErro, 300),
    cnpjFonte: str(e.cnpjFonte),
    cnpjConsultadoEm: str(e.cnpjConsultadoEm),
    razaoSocial: str(e.razaoSocial, 150),
    nomeFantasia: str(e.nomeFantasia, 150),
    situacao: str(e.situacao),
    cnae: str(e.cnae),
    cnaeDescricao: str(e.cnaeDescricao),
    porte: str(e.porte),
    naturezaJuridica: str(e.naturezaJuridica),
    municipio: str(e.municipio, 80),
    uf: str(e.uf).toUpperCase(),
    telefone: digitos(e.telefone, 13),
    email: str(e.email, 120).toLowerCase(),
    regimeTributario: str(e.regimeTributario),
    anoRegime: numOuNull(e.anoRegime),
    regimeEcf: str(e.regimeEcf),
    anoEcf: numOuNull(e.anoEcf),
    simples: e.simples === true,
    mei: e.mei === true,
    socios: Array.isArray(e.socios) ? e.socios.map((s) => str(s)).filter(Boolean).slice(0, 30) : [],
    segmento: str(e.segmento),
    contatos: contatosNorm(e.contatos),
    parceiroOrigemId: idOuNull(e.parceiroOrigemId),
    dataIndicacao: str(e.dataIndicacao),
    observacoes: str(e.observacoes, 2000),
    conflitoCnpj: e.conflitoCnpj === true,
    matrizFilial: str(e.matrizFilial, 10),
    origemListaId: idOuNull(e.origemListaId),
    origemListaNome: str(e.origemListaNome, 120),
    endereco: str(e.endereco, 250),
  };
}

const CAMPOS_OPORTUNIDADE = ['empresaId', 'titulo', 'tese', 'etapa', 'etapaEm', 'parceiroId', 'comissaoParceiroPct',
  'subparceiroId', 'comissaoSubparceiroPct', 'indicadorId', 'comissaoIndicadorPct', 'comissaoSubparceiroEstimada',
  'comissaoSubparceiroMensal', 'comissaoIndicadorEstimada', 'comissaoIndicadorMensal', 'comissaoTotalEstimada', 'comissaoTotalMensal',
  'creditoEstimado', 'honorarioPct', 'honorarioManual', 'honorarioEstimado', 'valorMensal', 'comissaoParceiroEstimada',
  'comissaoParceiroMensal', 'probabilidade', 'valorPonderado', 'valorMensalPonderado', 'previsaoFechamento', 'propostaLink',
  'propostaValor', 'dataFechamento', 'dataPerda', 'motivoPerda', 'motivoPerdaTexto', 'proximaAcao', 'proximaAcaoData',
  'historico', 'observacoes', 'motivoEtapaInicial', 'ultimoContatoEm', 'ultimoContato'];
function normOportunidade(o) {
  o = o || {};
  const r = {
    empresaId: str(o.empresaId),
    titulo: str(o.titulo, 120),
    tese: str(o.tese),
    etapa: str(o.etapa) || 'prospeccao',
    etapaEm: str(o.etapaEm),
    parceiroId: idOuNull(o.parceiroId),
    comissaoParceiroPct: numero(o.comissaoParceiroPct),
    subparceiroId: idOuNull(o.subparceiroId),
    comissaoSubparceiroPct: numero(o.comissaoSubparceiroPct),
    indicadorId: idOuNull(o.indicadorId),
    comissaoIndicadorPct: numero(o.comissaoIndicadorPct),
    creditoEstimado: round2(numero(o.creditoEstimado)),
    honorarioPct: (o.honorarioPct === undefined) ? HONORARIO_PCT_PADRAO : numero(o.honorarioPct),
    honorarioManual: o.honorarioManual === true,
    honorarioEstimado: round2(numero(o.honorarioEstimado)),
    valorMensal: round2(numero(o.valorMensal)),
    probabilidade: (o.probabilidade === null || o.probabilidade === undefined || o.probabilidade === '')
      ? (ETAPA_POR_ID[str(o.etapa) || 'prospeccao']?.prob ?? 0) : numero(o.probabilidade),
    previsaoFechamento: str(o.previsaoFechamento),
    propostaLink: str(o.propostaLink, 500),
    propostaValor: round2(numero(o.propostaValor)),
    dataFechamento: str(o.dataFechamento),
    dataPerda: str(o.dataPerda),
    motivoPerda: str(o.motivoPerda),
    motivoPerdaTexto: str(o.motivoPerdaTexto, 300),
    proximaAcao: str(o.proximaAcao, 200),
    proximaAcaoData: str(o.proximaAcaoData),
    ultimoContatoEm: str(o.ultimoContatoEm),   // próxima ação cumprida: quando e o que foi feito
    ultimoContato: str(o.ultimoContato, 200),
    historico: Array.isArray(o.historico)
      ? o.historico.filter((h) => h && h.etapa).map((h) => ({ em: str(h.em), etapa: str(h.etapa), por: str(h.por) })).slice(-MAX_HISTORICO)
      : [],
    observacoes: str(o.observacoes, 2000),
    motivoEtapaInicial: str(o.motivoEtapaInicial, 300),   // justificativa de quem cria já em etapa avançada (exigida da assistente)
  };
  if (Array.isArray(o.itens)) r.itens = o.itens.map(normItem);
  if (Array.isArray(o.participantes)) r.participantes = o.participantes.map(normParticipante);
  if (r.etapa === 'ganho') r.probabilidade = 100;
  if (r.etapa === 'perdido') r.probabilidade = 0;
  Object.assign(r, calcularEstimativas(r));
  if (r.itens && r.itens.length) r.tese = nomeProduto(r.itens[0].teseId) || r.tese;
  return r;
}
// produto (item) da oportunidade e participante — formato do front
const CAMPOS_ITEM = ['teseId', 'creditoEstimado', 'honorarioPct', 'honorarioManual', 'honorarioEstimado', 'valorMensal', 'observacao'];
function normItem(it) {
  it = it || {};
  const x = { teseId: str(it.teseId), creditoEstimado: round2(numero(it.creditoEstimado)),
    honorarioPct: (it.honorarioPct === undefined || it.honorarioPct === null || it.honorarioPct === '') ? HONORARIO_PCT_PADRAO : numero(it.honorarioPct),
    honorarioManual: it.honorarioManual === true, honorarioEstimado: round2(numero(it.honorarioEstimado)), valorMensal: round2(numero(it.valorMensal)),
    observacao: str(it.observacao, 300) };
  x.honorarioEstimado = honorarioItem(x);
  return x;
}
export const PAPEIS_PARTICIPANTE = ['parceiro', 'subparceiro', 'indicador'];
function normParticipante(p) {
  p = p || {};
  return { parceiroId: str(p.parceiroId), papel: PAPEIS_PARTICIPANTE.includes(p.papel) ? p.papel : 'parceiro',
    comissaoPct: (p.comissaoPct === undefined || p.comissaoPct === null || p.comissaoPct === '') ? null : numero(p.comissaoPct) };
}
function nomeProduto(id) { const t = _tab.teses.get(String(id || '')); return t ? str(t.nome) : ''; }

// ------------------------------------------------------------ produtos (cadastro: tabela teses)
const CAMPOS_PRODUTO = ['nome', 'ambito', 'regimes', 'ativo', 'ordem', 'descricao'];
function normProduto(t) {
  t = t || {};
  return { nome: str(t.nome, 60), ambito: AMBITOS.includes(t.ambito) ? t.ambito : 'Federal',
    regimes: Array.isArray(t.regimes) ? REGIMES_PRODUTO.filter((r) => t.regimes.includes(r)) : [],
    ativo: t.ativo !== false, ordem: Number.isFinite(Number(t.ordem)) && t.ordem !== '' && t.ordem !== null ? Math.round(Number(t.ordem)) : 100,
    descricao: str(t.descricao, 500) };
}
function normProdutoLido(t) { return { ...t, ...normProduto(t) }; }
export function validarProduto(tt) {
  const t = normProduto(tt);
  const erros = {};
  if (!t.nome) erros.nome = 'Informe o nome do produto.';
  if (tt && tt.ambito && !AMBITOS.includes(tt.ambito)) erros.ambito = 'Âmbito inválido.';
  if (!t.regimes.length) erros.regimes = 'Marque pelo menos 1 regime.';
  return resultado(erros);
}

const CAMPOS_VISITA = ['empresaId', 'oportunidadeId', 'data', 'hora', 'tipo', 'status', 'objetivo', 'local', 'resultado',
  'proximoPasso', 'proximoPassoData', 'motivoCancelamento', 'reagendadaPara'];
function normVisita(v) {
  v = v || {};
  return {
    empresaId: str(v.empresaId),
    oportunidadeId: idOuNull(v.oportunidadeId),
    data: str(v.data),
    hora: str(v.hora),
    tipo: str(v.tipo) || 'Presencial',
    status: str(v.status) || 'Agendada',
    objetivo: str(v.objetivo, 300),
    local: str(v.local, 200),
    resultado: str(v.resultado, 1000),
    proximoPasso: str(v.proximoPasso, 200),
    proximoPassoData: str(v.proximoPassoData),
    motivoCancelamento: str(v.motivoCancelamento, 200),
    reagendadaPara: idOuNull(v.reagendadaPara),
  };
}

const CAMPOS_PARCEIRO = ['nome', 'categoria', 'parceiroPaiId', 'empresa', 'tipo', 'municipio', 'uf', 'telefone', 'email',
  'comissaoPct', 'ativo', 'observacoes'];
export function categoriaParceiro(p) { return CATEGORIA_PARCEIRO_POR_ID[p?.categoria] ? p.categoria : 'parceiro'; }
function normParceiro(p) {
  p = p || {};
  const categoria = categoriaParceiro(p);
  return {
    nome: str(p.nome, 100),
    categoria,
    parceiroPaiId: categoria === 'subparceiro' ? idOuNull(p.parceiroPaiId) : null,
    empresa: str(p.empresa, 120),
    tipo: str(p.tipo),
    municipio: str(p.municipio, 80),
    uf: str(p.uf).toUpperCase(),
    telefone: digitos(p.telefone, 13),
    email: str(p.email, 120).toLowerCase(),
    comissaoPct: (p.comissaoPct === undefined || p.comissaoPct === null || p.comissaoPct === '') ? COMISSAO_PCT_PADRAO : numero(p.comissaoPct),
    ativo: p.ativo !== false,
    observacoes: str(p.observacoes, 1000),
  };
}

// ============================================================ validação (exportada)
const resultado = (erros) => ({ ok: Object.keys(erros).length === 0, erros });
const emailOk = (s) => !s || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const pctOk = (n) => Number.isFinite(n) && n >= 0 && n <= 100;
const linkOk = (s) => !s || /^https?:\/\/\S+$/i.test(s);

export function validarEmpresa(e, { semCnpj = false } = {}) {   // semCnpj: lead que ainda não tem CNPJ
  const brutoContatos = Array.isArray(e?.contatos) ? e.contatos : [];
  const x = normEmpresa(e);
  const erros = {};
  if (!x.cnpj) { if (!semCnpj) erros.cnpj = 'Informe o CNPJ.'; }
  else if (!validarCnpj(x.cnpj)) erros.cnpj = 'CNPJ inválido (confira os dígitos).';
  if (!x.razaoSocial && !x.nomeFantasia) {
    erros.razaoSocial = 'Informe a razão social ou o nome fantasia.';
    erros.nomeFantasia = 'Informe a razão social ou o nome fantasia.';
  }
  if (x.uf && !UFS.includes(x.uf)) erros.uf = 'UF inválida.';
  if (x.regimeTributario && !REGIMES.includes(x.regimeTributario)) erros.regimeTributario = 'Regime inválido.';
  if (x.segmento && !SEGMENTOS.includes(x.segmento)) erros.segmento = 'Segmento inválido.';
  if (!emailOk(x.email)) erros.email = 'E-mail inválido.';
  if (x.dataIndicacao && !diaValido(x.dataIndicacao)) erros.dataIndicacao = 'Data inválida.';
  if (x.contatos.length > MAX_CONTATOS) erros.contatos = `No máximo ${MAX_CONTATOS} contatos.`;
  // índice dos contatos conforme o formulário (linhas vazias descartadas não contam erro)
  brutoContatos.forEach((c, i) => {
    const n = contatosNorm([c])[0];
    if (!n) return;
    if (!n.nome) erros[`contatos.${i}.nome`] = 'Informe o nome do contato.';
    if (!emailOk(n.email)) erros[`contatos.${i}.email`] = 'E-mail inválido.';
  });
  return resultado(erros);
}

function regraOrdem5(o) {
  return (o.creditoEstimado > 0 && o.honorarioPct > 0) || o.valorMensal > 0 || (o.honorarioManual && o.honorarioEstimado > 0);
}
export function validarOportunidade(op) {
  const o = normOportunidade(op);
  const erros = {};
  if (!o.empresaId) erros.empresaId = 'Escolha a empresa.';
  if (o.itens) {
    if (!o.itens.length) erros.itens = 'Escolha pelo menos 1 produto.';
    const vistos = new Set();
    o.itens.forEach((it, i) => {
      if (!it.teseId) erros[`itens.${i}.teseId`] = 'Escolha o produto.';
      else if (vistos.has(it.teseId)) erros[`itens.${i}.teseId`] = 'Produto repetido.';
      vistos.add(it.teseId);
      if (!pctOk(it.honorarioPct)) erros[`itens.${i}.honorarioPct`] = 'Percentual entre 0 e 100.';
      for (const c of ['creditoEstimado', 'valorMensal', 'honorarioEstimado']) if (!(it[c] >= 0)) erros[`itens.${i}.${c}`] = 'Valor não pode ser negativo.';
    });
  } else if (!o.tese) erros.tese = 'Escolha o produto.';
  if (o.participantes) {
    const vistos = new Set();
    o.participantes.forEach((p, i) => {
      if (!p.parceiroId) erros[`participantes.${i}.parceiroId`] = 'Escolha o parceiro.';
      const k = p.parceiroId + '|' + p.papel;
      if (p.parceiroId && vistos.has(k)) erros[`participantes.${i}.parceiroId`] = 'Participante repetido no mesmo papel.';
      vistos.add(k);
      if (p.comissaoPct !== null && !pctOk(p.comissaoPct)) erros[`participantes.${i}.comissaoPct`] = 'Percentual entre 0 e 100.';
    });
  }
  const et = ETAPA_POR_ID[o.etapa];
  if (!et) erros.etapa = 'Etapa inválida.';
  for (const pp of PAPEIS_OPORTUNIDADE) if (!pctOk(o[pp.campoPct])) erros[pp.campoPct] = 'Percentual entre 0 e 100.';
  if (!pctOk(o.honorarioPct)) erros.honorarioPct = 'Percentual entre 0 e 100.';
  if (!pctOk(o.probabilidade)) erros.probabilidade = 'Probabilidade entre 0 e 100.';
  for (const c of ['creditoEstimado', 'valorMensal', 'propostaValor', 'honorarioEstimado']) {
    if (!(o[c] >= 0)) erros[c] = 'Valor não pode ser negativo.';
  }
  for (const c of ['previsaoFechamento', 'dataFechamento', 'dataPerda', 'proximaAcaoData', 'ultimoContatoEm']) {
    if (o[c] && !diaValido(o[c])) erros[c] = 'Data inválida.';
  }
  if (!linkOk(o.propostaLink)) erros.propostaLink = 'O link deve começar com http:// ou https://';
  if (o.proximaAcao && !o.proximaAcaoData) erros.proximaAcaoData = 'Informe a data da próxima ação.';
  if (et && et.ordem >= 6 && o.etapa !== 'perdido') {
    if (!regraOrdem5(o)) {
      const m = 'Informe crédito estimado e % de honorário, ou valor mensal.';
      erros.creditoEstimado = erros.creditoEstimado || m;
      erros.honorarioPct = erros.honorarioPct || m;
      erros.valorMensal = erros.valorMensal || m;
    }
    if (!o.previsaoFechamento) erros.previsaoFechamento = 'Informe a previsão de fechamento.';
  }
  if (o.etapa === 'ganho') {
    if (!o.dataFechamento) erros.dataFechamento = 'Informe a data de fechamento.';
    if (!(o.honorarioEstimado > 0 || o.valorMensal > 0)) {
      erros.honorarioEstimado = erros.honorarioEstimado || 'Informe o honorário ou o valor mensal fechado.';
      erros.valorMensal = erros.valorMensal || 'Informe o honorário ou o valor mensal fechado.';
    }
  }
  if (o.etapa === 'perdido') {
    if (!MOTIVOS_PERDA.includes(o.motivoPerda)) erros.motivoPerda = 'Escolha o motivo da perda.';
    if (o.motivoPerda === 'Outro' && !o.motivoPerdaTexto) erros.motivoPerdaTexto = 'Descreva o motivo.';
    if (!o.dataPerda) erros.dataPerda = 'Informe a data da perda.';
  }
  return resultado(erros);
}

export function validarVisita(vv) {
  const v = normVisita(vv);
  const erros = {};
  if (!v.empresaId) erros.empresaId = 'Escolha a empresa.';
  if (!v.data) erros.data = 'Informe a data.';
  else if (!diaValido(v.data)) erros.data = 'Data inválida.';
  if (v.hora && !RE_HORA.test(v.hora)) erros.hora = 'Hora inválida (HH:MM).';
  if (!TIPOS_VISITA.includes(v.tipo)) erros.tipo = 'Tipo inválido.';
  if (!STATUS_VISITA.includes(v.status)) erros.status = 'Status inválido.';
  if (v.status === 'Realizada') {
    if (!v.resultado) erros.resultado = 'Descreva o resultado da visita.';
    if (!v.proximoPasso) erros.proximoPasso = 'Informe o próximo passo.';
    if (!v.proximoPassoData) erros.proximoPassoData = 'Informe a data do próximo passo.';
  }
  if (v.proximoPassoData && !diaValido(v.proximoPassoData)) erros.proximoPassoData = 'Data inválida.';
  return resultado(erros);
}

export function validarParceiro(pp) {
  const p = normParceiro(pp);
  const erros = {};
  if (!p.nome) erros.nome = 'Informe o nome.';
  if (!TIPOS_PARCEIRO.includes(p.tipo)) erros.tipo = 'Escolha o tipo.';
  if (pp && pp.categoria !== undefined && pp.categoria !== null && pp.categoria !== '' && !CATEGORIA_PARCEIRO_POR_ID[pp.categoria]) erros.categoria = 'Categoria inválida.';
  if (!p.telefone) erros.telefone = 'Informe o telefone.';
  if (!pctOk(p.comissaoPct)) erros.comissaoPct = 'Percentual entre 0 e 100.';
  if (p.uf && !UFS.includes(p.uf)) erros.uf = 'UF inválida.';
  if (!emailOk(p.email)) erros.email = 'E-mail inválido.';
  return resultado(erros);
}

function exigirValido(r) {
  if (!r.ok) throw new ErroCRM('validacao', 'Confira os campos destacados.', { campos: r.erros });
}

// ============================================================ configuração / cliente
// supabase-js 2.121.0 vem do PRÓPRIO site (vendor/supabase-js-2.121.0.umd.js, carregado por <script> no index.html;
// cópia do pacote npm, sha256 4ec3b7e8…b782) — não depende de CDN de terceiros.
const FONTES_CNPJ = [
  ['brasilapi', (c) => `https://brasilapi.com.br/api/cnpj/v1/${c}`],
  ['minhareceita', (c) => `https://minhareceita.org/${c}`],
];
let CONFIG = { SUPABASE_URL: '', SUPABASE_ANON_KEY: '', SITE_URL: '', CONSULTAR_CNPJ_AO_SALVAR: true };

// Links dos e-mails (fluxo PKCE): voltam como ?code=... (ou ?error_description=...). Capturados ANTES da tela
// rotear e tirados da barra de endereço. Tokens soltos no #hash (fluxo implicit) NÃO são aceitos (evita
// "login CSRF": alguém mandar um link que loga a vítima na conta dele).
const CHAVE_RECUP = 'cks4-crm-recuperacao';
const _retornoUrl = (() => {
  try {
    const loc = globalThis.location;
    if (!loc || typeof loc.search !== 'string') return null;
    const q = new URLSearchParams(loc.search);
    const h = new URLSearchParams(String(loc.hash || '').replace(/^#/, ''));
    const code = q.get('code') || '';
    const erro = q.get('error_description') || q.get('error_code') || h.get('error_description') || h.get('error_code') || '';
    const tokensNoHash = h.has('access_token') || h.has('refresh_token');
    // convite do gestor (Authentication > Invite): o Supabase devolve os tokens no hash com type=invite.
    // Só esse tipo é aceito do hash; o resto continua ignorado (o fluxo normal é PKCE ?code=).
    const convite = (!code && !erro && h.get('type') === 'invite' && h.get('access_token') && h.get('refresh_token'))
      ? { access_token: h.get('access_token'), refresh_token: h.get('refresh_token') } : null;
    if (!code && !erro && !tokensNoHash) return null;
    for (const k of ['code', 'error', 'error_code', 'error_description', 'type']) q.delete(k);
    const resto = q.toString();
    const hash = (erro || tokensNoHash) ? '' : loc.hash;
    try { globalThis.history?.replaceState?.(globalThis.history.state, '', loc.pathname + (resto ? '?' + resto : '') + hash); } catch (e) { /* ok */ }
    return { code, erro, convite, ignorado: tokensNoHash && !code && !convite };
  } catch (e) { return null; }
})();
// Convite válido = JWT assinado pelo Supabase com amr "invite" recente (o type=invite da URL sozinho não prova nada).
function lerJwt(t) {
  try { const b = String(t).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'); return JSON.parse(atob(b + '==='.slice((b.length + 3) % 4))); } catch (e) { return null; }
}
function jwtDeConvite(t) {
  const p = lerJwt(t), agora = Date.now() / 1000;
  return !!p && Array.isArray(p.amr) && p.amr.some(a => a && a.method === 'invite' && agora - (Number(a.timestamp) || 0) < 86400);
}
function lerMarcaRecuperacao() {
  try { const t = Number(globalThis.localStorage?.getItem(CHAVE_RECUP) || 0); return t && Date.now() - t < 2 * 3600 * 1000; } catch (e) { return false; }
}
function marcaRecuperacao(on) {
  try { if (on) globalThis.localStorage?.setItem(CHAVE_RECUP, String(Date.now())); else globalThis.localStorage?.removeItem(CHAVE_RECUP); } catch (e) { /* ok */ }
}

async function criarCliente() {
  try { const m = await import('./config.js'); CONFIG = { ...CONFIG, ...(m.default || {}), ...m }; } catch (e) { /* sem config */ }
  if (globalThis.__CRM_SUPABASE__) return globalThis.__CRM_SUPABASE__;   // testes injetam um cliente
  if (!CONFIG.SUPABASE_URL || !CONFIG.SUPABASE_ANON_KEY) return null;
  const createClient = globalThis.supabase && globalThis.supabase.createClient;
  if (typeof createClient !== 'function') throw new Error('supabase-js não carregou (vendor/supabase-js-2.121.0.umd.js)');
  return createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY, {
    auth: { flowType: 'pkce', detectSessionInUrl: false, persistSession: true, autoRefreshToken: true, storageKey: 'avm-crm-auth' },
    realtime: { params: { eventsPerSecond: 20 } },
  });
}
function urlSite() {
  if (CONFIG.SITE_URL) return CONFIG.SITE_URL;
  const l = globalThis.location;
  return l ? l.origin + l.pathname : undefined;
}

// ============================================================ estado do módulo
export const STORE = { empresas: [], oportunidades: [], visitas: [], parceiros: [], carteiras: [], delegacoes: [], listas: [], listaStatus: [], usuarios: [], alteracoes: [], teses: [],
  grupos: [], grupoEmpresas: [], tarefasGestor: [] };

let _sb = null, _me = null, _sessao = null, _perfil = null, _recuperacao = false;
let _estado = { estado: 'carregando', lento: false, mensagem: '', motivo: '' };
let _onChange = () => {}, _onStatus = () => {};
let _iniciado = false;
const _tab = { carteiras: new Map(), empresas: new Map(), oportunidades: new Map(), visitas: new Map(), parceiros: new Map(),
  delegacoes: new Map(), listas: new Map(), perfis: new Map(), teses: new Map(), oportunidade_teses: new Map(), oportunidade_participantes: new Map() };
const FILHAS_OP = ['oportunidade_teses', 'oportunidade_participantes'];
const _listaStatus = new Map();   // cnpj -> item (lista aberta)
const _carregado = {};            // tipo -> boolean
const _filas = new Map();         // caminho -> Promise
let _timerChange = null, _colecoesMudadas = new Set();
let _timerLento = null, _timerResync = null;
let _jaPronto = false;
let _canal = null, _canalLista = null, _canalPerfil = null;
let _buffer = null;               // eventos realtime recebidos durante a carga
let _geracao = 0;                 // muda a cada login/logout (descarta respostas antigas)
let _seqMud = 0;                  // conta cada mudança aplicada aqui (tempo real ou gravação própria)
const _mudouEm = new Map(), _removidoEm = new Map();   // tabela -> seq · "tabela|id" -> seq (a resposta atrasada não desfaz o que chegou depois)
const _sinc = { desde: '', completaEm: 0, ultima: 0, emCurso: null, proxima: null, assin: {}, semRpc: false, aoVivo: false, recarga: new Map() };
let _bootPromise = null, _bootUid = null, _recupTratada = false, _convite = false;
const MSG_SEM_REDE_CARGA = 'Sem conexão, aguardando dados.';
const MSG_LENTO = 'Os dados ainda não carregaram. Verifique a conexão.';
const MSG_OFFLINE = 'Sem conexão – alterações bloqueadas';

export function me() { return _me ? { ..._me } : null; }
export function estado() { return { ..._estado, jaPronto: _jaPronto, carregado: carregado(), sessao: sessao() }; }
export function jaPronto() { return _jaPronto; }
function carregado() {
  const o = {};
  for (const t of ['empresas', 'oportunidades', 'visitas', 'parceiros', 'carteiras', 'delegacoes', 'listas', 'teses']) o[t] = !!(_me && _carregado[t]);
  return o;
}
// uma falha de rede com o aparelho ainda "online" não dispara o evento de volta: tenta sozinho até conseguir
const VOLTA_REDE_MS = 8000;
let _timerVolta = null;
function tentarVoltar() {
  if (_timerVolta) return;
  _timerVolta = setTimeout(async () => {
    _timerVolta = null;
    if (_estado.estado !== 'offline' || !_sb || !_me) return;
    if (globalThis.navigator?.onLine !== false && !abaOculta()) await ressincronizar().catch(() => {});
    if (_estado.estado === 'offline') tentarVoltar();
  }, VOLTA_REDE_MS);
  if (typeof _timerVolta?.unref === 'function') _timerVolta.unref();
}
function setEstado(novo, extra = {}) {
  if (novo === 'offline') tentarVoltar();
  const ant = _estado;
  const prox = { ..._estado, ...extra, estado: novo };
  if (novo !== 'carregando') { prox.lento = false; if (!('mensagem' in extra)) prox.mensagem = ''; }
  if (!('motivo' in extra) && novo !== ant.estado) prox.motivo = '';
  _estado = prox;
  if (prox.estado === 'pronto') _jaPronto = true;
  if (ant.estado !== prox.estado || ant.lento !== prox.lento || ant.mensagem !== prox.mensagem || ant.motivo !== prox.motivo) {
    try { _onStatus(estado()); } catch (e) { /* UI */ }
  }
}
function setMensagem(m) {
  if (_estado.mensagem === m) return;
  _estado = { ..._estado, mensagem: m };
  try { _onStatus(estado()); } catch (e) { /* UI */ }
}
function agendarChange(colecao) {
  _colecoesMudadas.add(colecao);
  if (_timerChange) return;
  _timerChange = setTimeout(() => {
    _timerChange = null;
    const cols = [..._colecoesMudadas];
    _colecoesMudadas = new Set();
    try { _onChange(STORE, { colecao: cols.length === 1 ? cols[0] : cols }); } catch (e) { /* UI */ }
  }, 50);
}
function setTimeoutUnref(fn, ms) {
  const t = setTimeout(fn, ms);
  if (t && typeof t.unref === 'function') t.unref();
  return t;
}

// ============================================================ linhas <-> itens do STORE
const snake = (k) => k.replace(/[A-Z]/g, (m) => '_' + m.toLowerCase());
const camel = (k) => k.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase());
const TS = ['criadoEm', 'atualizadoEm', 'etapaEm', 'concluidaEm', 'canceladaEm', 'aprovadoEm', 'em'];
const DATAS = ['cnpjConsultadoEm', 'dataIndicacao', 'previsaoFechamento', 'dataFechamento', 'dataPerda', 'proximaAcaoData', 'data',
  'proximoPassoData', 'prazo', 'dataBase', 'ultimoContatoEm'];
const VAZIO_NULL = new Set([...TS, ...DATAS, 'cnpj']);   // cnpj: lead sem CNPJ é null no banco e '' aqui
const NUMERICOS = new Set(['comissaoParceiroPct', 'comissaoSubparceiroPct', 'comissaoIndicadorPct', 'creditoEstimado', 'honorarioPct',
  'honorarioEstimado', 'valorMensal', 'comissaoParceiroEstimada', 'comissaoParceiroMensal', 'comissaoSubparceiroEstimada',
  'comissaoSubparceiroMensal', 'comissaoIndicadorEstimada', 'comissaoIndicadorMensal', 'comissaoTotalEstimada', 'comissaoTotalMensal',
  'probabilidade', 'valorPonderado', 'valorMensalPonderado', 'propostaValor', 'comissaoPct', 'total', 'comissaoEstimada', 'comissaoMensal']);
const CAMPOS_CARTEIRA = ['gerenciada', 'nome', 'tipo', 'apelido', 'ativo'];
// campos graváveis pelo front, por tabela (o resto é do banco: id, carteira_id, carimbos)
const CAMPOS_TAB = {
  carteiras: () => CAMPOS_CARTEIRA,
  empresas: () => CAMPOS_EMPRESA,
  oportunidades: () => CAMPOS_OPORTUNIDADE,
  visitas: () => CAMPOS_VISITA,
  parceiros: () => CAMPOS_PARCEIRO,
  delegacoes: () => CAMPOS_DELEGACAO,
  teses: () => CAMPOS_PRODUTO,
};
function paraLinha(tabela, o) {
  const r = {};
  for (const k of CAMPOS_TAB[tabela]()) {
    if (!(k in o)) continue;
    let v = o[k];
    if (v === undefined) v = null;
    if (VAZIO_NULL.has(k) && (v === '' || v === null)) v = null;
    if (typeof v === 'number' && !Number.isFinite(v)) v = 0;
    r[snake(k)] = v;
  }
  return r;
}
function caminhoDe(tabela, row) {
  switch (tabela) {
    case 'carteiras': return `carteiras/${row.id}`;
    case 'parceiros': return `parceiros/${row.id}`;
    case 'delegacoes': return `delegacoes/${row.carteira_id}/itens/${row.id}`;
    case 'listas': return `listas/${row.id}`;
    case 'teses': return `teses/${row.id}`;
    default: return `carteiras/${row.carteira_id}/${tabela}/${row.id}`;
  }
}
function deLinha(tabela, row) {
  const o = {};
  for (const [k, v0] of Object.entries(row || {})) {
    if (k === 'id' || k === 'carteira_id') continue;
    const c = camel(k);
    let v = v0;
    if (VAZIO_NULL.has(c) && v === null) v = '';
    if (NUMERICOS.has(c) && typeof v === 'string' && v !== '') v = Number(v);
    o[c] = v;
  }
  return { ...o, _id: String(row.id), _carteira: row.carteira_id ?? null, _path: caminhoDe(tabela, row) };
}
function alvo(path) {
  const s = String(path).split('/');
  if (s[0] === 'carteiras' && s.length === 2) return { tabela: 'carteiras', id: s[1], carteira: null };
  if (s[0] === 'carteiras' && s.length === 4 && ['empresas', 'oportunidades', 'visitas'].includes(s[2])) return { tabela: s[2], id: s[3], carteira: s[1] };
  if (s[0] === 'delegacoes' && s.length === 4) return { tabela: 'delegacoes', id: s[3], carteira: s[1] };
  if (s[0] === 'parceiros' && s.length === 2) return { tabela: 'parceiros', id: s[1], carteira: null };
  if (s[0] === 'teses' && s.length === 2) return { tabela: 'teses', id: s[1], carteira: null };
  throw new ErroCRM('desconhecido', 'Caminho inválido: ' + path);
}

// ------------------------------------------------------------ STORE
function itemCarteira(row) {
  const it = deLinha('carteiras', row);
  return { ...it, criadoEm: it.criadoEm || '', ativo: it.ativo !== false, apelido: it.apelido || '', gerenciada: it.gerenciada === true,
    tipo: it.tipo || '', nomeGravado: it.gerenciada === true ? str(it.nome, 60) : '' };
}
function reconstruir(tipo) {
  if (tipo === 'carteiras') {
    STORE.carteiras = [..._tab.carteiras.values()].map((c) => ({ ...c, nome: nomeExecutivo(c._id), email: emailExecutivo(c._id) }));
  } else if (tipo === 'usuarios' || tipo === 'perfis') {
    STORE.usuarios = verTudo() ? [..._tab.perfis.values()].map(usuarioDePerfil).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')) : [];
    tipo = 'usuarios';
  } else if (tipo === 'listaStatus') {
    STORE.listaStatus = [..._listaStatus.values()];
  } else if (tipo === 'teses') {
    STORE.teses = [..._tab.teses.values()].map(normProdutoLido).sort((a, b) => a.ordem - b.ordem || a.nome.localeCompare(b.nome, 'pt-BR'));
    reconstruir('oportunidades');
  } else if (tipo === 'oportunidades' || FILHAS_OP.includes(tipo)) {
    // cada oportunidade leva os seus produtos (itens) e participantes
    const ordemTese = new Map(STORE.teses.map((t, i) => [t._id, i]));
    const itens = new Map(), parts = new Map();
    for (const it of _tab.oportunidade_teses.values()) { if (!itens.has(it.oportunidadeId)) itens.set(it.oportunidadeId, []); itens.get(it.oportunidadeId).push(it); }
    for (const pp of _tab.oportunidade_participantes.values()) { if (!parts.has(pp.oportunidadeId)) parts.set(pp.oportunidadeId, []); parts.get(pp.oportunidadeId).push(pp); }
    STORE.oportunidades = [..._tab.oportunidades.values()].map((o) => ({ ...o,
      itens: (itens.get(o._id) || []).sort((a, b) => (ordemTese.get(a.teseId) ?? 999) - (ordemTese.get(b.teseId) ?? 999)),
      participantes: (parts.get(o._id) || []).sort((a, b) => (a.ordem || 0) - (b.ordem || 0) || String(a.criadoEm).localeCompare(String(b.criadoEm))) }));
    tipo = 'oportunidades';
  } else {
    STORE[tipo] = [..._tab[tipo].values()];
  }
  agendarChange(tipo);
}
function marcarMudanca(tabela, idRemovido = null) {
  _mudouEm.set(tabela, ++_seqMud);
  if (idRemovido !== null) { if (_removidoEm.size > 5000) _removidoEm.clear(); _removidoEm.set(tabela + '|' + idRemovido, _seqMud); }
}
function aplicarLinha(tabela, row) {
  if (!row || row.id === undefined || row.id === null) return;
  marcarMudanca(tabela);
  if (tabela === 'perfis') {
    _tab.perfis.set(row.id, { ...row });
    if (_me && row.id === _me.id) verificarMeuPerfil(row);
    reconstruir('perfis'); reconstruir('carteiras');
    return;
  }
  if (tabela === 'carteiras') { _tab.carteiras.set(row.id, itemCarteira(row)); reconstruir('carteiras'); return; }
  _tab[tabela].set(String(row.id), deLinha(tabela, row));
  reconstruir(tabela);
}
function removerLinha(tabela, id) {
  if (id === undefined || id === null) return;
  const m = tabela === 'perfis' ? _tab.perfis : _tab[tabela];
  if (!m) return;
  marcarMudanca(tabela, String(id));
  if (tabela === 'oportunidades') for (const t of FILHAS_OP) for (const [k, v] of _tab[t]) if (v.oportunidadeId === String(id)) { _tab[t].delete(k); marcarMudanca(t, k); }
  if (m.delete(tabela === 'perfis' ? id : String(id))) reconstruir(tabela === 'perfis' ? 'perfis' : tabela);
}
function limparTudo() {
  for (const m of Object.values(_tab)) m.clear();
  _listaStatus.clear();
  _removidoEm.clear(); _mudouEm.clear(); _sinc.recarga.clear();
  Object.assign(_sinc, { desde: '', completaEm: 0, ultima: 0, emCurso: null, proxima: null, assin: {}, aoVivo: false });
  for (const k of Object.keys(_carregado)) delete _carregado[k];
  for (const k of Object.keys(STORE)) STORE[k] = [];
  _cacheMunicipio.clear();
  _listaAberta = null;
  agendarChange(['empresas', 'oportunidades', 'visitas', 'parceiros', 'carteiras', 'delegacoes', 'listas', 'listaStatus', 'usuarios', 'alteracoes', 'teses', 'grupos', 'tarefasGestor']);
}

// ------------------------------------------------------------ erros do banco/Auth
const RE_REDE = /failed to fetch|networkerror|network request failed|load failed|fetch failed|timeout|ecconn|enotfound|socket/i;
const TEXTO_MOTIVO = {
  ganho_so_gestor: 'Só o gestor pode reabrir ou excluir um contrato fechado (Ganho).',
  transferir_so_gestor: 'Só o gestor pode transferir empresas.',
  listas_so_gestor: 'Só o gestor distribui, reativa ou importa listas.',
  cliente_em_atendimento: 'Este cliente já está sendo trabalhado por outro executivo. Fale com o gestor para alinhar.',
  conflito_so_gestor: 'Este CNPJ já está em outra carteira. Só o gestor decide conflito de CNPJ: avise o gestor.',
  comissao_so_gestor: 'Só o gestor altera % de comissão ou de honorário.',
  motivo_obrigatorio: 'Informe o motivo.',
  cobranca_so_pelo_botao: 'Use o botão "Cobrar" para registrar a cobrança.',
  usuarios_so_gestor: 'Só o gestor gerencia usuários.',
  assistente_nao_conclui: 'A assistente não conclui tarefas; quem conclui é o executivo.',
  executivo_so_conclui: 'Você só pode concluir a tarefa (com comentário).',
};
function ehErroRede(e) {
  if (!e) return false;
  if (globalThis.navigator && globalThis.navigator.onLine === false) return true;
  const msg = String(e.message || e);
  return (!e.code || e.code === '' || e.name === 'TypeError' || e.name === 'AuthRetryableFetchError') && RE_REDE.test(msg);
}
function traduzirErro(e, { escrita = false, acao = '' } = {}) {
  if (e instanceof ErroCRM) return e;
  const code = String(e?.code ?? '');
  const msg = String(e?.message || '');
  const det = String(e?.details || '');
  const motivo = /^[a-z_]+$/.test(msg) ? msg : null;
  if (ehErroRede(e)) {
    if (_estado.estado === 'carregando') setMensagem(MSG_SEM_REDE_CARGA);
    else if (_estado.estado === 'pronto') setEstado('offline', { mensagem: MSG_OFFLINE });
    return new ErroCRM('offline', 'Sem conexão – alterações bloqueadas.');
  }
  if (code === 'PGRST301' || code === 'PGRST302' || /jwt expired|invalid jwt|jwt.*(malformed|invalid)/i.test(msg)) {
    return new ErroCRM('sem_permissao', 'Sua sessão expirou. Entre novamente.', { motivo: 'sessao_expirada' });
  }
  if (code === '42501') {
    const texto = det || (motivo && TEXTO_MOTIVO[motivo]) || (escrita ? 'Você não tem permissão para esta ação.' : 'Sem permissão para acessar estes dados.');
    return new ErroCRM('sem_permissao', texto, motivo ? { motivo } : {});
  }
  if (code === '23505') {
    if (/empresas_cnpj_na_carteira/.test(msg + det)) return new ErroCRM('cnpj_duplicado', 'Este CNPJ já está cadastrado nesta carteira.');
    if (/empresas_cnpj_oficial/.test(msg + det)) return new ErroCRM('conflito_cnpj', 'Este CNPJ já está em outra carteira.', { uid: null, empresaId: null });
    return new ErroCRM('validacao', 'Registro duplicado.', { campos: {} });
  }
  if (code === '23503') {
    if (acao === 'delete') return new ErroCRM('tem_vinculos', 'Há registros vinculados; não é possível excluir.', {});
    return new ErroCRM('validacao', 'Referência inválida (registro de outra carteira ou removido).', { campos: {} });
  }
  if (['23514', '23502', '22P02', '22007', '22008', '22001', '22023', '22003'].includes(code)) {
    return new ErroCRM('validacao', det || (motivo ? msg : 'Dados recusados pelo banco: ' + msg), { campos: {}, motivo: motivo || undefined });
  }
  if (code === 'P0002' || code === 'PGRST116') return new ErroCRM('nao_encontrado', det || 'Registro não encontrado.');
  if (code === 'P0001') return new ErroCRM('validacao', det || msg, { campos: {}, motivo: motivo || undefined });
  if (code === '429' || e?.status === 429 || /rate limit|too many requests/i.test(msg) || code === '53400' || code === '54000' || code === '53100') {
    return new ErroCRM('limite', 'Limite do servidor atingido. Aguarde um pouco e tente de novo.');
  }
  if (code === '57014' && !escrita) return new ErroCRM('desconhecido', 'A consulta demorou demais. Escreva mais letras do nome ou use os filtros.');
  return new ErroCRM('desconhecido', 'Erro inesperado' + (msg ? ': ' + msg : '.'));
}
const falhou = (r) => r && r.error;

// ------------------------------------------------------------ escrita (fila por caminho)
function guardaEscrita() {
  if (!_sb || !_me || _estado.estado === 'sem_acesso' || _estado.estado === 'sem_login') {
    throw new ErroCRM('sem_permissao', 'Entre com seu e-mail e senha para alterar dados.');
  }
  if (_estado.estado === 'offline') throw new ErroCRM('offline', 'Sem conexão – alterações bloqueadas.');
  if (_estado.estado === 'somente_leitura') throw new ErroCRM('somente_leitura', 'Você está em modo somente leitura.');
}
function enfileirar(path, fn) {
  const ant = _filas.get(path) || Promise.resolve();
  const prox = ant.catch(() => {}).then(fn);
  _filas.set(path, prox);
  prox.finally(() => { if (_filas.get(path) === prox) _filas.delete(path); }).catch(() => {});
  return prox;
}
const ehAssistente = () => !!(_me && _me.papel === 'assistente');
// Alçadas da assistente (decisão do gestor): cria/edita empresas, oportunidades, visitas e parceiros de qualquer
// carteira, move o funil até Negociação, marca Perdido e descarta das Listas (com motivo). Só o gestor: Ganho,
// % de comissão/honorário, valores de contrato fechado, transferir, distribuir, conflito de CNPJ, usuários e exclusões.
// O banco trava tudo isso (crm_alcada_assistente); aqui é só para a mensagem sair antes e mais clara.
const ERRO_ASSISTENTE = (acao = 'fazer isso', motivo = 'alcada_assistente') =>
  new ErroCRM('sem_permissao', `A assistente não pode ${acao}; peça ao gestor.`, { motivo });
const MIN_MOTIVO = 5;
const motivoOk = (t) => str(t).length >= MIN_MOTIVO;
function guardaDados() { guardaEscrita(); }
// limpa undefined/NaN e campos "_"
function limparGravacao(v) {
  if (v === undefined) return null;
  if (Array.isArray(v)) return v.map(limparGravacao);
  if (v && typeof v === 'object') {
    const o = {};
    for (const k of Object.keys(v)) { if (k.startsWith('_')) continue; o[k] = limparGravacao(v[k]); }
    return o;
  }
  if (typeof v === 'number' && !Number.isFinite(v)) return 0;
  return v;
}
function copiar(v) {
  if (Array.isArray(v)) return v.map(copiar);
  if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) o[k] = copiar(v[k]); return o; }
  return v;
}
// acao: 'set' (criar) | 'update' | 'delete'
async function escrever(path, acao, dados) {
  guardaEscrita();
  if (ehAssistente() && acao === 'delete') throw ERRO_ASSISTENTE('excluir registros', 'excluir_so_gestor'); // o banco também barra
  const a = alvo(path);
  const limpo = dados === undefined ? undefined : limparGravacao(dados);
  const ger = _geracao;
  return enfileirar(path, async () => {
    guardaEscrita();
    const T = _sb.from(a.tabela);
    let r;
    try {
      if (acao === 'set') {
        const row = { ...paraLinha(a.tabela, limpo), id: a.id };
        if (a.carteira) row.carteira_id = a.carteira;
        r = await T.insert(row).select();
      } else if (acao === 'update') {
        r = await T.update(paraLinha(a.tabela, limpo)).eq('id', a.id).select();
      } else {
        r = await T.delete().eq('id', a.id).select('id');
      }
    } catch (e) { throw traduzirErro(e, { escrita: true, acao }); }
    if (falhou(r)) throw traduzirErro(r.error, { escrita: true, acao });
    if (ger !== _geracao) return;
    const linhas = Array.isArray(r.data) ? r.data : [];
    if (acao === 'delete') {
      if (!linhas.length && _tab[a.tabela]?.has(a.id)) throw new ErroCRM('sem_permissao', 'Você não tem permissão para excluir este registro.');
      removerLinha(a.tabela, a.id);
      return;
    }
    if (!linhas.length) {
      throw acao === 'update' && !_tab[a.tabela]?.has(a.id)
        ? new ErroCRM('nao_encontrado', 'Registro não encontrado.')
        : new ErroCRM('sem_permissao', 'Você não tem permissão para alterar este registro.');
    }
    aplicarLinha(a.tabela, linhas[0]);
  });
}
async function rpc(nome, args, { escrita = true } = {}) {
  if (!_sb) throw new ErroCRM('sem_permissao', 'Entre com seu e-mail e senha.');
  let r;
  try { r = await _sb.rpc(nome, args); } catch (e) { throw traduzirErro(e, { escrita }); }
  if (falhou(r)) throw traduzirErro(r.error, { escrita });
  return r.data;
}
const novoId = () => globalThis.crypto.randomUUID();
const agoraISO = () => new Date().toISOString();
const carimboNovo = () => { const t = agoraISO(); return { criadoEm: t, atualizadoEm: t, criadoPor: _me.id, atualizadoPor: _me.id }; };
const carimboEdicao = () => ({ atualizadoEm: agoraISO(), atualizadoPor: _me.id });
function diferencas(item, novo, campos) {
  const out = {};
  for (const c of campos) if (JSON.stringify(item[c] ?? null) !== JSON.stringify(novo[c] ?? null)) out[c] = novo[c];
  return out;
}
function semInternos(dados) {
  const o = {};
  for (const k of Object.keys(dados || {})) if (!k.startsWith('_') && dados[k] !== undefined) o[k] = dados[k];
  return o;
}
const verTudo = () => !!(_me && (_me.papel === 'gestor' || _me.papel === 'assistente'));
function podeCarteira(uid) {
  if (!_me) return false;
  return verTudo() || uid === _me.id;
}

// ============================================================ executivos
function perfilDe(uid) { return _tab.perfis.get(uid) || null; }
export function nomeExecutivo(uid) {
  if (!uid) return '';
  const c = _tab.carteiras.get(uid);
  if (c && c.apelido) return c.apelido;            // definido pelo gestor ("Renomear carteira")
  if (c && c.gerenciada) return c.nomeGravado || ('Carteira ' + String(uid).slice(-4));
  const p = perfilDe(uid);
  if (p && p.nome) return p.nome;
  if (p && p.email) return p.email;
  return 'Executivo ' + String(uid).slice(-4);
}
export function emailExecutivo(uid) { return (uid && perfilDe(uid)?.email) || ''; }
export function rotuloExecutivo(uid) {           // "Nome (e-mail)"; só e-mail se o nome cair no e-mail
  const n = nomeExecutivo(uid), em = emailExecutivo(uid);
  if (_tab.carteiras.get(uid)?.gerenciada) return `${n} (gerenciada)`;
  return em && n !== em ? `${n} (${em})` : n;
}
export function carteirasVisiveis() {
  return STORE.carteiras.map((c) => ({
    uid: c._id, nome: c.nome || nomeExecutivo(c._id), email: c.email || '', rotulo: rotuloExecutivo(c._id),
    gerenciada: c.gerenciada === true, tipo: c.tipo || '', ativo: c.ativo !== false,
  }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}
export function podeDefinirApelido() { return !!(_me && _me.isOwner); }
export async function definirApelido(nome, uid = null) {
  guardaDados();
  if (!_me.isOwner) throw new ErroCRM('sem_permissao', 'Só o gestor pode renomear carteiras.', { motivo: 'apelido_so_gestor' });
  const alvoUid = uid || _me.id;
  if (!_tab.carteiras.has(alvoUid)) throw new ErroCRM('nao_encontrado', 'Carteira não encontrada.');
  await escrever(`carteiras/${alvoUid}`, 'update', { apelido: str(nome, 40) });
}

// ============================================================ autenticação
const RE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function erroAuth(e) {
  if (ehErroRede(e)) return new ErroCRM('offline', 'Sem conexão. Verifique a internet e tente de novo.');
  const code = String(e?.code || ''), msg = String(e?.message || '');
  if (code === 'invalid_credentials' || /invalid login credentials/i.test(msg)) return new ErroCRM('credenciais_invalidas', 'E-mail ou senha incorretos.');
  if (code === 'email_not_confirmed' || /email not confirmed/i.test(msg)) return new ErroCRM('email_nao_confirmado', 'Confirme seu e-mail pelo link que enviamos antes de entrar.');
  if (code === 'weak_password' || /password should|weak password|at least \d+ char/i.test(msg)) return new ErroCRM('validacao', 'Senha fraca: use pelo menos 8 caracteres, com letras e números.', { campos: { senha: 'Senha fraca: use pelo menos 8 caracteres, com letras e números.' } });
  if (code === 'same_password' || /different from the old/i.test(msg)) return new ErroCRM('validacao', 'A nova senha deve ser diferente da atual.', { campos: { senha: 'A nova senha deve ser diferente da atual.' } });
  if (code === 'user_already_exists' || code === 'email_exists' || /already registered/i.test(msg)) return new ErroCRM('email_em_uso', 'Este e-mail já tem cadastro. Use "Esqueci a senha".');
  if (code === 'signup_disabled') return new ErroCRM('sem_permissao', 'Cadastro desativado. Peça ao gestor.');
  if (e?.status === 429 || /rate limit|too many/i.test(code + ' ' + msg)) return new ErroCRM('limite', 'Muitas tentativas. Aguarde alguns minutos e tente de novo.');
  if (code === 'session_not_found' || code === 'session_expired' || /auth session missing/i.test(msg)) return new ErroCRM('sem_permissao', 'O link expirou. Peça um novo em "Esqueci a senha".', { motivo: 'sessao_expirada' });
  return new ErroCRM('desconhecido', 'Não foi possível concluir' + (msg ? ': ' + msg : '.'));
}
function exigirCliente() { if (!_sb) throw new ErroCRM('sem_permissao', 'O CRM não está configurado (config.js).', { motivo: 'config_ausente' }); }
function validarCredenciais(email, senha, { nome = null } = {}) {
  const erros = {};
  if (!RE_EMAIL.test(str(email))) erros.email = 'Informe um e-mail válido.';
  if (typeof senha !== 'string' || senha.length < 8) erros.senha = 'A senha deve ter pelo menos 8 caracteres.';
  if (nome !== null && !str(nome)) erros.nome = 'Informe seu nome.';
  if (Object.keys(erros).length) throw new ErroCRM('validacao', 'Confira os campos destacados.', { campos: erros });
}
export function sessao() {
  if (!_sessao) return null;
  const p = _perfil;
  return {
    logado: true, recuperacao: _recuperacao,
    usuario: { id: _sessao.user?.id || '', email: (_sessao.user?.email || '').toLowerCase() },
    perfil: p ? { nome: p.nome || '', papel: p.papel, aprovado: p.aprovado === true, ativo: p.ativo !== false } : null,
    aguardandoAprovacao: !!(p && !p.aprovado && p.ativo !== false),
  };
}
export async function entrar(email, senha) {
  exigirCliente();
  if (!RE_EMAIL.test(str(email)) || !senha) throw new ErroCRM('validacao', 'Informe e-mail e senha.', { campos: { email: !RE_EMAIL.test(str(email)) ? 'Informe um e-mail válido.' : undefined, senha: !senha ? 'Informe a senha.' : undefined } });
  let r;
  try { r = await _sb.auth.signInWithPassword({ email: str(email).toLowerCase(), password: senha }); } catch (e) { throw erroAuth(e); }
  if (r.error) throw erroAuth(r.error);
  await iniciarSessao(r.data.session);
  return sessao();
}
export async function sair() {
  if (!_sb) return;
  try { await _sb.auth.signOut({ scope: 'local' }); } catch (e) { /* encerra local mesmo assim */ }
  await encerrarSessao();
}
export async function cadastrar(email, senha, nome) {
  if (email && typeof email === 'object') ({ email, senha, nome } = email);
  exigirCliente();
  validarCredenciais(email, senha, { nome: nome ?? '' });
  let r;
  try {
    r = await _sb.auth.signUp({ email: str(email).toLowerCase(), password: senha, options: { data: { nome: str(nome, 80) }, emailRedirectTo: urlSite() } });
  } catch (e) { throw erroAuth(e); }
  if (r.error) throw erroAuth(r.error);
  const u = r.data?.user;
  if (u && Array.isArray(u.identities) && u.identities.length === 0) throw new ErroCRM('email_em_uso', 'Este e-mail já tem cadastro. Use "Esqueci a senha".');
  if (r.data?.session) await iniciarSessao(r.data.session);
  return { precisaConfirmarEmail: !r.data?.session, mensagem: r.data?.session
    ? 'Cadastro feito. Aguarde a aprovação do gestor.'
    : 'Enviamos um link de confirmação para o seu e-mail. Depois de confirmar, aguarde a aprovação do gestor.' };
}
export async function recuperarSenha(email) {
  exigirCliente();
  if (!RE_EMAIL.test(str(email))) throw new ErroCRM('validacao', 'Informe um e-mail válido.', { campos: { email: 'Informe um e-mail válido.' } });
  let r;
  marcaRecuperacao(true);
  try { r = await _sb.auth.resetPasswordForEmail(str(email).toLowerCase(), { redirectTo: urlSite() }); } catch (e) { throw erroAuth(e); }
  if (r.error) throw erroAuth(r.error);
  return { mensagem: 'Se o e-mail estiver cadastrado, você vai receber um link para criar uma nova senha.' };
}
export async function redefinirSenha(novaSenha) {
  exigirCliente();
  if (typeof novaSenha !== 'string' || novaSenha.length < 8) throw new ErroCRM('validacao', 'A senha deve ter pelo menos 8 caracteres.', { campos: { senha: 'A senha deve ter pelo menos 8 caracteres.' } });
  if (!_sessao) throw new ErroCRM('sem_permissao', 'O link expirou. Peça um novo em "Esqueci a senha".', { motivo: 'sessao_expirada' });
  let r;
  try { r = await _sb.auth.updateUser({ password: novaSenha }); } catch (e) { throw erroAuth(e); }
  if (r.error) throw erroAuth(r.error);
  const eraRecuperacao = _recuperacao, eraConvite = _convite;
  _recuperacao = false; _convite = false;
  marcaRecuperacao(false);
  if (eraRecuperacao) await iniciarSessao(_sessao, { forcar: true });
  return { mensagem: eraConvite ? 'Senha criada. Bem-vindo ao CKS4!' : 'Senha alterada.' };
}
export async function alterarMeuNome(nome) {
  guardaEscrita();
  const n = str(nome, 80);
  if (!n) throw new ErroCRM('validacao', 'Informe seu nome.', { campos: { nome: 'Informe seu nome.' } });
  const r = await _sb.from('perfis').update({ nome: n }).eq('id', _me.id).select();
  if (falhou(r)) throw traduzirErro(r.error, { escrita: true });
  if (r.data?.[0]) aplicarLinha('perfis', r.data[0]);
}

// ------------------------------------------------------------ usuários (gestor)
function usuarioDePerfil(p) {
  return { id: p.id, nome: p.nome || '', email: p.email || '', papel: p.papel, ativo: p.ativo !== false, aprovado: p.aprovado === true,
    criadoEm: p.criado_em || '', aprovadoEm: p.aprovado_em || '', temCarteira: _tab.carteiras.has(p.id) };
}
const PAPEIS_OK = (p) => PAPEIS_USUARIO.includes(p);
export async function listarUsuarios() {
  if (!_me || !verTudo()) throw new ErroCRM('sem_permissao', 'Só o gestor e a assistente veem os usuários.', { motivo: 'usuarios_so_gestor' });
  const r = await _sb.from('perfis').select('*').order('criado_em');
  if (falhou(r)) throw traduzirErro(r.error);
  for (const p of r.data || []) _tab.perfis.set(p.id, p);
  reconstruir('perfis');
  return STORE.usuarios.slice();
}
function exigirGestorUsuarios() {
  guardaEscrita();
  if (!_me.isOwner) throw new ErroCRM('sem_permissao', 'Só o gestor gerencia usuários.', { motivo: 'usuarios_so_gestor' });
}
async function aposMudarUsuario(p) {
  if (p && p.id) _tab.perfis.set(p.id, p);
  await recarregarTabela('carteiras');
  reconstruir('perfis');
  return p ? usuarioDePerfil(p) : null;
}
export async function aprovarUsuario(id, papel = 'executivo') {
  exigirGestorUsuarios();
  if (!PAPEIS_OK(papel)) throw new ErroCRM('validacao', 'Papel inválido.', { campos: { papel: 'Papel inválido.' } });
  return aposMudarUsuario(await rpc('aprovar_usuario', { p_usuario: id, p_papel: papel }));
}
export async function definirPapel(id, papel) {
  exigirGestorUsuarios();
  if (!PAPEIS_OK(papel)) throw new ErroCRM('validacao', 'Papel inválido.', { campos: { papel: 'Papel inválido.' } });
  return aposMudarUsuario(await rpc('definir_papel', { p_usuario: id, p_papel: papel }));
}
export async function desativarUsuario(id, ativo = false) {
  exigirGestorUsuarios();
  return aposMudarUsuario(await rpc('desativar_usuario', { p_usuario: id, p_ativo: ativo === true }));
}

// ============================================================ sessão -> carga -> realtime
const TABELAS_CARGA = () => ['perfis', 'carteiras', 'parceiros', 'teses', 'empresas', 'oportunidades', 'oportunidade_teses', 'oportunidade_participantes',
  'visitas', 'delegacoes', ...(verTudo() ? ['listas'] : [])];
async function selecionarTudo(tabela, filtro = null, ordem = 'id') {
  const todos = [];
  const PAG = 1000;
  for (let de = 0; ; de += PAG) {
    let q = _sb.from(tabela).select('*');
    if (filtro) for (const [c, v] of Object.entries(filtro)) q = q.eq(c, v);
    const r = await q.order(ordem).range(de, de + PAG - 1);
    if (falhou(r)) throw r.error;
    const d = r.data || [];
    todos.push(...d);
    if (d.length < PAG) break;
  }
  return todos;
}
async function recarregarTabela(tabela) {
  const linhas = await selecionarTudo(tabela);
  const m = tabela === 'perfis' ? _tab.perfis : _tab[tabela];
  m.clear();
  for (const row of linhas) {
    if (tabela === 'perfis') m.set(row.id, row);
    else if (tabela === 'carteiras') m.set(row.id, itemCarteira(row));
    else m.set(String(row.id), deLinha(tabela, row));
  }
  if (tabela !== 'perfis') _carregado[tabela] = true;
  reconstruir(tabela === 'perfis' ? 'perfis' : tabela);
  if (tabela === 'perfis') reconstruir('carteiras');
}
function evento(tabela, payload) {
  if (_buffer) { _buffer.push([tabela, payload]); return; }
  const tipo = payload.eventType || payload.type;
  if (tipo === 'DELETE') removerLinha(tabela, payload.old?.id);
  else {
    aplicarLinha(tabela, payload.new);
    if (TABELAS_ALTERACOES.includes(tabela) && ehPerfilAssistente(payload.new?.atualizado_por)) agendarAlteracoes();
  }
}

// ------------------------------------------------------------ alterações feitas pela assistente (auditoria)
// STORE.alteracoes = o que a assistente mudou na carteira de quem está logado e ainda não foi marcado como visto
// (bloco "Alterações na sua carteira" do Início). O gestor consulta tudo com listarAlteracoesAssistente().
const TABELAS_ALTERACOES = ['empresas', 'oportunidades', 'visitas', 'oportunidade_teses', 'oportunidade_participantes'];
let _timerAlt = null, _seqAlt = 0;
function ehPerfilAssistente(uid) { const p = uid && _tab.perfis.get(uid); return !!(p && p.papel === 'assistente'); }
const camelObj = (o) => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).map(([k, v]) => [camel(k), v]));
function normAlteracao(a) {
  const depois = camelObj(a?.dados?.depois), antes = camelObj(a?.dados?.antes);
  return {
    id: Number(a?.id) || 0, em: str(a?.em), por: a?.por || null, porNome: str(a?.por_nome), tabela: str(a?.tabela), registroId: str(a?.registro_id),
    acao: str(a?.acao).replace(/^assistente:/, ''), carteira: a?.carteira_id || null, vistoEm: str(a?.visto_em),
    campos: Object.keys(depois), antes, depois,
  };
}
function agendarAlteracoes() {
  if (_timerAlt || !_me || ehAssistente()) return;
  _timerAlt = setTimeoutUnref(() => { _timerAlt = null; carregarAlteracoes().catch(() => {}); }, 300);
}
export async function carregarAlteracoes() {
  if (!_sb || !_me || ehAssistente()) { STORE.alteracoes = []; return []; }
  const ger = _geracao, seq = ++_seqAlt;
  const d = await rpc('alteracoes_assistente', { p_carteira: _me.id, p_so_nao_vistas: true, p_limite: 50 }, { escrita: false });
  if (ger !== _geracao || seq !== _seqAlt) return STORE.alteracoes;   // chegou resposta mais nova (ou "marcar como visto") no meio
  STORE.alteracoes = (Array.isArray(d) ? d : []).map(normAlteracao);
  agendarChange('alteracoes');
  return STORE.alteracoes;
}
export async function marcarAlteracoesVistas(ate = null) {
  guardaEscrita();
  if (ehAssistente()) throw ERRO_ASSISTENTE('marcar alterações como vistas');
  const lim = ate ?? (STORE.alteracoes.length ? Math.max(...STORE.alteracoes.map((a) => a.id)) : null);
  if (lim === null) return 0;
  _seqAlt++;
  const n = await rpc('marcar_alteracoes_vistas', { p_ate: lim });
  _seqAlt++;
  STORE.alteracoes = STORE.alteracoes.filter((a) => a.id > lim);
  agendarChange('alteracoes');
  return Number(n) || 0;
}
// Gestor: filtro "Feito pela assistente" (todas as carteiras ou uma). Executivo: só a dele.
export async function listarAlteracoesAssistente({ carteira = null, limite = 200 } = {}) {
  if (!_sb || !_me) throw new ErroCRM('sem_permissao', 'Entre com seu e-mail e senha.');
  if (ehAssistente()) throw ERRO_ASSISTENTE('consultar a auditoria', 'auditoria_so_gestor');
  const d = await rpc('alteracoes_assistente', { p_carteira: carteira || null, p_so_nao_vistas: false, p_limite: limite }, { escrita: false });
  return (Array.isArray(d) ? d : []).map(normAlteracao);
}
// Selo "Alterado por <assistente> em dd/mm": última gravação do registro foi da assistente.
export function alteracaoAssistente(item) {
  if (!item || !item.atualizadoPor || !_me || item.atualizadoPor === _me.id) return null;
  const p = _tab.perfis.get(item.atualizadoPor);
  if (!p || p.papel !== 'assistente') return null;
  return { nome: p.nome || p.email || 'Assistente', em: item.atualizadoEm || '' };
}
function assinarRealtime() {
  if (_canal) { try { _sb.removeChannel(_canal); } catch (e) { /* ok */ } }
  const ger = _geracao;
  let ch = _sb.channel('crm-' + _me.id + '-' + ger);
  for (const t of TABELAS_CARGA()) ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, (p) => { if (ger === _geracao) evento(t, p); });
  let jaInscrito = false;
  _canal = ch.subscribe((status) => {
    if (ger !== _geracao) return;
    _sinc.aoVivo = status === 'SUBSCRIBED';
    if (status === 'SUBSCRIBED') {
      if (jaInscrito || !_buffer) sincronizarVisivel().catch(() => {});   // reconectou: pega o que perdeu
      jaInscrito = true;
      if (_estado.estado === 'offline' && !(globalThis.navigator && globalThis.navigator.onLine === false)) setEstado('pronto', { mensagem: '' });
    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
      if (_estado.estado === 'pronto') setMensagem('Atualização ao vivo interrompida; reconectando…');
    }
  });
}
function verificarMeuPerfil(row) {
  const antes = _perfil;
  _perfil = row;
  if (!antes) return;
  if (antes.papel !== row.papel || antes.aprovado !== row.aprovado || antes.ativo !== row.ativo) {
    setTimeoutUnref(() => { if (_sessao) iniciarSessao(_sessao, { forcar: true }).catch(() => {}); }, 0);
  }
}
// acompanha o próprio perfil enquanto aguarda aprovação (entra sozinho quando o gestor aprovar)
function vigiarPerfil(uid) {
  if (_canalPerfil) { try { _sb.removeChannel(_canalPerfil); } catch (e) { /* ok */ } }
  const ger = _geracao;
  _canalPerfil = _sb.channel('perfil-' + uid + '-' + ger)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'perfis', filter: `id=eq.${uid}` }, (p) => {
      if (ger !== _geracao) return;
      const row = p.new || {};
      if (row.aprovado && row.ativo) iniciarSessao(_sessao, { forcar: true }).catch(() => {});
    })
    .subscribe();
}

async function iniciarSessao(session, { forcar = false } = {}) {
  if (!session || !session.user) { await encerrarSessao(); return; }
  if (!forcar && _bootUid === session.user.id && _bootPromise) { _sessao = session; return _bootPromise; }
  _bootUid = session.user.id;
  _sessao = session;
  _bootPromise = (async () => {
    await pararAssinaturas();
    _geracao++;
    const ger = _geracao;
    limparTudo();
    _me = null; _perfil = null; _jaPronto = false;
    if (_recuperacao) { setEstado('redefinir_senha', _convite ? { mensagem: 'Crie a sua senha para acessar o CRM.', motivo: 'convite' } : { mensagem: 'Crie uma nova senha.', motivo: 'redefinir_senha' }); return; }
    setEstado('carregando', { lento: false, mensagem: '' });
    armarTimerLento();
    const uid = session.user.id;
    let r;
    try { r = await _sb.from('perfis').select('*').eq('id', uid).maybeSingle(); } catch (e) { r = { error: e }; }
    if (ger !== _geracao) return;
    if (falhou(r)) { const er = traduzirErro(r.error); if (er.code !== 'offline') setEstado('sem_acesso', { mensagem: er.message, motivo: 'erro' }); else agendarRetentativa(); return; }
    const p = r.data;
    if (!p) { setEstado('sem_acesso', { mensagem: 'Seu perfil ainda não foi criado. Saia e entre de novo; se continuar, avise o gestor.', motivo: 'sem_perfil' }); return; }
    _perfil = p;
    _tab.perfis.set(p.id, p);
    if (p.ativo === false) { setEstado('sem_acesso', { mensagem: 'Seu acesso foi desativado pelo gestor.', motivo: 'inativo' }); return; }
    if (!p.aprovado) {
      setEstado('sem_acesso', { mensagem: 'Cadastro recebido. Aguarde o gestor aprovar o seu acesso; esta tela atualiza sozinha.', motivo: 'aguardando_aprovacao' });
      vigiarPerfil(uid);
      return;
    }
    _me = { id: uid, isOwner: p.papel === 'gestor', papel: p.papel, email: (p.email || session.user.email || '').toLowerCase(), nome: p.nome || '' };
    try { _onStatus(estado()); } catch (e) { /* UI */ }
    await carregarTudo(ger);
  })();
  return _bootPromise;
}
async function carregarTudo(ger) {
  _buffer = [];
  assinarRealtime();
  try {
    const tabelas = TABELAS_CARGA();
    const marco = pontoDePartida(ger);   // junto com a carga: a partir daqui só vem o que mudar
    const res = await Promise.all(tabelas.map((t) => selecionarTudo(t)));
    await marco;
    if (ger !== _geracao) return;
    tabelas.forEach((t, i) => {
      const m = t === 'perfis' ? _tab.perfis : _tab[t];
      m.clear();
      for (const row of res[i]) {
        if (t === 'perfis') m.set(row.id, row);
        else if (t === 'carteiras') m.set(row.id, itemCarteira(row));
        else m.set(String(row.id), deLinha(t, row));
      }
      if (t !== 'perfis') _carregado[t] = true;
    });
    if (!verTudo()) _carregado.listas = true;
    const pend = _buffer || [];
    _buffer = null;
    for (const [t, p] of pend) evento(t, p);
    for (const t of [...tabelas, 'perfis']) reconstruir(t === 'perfis' ? 'perfis' : t);
    reconstruir('carteiras');
    if (_timerLento) { clearTimeout(_timerLento); _timerLento = null; }
    setEstado('pronto', { mensagem: '' });
    armarResync();
    carregarAlteracoes().catch(() => {});
    carregarGrupos().catch(() => {});
    carregarTarefasGestor().catch(() => {});
  } catch (e) {
    _buffer = null;
    if (ger !== _geracao) return;
    const er = traduzirErro(e);
    if (er.code === 'offline') agendarRetentativa();
    else setMensagem('Erro ao carregar dados: ' + er.message);
  }
}
function agendarRetentativa() {
  setMensagem(MSG_SEM_REDE_CARGA);
  const ger = _geracao;
  setTimeoutUnref(() => { if (ger === _geracao && _sessao && !_jaPronto) iniciarSessao(_sessao, { forcar: true }).catch(() => {}); }, 5000);
}
function armarTimerLento() {
  if (_timerLento) clearTimeout(_timerLento);
  _timerLento = setTimeoutUnref(() => {
    _timerLento = null;
    if (_estado.estado === 'carregando') setEstado('carregando', { lento: true, mensagem: MSG_LENTO });
  }, 10000);
}
// ------------------------------------------------------------ atualização periódica
// O tempo real entrega quase tudo na hora. De tempos em tempos o site pergunta ao banco "o que mudou desde a última vez?" (RPC mudancas,
// menos de 1 KB quando nada mudou) e confere a quantidade de registros; só relê uma tabela inteira se a conta não bater.
// Com a aba escondida não pergunta nada; ao voltar, atualiza na hora. Releitura completa: ao entrar e a cada 6 horas.
const PASSO_MS = 5 * 60 * 1000, PASSO_SEM_AO_VIVO_MS = 60 * 1000, COMPLETA_MS = 6 * 3600 * 1000, COMPLETA_SEM_RPC_MS = 30 * 60 * 1000, VOLTA_ABA_MS = 60 * 1000, RECARGA_MIN_MS = 10 * 60 * 1000;
const abaOculta = () => !!(globalThis.document && globalThis.document.visibilityState === 'hidden');
function armarResync() {
  if (_timerResync) clearInterval(_timerResync);
  _timerResync = setInterval(() => {
    const passo = _sinc.semRpc ? (_sinc.aoVivo ? COMPLETA_SEM_RPC_MS : PASSO_MS) : (_sinc.aoVivo ? PASSO_MS : PASSO_SEM_AO_VIVO_MS);
    if (!abaOculta() && Math.abs(Date.now() - _sinc.ultima) >= passo - 2000) ressincronizar().catch(() => {});
  }, 30 * 1000);
  if (_timerResync && typeof _timerResync.unref === 'function') _timerResync.unref();
}
// aba escondida: deixa para quando a pessoa voltar
function sincronizarVisivel() {
  if (abaOculta()) { _sinc.ultima = 0; return Promise.resolve(); }
  return ressincronizar();
}
async function chamarMudancas(desde) {
  const r = await _sb.rpc('mudancas', { p_desde: desde, p_lista: _listaAberta || null });
  if (falhou(r)) {
    if (r.error.code === 'PGRST202' || r.error.code === '42883') { _sinc.semRpc = true; return null; }   // banco ainda sem a migração: modo antigo
    throw r.error;
  }
  _sinc.semRpc = false;
  return r.data;
}
// guarda a hora DO BANCO em que a carga começou (o relógio do aparelho não importa)
async function pontoDePartida(ger) {
  const t0 = Date.now();
  let d = null;
  try { d = await chamarMudancas(null); } catch (e) { d = null; }   // sem rede: a própria carga avisa
  if (ger !== _geracao) return;
  _sinc.completaEm = _sinc.ultima = Date.now();
  _sinc.desde = d?.agora ? new Date(Date.parse(d.agora) - (Date.now() - t0)).toISOString() : '';
  _sinc.assin = d?.assinaturas || {};
}
export function ressincronizar({ completa = false } = {}) {
  if (!_sb || !_me) return Promise.resolve();
  if (_sinc.emCurso) {   // já há uma em andamento: esta espera e roda uma (só uma) depois, para não perder o que mudou nesse meio
    if (!_sinc.proxima) { const ger = _geracao; _sinc.proxima = _sinc.emCurso.catch(() => {}).then(() => { if (ger !== _geracao) return undefined; _sinc.proxima = null; return ressincronizar({ completa }); }); }
    return _sinc.proxima;
  }
  const p = rodarSincronizacao(completa).finally(() => { if (_sinc.emCurso === p) _sinc.emCurso = null; });
  _sinc.emCurso = p;
  return p;
}
async function rodarSincronizacao(completa) {
  const ger = _geracao;
  _sinc.ultima = Date.now();
  try {
    let feita = false;
    if (!completa && !_sinc.semRpc && _sinc.desde && Math.abs(Date.now() - _sinc.completaEm) < COMPLETA_MS) feita = await sincronizarMudancas(ger);
    if (ger !== _geracao) return;
    if (!feita) {
      await pontoDePartida(ger);
      for (const t of TABELAS_CARGA()) { if (ger !== _geracao) return; await recarregarTabela(t); }
      if (_listaAberta && ger === _geracao) await carregarStatusLista(_listaAberta);
      if (ger === _geracao) { await carregarAlteracoes().catch(() => {}); carregarGrupos().catch(() => {}); carregarTarefasGestor().catch(() => {}); }
    }
    if (ger !== _geracao) return;
    if (_estado.estado === 'offline') setEstado('pronto', { mensagem: '' });
    else if (_estado.mensagem && (_sinc.aoVivo || !/ao vivo/.test(_estado.mensagem))) setMensagem('');
  } catch (e) {
    if (ger !== _geracao) return;
    const x = traduzirErro(e);
    if (_estado.estado === 'offline' && x?.code !== 'offline') setEstado('pronto', { mensagem: x?.message || '' });   // a rede voltou; o problema é outro
    // desativado (ou acesso retirado) com o tempo real caído: refaz a entrada, que esvazia a tela e avisa
    if (x?.extra?.motivo === 'sem_acesso' && _sessao) await iniciarSessao(_sessao, { forcar: true }).catch(() => {});
  }
}
// aplica só o que mudou; devolve false se o banco ainda não tem a função
async function sincronizarMudancas(ger) {
  const seq0 = _seqMud;
  const d = await chamarMudancas(_sinc.desde);
  if (ger !== _geracao) return true;
  if (!d) return false;
  const mexidasAqui = new Set([..._mudouEm].filter(([, q]) => q > seq0).map(([t]) => t));   // mudou aqui enquanto a resposta vinha
  const linhas = d.linhas || {}, mudadas = new Set(), recarregar = new Set(d.cheias || []);
  const vem = (t, id) => (linhas[t] || []).some((r) => String(r.id) === id);
  const mapa = (t) => _tab[t];
  const tirar = (t, id) => {
    if (vem(t, id) || !mapa(t)?.has(id)) return;
    mapa(t).delete(id); marcarMudanca(t, id); mudadas.add(t);
    if (t === 'oportunidades') for (const f of FILHAS_OP) for (const [k, v] of _tab[f]) if (v.oportunidadeId === id) { _tab[f].delete(k); marcarMudanca(f, k); }
  };
  // excluído por outra pessoa
  for (const [t, ids] of Object.entries(d.excluidos || {})) for (const id of ids) tirar(t, String(id));
  // empresa transferida para outra carteira: sai com tudo o que pende dela
  for (const id of d.sairam || []) {
    for (const t of ['oportunidades', 'visitas', 'delegacoes']) for (const [k, v] of [...mapa(t)]) if (v.empresaId === id) tirar(t, k);
    tirar('empresas', String(id));
  }
  let nomeProdutoMudou = false;
  for (const t of TABELAS_CARGA()) {
    for (const row of linhas[t] || []) {
      const id = String(row.id);
      if ((_removidoEm.get(t + '|' + id) || 0) > seq0) continue;               // excluído aqui enquanto a resposta vinha
      const ant = mapa(t).get(t === 'perfis' ? row.id : id);
      if (t === 'perfis') {
        if (ant && JSON.stringify(ant) === JSON.stringify(row)) continue;
        mapa(t).set(row.id, { ...row }); mudadas.add(t);
        if (_me && row.id === _me.id) verificarMeuPerfil(row);
        continue;
      }
      const novo = t === 'carteiras' ? itemCarteira(row) : deLinha(t, row);
      // só vale se a linha mudou aqui enquanto a resposta vinha: a data é a do INÍCIO da gravação, e quem confirma por último pode ter data menor
      if (ant && mexidasAqui.has(t) && Date.parse(ant.atualizadoEm || 0) > Date.parse(novo.atualizadoEm || 0)) continue;
      if (ant && iguais(ant, novo)) continue;
      if (t === 'teses' && ant && (ant.nome !== novo.nome || ant.ordem !== novo.ordem)) nomeProdutoMudou = true;
      mapa(t).set(id, novo); mudadas.add(t);
      if (TABELAS_ALTERACOES.includes(t) && ehPerfilAssistente(row.atualizado_por)) agendarAlteracoes();
    }
  }
  if (nomeProdutoMudou) recarregar.add('oportunidades');   // renomear produto regrava o nome nas oportunidades sem mudar a data delas
  // confere a conta: diferença = perda de acesso ou algo que não passou pela auditoria -> relê só aquela tabela
  for (const t of TABELAS_CARGA()) {
    const n = d.contagem?.[t];
    if (typeof n !== 'number' || n === mapa(t).size || recarregar.has(t)) continue;
    if (mexidasAqui.has(t)) continue;                                          // a próxima confere
    const r = _sinc.recarga.get(t);                                            // já releu e a diferença é a mesma: não insiste toda hora
    if (r && r.n === n && r.tam === mapa(t).size && Date.now() - r.em < RECARGA_MIN_MS) continue;
    recarregar.add(t);
  }
  const ordem = ['perfis', 'carteiras', 'teses', ...TABELAS_CARGA()].filter((t, i, a) => mudadas.has(t) && !recarregar.has(t) && a.indexOf(t) === i);
  let opFeita = false;
  for (const t of ordem) {
    const ops = t === 'oportunidades' || FILHAS_OP.includes(t) || t === 'teses';
    if (ops && opFeita) continue;
    if (ops) opFeita = true;
    reconstruir(t);
    if (t === 'perfis') reconstruir('carteiras');
  }
  for (const t of recarregar) {
    if (ger !== _geracao) return true;
    if (!TABELAS_CARGA().includes(t)) continue;
    await recarregarTabela(t); _sinc.recarga.set(t, { em: Date.now(), n: d.contagem?.[t], tam: mapa(t).size });
  }
  if (ger !== _geracao) return true;
  const a = d.assinaturas || {}, ant = _sinc.assin;
  if (a.alteracoes !== ant.alteracoes) carregarAlteracoes().catch(() => {});
  if (a.grupos !== ant.grupos) carregarGrupos().catch(() => {});
  if (a.tarefasGestor !== ant.tarefasGestor) carregarTarefasGestor().catch(() => {});
  if (_listaAberta && a.listaStatus && a.listaStatus !== ant.listaStatus) await carregarStatusLista(_listaAberta);
  _sinc.assin = a;
  _sinc.desde = d.agora;
  return true;
}
function iguais(a, b) {
  const ks = Object.keys(b);
  return ks.length === Object.keys(a).length && ks.every((k) => a[k] === b[k] || JSON.stringify(a[k]) === JSON.stringify(b[k]));
}
async function pararAssinaturas() {
  for (const ch of [_canal, _canalLista, _canalPerfil]) if (ch) { try { await _sb.removeChannel(ch); } catch (e) { /* ok */ } }
  _canal = _canalLista = _canalPerfil = null;
  if (_timerResync) { clearInterval(_timerResync); _timerResync = null; }
}
async function encerrarSessao() {
  await pararAssinaturas();
  _geracao++;
  _sessao = null; _me = null; _perfil = null; _jaPronto = false; _recuperacao = false; _convite = false; _bootPromise = null; _bootUid = null;
  limparTudo();
  setEstado('sem_login', { mensagem: '', motivo: 'sem_login' });
}

// ============================================================ init
export async function init({ onChange, onStatus } = {}) {
  _onChange = typeof onChange === 'function' ? onChange : () => {};
  _onStatus = typeof onStatus === 'function' ? onStatus : () => {};
  if (_iniciado) return { me: me(), carteiras: STORE.carteiras };
  _iniciado = true;
  setEstado('carregando', { lento: false, mensagem: '' });
  try { _onStatus(estado()); } catch (e) { /* UI */ }
  try { _sb = await criarCliente(); } catch (e) { _sb = null; }
  if (!_sb) {
    setEstado('sem_acesso', { mensagem: 'O CRM não está configurado: preencha SUPABASE_URL e SUPABASE_ANON_KEY em config.js.', motivo: 'config_ausente' });
    return { me: null, carteiras: [] };
  }
  _sb.auth.onAuthStateChange((ev, session) => {
    // não chamar o Supabase dentro do callback (recomendação do supabase-js): agenda
    setTimeoutUnref(() => {
      if (ev === 'SIGNED_OUT') { // evento atrasado não pode derrubar um login novo: confere a sessão atual
        _sb.auth.getSession().then((r) => { if (!r?.data?.session && _sessao) encerrarSessao(); }).catch(() => {}); return; }
      if (ev === 'PASSWORD_RECOVERY') { if (session && !_recupTratada) { _recupTratada = true; _recuperacao = true; _sessao = session; setEstado('redefinir_senha', { mensagem: 'Crie uma nova senha.', motivo: 'redefinir_senha' }); } return; }
      if (ev === 'TOKEN_REFRESHED' || ev === 'USER_UPDATED') { if (session) _sessao = session; return; }
      if (ev === 'SIGNED_IN' && session && session.user?.id !== _bootUid) iniciarSessao(session).catch(() => {});
    }, 0);
  });
  // retorno de link de e-mail (confirmação de cadastro / recuperação de senha)
  if (_retornoUrl) {
    const recup = lerMarcaRecuperacao();
    if (_retornoUrl.convite) {
      const tk = _retornoUrl.convite.access_token, sub = lerJwt(tk)?.sub || '';
      let atual = null;
      try { atual = (await _sb.auth.getSession())?.data?.session || null; } catch (e) { atual = null; }
      let r = null;
      if (!jwtDeConvite(tk)) r = null;
      else if (atual && atual.user?.id !== sub) r = { outraConta: true };   // nunca troca, sem avisar, a conta já aberta
      else { try { r = await _sb.auth.setSession(_retornoUrl.convite); } catch (e) { r = { error: e }; } }
      const u = r?.data?.session?.user || r?.data?.user;
      if (r && !r.error && !r.outraConta && u && u.invited_at) { _convite = true; _recuperacao = true; _recupTratada = true; }
      else {
        if (r && !r.outraConta && !r.error && u) { try { await _sb.auth.signOut({ scope: 'local' }); } catch (e) { /* ok */ } }
        setEstado('sem_login', { motivo: 'sem_login', mensagem: r?.outraConta
          ? 'Este link de convite é de outra conta. Saia da conta atual e abra o link de novo.'
          : 'Não foi possível validar o convite (link expirado ou já usado). Clique em "Esqueci a senha" e informe o seu e-mail para criar a senha.' });
      }
    } else if (_retornoUrl.erro) {
      setEstado('sem_login', { mensagem: 'O link do e-mail é inválido ou expirou. Peça um novo.', motivo: 'sem_login' });
    } else if (_retornoUrl.code) {
      let r = null;
      try { r = await _sb.auth.exchangeCodeForSession(_retornoUrl.code); } catch (e) { r = { error: e }; }
      if (r && !r.error && r.data?.session) {
        if (r.data.redirectType === 'PASSWORD_RECOVERY' || recup) { _recuperacao = true; _recupTratada = true; }
      } else {
        setEstado('sem_login', { motivo: 'sem_login', mensagem: recup
          ? 'Abra o link de nova senha no MESMO aparelho e navegador em que pediu, ou peça um novo em "Esqueci a senha".'
          : 'E-mail confirmado. Entre com seu e-mail e senha.' });
      }
    }
  }
  // antes de saber se há sessão: quem entra pela tela de login (sem recarregar) também precisa do aviso de internet
  const g = globalThis;
  if (typeof g.addEventListener === 'function') {
    try {
      g.addEventListener('offline', () => { if (_estado.estado === 'pronto') setEstado('offline', { mensagem: MSG_OFFLINE }); });
      g.addEventListener('online', () => { if (_estado.estado === 'offline') { setEstado('pronto', { mensagem: '' }); ressincronizar().catch(() => {}); } });
    } catch (e) { /* ok */ }
  }
  const doc = g.document;
  if (doc && typeof doc.addEventListener === 'function') {
    doc.addEventListener('visibilitychange', () => { if (!abaOculta() && Math.abs(Date.now() - _sinc.ultima) > VOLTA_ABA_MS) ressincronizar().catch(() => {}); });
  }
  let session = null;
  try { const r = await _sb.auth.getSession(); session = r?.data?.session || null; } catch (e) { session = null; }
  if (!session) {
    if (_estado.estado !== 'sem_login') setEstado('sem_login', { mensagem: _estado.mensagem || '', motivo: 'sem_login' });
    return { me: null, carteiras: [] };
  }
  await iniciarSessao(session);
  return { me: me(), carteiras: STORE.carteiras };
}

// ============================================================ helpers de busca no STORE
const acharEmpresa = (id) => STORE.empresas.find((e) => e._id === id) || null;
const acharOportunidade = (id) => STORE.oportunidades.find((o) => o._id === id) || null;
const acharVisita = (id) => STORE.visitas.find((v) => v._id === id) || null;
const acharParceiro = (id) => STORE.parceiros.find((p) => p._id === id) || null;
function exigir(item, oque) {
  if (!item) throw new ErroCRM('nao_encontrado', `${oque} não encontrada(o).`);
  if (item._carteira && !podeCarteira(item._carteira)) throw new ErroCRM('sem_permissao', 'Sem permissão nesta carteira.');
  return item;
}

// ============================================================ permissões de integridade (B-1 / I-6)
export function podeVerTudo() { return verTudo(); }
export function podeEditar() {
  return !!(_me && _sb && !['sem_acesso', 'sem_login', 'somente_leitura', 'offline', 'redefinir_senha'].includes(_estado.estado));
}
// alçadas (a assistente opera, mas não fecha Ganho, não mexe em %, não exclui e não decide conflito)
export function podeMarcarGanho() { return !!(_me && !ehAssistente()); }
export function podeAlterarPercentuais() { return !!(_me && !ehAssistente()); }
export function podeExcluirRegistros() { return !!(_me && !ehAssistente()); }
export function podeDecidirConflito() { return !!(_me && !ehAssistente()); }
export function motivoMinimo() { return MIN_MOTIVO; }
export function podeCriar() { return podeEditar(); }
export function podeDelegar() { return !!(_me && verTudo() && _sb && !['sem_acesso', 'sem_login', 'offline'].includes(_estado.estado)); }
export function podeConcluirDelegacao(d) {
  if (!_me || !d || d.status !== 'aberta' || ehAssistente()) return false;
  return _me.isOwner || d._carteira === _me.id;
}
export function podeExcluirDelegacao() { return !!(_me && _me.isOwner); }
export function podeTransferir() { return !!(_me && _me.isOwner); }
export function podeGerenciarCarteiras() { return !!(_me && _me.isOwner); }
export function podeGerenciarUsuarios() { return !!(_me && _me.isOwner); }
export function podeExcluirParceiro() { return !!(_me && _me.isOwner); }
export function podeReabrirGanho() { return !!(_me && _me.isOwner); }
export function podeExcluirOportunidade(op) {
  if (!_me || !op) return false;
  if (ehAssistente()) return false;
  if (op.etapa === 'ganho' && !_me.isOwner) return false;
  return podeCarteira(op._carteira);
}
const erroGanho = (acao) => new ErroCRM('sem_permissao', `Só o gestor pode ${acao} um contrato fechado (Ganho).`, { motivo: 'ganho_so_gestor' });

// ============================================================ CNPJ
// cliente em atendimento: o CNPJ, a matriz/filial ou o grupo já tem conta rodando com outro executivo (quem decide é o banco)
const bloqueioDe = (d) => (d?.bloqueado ? { bloqueado: true, tipo: d.tipo || 'cnpj', atende: d.atende || 'outro executivo', texto: d.texto || TEXTO_MOTIVO.cliente_em_atendimento } : { bloqueado: false });
export async function checarConflitoCnpj(cnpj, idIgnorar = null, { carteira = null } = {}) {
  const c = normalizarCnpj(cnpj);
  const vazio = { conflito: false, mesmaCarteira: false, uid: null, empresaId: null, bloqueado: false };
  if (!validarCnpj(c)) return vazio;
  const destino = carteira || (_me && _me.id) || null;
  const outra = STORE.empresas.find((e) => e.cnpj === c && e._id !== idIgnorar && e._carteira !== destino);
  if (_sb && _me) {
    const d = await rpc('checar_conflito_cnpj', { p_cnpj: c, p_ignorar: idIgnorar, p_carteira: destino }, { escrita: false });
    if (d && d.conflito) return { conflito: true, mesmaCarteira: d.mesmaCarteira === true, uid: d.uid || null, empresaId: d.empresaId || null, executivo: d.executivo || (d.uid ? nomeExecutivo(d.uid) : ''), ...bloqueioDe(d) };
    if (d && d.bloqueado) return { ...vazio, ...bloqueioDe(d) };
  }
  if (outra) return { conflito: true, mesmaCarteira: false, uid: outra._carteira, empresaId: outra._id };
  return vazio;
}

// --- consulta no navegador (BrasilAPI -> Minha Receita); mapeamento = cnpj_lookup.py / CNPJ.md §4
function regimeDeTexto(forma) {
  const f = String(forma || '').toUpperCase();
  if (f.includes('REAL')) return 'Lucro Real';
  if (f.includes('PRESUMIDO')) return 'Lucro Presumido';
  if (f.includes('ARBITRADO')) return 'Lucro Arbitrado';
  if (f.includes('IMUN') || f.includes('ISENT')) return 'Imune/Isenta';
  return 'Desconhecido';
}
function ultimoRegime(lista) {
  const linhas = (Array.isArray(lista) ? lista : []).filter((r) => r && typeof r === 'object' && r.ano && !r.cnpj_da_scp);
  if (!linhas.length) return [null, null];
  const ano = Math.max(...linhas.map((r) => Number(r.ano)));
  const prio = ['Lucro Real', 'Lucro Presumido', 'Lucro Arbitrado', 'Imune/Isenta', 'Desconhecido'];
  const regs = linhas.filter((r) => Number(r.ano) === ano).map((r) => regimeDeTexto(r.forma_de_tributacao));
  regs.sort((a, b) => prio.indexOf(a) - prio.indexOf(b));
  return [regs[0], ano];
}
const txt = (v) => (v === null || v === undefined ? '' : String(v).trim());
export function mapearCnpj(j, fonte = '') {
  j = j || {};
  const simples = j.opcao_pelo_simples === true && !j.data_exclusao_do_simples;
  const mei = j.opcao_pelo_mei === true && !j.data_exclusao_do_mei;
  const [regimeEcf, anoEcf] = ultimoRegime(j.regime_tributario);
  let regime, ano;
  if (mei) { regime = 'MEI'; ano = null; } else if (simples) { regime = 'Simples Nacional'; ano = null; } else if (regimeEcf) { regime = regimeEcf; ano = anoEcf; } else { regime = 'Desconhecido'; ano = null; }
  let situacao = txt(j.descricao_situacao_cadastral);
  if (!situacao && j.situacao_cadastral !== null && j.situacao_cadastral !== undefined) {
    situacao = ({ 1: 'NULA', 2: 'ATIVA', 3: 'SUSPENSA', 4: 'INAPTA', 8: 'BAIXADA' })[Number(j.situacao_cadastral)] || txt(j.situacao_cadastral);
  }
  let cnae = txt(j.cnae_fiscal);
  if (/^\d+$/.test(cnae)) cnae = cnae.padStart(7, '0');
  const tel = normalizarCnpj(j.ddd_telefone_1) || normalizarCnpj(j.ddd_telefone_2);
  return {
    cnpj: normalizarCnpj(j.cnpj), razaoSocial: txt(j.razao_social), nomeFantasia: txt(j.nome_fantasia), situacao, cnae,
    cnaeDescricao: txt(j.cnae_fiscal_descricao), porte: txt(j.porte || j.descricao_porte), naturezaJuridica: txt(j.natureza_juridica),
    municipio: txt(j.municipio), uf: txt(j.uf).toUpperCase(), telefone: tel, email: txt(j.email).toLowerCase(),
    simples: !!simples, mei: !!mei, regimeTributario: regime, anoRegime: ano, regimeEcf: regimeEcf || '', anoEcf: anoEcf ?? null,
    endereco: [[[txt(j.descricao_tipo_de_logradouro), txt(j.logradouro)].filter(Boolean).join(' '), txt(j.numero)].filter(Boolean).join(', '), txt(j.bairro), txt(j.cep) ? 'CEP ' + txt(j.cep) : ''].filter(Boolean).join(' - ').slice(0, 250),
    socios: (Array.isArray(j.qsa) ? j.qsa : []).map((s) => txt(s && s.nome_socio)).filter(Boolean),
    cnpjStatus: 'consultado', cnpjFonte: fonte, cnpjErro: '', cnpjConsultadoEm: hojeISO(),
  };
}
async function buscarJson(url, ms = 15000) {
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const t = ctl ? setTimeoutUnref(() => ctl.abort(), ms) : null;
  try {
    const resp = await globalThis.fetch(url, { headers: { Accept: 'application/json' }, signal: ctl ? ctl.signal : undefined });
    return { status: resp.status, ok: resp.ok, json: resp.ok ? await resp.json() : null };
  } finally { if (t) clearTimeout(t); }
}
const CAMPOS_LOTE = ['razaoSocial', 'nomeFantasia', 'situacao', 'cnae', 'cnaeDescricao', 'porte', 'naturezaJuridica', 'municipio', 'uf',
  'telefone', 'email', 'simples', 'mei', 'regimeTributario', 'anoRegime', 'regimeEcf', 'anoEcf', 'socios', 'cnpjStatus', 'cnpjFonte',
  'cnpjErro', 'cnpjConsultadoEm', 'endereco'];
const DA_PESSOA = ['telefone', 'endereco'];   // digitado por quem visita vale mais que o da Receita: a consulta só preenche se estiver vazio
// -> objeto no formato da empresa (para preencher o formulário). Com { empresaId } grava na empresa (se puder editar).
export async function consultarCnpj(cnpj, { empresaId = null, manterNome = false } = {}) {   // manterNome: lead que ganhou CNPJ continua com o nome que a pessoa deu
  const d = normalizarCnpj(cnpj);
  if (!validarCnpj(d)) return { cnpj: d, cnpjStatus: 'invalido', cnpjErro: 'CNPJ inválido (dígitos verificadores).' };
  let res = null;
  const erros = [];
  for (const [fonte, url] of FONTES_CNPJ) {
    let r = null;
    for (let tentativa = 0; tentativa < 2 && !r; tentativa++) {
      try {
        const x = await buscarJson(url(d));
        if (x.status === 404) { res = { cnpj: d, cnpjStatus: 'nao_encontrado', cnpjErro: `${fonte}: CNPJ não encontrado`, cnpjFonte: fonte, cnpjConsultadoEm: hojeISO() }; break; }
        if (x.ok && x.json) { r = mapearCnpj(x.json, fonte); break; }
        erros.push(`${fonte}: HTTP ${x.status}`);
        if (!(x.status === 429 || x.status >= 500)) break;
        await new Promise((ok) => setTimeout(ok, 1500 * (tentativa + 1)));
      } catch (e) {
        erros.push(`${fonte}: ${e && e.name === 'AbortError' ? 'tempo esgotado' : 'falha de rede'}`);
        break;
      }
    }
    if (res) break;
    if (r) { res = r; break; }
  }
  if (!res) res = { cnpj: d, cnpjStatus: 'pendente', cnpjErro: erros.join('; ').slice(0, 300) };
  if (empresaId) {
    const item = acharEmpresa(empresaId);
    if (item && item.cnpj === d && podeEditar() && podeCarteira(item._carteira)) {
      const base = normEmpresa(item);
      const mesclado = { ...base };
      // a consulta pública às vezes vem sem o regime: não troca um regime conhecido (ex.: o da lista) por "Desconhecido"
      const semRegime = res.regimeTributario === 'Desconhecido' && base.regimeTributario && base.regimeTributario !== 'Desconhecido';
      for (const k of CAMPOS_LOTE) {
        if (!(k in res) || (semRegime && (k === 'regimeTributario' || k === 'anoRegime')) || (DA_PESSOA.includes(k) && base[k]) || (manterNome && k === 'nomeFantasia' && base[k])) continue;
        const v = res[k];
        const vazio = v === '' || v === null || (Array.isArray(v) && !v.length);
        if (vazio && !['cnpjErro', 'anoRegime', 'anoEcf'].includes(k) && base[k] !== '' && base[k] !== null) continue; // não apaga dado bom
        mesclado[k] = v;
      }
      if (mesclado.uf && !UFS.includes(mesclado.uf)) mesclado.uf = base.uf;
      if (!emailOk(mesclado.email)) mesclado.email = base.email;
      if (mesclado.regimeTributario && !REGIMES.includes(mesclado.regimeTributario)) mesclado.regimeTributario = 'Desconhecido';
      const novo = normEmpresa(mesclado);
      novo.cnpjStatus = CNPJ_STATUS.includes(res.cnpjStatus) ? res.cnpjStatus : 'erro';
      const payload = diferencas(item, novo, CAMPOS_LOTE);
      if (Object.keys(payload).length && validarEmpresa(novo).ok) {
        try { await escrever(item._path, 'update', { ...payload, ...carimboEdicao() }); res.gravado = true; } catch (e) { res.gravado = false; res.erroGravacao = e.message; }
      }
    }
  }
  return res;
}
let _consultandoPendentes = false;
export async function consultarPendentes({ limite = 20, pausaMs = 700, onProgresso = null } = {}) {
  if (_consultandoPendentes || !podeEditar()) return { consultadas: 0 };
  _consultandoPendentes = true;
  let n = 0;
  try {
    const pend = STORE.empresas.filter((e) => e.cnpj && e.cnpjStatus === 'pendente' && podeCarteira(e._carteira)).slice(0, limite);
    for (const e of pend) {
      await consultarCnpj(e.cnpj, { empresaId: e._id });
      n++;
      if (typeof onProgresso === 'function') { try { onProgresso({ feitas: n, total: pend.length }); } catch (er) { /* UI */ } }
      await new Promise((ok) => setTimeout(ok, pausaMs));
    }
  } finally { _consultandoPendentes = false; }
  return { consultadas: n };
}

// ============================================================ CRUD empresa
export async function salvarEmpresa(dados, id = null, { carteira = null, ignorarConflito = false } = {}) {
  guardaDados();
  const entrada = semInternos(dados);
  delete entrada.cnpjStatus; delete entrada.conflitoCnpj;
  let item = null, uid;
  if (id) {
    item = exigir(acharEmpresa(id), 'Empresa');
    uid = item._carteira;
  } else {
    if (ehAssistente()) {
      if (!carteira) throw new ErroCRM('validacao', 'Escolha o executivo (carteira) desta empresa.', { campos: { _carteira: 'Escolha o executivo (carteira) desta empresa.' } });
      uid = carteira;
    } else {
      if (carteira && carteira !== _me.id && !_me.isOwner) throw new ErroCRM('sem_permissao', 'Você só pode cadastrar na sua carteira.');
      uid = (_me.isOwner && carteira) ? carteira : _me.id;
    }
    if (!_tab.carteiras.has(uid)) throw new ErroCRM('nao_encontrado', 'Carteira de destino não encontrada.');
  }
  const base = item ? normEmpresa(item) : normEmpresa({});
  const novo = normEmpresa({ ...base, ...entrada });
  if (!item) novo.cnpjStatus = 'pendente';
  exigirValido(validarEmpresa({ ...base, ...entrada }, { semCnpj: !!item && !base.cnpj }));   // o lead pode continuar sem CNPJ; quem já tem não pode apagar

  const cnpjMudou = !!novo.cnpj && (!item || novo.cnpj !== base.cnpj);
  if (cnpjMudou) {
    if (item) novo.cnpjStatus = 'pendente';
    const dup = STORE.empresas.find((e) => e._carteira === uid && e.cnpj === novo.cnpj && e._id !== id);
    if (dup) throw new ErroCRM('cnpj_duplicado', 'Este CNPJ já está cadastrado nesta carteira.', { empresaId: dup._id });
    const cf = await checarConflitoCnpj(novo.cnpj, id, { carteira: uid });
    if (cf.conflito && cf.mesmaCarteira) throw new ErroCRM('cnpj_duplicado', 'Este CNPJ já está cadastrado nesta carteira.', { empresaId: cf.empresaId });
    if (cf.bloqueado && !_me.isOwner) throw new ErroCRM('sem_permissao', cf.texto, { motivo: 'cliente_em_atendimento', atende: cf.atende });
    if (cf.bloqueado && !ignorarConflito) throw new ErroCRM('conflito_cnpj', `Este cliente já está sendo trabalhado por ${cf.atende}.`, { uid: cf.uid, empresaId: cf.empresaId, executivo: cf.executivo || cf.atende, bloqueado: true, tipo: cf.tipo, atende: cf.atende, conflito: cf.conflito });
    if (cf.conflito && ehAssistente()) {
      throw new ErroCRM('conflito_cnpj', 'Este CNPJ já está na carteira de ' + (cf.executivo || 'outro executivo') + '. Só o gestor decide conflito de CNPJ: avise o gestor.',
        { uid: cf.uid, empresaId: cf.empresaId, executivo: cf.executivo || '', soGestor: true, motivo: 'conflito_so_gestor' });
    }
    if (item && ehAssistente() && base.conflitoCnpj && !cf.conflito) {
      throw new ErroCRM('sem_permissao', 'Esta empresa está em conflito de CNPJ: só o gestor muda o CNPJ dela.', { motivo: 'conflito_so_gestor' });
    }
    if (cf.conflito && !ignorarConflito) {
      throw new ErroCRM('conflito_cnpj', 'Este CNPJ já está em outra carteira' + (cf.executivo ? ` (${cf.executivo})` : '') + '.', { uid: cf.uid, empresaId: cf.empresaId, executivo: cf.executivo || '' });
    }
    novo.conflitoCnpj = !!cf.conflito;
  }
  let idFinal = id;
  if (!item) {
    idFinal = novoId();
    await escrever(`carteiras/${uid}/empresas/${idFinal}`, 'set', { ...novo, ...carimboNovo() });
  } else {
    const payload = diferencas(item, novo, CAMPOS_EMPRESA);
    if (Object.keys(payload).length) await escrever(item._path, 'update', { ...payload, ...carimboEdicao() });
  }
  if (cnpjMudou && CONFIG.CONSULTAR_CNPJ_AO_SALVAR !== false && typeof globalThis.fetch === 'function') {
    const alvoId = idFinal, c = novo.cnpj;
    setTimeoutUnref(() => { consultarCnpj(c, { empresaId: alvoId, manterNome: !!item && !base.cnpj }).catch(() => {}); }, 0);
  }
  return idFinal;
}

// Lead rápido: nome + telefone. Cria a empresa SEM CNPJ e a oportunidade em Prospecção numa transação só (RPC criar_lead).
// ids: {empresaId, oportunidadeId} gerados por quem chama; tentar de novo com os mesmos (internet ruim) não duplica.
export function novosIdsLead() { return { empresaId: novoId(), oportunidadeId: novoId() }; }
export function validarLead(d) {
  const erros = {};
  if (!str(d?.nome)) erros.nome = 'Informe o nome da empresa ou do cliente.';
  if (!digitos(d?.telefone)) erros.telefone = 'Informe o telefone.';
  else if (!foneCompleto(d.telefone)) erros.telefone = 'Telefone incompleto: informe o DDD e o número.';
  if (d?.uf && !UFS.includes(d.uf)) erros.municipio = 'UF inválida.';
  if (!(numero(d?.valorEstimado) >= 0)) erros.valorEstimado = 'Valor não pode ser negativo.';
  return resultado(erros);
}
export async function criarLead(d, { carteira = null, ids = null } = {}) {
  guardaDados();
  exigirValido(validarLead(d));
  if (ehAssistente() && !carteira) throw new ErroCRM('validacao', 'Escolha o executivo (carteira) deste lead.', { campos: { _carteira: 'Escolha o executivo (carteira) deste lead.' } });
  if (carteira && carteira !== _me.id && !verTudo()) throw new ErroCRM('sem_permissao', 'Você só pode cadastrar na sua carteira.');
  const uid = (verTudo() && carteira) || _me.id;
  if (!_tab.carteiras.has(uid)) throw new ErroCRM('nao_encontrado', 'Carteira de destino não encontrada.');
  const prod = STORE.teses.find((t) => t.ativo && t._id === 'revisao-geral') || STORE.teses.find((t) => t.ativo);
  if (!prod) throw new ErroCRM('validacao', 'Nenhum produto ativo. Peça ao gestor para ativar um produto.');
  const { empresaId, oportunidadeId } = ids || novosIdsLead();
  const tel = foneCompleto(d.telefone).slice(2), quem = acharParceiro(d.parceiroId), hoje = hojeISO();
  const e = normEmpresa({ nomeFantasia: d.nome, telefone: tel, municipio: d.municipio, uf: d.uf, contatos: str(d.contato) ? [{ nome: d.contato, telefone: tel }] : [],
    parceiroOrigemId: quem?._id || null, dataIndicacao: quem ? hoje : '' });
  const parts = !quem ? [] : [{ parceiroId: quem._id, papel: categoriaParceiro(quem) }];
  const pai = sugerirParceiroPai(quem?._id);
  if (pai) parts.unshift({ parceiroId: pai, papel: 'parceiro' });
  const op = { id: oportunidadeId, titulo: str(`${prod.nome} – ${e.nomeFantasia}`, 120), etapa: 'prospeccao', probabilidade: ETAPA_POR_ID.prospeccao.prob, proxima_acao: str(d.proximaAcao, 200) || 'Fazer o primeiro contato', proxima_acao_data: str(d.proximaAcaoData) || somarDias(hoje, 7) };
  const ger = _geracao;
  const r = await enfileirar(`carteiras/${uid}/empresas/${empresaId}`, () => rpc('criar_lead', {
    p_empresa: { id: empresaId, carteira_id: uid, nome_fantasia: e.nomeFantasia, telefone: e.telefone, contatos: e.contatos, municipio: e.municipio, uf: e.uf, parceiro_origem_id: e.parceiroOrigemId, data_indicacao: e.dataIndicacao || null },
    p_dados: op, p_teses: [{ tese_id: prod._id, credito_estimado: round2(numero(d.valorEstimado)), honorario_pct: HONORARIO_PCT_PADRAO }],
    p_participantes: parts.map((p, i) => ({ parceiro_id: p.parceiroId, papel: p.papel, comissao_pct: pctCadastro(p.parceiroId), ordem: i })) }));
  if (ger === _geracao) { if (r?.empresa) aplicarLinha('empresas', r.empresa); aplicarResultadoOp(r); }
  return { empresaId, oportunidadeId };
}
// telefone que faltava: vai para a empresa (ou para um contato, se a empresa já tem um)
export async function adicionarTelefone(empresaId, { telefone, nome = '' }) {
  const e = exigir(acharEmpresa(empresaId), 'Empresa'), d = foneCompleto(telefone).slice(2);
  if (!d) throw new ErroCRM('validacao', 'Telefone incompleto: informe o DDD e o número.', { campos: { telefone: 'Telefone incompleto: informe o DDD e o número.' } });
  const dados = {};
  if (str(nome)) {
    if ((e.contatos || []).length >= MAX_CONTATOS) throw new ErroCRM('validacao', `A empresa já tem ${MAX_CONTATOS} contatos. Edite um deles na ficha.`);
    dados.contatos = [...(e.contatos || []), { nome, telefone: d }];
  }
  if (!e.telefone || !str(nome)) dados.telefone = d;
  return salvarEmpresa(dados, empresaId);
}

// O que sairia junto (conta do banco, não da tela): { nome, oportunidades, ganhas, visitas, tarefas, titulos, gestor }
export async function resumoExclusaoEmpresa(id) {
  guardaDados();
  if (ehAssistente()) throw ERRO_ASSISTENTE('excluir empresas', 'excluir_so_gestor');
  return rpc('resumo_exclusao_empresa', { p_empresa: id });
}
// Uma transação só no banco (excluir_empresa): ou sai tudo, ou nada. Empresa com vínculo: só o gestor.
// confere = { oportunidades, visitas } que a pessoa viu na confirmação; se mudou, o banco não apaga nada.
export async function excluirEmpresa(id, { cascata = false, confere = null } = {}) {
  guardaDados();
  if (ehAssistente()) throw ERRO_ASSISTENTE('excluir empresas', 'excluir_so_gestor');
  const item = exigir(acharEmpresa(id), 'Empresa');
  const visitas = STORE.visitas.filter((v) => v.empresaId === id);
  const ops = STORE.oportunidades.filter((o) => o.empresaId === id);
  if (!_me.isOwner && (ops.length || visitas.length)) {
    throw new ErroCRM('sem_permissao', `Esta empresa tem ${ops.length} oportunidade(s) e ${visitas.length} visita(s). Só o gestor pode excluir.`, { motivo: 'excluir_vinculos_so_gestor' });
  }
  if (!confere && (visitas.length || ops.length) && !cascata) {
    throw new ErroCRM('tem_vinculos', `Esta empresa tem ${ops.length} oportunidade(s) e ${visitas.length} visita(s).`, { oportunidades: ops.length, visitas: visitas.length });
  }
  const ger = _geracao;
  await enfileirar(item._path, () => rpc('excluir_empresa', { p_empresa: id, p_oportunidades: confere ? confere.oportunidades : ops.length, p_visitas: confere ? confere.visitas : visitas.length }));
  if (ger !== _geracao) return id;
  for (const v of visitas) removerLinha('visitas', v._id);
  for (const o of ops) removerLinha('oportunidades', o._id);
  removerLinha('empresas', id);
  ressincronizar().catch(() => {});   // tarefas que apontavam para ela, grupo
  return id;
}

// ------------------------------------------------------------ histórico de alterações e excluídos (só gestor)
export function podeVerHistorico() { return !!(_me && _me.isOwner); }
function exigirGestorHistorico() { if (!podeVerHistorico()) throw new ErroCRM('sem_permissao', 'Só o gestor vê o histórico de alterações e os excluídos.', { motivo: 'auditoria_so_gestor' }); }
// [{ id, em, porNome, tabela, registroId, acao: editar|excluir|restaurar, antes, depois, volta: [campos que podem voltar] }], do mais novo ao mais velho
export async function historicoRegistro(tabela, id, { limite = 100 } = {}) {
  exigirGestorHistorico();
  const d = await rpc('historico_registro', { p_tabela: tabela, p_id: id, p_limite: limite }, { escrita: false });
  return (Array.isArray(d) ? d : []).map((a) => ({ id: Number(a.id), em: str(a.em), porNome: str(a.por_nome), tabela: str(a.tabela), registroId: str(a.registro_id), acao: str(a.acao),
    antes: camelObj(a.antes), depois: camelObj(a.depois), volta: (a.volta || []).map(camel) }));
}
export async function voltarValor(idAlteracao, campo, { forcar = false } = {}) {
  guardaDados(); exigirGestorHistorico();
  await rpc('voltar_valor', { p_auditoria: idAlteracao, p_campo: snake(campo), p_forcar: forcar });
  await ressincronizar();
}
export async function listarExcluidas({ dias = 90 } = {}) {
  exigirGestorHistorico();
  const d = await rpc('empresas_excluidas', { p_dias: dias }, { escrita: false });
  return (Array.isArray(d) ? d : []).map((x) => ({ ...camelObj(x), id: Number(x.id) }));
}
export async function restaurarEmpresa(idExclusao, { carteira = null } = {}) {
  guardaDados(); exigirGestorHistorico();
  const r = await rpc('restaurar_empresa', { p_auditoria: idExclusao, p_carteira: carteira });
  if (!_sinc.semRpc) await ressincronizar(); else await recarregarEmpresa(r.empresaId);
  return { empresaId: r.empresaId, oportunidades: Number(r.oportunidades) || 0, visitas: Number(r.visitas) || 0, tarefas: Number(r.tarefas) || 0, avisos: r.avisos || [] };
}

async function recarregarEmpresa(id) {
  const [e, o, v, d] = await Promise.all([
    _sb.from('empresas').select('*').eq('id', id),
    _sb.from('oportunidades').select('*').eq('empresa_id', id),
    _sb.from('visitas').select('*').eq('empresa_id', id),
    _sb.from('delegacoes').select('*').eq('empresa_id', id),
  ]);
  for (const [t, r] of [['empresas', e], ['oportunidades', o], ['visitas', v], ['delegacoes', d]]) {
    if (falhou(r)) continue;
    for (const row of r.data || []) aplicarLinha(t, row);
  }
  const ids = falhou(o) ? [] : (o.data || []).map((x) => x.id);
  if (ids.length) {
    for (const t of FILHAS_OP) {
      const rr = await _sb.from(t).select('*').in('oportunidade_id', ids);
      if (!falhou(rr)) for (const row of rr.data || []) aplicarLinha(t, row);
    }
  }
}
export async function transferirEmpresa(id, uidDestino) {
  guardaDados();
  if (!_me.isOwner) throw new ErroCRM('sem_permissao', 'Só o gestor pode transferir empresas.', { motivo: 'transferir_so_gestor' });
  if (!uidDestino || !_tab.carteiras.has(uidDestino)) throw new ErroCRM('nao_encontrado', 'Carteira de destino não encontrada.');
  const emp = acharEmpresa(id);
  if (!emp) throw new ErroCRM('nao_encontrado', 'Empresa não encontrada.');
  if (emp._carteira === uidDestino) return id;
  if (emp.cnpj && STORE.empresas.some((e) => e._carteira === uidDestino && e.cnpj === emp.cnpj && e._id !== id)) {
    throw new ErroCRM('cnpj_duplicado', 'A carteira de destino já tem uma empresa com este CNPJ.');
  }
  await enfileirar(emp._path, () => rpc('transferir_empresa', { p_empresa: id, p_destino: uidDestino }));
  await recarregarEmpresa(id);
  return id;
}

// ============================================================ CRUD oportunidade
function aplicarEtapa(op, etapaNova, etapaAnterior, probInformada) {
  const em = agoraISO();
  op.etapa = etapaNova;
  if (etapaNova !== etapaAnterior) {
    op.etapaEm = em;
    op.historico = [...(op.historico || []), { em, etapa: etapaNova, por: _me.id }].slice(-MAX_HISTORICO);
    op.probabilidade = (probInformada === null || probInformada === undefined || probInformada === '')
      ? ETAPA_POR_ID[etapaNova].prob : parseNumero(probInformada);
    if (etapaAnterior === 'ganho') op.dataFechamento = '';
    if (etapaAnterior === 'perdido') { op.dataPerda = ''; op.motivoPerda = ''; op.motivoPerdaTexto = ''; }
  } else if (probInformada !== null && probInformada !== undefined && probInformada !== '') {
    op.probabilidade = parseNumero(probInformada);
  }
  if (etapaNova === 'ganho') op.probabilidade = 100;
  if (etapaNova === 'perdido') { op.probabilidade = 0; if (!op.dataPerda) op.dataPerda = hojeISO(); }
  return op;
}
export function sugerirParceiroPai(subparceiroId) {
  const p = acharParceiro(subparceiroId);
  return (p && categoriaParceiro(p) === 'subparceiro' && p.parceiroPaiId) ? p.parceiroPaiId : null;
}
const CALCULADOS_OP = ['etapaEm', 'historico', 'comissaoParceiroEstimada', 'comissaoParceiroMensal', 'comissaoSubparceiroEstimada',
  'comissaoSubparceiroMensal', 'comissaoIndicadorEstimada', 'comissaoIndicadorMensal', 'comissaoTotalEstimada', 'comissaoTotalMensal',
  'valorPonderado', 'valorMensalPonderado'];

// Contrato fechado (Ganho): o executivo só altera próxima ação e observações (o banco também trava).
const LIVRES_GANHO = ['proximaAcao', 'proximaAcaoData', 'observacoes', 'historico', 'etapaEm'];
function exigirGanhoLivre(base, payload) {
  if (base.etapa !== 'ganho' || _me.isOwner) return;
  if (Object.keys(payload).some((k) => !LIVRES_GANHO.includes(k))) throw erroGanho('alterar valores, participantes ou datas de');
}
export function podeEditarGanho() { return !!(_me && _me.isOwner); }
// Assistente: % de honorário, honorário manual e % dos participantes não são da alçada dela (o banco também trava).
// Na criação valem os padrões e a % do cadastro; na edição, o que já estava (produto/participante novo -> padrão/cadastro).
const pctCadastro = (pid) => { const p = acharParceiro(pid); return p ? (p.comissaoPct ?? COMISSAO_PCT_PADRAO) : null; };
function travarValoresAssistente(itens, parts, base) {
  if (!ehAssistente()) return;
  const bItens = new Map((base?.itens || []).map((it) => [it.teseId, it]));
  for (const it of itens || []) {
    const b = bItens.get(it.teseId);
    it.honorarioPct = b ? b.honorarioPct : HONORARIO_PCT_PADRAO;
    it.honorarioManual = b ? b.honorarioManual : false;
    if (b && b.honorarioManual) it.honorarioEstimado = b.honorarioEstimado;
  }
  const bParts = new Map((base?.participantes || []).map((p) => [p.parceiroId + '|' + p.papel, p]));
  for (const p of parts || []) {
    const b = bParts.get(p.parceiroId + '|' + p.papel);
    p.comissaoPct = b ? b.comissaoPct : pctCadastro(p.parceiroId);
  }
}
const erroGanhoAssistente = () => ERRO_ASSISTENTE('marcar Ganho (contrato fechado)', 'ganho_so_gestor');
function tituloAuto(o) {
  if (o.titulo) return o.titulo;
  const e = acharEmpresa(o.empresaId);
  return str(`${o.tese} – ${nomeEmpresa(e)}`, 120);
}

// ------------------------------------------------------------ produtos disponíveis para a empresa (regime)
export function produtoPorNome(nome) {
  const n = str(nome).toLowerCase();
  const t = STORE.teses.find((x) => x.nome.toLowerCase() === n || x._id === str(nome));
  return t ? t._id : '';
}
// [{...produto, habilitado, motivo}] — ativos (e os já usados em `incluir`); regime vazio/Desconhecido: todos habilitados
export function produtosParaEmpresa(emp, { incluir = [], lista = null } = {}) {
  const reg = str(emp?.regimeTributario);
  const conhecido = !!reg && reg !== 'Desconhecido';
  return (lista || STORE.teses).filter((t) => t.ativo || incluir.includes(t._id)).map((t) => {
    const ok = t.ativo && (!conhecido || t.regimes.includes(reg));
    return { ...t, habilitado: ok, motivo: ok ? '' : (!t.ativo ? 'Produto desativado' : `Não se aplica a ${rotuloRegime(reg)}`) };
  });
}
export function regimeConhecido(emp) { const r = str(emp?.regimeTributario); return !!r && r !== 'Desconhecido'; }
function exigirProdutosValidos(itens, base, emp) {
  if (!base && !produtosParaEmpresa(emp).some((p) => p.habilitado)) {
    const m = msgSemProduto(emp);
    throw new ErroCRM('validacao', m, { campos: { itens: m }, motivo: 'sem_produto' });
  }
  const reg = str(emp?.regimeTributario);
  for (const it of itens || []) {
    if (base && (base.itens || []).some((b) => b.teseId === it.teseId)) continue;   // produto que já estava
    const t = STORE.teses.find((x) => x._id === it.teseId);
    const m = !t ? 'Produto inválido.' : !t.ativo ? `O produto "${t.nome}" está desativado.`
      : (regimeConhecido(emp) && !t.regimes.includes(reg)) ? `O produto "${t.nome}" não se aplica a ${rotuloRegime(reg)}.` : '';
    if (m) throw new ErroCRM('validacao', m, { campos: { itens: m }, motivo: 'tese_regime' });
  }
}
// formato antigo (tese + valores + parceiroId/subparceiroId/indicadorId) -> produtos e participantes
const CHAVES_VALOR = ['tese', 'teseId', 'creditoEstimado', 'honorarioPct', 'honorarioManual', 'honorarioEstimado', 'valorMensal'];
function itensDaEntrada(entrada, base) {
  if (Array.isArray(entrada.itens)) return entrada.itens.map((it) => normItem({ ...it, teseId: it.teseId || produtoPorNome(it.tese) }));
  if (!base) {
    return [normItem({ teseId: entrada.teseId || produtoPorNome(entrada.tese), creditoEstimado: entrada.creditoEstimado, honorarioPct: entrada.honorarioPct,
      honorarioManual: entrada.honorarioManual, honorarioEstimado: entrada.honorarioEstimado, valorMensal: entrada.valorMensal })];
  }
  if (!CHAVES_VALOR.some((k) => k in entrada)) return undefined;
  if ((base.itens || []).length > 1) {
    const m = 'Esta oportunidade tem vários produtos: altere os valores em cada produto.';
    throw new ErroCRM('validacao', m, { campos: { itens: m } });
  }
  const it = { ...((base.itens || [])[0] || {}) };
  if ('tese' in entrada || 'teseId' in entrada) it.teseId = entrada.teseId || produtoPorNome(entrada.tese) || it.teseId;
  for (const k of ['creditoEstimado', 'honorarioPct', 'honorarioManual', 'honorarioEstimado', 'valorMensal']) if (k in entrada) it[k] = entrada[k];
  return [normItem(it)];
}
function participantesDaEntrada(entrada, base) {
  if (Array.isArray(entrada.participantes)) {
    return entrada.participantes.map(normParticipante).map((p) => ({ ...p, comissaoPct: p.comissaoPct ?? pctCadastro(p.parceiroId) }));
  }
  if (!PAPEIS_OPORTUNIDADE.some((pp) => pp.campoId in entrada || pp.campoPct in entrada)) return base ? undefined : [];
  let lista = (base?.participantes || []).map((p) => ({ ...p }));
  for (const pp of PAPEIS_OPORTUNIDADE) {
    if (!(pp.campoId in entrada) && !(pp.campoPct in entrada)) continue;
    const atual = lista.find((p) => p.papel === pp.papel);
    const novo = pp.campoId in entrada ? idOuNull(entrada[pp.campoId]) : (atual?.parceiroId || null);
    lista = lista.filter((p) => p !== atual);
    if (!novo) continue;
    const v = entrada[pp.campoPct];
    const pct = (v !== undefined && v !== null && v !== '') ? numero(v) : (atual && atual.parceiroId === novo ? atual.comissaoPct : pctCadastro(novo));
    lista.push({ parceiroId: novo, papel: pp.papel, comissaoPct: pct });
  }
  return lista;
}
const sigItens = (l) => JSON.stringify((l || []).map(normItem).map((it) => CAMPOS_ITEM.map((k) => it[k])).sort((a, b) => String(a[0]).localeCompare(String(b[0]))));
const sigParts = (l) => JSON.stringify((l || []).map((p) => [p.parceiroId, p.papel, p.comissaoPct === null || p.comissaoPct === undefined ? null : Number(p.comissaoPct)]));
// campos da oportunidade que o front grava (o resto é derivado no banco)
const EDITAVEIS_OP = ['empresaId', 'titulo', 'etapa', 'probabilidade', 'previsaoFechamento', 'propostaLink', 'propostaValor', 'dataFechamento',
  'dataPerda', 'motivoPerda', 'motivoPerdaTexto', 'proximaAcao', 'proximaAcaoData', 'observacoes', 'ultimoContatoEm', 'ultimoContato'];
function aplicarResultadoOp(r) {
  if (!r || !r.oportunidade) return;
  const oid = String(r.oportunidade.id);
  _tab.oportunidades.set(oid, deLinha('oportunidades', r.oportunidade));
  for (const [t, chave] of [['oportunidade_teses', 'teses'], ['oportunidade_participantes', 'participantes']]) {
    for (const [k, v] of _tab[t]) if (v.oportunidadeId === oid) _tab[t].delete(k);
    for (const row of r[chave] || []) _tab[t].set(String(row.id), deLinha(t, row));
  }
  reconstruir('oportunidades');
}

// Cria/edita a oportunidade com os PRODUTOS (dados.itens: [{teseId, creditoEstimado, honorarioPct, honorarioManual,
// honorarioEstimado, valorMensal, observacao}]) e os PARTICIPANTES (dados.participantes: [{parceiroId, papel, comissaoPct}]).
// O formato antigo (tese/creditoEstimado/... e parceiroId/subparceiroId/indicadorId) continua aceito.
// Tudo numa transação no banco (RPC salvar_oportunidade); crédito, honorário, comissões e ponderados são derivados lá.
export async function salvarOportunidade(dados, id = null) {
  guardaDados();
  const entrada = semInternos(dados);
  for (const k of CALCULADOS_OP) delete entrada[k];
  let item = null, base = null;
  if (id) {
    item = exigir(acharOportunidade(id), 'Oportunidade');
    base = normOportunidade(item);
    delete entrada.motivoEtapaInicial;   // só na criação
    if (entrada.empresaId !== undefined && entrada.empresaId !== base.empresaId) {
      const e2 = acharEmpresa(entrada.empresaId);
      if (!e2 || e2._carteira !== item._carteira) {
        throw new ErroCRM('validacao', 'A empresa deve ser da mesma carteira.', { campos: { empresaId: 'A empresa deve ser da mesma carteira.' } });
      }
    }
  }
  const emp = acharEmpresa(entrada.empresaId ?? base?.empresaId);
  if (!emp) throw new ErroCRM('validacao', 'Escolha a empresa.', { campos: { empresaId: 'Escolha a empresa.' } });
  const etapaNova = str(entrada.etapa) || (base ? base.etapa : 'prospeccao');
  if (!ETAPA_POR_ID[etapaNova]) throw new ErroCRM('validacao', 'Etapa inválida.', { campos: { etapa: 'Etapa inválida.' } });
  if (base && base.etapa === 'ganho' && etapaNova !== 'ganho' && !_me.isOwner) throw erroGanho('reabrir');
  if (ehAssistente() && etapaNova === 'ganho' && base?.etapa !== 'ganho') throw erroGanhoAssistente();
  if (!emp.cnpj && etapaExigeCnpj(etapaNova) && (!base || base.etapa !== etapaNova || base.empresaId !== emp._id)) {
    throw new ErroCRM('falta_cnpj', MSG_FALTA_CNPJ, { empresaId: emp._id, campos: { etapa: MSG_FALTA_CNPJ } });
  }
  if (!base && ehAssistente() && etapaNova !== 'prospeccao' && !motivoOk(entrada.motivoEtapaInicial)) {
    const m = `Informe o motivo para criar já em "${ETAPA_POR_ID[etapaNova].nome}" (mínimo ${MIN_MOTIVO} letras).`;
    throw new ErroCRM('validacao', m, { campos: { motivoEtapaInicial: m } });
  }
  const itens = itensDaEntrada(entrada, base);
  const parts = participantesDaEntrada(entrada, base);
  travarValoresAssistente(itens, parts, base);
  if (!base || itens !== undefined) exigirProdutosValidos(itens, base, emp);
  for (const k of [...CHAVES_VALOR, 'itens', 'participantes', ...PAPEIS_OPORTUNIDADE.flatMap((pp) => [pp.campoId, pp.campoPct])]) delete entrada[k];
  let op = normOportunidade({ ...(base || {}), ...entrada, etapa: etapaNova,
    itens: itens ?? base?.itens ?? [], participantes: parts ?? base?.participantes ?? [] });
  let probInf = entrada.probabilidade;
  if (base && etapaNova !== base.etapa && probInf !== undefined && parseNumero(probInf) === base.probabilidade) probInf = undefined;
  op.historico = base ? base.historico : [];
  op.etapaEm = base ? base.etapaEm : '';
  aplicarEtapa(op, etapaNova, base ? base.etapa : null, probInf);
  op.titulo = tituloAuto(op);
  op = normOportunidade(op);
  exigirValido(validarOportunidade(op));
  const camposOp = base ? diferencas(item, op, EDITAVEIS_OP) : Object.fromEntries(EDITAVEIS_OP.map((k) => [k, op[k]]));
  if (!base && op.motivoEtapaInicial) camposOp.motivoEtapaInicial = op.motivoEtapaInicial;
  const itensMudaram = !base || (itens !== undefined && sigItens(itens) !== sigItens(base.itens));
  const partsMudaram = !base ? parts.length > 0 : (parts !== undefined && sigParts(parts) !== sigParts(base.participantes));
  if (base) exigirGanhoLivre(base, { ...camposOp, ...(itensMudaram ? { itens: 1 } : {}), ...(partsMudaram ? { participantes: 1 } : {}) });
  if (base && !Object.keys(camposOp).length && !itensMudaram && !partsMudaram) return id;
  const nid = id || novoId();
  const pDados = paraLinha('oportunidades', camposOp);
  if (!base) { pDados.id = nid; if (camposOp.motivoEtapaInicial) pDados.motivo_etapa_inicial = camposOp.motivoEtapaInicial; }
  const pTeses = itensMudaram ? op.itens.map((it) => ({ tese_id: it.teseId, credito_estimado: it.creditoEstimado, honorario_pct: it.honorarioPct,
    honorario_manual: it.honorarioManual, honorario_estimado: it.honorarioEstimado, valor_mensal: it.valorMensal, observacao: it.observacao })) : null;
  const pParts = partsMudaram || !base ? (parts ?? []).map((p, i) => ({ parceiro_id: p.parceiroId, papel: p.papel, comissao_pct: p.comissaoPct, ordem: i })) : null;
  const caminho = item ? item._path : `carteiras/${emp._carteira}/oportunidades/${nid}`;
  const ger = _geracao;
  const r = await enfileirar(caminho, () => rpc('salvar_oportunidade', { p_id: base ? id : null, p_dados: limparGravacao(pDados), p_teses: pTeses, p_participantes: pParts }));
  if (ger === _geracao) aplicarResultadoOp(r);
  return nid;
}

// Próxima ação cumprida: registra o contato de hoje (tira de "parado") e já deixa a próxima marcada.
export async function registrarContato(opId, { feito, proximaAcao = '', proximaAcaoData = '', etapa = null } = {}) {
  const op = exigir(acharOportunidade(opId), 'Oportunidade');
  const erros = {};
  if (!str(feito)) erros.feito = 'Conte em poucas palavras o que foi feito.';
  if (str(proximaAcao) && !proximaAcaoData) erros.proximaAcaoData = 'Informe a data da próxima ação.';
  if (proximaAcaoData && !str(proximaAcao)) erros.proximaAcao = 'Diga qual é a próxima ação.';
  exigirValido(resultado(erros));
  return salvarOportunidade({ ultimoContatoEm: hojeISO(), ultimoContato: feito, proximaAcao, proximaAcaoData, ...(etapa && etapa !== op.etapa ? { etapa } : {}) }, opId);
}

export async function mudarEtapa(opId, etapa, extras = {}) {
  guardaDados();
  exigir(acharOportunidade(opId), 'Oportunidade');
  if (!ETAPA_POR_ID[etapa]) throw new ErroCRM('validacao', 'Etapa inválida.', { campos: { etapa: 'Etapa inválida.' } });
  const ex = semInternos(extras);
  for (const k of ['etapa', 'etapaEm', 'historico', 'empresaId', 'motivoEtapaInicial']) delete ex[k];
  return salvarOportunidade({ ...ex, etapa }, opId);
}

// ============================================================ PRODUTOS (cadastro do gestor; tabela teses)
export function podeGerenciarProdutos() { return !!(_me && _me.isOwner); }
export function usoProduto(id) { let n = 0; for (const it of _tab.oportunidade_teses.values()) if (it.teseId === id) n++; return n; }
export async function salvarProduto(dados, id = null) {
  guardaDados();
  if (!_me.isOwner) throw new ErroCRM('sem_permissao', 'Só o gestor cadastra e altera produtos.', { motivo: 'produtos_so_gestor' });
  const entrada = semInternos(dados);
  const item = id ? exigir(STORE.teses.find((t) => t._id === id), 'Produto') : null;
  const bruto = { ...(item || {}), ...entrada };
  exigirValido(validarProduto(bruto));
  const t = normProduto(bruto);
  if (STORE.teses.some((x) => x._id !== id && x.nome.trim().toLowerCase() === t.nome.trim().toLowerCase())) {
    throw new ErroCRM('validacao', 'Já existe um produto com este nome.', { campos: { nome: 'Já existe um produto com este nome.' } });
  }
  if (!item) { const nid = novoId(); await escrever(`teses/${nid}`, 'set', { ...t, ...carimboNovo() }); return nid; }
  const payload = diferencas(item, t, CAMPOS_PRODUTO);
  if (Object.keys(payload).length) await escrever(item._path, 'update', { ...payload, ...carimboEdicao() });
  return id;
}
export async function excluirProduto(id) {
  guardaDados();
  if (!_me.isOwner) throw new ErroCRM('sem_permissao', 'Só o gestor exclui produtos.', { motivo: 'produtos_so_gestor' });
  const item = exigir(STORE.teses.find((t) => t._id === id), 'Produto');
  const n = usoProduto(id);
  if (n) throw new ErroCRM('tem_vinculos', `Produto em uso em ${n} oportunidade(s): desative em vez de excluir.`, { oportunidades: n, visitas: 0 });
  await escrever(item._path, 'delete');
  return id;
}

export async function excluirOportunidade(id) {
  guardaDados();
  if (ehAssistente()) throw ERRO_ASSISTENTE('excluir oportunidades', 'excluir_so_gestor');
  const item = exigir(acharOportunidade(id), 'Oportunidade');
  if (item.etapa === 'ganho' && !_me.isOwner) throw erroGanho('excluir');
  const vis = STORE.visitas.filter((v) => v._carteira === item._carteira && v.oportunidadeId === id);
  for (const v of vis) await escrever(v._path, 'update', { oportunidadeId: null, ...carimboEdicao() });
  await escrever(item._path, 'delete');
  return id;
}

// ============================================================ CRUD visita
function checarOportunidadeDaVisita(v, uid) {
  if (!v.oportunidadeId) return null;
  const op = acharOportunidade(v.oportunidadeId);
  if (!op || op._carteira !== uid || op.empresaId !== v.empresaId) {
    throw new ErroCRM('validacao', 'A oportunidade deve ser da mesma empresa.', { campos: { oportunidadeId: 'A oportunidade deve ser da mesma empresa.' } });
  }
  return op;
}

// Efeito de uma visita Realizada sobre a oportunidade vinculada (usado por concluirVisita e salvarVisita — N-1):
// copia o próximo passo para proximaAcao/proximaAcaoData e, se `avancar` e a etapa tem ordem < 3, move para aguardando_material (depois da 1ª visita/entrevista).
async function propagarRealizada(v, uid, avancar) {
  if (!v.oportunidadeId) return;
  const op = acharOportunidade(v.oportunidadeId);
  if (!op || op._carteira !== uid) return;
  const ordem = ETAPA_POR_ID[op.etapa]?.ordem ?? 99;
  const etapa = (avancar && ordem < 3) ? 'aguardando_material' : op.etapa;
  await mudarEtapa(op._id, etapa, { proximaAcao: v.proximoPasso, proximaAcaoData: v.proximoPassoData });
}

// assistente: cancelar visita exige motivo (o banco também exige)
function exigirMotivoCancelamento(v, base) {
  if (!ehAssistente() || v.status !== 'Cancelada' || (base && base.status === 'Cancelada') || motivoOk(v.motivoCancelamento)) return;
  const m = `Informe o motivo do cancelamento (mínimo ${MIN_MOTIVO} letras).`;
  throw new ErroCRM('validacao', m, { campos: { motivoCancelamento: m } });
}
// DECISÃO (N-1): salvarVisita com status "Realizada" (criação ou transição) aplica o mesmo efeito de concluirVisita;
// `dados.avancarOportunidade` (padrão true) controla o avanço da etapa. Na criação Realizada, a oportunidade em
// prospecção vai direto para aguardando_material (não para primeiro_contato).
export async function salvarVisita(dados, id = null) {
  guardaDados();
  const avancar = dados?.avancarOportunidade !== false;
  const entrada = semInternos(dados);
  delete entrada.reagendadaPara; delete entrada.avancarOportunidade;
  if (!id) {
    const emp = acharEmpresa(entrada.empresaId);
    if (!emp) throw new ErroCRM('validacao', 'Escolha a empresa.', { campos: { empresaId: 'Escolha a empresa.' } });
    exigir(emp, 'Empresa');
    const uid = emp._carteira;
    const v = normVisita(entrada);
    exigirValido(validarVisita(v));
    exigirMotivoCancelamento(v, null);
    const op = checarOportunidadeDaVisita(v, uid);
    const collPath = `carteiras/${uid}/visitas`;
    const nid = novoId(collPath);
    await escrever(`${collPath}/${nid}`, 'set', { ...v, ...carimboNovo() });
    if (v.status === 'Realizada') await propagarRealizada(v, uid, avancar);
    else if (op && op.etapa === 'prospeccao' && v.status === 'Agendada') {
      try { await mudarEtapa(op._id, 'primeiro_contato'); } catch (e) { /* visita já salva */ }
    }
    return nid;
  }
  const item = exigir(acharVisita(id), 'Visita');
  const base = normVisita(item);
  if (entrada.empresaId !== undefined && entrada.empresaId !== base.empresaId) {
    const emp = acharEmpresa(entrada.empresaId);
    if (!emp || emp._carteira !== item._carteira) {
      throw new ErroCRM('validacao', 'A empresa deve ser da mesma carteira.', { campos: { empresaId: 'A empresa deve ser da mesma carteira.' } });
    }
  }
  const v = normVisita({ ...base, ...entrada });
  exigirValido(validarVisita(v));
  exigirMotivoCancelamento(v, base);
  checarOportunidadeDaVisita(v, item._carteira);
  const payload = diferencas(item, v, CAMPOS_VISITA);
  if (Object.keys(payload).length) await escrever(item._path, 'update', { ...payload, ...carimboEdicao() });
  if (v.status === 'Realizada' && base.status !== 'Realizada') await propagarRealizada(v, item._carteira, avancar);
  return id;
}

export async function excluirVisita(id) {
  guardaDados();
  if (ehAssistente()) throw ERRO_ASSISTENTE('excluir visitas', 'excluir_so_gestor');
  const item = exigir(acharVisita(id), 'Visita');
  await escrever(item._path, 'delete');
  return id;
}

export async function concluirVisita(id, { resultado, proximoPasso, proximoPassoData, avancarOportunidade = false } = {}) {
  guardaDados();
  const item = exigir(acharVisita(id), 'Visita');
  const v = normVisita({ ...item, status: 'Realizada', resultado, proximoPasso, proximoPassoData });
  const r = validarVisita(v);
  exigirValido(r);
  await escrever(item._path, 'update', {
    status: 'Realizada', resultado: v.resultado, proximoPasso: v.proximoPasso, proximoPassoData: v.proximoPassoData, ...carimboEdicao(),
  });
  await propagarRealizada(v, item._carteira, avancarOportunidade);
  return id;
}

export async function cancelarVisita(id, motivoCancelamento = '') {
  guardaDados();
  const item = exigir(acharVisita(id), 'Visita');
  exigirMotivoCancelamento({ status: 'Cancelada', motivoCancelamento: str(motivoCancelamento, 200) }, item);
  await escrever(item._path, 'update', { status: 'Cancelada', motivoCancelamento: str(motivoCancelamento, 200), ...carimboEdicao() });
  return id;
}

export async function reagendarVisita(id, { data, hora = '' } = {}) {
  guardaDados();
  const item = exigir(acharVisita(id), 'Visita');
  const nova = {
    empresaId: item.empresaId, oportunidadeId: item.oportunidadeId || null, tipo: item.tipo || 'Presencial',
    objetivo: item.objetivo || '', local: item.local || '', data, hora: hora || '', status: 'Agendada',
  };
  exigirValido(validarVisita(nova));
  const nid = await salvarVisita(nova);
  await escrever(item._path, 'update', { status: 'Reagendada', reagendadaPara: nid, ...carimboEdicao() });
  return nid;
}

// ============================================================ CRUD parceiro
export async function salvarParceiro(dados, id = null) {
  guardaDados();
  const entrada = semInternos(dados);
  const checarPai = (p, idProprio) => {
    if (!p.parceiroPaiId) return;
    const pai = acharParceiro(p.parceiroPaiId);
    const msg = p.parceiroPaiId === idProprio ? 'O subparceiro não pode ser pai dele mesmo.'
      : (!pai ? 'Parceiro principal não encontrado.' : (categoriaParceiro(pai) !== 'parceiro' ? 'O principal deve ser da categoria Parceiro.' : ''));
    if (msg) throw new ErroCRM('validacao', msg, { campos: { parceiroPaiId: msg } });
  };
  if (!id) {
    const p = normParceiro(entrada);
    exigirValido(validarParceiro(entrada));
    if (ehAssistente() && p.comissaoPct !== COMISSAO_PCT_PADRAO) {
      throw new ErroCRM('sem_permissao', `Cadastre com a % padrão (${COMISSAO_PCT_PADRAO}%); só o gestor altera a % de comissão.`, { motivo: 'comissao_so_gestor', campos: { comissaoPct: 'Só o gestor altera a %.' } });
    }
    checarPai(p, null);
    const nid = novoId('parceiros');
    await escrever(`parceiros/${nid}`, 'set', { ...p, ...carimboNovo() });
    return nid;
  }
  const item = exigir(acharParceiro(id), 'Parceiro');
  if (!podeEditarParceiro(item)) throw new ErroCRM('sem_permissao', 'Só o gestor ou quem cadastrou este parceiro pode editá-lo.', { motivo: 'parceiro_so_gestor' });
  const mesclado = { ...normParceiro(item), ...entrada };
  const p = normParceiro(mesclado);
  exigirValido(validarParceiro(mesclado));
  checarPai(p, id);
  const payload = diferencas(item, p, CAMPOS_PARCEIRO);
  if (!_me.isOwner && 'comissaoPct' in payload) throw new ErroCRM('sem_permissao', 'Só o gestor altera a % de comissão de um parceiro.', { motivo: 'comissao_so_gestor', campos: { comissaoPct: 'Só o gestor altera a %.' } });
  if (Object.keys(payload).length) await escrever(item._path, 'update', { ...payload, ...carimboEdicao() });
  return id;
}

export function podeEditarParceiro(p) {
  if (!_me || !p) return false;
  return _me.isOwner || (!!p.criadoPor && p.criadoPor === _me.id);
}
export function podeAlterarComissaoParceiro() { return !!(_me && _me.isOwner); }
// Vínculos de um parceiro no STORE: oportunidades em QUALQUER papel, empresas (origem) e subparceiros ligados a ele.
export function vinculosParceiro(id) {
  return {
    oportunidades: STORE.oportunidades.filter((o) => PAPEIS_OPORTUNIDADE.some((pp) => o[pp.campoId] === id) || (o.participantes || []).some((p) => p.parceiroId === id)).length,
    empresas: STORE.empresas.filter((e) => e.parceiroOrigemId === id).length,
    subparceiros: STORE.parceiros.filter((p) => p._id !== id && p.parceiroPaiId === id).length,
  };
}
export async function excluirParceiro(id) {
  guardaDados();
  if (!_me.isOwner) throw new ErroCRM('sem_permissao', 'Só o gestor pode excluir parceiros; use Inativar.', { motivo: 'parceiro_so_gestor' });
  const item = exigir(acharParceiro(id), 'Parceiro');
  const v = vinculosParceiro(id);
  if (v.oportunidades || v.empresas || v.subparceiros) {
    throw new ErroCRM('tem_vinculos', 'Parceiro em uso. Inative-o em vez de excluir.', { ...v, visitas: 0 });
  }
  await escrever(item._path, 'delete');
  return id;
}

const caminhoDelegacoes = (uid) => `delegacoes/${uid}/itens`;
// ============================================================ delegações (tarefas) — E2
export const PRIORIDADES_DELEGACAO = ['normal', 'alta'];
export const STATUS_DELEGACAO = ['aberta', 'concluida', 'cancelada'];
const CAMPOS_DELEGACAO = ['titulo', 'descricao', 'empresaId', 'oportunidadeId', 'prazo', 'prioridade', 'status', 'concluidaEm', 'concluidaPor',
  'comentarioConclusao', 'canceladaEm'];
function normDelegacao(d) {
  d = d || {};
  return {
    titulo: str(d.titulo, 120),
    descricao: str(d.descricao, 2000),
    empresaId: idOuNull(d.empresaId),
    oportunidadeId: idOuNull(d.oportunidadeId),
    prazo: str(d.prazo),
    prioridade: PRIORIDADES_DELEGACAO.includes(d.prioridade) ? d.prioridade : 'normal',
    status: STATUS_DELEGACAO.includes(d.status) ? d.status : 'aberta',
    concluidaEm: str(d.concluidaEm),
    concluidaPor: idOuNull(d.concluidaPor),
    comentarioConclusao: str(d.comentarioConclusao, 1000),
    canceladaEm: str(d.canceladaEm),
  };
}
export function validarDelegacao(dd) {
  const d = normDelegacao(dd);
  const erros = {};
  if (!d.titulo) erros.titulo = 'Informe o que deve ser feito.';
  if (!d.prazo) erros.prazo = 'Informe o prazo.';
  else if (!diaValido(d.prazo)) erros.prazo = 'Data inválida.';
  if (dd && dd.prioridade && !PRIORIDADES_DELEGACAO.includes(dd.prioridade)) erros.prioridade = 'Prioridade inválida.';
  return resultado(erros);
}
const acharDelegacao = (id) => STORE.delegacoes.find((d) => d._id === id) || null;
function checarVinculosDelegacao(d, uid) {
  if (d.empresaId) {
    const e = acharEmpresa(d.empresaId);
    if (!e || e._carteira !== uid) throw new ErroCRM('validacao', 'A empresa deve ser da carteira do executivo.', { campos: { empresaId: 'A empresa deve ser da carteira do executivo.' } });
  }
  if (d.oportunidadeId) {
    const o = acharOportunidade(d.oportunidadeId);
    if (!o || o._carteira !== uid || (d.empresaId && o.empresaId !== d.empresaId)) {
      throw new ErroCRM('validacao', 'A oportunidade deve ser da mesma carteira/empresa.', { campos: { oportunidadeId: 'A oportunidade deve ser da mesma carteira/empresa.' } });
    }
  }
}
function exigirDelegador() {
  guardaEscrita();
  if (!verTudo()) throw new ErroCRM('sem_permissao', 'Só o gestor e a assistente delegam tarefas.', { motivo: 'delegar_so_gestor_assistente' });
}
function exigirDelegacao(id) {
  const d = acharDelegacao(id);
  if (!d) throw new ErroCRM('nao_encontrado', 'Tarefa não encontrada.');
  return d;
}
export async function criarDelegacao(dados, { carteira = null } = {}) {
  exigirDelegador();
  const uid = carteira || dados?.carteira || null;
  if (!uid) throw new ErroCRM('validacao', 'Escolha o executivo.', { campos: { carteira: 'Escolha o executivo.' } });
  if (!_tab.carteiras.has(uid)) throw new ErroCRM('nao_encontrado', 'Carteira não encontrada.');
  const entrada = semInternos(dados);
  for (const k of ['status', 'concluidaEm', 'concluidaPor', 'comentarioConclusao', 'canceladaEm', 'carteira']) delete entrada[k];
  const d = normDelegacao(entrada);
  exigirValido(validarDelegacao(entrada));
  checarVinculosDelegacao(d, uid);
  const coll = caminhoDelegacoes(uid);
  const nid = novoId(coll);
  await escrever(`${coll}/${nid}`, 'set', { ...d, status: 'aberta', ...carimboNovo() });
  return nid;
}
export async function salvarDelegacao(dados, id = null) {
  if (!id) return criarDelegacao(dados, { carteira: dados?.carteira || null });
  exigirDelegador();
  const item = exigirDelegacao(id);
  const entrada = semInternos(dados);
  for (const k of ['status', 'concluidaEm', 'concluidaPor', 'comentarioConclusao', 'canceladaEm', 'carteira']) delete entrada[k];
  const mesclado = { ...normDelegacao(item), ...entrada };
  const d = normDelegacao(mesclado);
  exigirValido(validarDelegacao(mesclado));
  checarVinculosDelegacao(d, item._carteira);
  const payload = diferencas(item, d, CAMPOS_DELEGACAO);
  if (Object.keys(payload).length) await escrever(item._path, 'update', { ...payload, ...carimboEdicao() });
  return id;
}
export async function concluirDelegacao(id, comentario = '') {
  guardaEscrita();
  if (ehAssistente()) throw new ErroCRM('sem_permissao', TEXTO_MOTIVO.assistente_nao_conclui, { motivo: 'assistente_nao_conclui' });
  const item = exigirDelegacao(id);
  if (!_me.isOwner && item._carteira !== _me.id) throw new ErroCRM('sem_permissao', 'Esta tarefa não é sua.');
  if (item.status !== 'aberta') throw new ErroCRM('validacao', 'A tarefa não está aberta.', { campos: { status: 'A tarefa não está aberta.' } });
  await escrever(item._path, 'update', { status: 'concluida', concluidaEm: agoraISO(), concluidaPor: _me.id, comentarioConclusao: str(comentario, 1000), ...carimboEdicao() });
  return id;
}
export async function cancelarDelegacao(id) {
  exigirDelegador();
  const item = exigirDelegacao(id);
  if (item.status !== 'aberta') throw new ErroCRM('validacao', 'A tarefa não está aberta.', { campos: { status: 'A tarefa não está aberta.' } });
  await escrever(item._path, 'update', { status: 'cancelada', canceladaEm: agoraISO(), ...carimboEdicao() });
  return id;
}
// "Cobrar" (gestor/assistente): registra a cobrança na tarefa aberta; data e autor são gravados pelo banco.
export async function cobrarDelegacao(id, nota = '') {
  exigirDelegador();
  const item = exigirDelegacao(id);
  if (item.status !== 'aberta') throw new ErroCRM('validacao', 'Só tarefas abertas podem ser cobradas.', { campos: { status: 'A tarefa não está aberta.' } });
  const r = await enfileirar(item._path, () => rpc('cobrar_delegacao', { p_id: id, p_nota: str(nota, 300) }));
  if (r && r.id !== undefined) aplicarLinha('delegacoes', r);
  return id;
}
export function cobrancasDelegacao(d) {
  return (Array.isArray(d?.cobrancas) ? d.cobrancas : []).filter((c) => c && c.em).map((c) => ({ em: str(c.em), por: str(c.por), nota: str(c.nota) }));
}
export function podeCobrarDelegacao(d) { return !!(_me && verTudo() && d && d.status === 'aberta'); }
export async function excluirDelegacao(id) {
  guardaEscrita();
  if (!_me.isOwner) throw new ErroCRM('sem_permissao', 'Só o gestor exclui tarefas; use Cancelar.', { motivo: 'excluir_tarefa_so_gestor' });
  const item = exigirDelegacao(id);
  await escrever(item._path, 'delete');
  return id;
}
// Pura: tarefas abertas com prazo < hoje (ordem: mais atrasada primeiro). Opcional: filtrar por executivo.
export function tarefasVencidas(store, hoje, { executivo = null } = {}) {
  const lista = (store && store.delegacoes) || [];
  return lista
    .filter((d) => d && d.status === 'aberta' && d.prazo && d.prazo < hoje && (!executivo || d._carteira === executivo))
    .map((d) => ({ ...d, diasAtraso: diasEntre(d.prazo, hoje) }))
    .sort((a, b) => b.diasAtraso - a.diasAtraso || String(a.titulo).localeCompare(String(b.titulo), 'pt-BR'));
}

// ============================================================ carteiras gerenciadas (D) — só o gestor
function exigirGestor(acao) {
  guardaDados();
  if (!_me.isOwner) throw new ErroCRM('sem_permissao', `Só o gestor pode ${acao}.`, { motivo: 'carteira_so_gestor' });
}
function exigirGerenciada(uid) {
  const c = _tab.carteiras.get(uid);
  if (!c) throw new ErroCRM('nao_encontrado', 'Carteira não encontrada.');
  if (!c.gerenciada) throw new ErroCRM('sem_permissao', 'Esta ação vale só para carteiras gerenciadas (sem login).');
  return c;
}
export async function criarCarteiraGerenciada(nome, tipo = 'executivo') {
  exigirGestor('criar carteiras');
  const n = str(nome, 60);
  const erros = {};
  if (!n) erros.nome = 'Informe o nome.';
  if (!TIPOS_CARTEIRA_GERENCIADA.some((t) => t.id === tipo)) erros.tipo = 'Tipo inválido.';
  if (Object.keys(erros).length) throw new ErroCRM('validacao', 'Confira os campos destacados.', { campos: erros });
  const uid = novoId();
  await escrever(`carteiras/${uid}`, 'set', { gerenciada: true, nome: n, tipo, ativo: true, apelido: '' });
  return uid;
}
export async function renomearCarteiraGerenciada(uid, nome) {
  exigirGestor('renomear carteiras');
  exigirGerenciada(uid);
  const n = str(nome, 60);
  if (!n) throw new ErroCRM('validacao', 'Informe o nome.', { campos: { nome: 'Informe o nome.' } });
  await escrever(`carteiras/${uid}`, 'update', { nome: n, apelido: '' });
  return uid;
}
export async function desativarCarteiraGerenciada(uid, ativo = false) {
  exigirGestor('desativar carteiras');
  exigirGerenciada(uid);
  await escrever(`carteiras/${uid}`, 'update', { ativo: ativo === true });
  return uid;
}
export async function excluirCarteiraGerenciada(uid) {
  exigirGestor('excluir carteiras');
  exigirGerenciada(uid);
  const n = {
    empresas: STORE.empresas.filter((e) => e._carteira === uid).length,
    oportunidades: STORE.oportunidades.filter((o) => o._carteira === uid).length,
    visitas: STORE.visitas.filter((v) => v._carteira === uid).length,
  };
  if (n.empresas || n.oportunidades || n.visitas) {
    throw new ErroCRM('tem_vinculos', 'A carteira tem registros; desative-a em vez de excluir.', n);
  }
  await escrever(`carteiras/${uid}`, 'delete');
  for (const [id, d] of _tab.delegacoes) if (d._carteira === uid) _tab.delegacoes.delete(id); // banco apaga em cascata
  reconstruir('delegacoes');
  return uid;
}

// ============================================================ listas de prospecção (G)
export const COLUNAS_LISTA = ['cnpj', 'razaoSocial', 'nomeFantasia', 'matrizFilial', 'cnae', 'cnaeDescricao', 'porte',
  'municipio', 'uf', 'telefone', 'email', 'regimeTributario', 'anoRegime'];
const _cacheMunicipio = new Map();   // `${listaId}|${municipio}` -> [itens]
let _listaAberta = null;
const normMun = (m) => str(m).toUpperCase();
function exigirListas() {
  if (!_sb || !_me) throw new ErroCRM('sem_permissao', 'Sem acesso aos dados.');
  if (!verTudo()) throw new ErroCRM('sem_permissao', 'Listas de prospecção: só gestor e assistente.', { motivo: 'listas_so_gestor_assistente' });
}
export function podeVerListas() { return verTudo(); }
export function podeDistribuirLista() { return !!(_me && _me.isOwner); }
export function podeDescartarLista() { return verTudo(); }
export function descarteExigeMotivo() { return ehAssistente(); }
function itemDeLinhaLista(row) {
  const o = {};
  for (const c of COLUNAS_LISTA) { const v = row[snake(c)]; o[c] = (v === null || v === undefined) ? '' : v; }
  o.cnpj = normalizarCnpj(o.cnpj);
  o.anoRegime = numOuNull(row.ano_regime);
  o.listaId = row.lista_id || '';
  return o;
}
function itemStatus(listaId, row) {
  return { _id: row.cnpj, _path: `listas/${listaId}/status/${row.cnpj}`, _carteira: null, status: row.status, carteira: row.carteira_id || null,
    empresaId: row.empresa_id || null, em: row.em || '', por: row.por || null, motivo: row.motivo || '' };
}
async function carregarStatusLista(listaId) {
  const linhas = await selecionarTudo('listas_status', { lista_id: listaId }, 'cnpj');
  if (_listaAberta !== listaId) return;
  _listaStatus.clear();
  for (const row of linhas) _listaStatus.set(row.cnpj, itemStatus(listaId, row));
  reconstruir('listaStatus');
}
// Abre a lista: carrega e acompanha (realtime) os status dela. Só uma lista aberta por vez.
export function abrirLista(listaId) {
  exigirListas();
  if (_listaAberta === listaId) return;
  fecharLista();
  _listaAberta = listaId || null;
  if (!_listaAberta) { reconstruir('listaStatus'); return; }
  const id = _listaAberta, ger = _geracao;
  _canalLista = _sb.channel('lista-' + id + '-' + ger)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'listas_status', filter: `lista_id=eq.${id}` }, (p) => {
      if (ger !== _geracao || _listaAberta !== id) return;
      const tipo = p.eventType || p.type;
      if (tipo === 'DELETE') { if (_listaStatus.delete(p.old?.cnpj)) reconstruir('listaStatus'); }
      else if (p.new) { _listaStatus.set(p.new.cnpj, itemStatus(id, p.new)); reconstruir('listaStatus'); }
    })
    .subscribe();
  carregarStatusLista(id).catch((e) => traduzirErro(e));
}
export function fecharLista() {
  if (_canalLista) { try { _sb.removeChannel(_canalLista); } catch (e) { /* ok */ } _canalLista = null; }
  _listaAberta = null;
  if (_listaStatus.size) { _listaStatus.clear(); reconstruir('listaStatus'); }
}
export function listaAberta() { return _listaAberta; }
export function statusNaLista(cnpj) {
  const c = normalizarCnpj(cnpj);
  return _listaStatus.get(c) || null;
}
// Lê as empresas de um município da lista (paginado no servidor; cache em memória).
export async function carregarMunicipio(listaId, municipio, { forcar = false } = {}) {
  exigirListas();
  const mun = normMun(municipio);
  const chave = `${listaId}|${mun}`;
  if (!forcar && _cacheMunicipio.has(chave)) return _cacheMunicipio.get(chave);
  let linhas;
  try { linhas = await selecionarTudo('listas_empresas', { lista_id: listaId, municipio: mun }, 'cnpj'); } catch (e) { throw traduzirErro(e); }
  const itens = linhas.map(itemDeLinhaLista);
  _cacheMunicipio.set(chave, itens);
  return itens;
}
export function limparCacheListas() { _cacheMunicipio.clear(); }
// "Todas as listas": buscarNaLista, indicadoresListaServidor, municipiosDaLista e as ações em lote aceitam este id no lugar do da lista.
export const TODAS_LISTAS = '*';
// Municípios da lista com contagens: [{uf, municipio, total, distribuidas, descartadas, livres}]
export async function municipiosDaLista(listaId, uf = '') {
  exigirListas();
  if (listaId === TODAS_LISTAS) {   // muitas cidades: só as do estado escolhido
    if (!str(uf)) return [];
    const t = await rpc('municipios_listas', { p_uf: str(uf).toUpperCase() }, { escrita: false });
    return (t || []).map((x) => ({ uf: str(uf).toUpperCase(), municipio: x.municipio || '', total: Number(x.total) || 0 }));
  }
  const d = await rpc('municipios_lista', { p_lista: listaId }, { escrita: false });
  return (d || []).map((r) => {
    const total = Number(r.total) || 0, dist = Number(r.distribuidas) || 0, desc = Number(r.descartadas) || 0;
    return { uf: r.uf || '', municipio: r.municipio || '', total, distribuidas: dist, descartadas: desc, livres: total - dist - desc };
  });
}
// Busca filtrada no servidor (estado inteiro sem baixar tudo).
// filtros: { uf, municipio, regimes:[...], porte, cnae (prefixo), matrizFilial, texto (nome/CNPJ), status: 'livre'|'distribuida'|'descartada' }
// -> { total, maisDe (há MAIS do que total: a contagem parou no teto; temMais diz se existe próxima página), curto (texto genérico demais: nada foi procurado), itens:[{...COLUNAS_LISTA, status, carteira}] }
export async function buscarNaLista(listaId, filtros = {}, { pagina = 0, porPagina = 50 } = {}) {
  exigirListas();
  const f = filtros || {};
  const regs = Array.isArray(f.regimes) ? f.regimes.filter(Boolean) : (f.regime ? [f.regime] : null);
  const lim = Math.min(Math.max(Number(porPagina) || 50, 1), 500), off = Math.max(Number(pagina) || 0, 0) * lim;
  const d = listaId === TODAS_LISTAS ? await rpc('buscar_listas', {
    p_uf: str(f.uf).toUpperCase() || null, p_municipio: f.municipio ? normMun(f.municipio) : null, p_regimes: regs && regs.length ? regs : null,
    p_porte: str(f.porte) || null, p_texto: str(f.texto) || null, p_status: str(f.status) || null, p_limite: lim, p_offset: off,
  }, { escrita: false }) : await rpc('buscar_lista', {
    p_lista: listaId, p_uf: str(f.uf).toUpperCase() || null, p_municipio: f.municipio ? normMun(f.municipio) : null,
    p_regimes: regs && regs.length ? regs : null, p_porte: str(f.porte) || null, p_cnae: normalizarCnpj(f.cnae) || null,
    p_matriz_filial: str(f.matrizFilial) || null, p_texto: str(f.texto) || null, p_status: str(f.status) || null,
    p_limite: lim, p_offset: off,
  }, { escrita: false });
  return { total: Number(d?.total) || 0, maisDe: !!d?.maisDe, temMais: !!d?.temMais, curto: !!d?.curto, itens: (d?.itens || []).map((r) => ({ ...itemDeLinhaLista(r), status: r.status || 'livre', carteira: r.carteira_id || null })) };
}
export async function indicadoresListaServidor(listaId) {
  exigirListas();
  const d = (listaId === TODAS_LISTAS ? await rpc('indicadores_listas', {}, { escrita: false }) : await rpc('indicadores_lista', { p_lista: listaId }, { escrita: false })) || {};
  return { total: Number(d.total) || 0, distribuidas: Number(d.distribuidas) || 0, descartadas: Number(d.descartadas) || 0,
    comProposta: Number(d.comProposta) || 0, contratos: Number(d.contratos) || 0, honorarioFechado: round2(d.honorarioFechado),
    mensalFechado: round2(d.mensalFechado), porExecutivo: d.porExecutivo || {} };
}
// Distribui CNPJs da lista para a carteira (gestor). Em lotes de 100 (cada CNPJ é atômico no banco); pula conflitos.
// -> { criadas:[{cnpj, empresaId, oportunidadeId}], puladas:[{cnpj, motivo, uid?, executivo?}], interrompido:code|null }
export async function distribuirDaLista(listaId, cnpjs, carteira, { tese = 'Revisão geral', prazo = null, onProgresso = null } = {}) {   // prazo: até quando fazer o primeiro contato (vira a próxima ação)
  guardaDados();
  if (!_me.isOwner) throw new ErroCRM('sem_permissao', 'Só o gestor distribui empresas das listas.', { motivo: 'listas_so_gestor' });
  if (!carteira || !_tab.carteiras.has(carteira)) throw new ErroCRM('validacao', 'Escolha o executivo.', { campos: { carteira: 'Escolha o executivo.' } });
  if (!STORE.teses.some((t) => t.ativo && (t._id === tese || t.nome === tese))) throw new ErroCRM('validacao', 'Produto inválido ou desativado.', { campos: { tese: 'Produto inválido ou desativado.' } });
  if (prazo && (!diaValido(prazo) || prazo < hojeISO())) throw new ErroCRM('validacao', 'Escolha um prazo de hoje em diante.', { campos: { prazo: 'Escolha um prazo de hoje em diante.' } });
  const lista = [...new Set((cnpjs || []).map(normalizarCnpj))];
  const criadas = [], puladas = [];
  let interrompido = null;
  const LOTE = 100;
  for (let i = 0; i < lista.length; i += LOTE) {
    const parte = lista.slice(i, i + LOTE);
    try {
      guardaEscrita();
      const d = await rpc('distribuir_da_lista', { p_lista: listaId, p_cnpjs: parte, p_carteira: carteira, p_tese: tese, p_prazo: prazo || null });
      for (const c of d?.criadas || []) criadas.push({ cnpj: c.cnpj, empresaId: c.empresaId, oportunidadeId: c.oportunidadeId });
      for (const p of d?.puladas || []) puladas.push({ ...p, ...(p.uid ? { executivo: nomeExecutivo(p.uid) } : {}) });
    } catch (e) {
      const err = e instanceof ErroCRM ? e : traduzirErro(e, { escrita: true });
      interrompido = err.code;
      puladas.push(...lista.slice(i).map((c, k) => ({ cnpj: c, motivo: k === 0 ? 'interrompido: ' + err.message : 'interrompido' })));
      break;
    }
    if (typeof onProgresso === 'function') {
      try { onProgresso({ feitas: Math.min(i + LOTE, lista.length), total: lista.length, criadas: criadas.length, puladas: puladas.length }); } catch (e) { /* UI */ }
    }
  }
  if (criadas.length) {
    try { await Promise.all([recarregarTabela('empresas'), recarregarTabela('oportunidades')]); } catch (e) { /* realtime traz */ }
    if (_listaAberta === listaId) carregarStatusLista(listaId).catch(() => {});
  }
  return { criadas, puladas, interrompido };
}
// Descarta CNPJs da lista (gestor). Não mexe nos já distribuídos. -> { descartadas:n, puladas:[{cnpj,motivo}] }
export async function descartarDaLista(listaId, cnpjs, { motivo = '' } = {}) {
  guardaDados();
  if (!verTudo()) throw new ErroCRM('sem_permissao', 'Só o gestor e a assistente descartam empresas das listas.', { motivo: 'listas_so_gestor' });
  if (ehAssistente() && !motivoOk(motivo)) {
    const m = `Informe o motivo do descarte (mínimo ${MIN_MOTIVO} letras).`;
    throw new ErroCRM('validacao', m, { campos: { motivo: m } });
  }
  const lista = [...new Set((cnpjs || []).map(normalizarCnpj))];
  const invalidos = lista.filter((c) => !validarCnpj(c));
  const d = await rpc('descartar_da_lista', { p_lista: listaId, p_cnpjs: lista.filter(validarCnpj), p_motivo: str(motivo, 200) });
  if (_listaAberta === listaId) carregarStatusLista(listaId).catch(() => {});
  return { descartadas: Number(d?.descartadas) || 0, puladas: [...invalidos.map((c) => ({ cnpj: c, motivo: 'cnpj_invalido' })), ...(d?.puladas || [])] };
}
export async function reativarDaLista(listaId, cnpjs) {
  guardaDados();
  if (!_me.isOwner) throw new ErroCRM('sem_permissao', 'Só o gestor gerencia as listas.', { motivo: 'listas_so_gestor' });
  const n = await rpc('reativar_da_lista', { p_lista: listaId, p_cnpjs: [...new Set((cnpjs || []).map(normalizarCnpj))] });
  if (_listaAberta === listaId) carregarStatusLista(listaId).catch(() => {});
  return Number(n) || 0;
}
// Ações em lote vindas de "Todas as listas": itens [{listaId, cnpj}]; cada lista de origem é tratada na sua vez e o resultado é somado.
function porLista(itens) {
  const m = new Map();
  for (const x of itens || []) { if (!x?.listaId) continue; if (!m.has(x.listaId)) m.set(x.listaId, []); m.get(x.listaId).push(x.cnpj); }
  return [...m];
}
export async function distribuirItens(itens, carteira, opt = {}) {
  const out = { criadas: [], puladas: [], interrompido: null };
  const grupos = porLista(itens);
  for (let i = 0; i < grupos.length; i++) {
    const r = await distribuirDaLista(grupos[i][0], grupos[i][1], carteira, opt);
    out.criadas.push(...r.criadas); out.puladas.push(...r.puladas);
    if (r.interrompido) { out.interrompido = r.interrompido; for (const [, cs] of grupos.slice(i + 1)) out.puladas.push(...cs.map((c) => ({ cnpj: c, motivo: 'interrompido' }))); break; }
  }
  return out;
}
export async function descartarItens(itens, opt = {}) {
  const out = { descartadas: 0, puladas: [] };
  for (const [id, cs] of porLista(itens)) { const r = await descartarDaLista(id, cs, opt); out.descartadas += r.descartadas; out.puladas.push(...r.puladas); }
  return out;
}
export async function reativarItens(itens) { let n = 0; for (const [id, cs] of porLista(itens)) n += await reativarDaLista(id, cs); return n; }

// ------------------------------------------------------------ busca de prospect (cadastro de empresa; todos os papéis)
const RE_BUSCA_CURTA = 3;
// Dá para buscar? 3+ letras em alguma palavra, ou 4+ dígitos (CNPJ parcial, com ou sem pontuação).
export function termoBuscavel(termo) {
  const t = String(termo || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return /[a-z]/i.test(t) ? t.split(/[^a-z0-9]+/i).some((p) => p.length >= RE_BUSCA_CURTA) : normalizarCnpj(t).length >= 4;
}
const conflitoDe = (d) => ({ ...conflitoBase(d), ...bloqueioDe(d) });
const conflitoBase = (d) => (d && d.conflito ? { conflito: true, mesmaCarteira: d.mesmaCarteira === true, uid: d.uid || null, empresaId: d.empresaId || null,
  executivo: d.executivo || (d.uid ? nomeExecutivo(d.uid) : '') } : { conflito: false, mesmaCarteira: false, uid: null, empresaId: null, executivo: '' });
// -> { itens:[{cnpj, razaoSocial, nomeFantasia, municipio, uf, regimeTributario, matrizFilial, listaId, descartada, conflito}], mais, curto }
export async function buscarProspect(termo, { limite = 20 } = {}) {
  if (!_sb || !_me) throw new ErroCRM('sem_permissao', 'Sem acesso aos dados.');
  if (!termoBuscavel(termo)) return { itens: [], mais: false, curto: true };
  const d = await rpc('buscar_prospect', { p_termo: str(termo, 80), p_limite: limite }, { escrita: false });
  return { itens: (d?.itens || []).map((x) => ({ ...x, conflito: conflitoDe(x.conflito) })), mais: d?.mais === true, curto: d?.curto === true };
}
// Ficha de uma empresa da lista (com CNAE, porte, contato, ano do regime e o nome da lista) ou null.
export async function obterProspect(cnpj, listaId = null) {
  if (!_sb || !_me) throw new ErroCRM('sem_permissao', 'Sem acesso aos dados.');
  const c = normalizarCnpj(cnpj);
  if (!validarCnpj(c)) return null;
  const d = await rpc('obter_prospect', { p_cnpj: c, p_lista: listaId }, { escrita: false });
  return d ? { ...d, conflito: conflitoDe(d.conflito) } : null;
}

// ------------------------------------------------------------ matriz e filiais (mesma raiz de CNPJ)
export const raizCnpj = (c) => normalizarCnpj(c).slice(0, 8);
export const ehMatriz = (c) => normalizarCnpj(c).slice(8, 12) === '0001';
// Empresas do grupo nas listas + as cadastradas que a pessoa vê. -> { raiz, total, itens:[{cnpj, razaoSocial, nomeFantasia, municipio, uf, matriz, naLista, listaId, conflito}] }
export async function empresasDoGrupo(cnpj, { limite = 100 } = {}) {
  if (!_sb || !_me) throw new ErroCRM('sem_permissao', 'Sem acesso aos dados.');
  const d = await rpc('empresas_do_grupo', { p_cnpj: normalizarCnpj(cnpj), p_limite: limite }, { escrita: false });
  return { raiz: d?.raiz || raizCnpj(cnpj), total: Number(d?.total) || 0, itens: (d?.itens || []).map((x) => ({ ...x, conflito: conflitoDe(x.conflito) })) };
}
// { raiz: total de empresas do grupo } dos grupos com mais de uma, só para as empresas que a pessoa já vê.
export async function contarFiliais() {
  if (!_sb || !_me) return {};
  return (await rpc('contar_filiais', {}, { escrita: false })) || {};
}
// Só aviso (nunca bloqueia): { executivos:[nomes de quem já atende o grupo], filial, matriz|null, semCota }
export async function checarGrupoCnpj(cnpj, idIgnorar = null, { carteira = null } = {}) {
  const c = normalizarCnpj(cnpj), vazio = { executivos: [], filial: false, matriz: null, semCota: false };
  if (!_sb || !_me || !validarCnpj(c)) return vazio;
  const d = await rpc('checar_grupo_cnpj', { p_cnpj: c, p_ignorar: idIgnorar, p_carteira: carteira || _me.id }, { escrita: false });
  return { ...vazio, ...(d || {}) };
}

// ------------------------------------------------------------ grupo econômico (empresas de CNPJ diferentes do mesmo dono)
// STORE.grupos = [{_id, nome}] e STORE.grupoEmpresas = [{empresaId, grupoId}], só das empresas que a pessoa vê. Fora do realtime
// (o aviso de exclusão iria para todos): recarrega depois de cada ação e na ressincronização. Sem a migração B, ficam vazios.
export async function carregarGrupos() {
  const ger = _geracao;
  let g, e;
  try { [g, e] = await Promise.all([selecionarTudo('grupos'), selecionarTudo('grupo_empresas', null, 'empresa_id')]); } catch (err) { if (ehErroRede(err)) return; g = []; e = []; }
  if (ger !== _geracao) return;
  STORE.grupos = g.map((x) => ({ _id: x.id, nome: x.nome || '' }));
  STORE.grupoEmpresas = e.map((x) => ({ empresaId: x.empresa_id, grupoId: x.grupo_id }));
  agendarChange('grupos');
}
// Cria ou edita: { id|null, nome, entram:[empresaId], saem:[empresaId] } -> { id, executivos:[nomes, só aviso] }
export async function salvarGrupo({ id = null, nome, entram = [], saem = [] }) {
  guardaDados();
  if (!str(nome)) throw new ErroCRM('validacao', 'Dê um nome ao grupo.', { campos: { nome: 'Dê um nome ao grupo.' } });
  try {
    const d = await rpc('salvar_grupo', { p_id: id, p_nome: str(nome, 80), p_empresas: entram });
    for (const x of saem) await rpc('tirar_do_grupo', { p_empresa: x });
    return { id: d?.id, executivos: d?.executivos || [] };
  } finally { await carregarGrupos(); }
}
export async function tirarDoGrupo(empresaId) { guardaDados(); const n = await rpc('tirar_do_grupo', { p_empresa: empresaId }); await carregarGrupos(); return Number(n) || 0; }
export async function desfazerGrupo(id) { guardaDados(); await rpc('desfazer_grupo', { p_grupo: id }); await carregarGrupos(); return id; }
export async function outrosDoGrupo(id) { const d = await rpc('outros_do_grupo', { p_grupo: id }, { escrita: false }); return { n: Number(d?.n) || 0, executivos: d?.executivos || [] }; }

// ------------------------------------------------------------ tarefas administrativas (só o próprio gestor; tabela tarefas_gestor)
export function podeTarefaGestor() { return !!(_me && _me.isOwner); }
const deTarefaG = (r) => ({ _id: r.id, titulo: r.titulo || '', descricao: r.descricao || '', prazo: r.prazo || '', prioridade: r.prioridade || 'normal', cliente: r.cliente || '', empresaId: r.empresa_id || null,
  status: r.status || 'aberta', concluidaEm: r.concluida_em || '', criadoEm: r.criado_em || '' });
export async function carregarTarefasGestor() {
  if (!podeTarefaGestor()) return;
  const ger = _geracao;
  let t;
  try { t = await selecionarTudo('tarefas_gestor'); } catch (err) { if (ehErroRede(err)) return; t = []; }
  if (ger !== _geracao) return;
  STORE.tarefasGestor = t.map(deTarefaG); agendarChange('tarefasGestor');
}
export function validarTarefaGestor(t) {
  const erros = {};
  if (!str(t?.titulo)) erros.titulo = 'Escreva a tarefa.'; else if (str(t.titulo).length > 120) erros.titulo = 'No máximo 120 letras.';
  if (t?.prazo && !diaValido(t.prazo)) erros.prazo = 'Data inválida.';
  return { ok: !Object.keys(erros).length, erros };
}
async function gravarTarefaG(montar) {
  guardaDados();
  if (!podeTarefaGestor()) throw new ErroCRM('sem_permissao', 'Tarefas administrativas são só do gestor.');
  let q; try { q = await montar(_sb.from('tarefas_gestor')); } catch (e) { throw traduzirErro(e, { escrita: true }); }
  if (falhou(q)) throw traduzirErro(q.error, { escrita: true });
  await carregarTarefasGestor();
  if (!(q.data || []).length) throw new ErroCRM('nao_encontrado', 'Tarefa não encontrada.');
  return q.data[0].id;
}
export async function salvarTarefaGestor(dados, id = null) {
  exigirValido(validarTarefaGestor(dados));
  const l = { titulo: str(dados.titulo, 120), descricao: str(dados.descricao, 1000), prazo: dados.prazo || null, prioridade: dados.prioridade === 'alta' ? 'alta' : 'normal', cliente: dados.empresaId ? '' : str(dados.cliente, 120), empresa_id: dados.empresaId || null };
  return gravarTarefaG((t) => (id ? t.update(l).eq('id', id).select() : t.insert({ id: novoId(), ...l }).select()));
}
export async function concluirTarefaGestor(id, feita = true) { return gravarTarefaG((t) => t.update({ status: feita ? 'concluida' : 'aberta', concluida_em: feita ? agoraISO() : null }).eq('id', id).select()); }
export async function excluirTarefaGestor(id) { return gravarTarefaG((t) => t.delete().eq('id', id).select()); }

// ------------------------------------------------------------ importar lista pela tela (só gestor)
export function podeImportarLista() { return !!(_me && _me.isOwner); }
// Pura: lê o CSV do caderno (";" ou ",", com/sem BOM, campos entre aspas). -> { linhas, lidas, invalidas, repetidas, ufs, municipio, regimes, ano, faltam }
export function lerCsvLista(texto) {
  const t = String(texto || '').replace(/^\ufeff/, '');
  const fim1 = t.indexOf('\n'), cab1 = fim1 < 0 ? t : t.slice(0, fim1);
  const sep = cab1.includes(';') ? ';' : ',';
  let i = 0;
  const n = t.length;
  function registro() {   // próximo registro -> [campos] | null
    if (i >= n) return null;
    const out = [];
    for (;;) {
      let v = '';
      if (t[i] === '"') {
        i++;
        for (;;) {
          const j = t.indexOf('"', i);
          if (j < 0) { v += t.slice(i); i = n; break; }
          v += t.slice(i, j); i = j + 1;
          if (t[i] === '"') { v += '"'; i++; } else break;
        }
        while (i < n && t[i] !== sep && t[i] !== '\n') i++;
      } else {
        let j = i;
        while (j < n && t[j] !== sep && t[j] !== '\n') j++;
        v = t.slice(i, j); i = j;
        if (v.endsWith('\r')) v = v.slice(0, -1);
      }
      out.push(v.trim());
      if (t[i] === sep) { i++; continue; }
      i++;
      return out;
    }
  }
  const cab = (registro() || []).map((c) => c.toLowerCase());
  const pos = COLUNAS_LISTA.map((c) => cab.indexOf(c.toLowerCase()));
  const faltam = ['cnpj', 'razaoSocial', 'municipio', 'uf', 'regimeTributario'].filter((c) => pos[COLUNAS_LISTA.indexOf(c)] < 0);
  const vazio = { linhas: [], lidas: 0, invalidas: 0, repetidas: 0, ufs: [], municipio: '', regimes: [], ano: null, faltam };
  if (faltam.length) return vazio;
  const linhas = [], vistos = new Set(), ufs = new Set(), muns = new Set(), regs = new Set();
  let lidas = 0, invalidas = 0, repetidas = 0, ano = null, reg;
  while ((reg = registro())) {
    if (reg.length === 1 && !reg[0]) continue;
    lidas++;
    const o = {};
    COLUNAS_LISTA.forEach((c, k) => { o[c] = pos[k] >= 0 ? (reg[pos[k]] || '') : ''; });
    o.cnpj = normalizarCnpj(o.cnpj);
    if (o.cnpj.length < 14 && o.cnpj.length >= 11) o.cnpj = o.cnpj.padStart(14, '0');   // Excel come os zeros da frente
    if (!validarCnpj(o.cnpj)) { invalidas++; continue; }
    if (vistos.has(o.cnpj)) { repetidas++; continue; }
    vistos.add(o.cnpj);
    if (o.uf) ufs.add(o.uf.toUpperCase());
    muns.add(o.municipio.toUpperCase());
    if (o.regimeTributario) regs.add(o.regimeTributario);
    const a = Number(o.anoRegime); if (a > 1990 && a < 2100 && (!ano || a > ano)) ano = a;
    linhas.push(o);
  }
  return { linhas, lidas, invalidas, repetidas, ufs: [...ufs].sort(), municipio: muns.size === 1 ? [...muns][0] : '', regimes: REGIMES.filter((x) => regs.has(x)), ano, faltam: [] };
}
// Pura: identificação da lista. Mesmo id que o caderno do Colab usava (go-rp, rio_verde_go-rp): reimportar atualiza a mesma lista.
export function metaDaLista(csv, { dataBase = '' } = {}) {
  const semAc = (x) => String(x).normalize('NFKD').replace(/[^\x00-\x7f]/g, '');
  const ufs = csv.ufs.join('-'), regs = ['Lucro Real', 'Lucro Presumido', 'Lucro Arbitrado', 'Simples Nacional', 'Imune/Isenta'].filter((x) => csv.regimes.includes(x));
  const sigla = regs.map((x) => x.toLowerCase().replace('lucro ', '')[0]).join('') || 'x';
  const alvo = (csv.municipio ? csv.municipio + '_' : '') + (ufs || 'br');
  return { id: semAc(alvo).toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_.-]/g, '').slice(0, 50) + '-' + sigla,
    nome: ((csv.municipio ? csv.municipio + ' – ' : '') + (csv.ufs.join(', ') || 'Brasil') + (regs.length ? ' – ' + regs.join(' e ') : '')).slice(0, 120),
    uf: csv.ufs.join(','), municipio: csv.municipio, regimes: csv.regimes, data_base: dataBase || null, ano_regime: csv.ano };
}
// Confere a soma ANTES de gravar. itens = [{id, total}] -> { cabe, bancoMb, previstoMb, limiteMb, novas, maxNovas }
export async function espacoParaListas(itens) {
  if (!podeImportarLista()) throw new ErroCRM('sem_permissao', TEXTO_MOTIVO.listas_so_gestor, { motivo: 'listas_so_gestor' });
  const d = await rpc('espaco_listas', {}, { escrita: false });
  const novas = (itens || []).reduce((s, x) => s + Math.max(0, x.total - (Number(d.listas?.[x.id]) || 0)), 0);
  const previstoMb = d.bancoMb + Math.round(novas * d.bytesPorEmpresa / 1048576);
  return { cabe: !novas || previstoMb <= d.limiteMb, bancoMb: d.bancoMb, previstoMb, limiteMb: d.limiteMb, novas, maxNovas: Math.max(0, Math.floor((d.limiteMb - d.bancoMb) * 1048576 / d.bytesPorEmpresa)) };
}
const LOTE_IMPORTACAO = 500;
// Envia em lotes; reenviar é seguro (não duplica). inicio = quantas linhas já foram (retomar). sinal.parar = true interrompe entre lotes.
// -> { enviadas, gravadas, iguais, invalidas, bancoMb, parada, total? }. Erro: ErroCRM com extra.enviadas (de onde retomar).
export async function importarLista(meta, linhas, { inicio = 0, onProgresso = null, sinal = null, esperas = [2000, 5000, 10000, 20000, 30000] } = {}) {
  if (!_sb || !_me) throw new ErroCRM('sem_permissao', 'Sem acesso aos dados.');
  if (!podeImportarLista()) throw new ErroCRM('sem_permissao', TEXTO_MOTIVO.listas_so_gestor, { motivo: 'listas_so_gestor' });
  if (!linhas || !linhas.length) throw new ErroCRM('validacao', 'O arquivo não tem empresas válidas.', { campos: {} });
  const r = { enviadas: Math.max(0, Math.min(inicio, linhas.length)), gravadas: 0, iguais: 0, invalidas: 0, bancoMb: null, parada: false };
  const avisar = (extra = {}) => { if (typeof onProgresso === 'function') { try { onProgresso({ ...r, total: linhas.length, ...extra }); } catch (e) { /* UI */ } } };
  const comRetentativa = async (fn) => {
    for (let t = 0; ; t++) {
      try { return await fn(); } catch (e) {
        if (!['offline', 'desconhecido', 'limite'].includes(e.code) || t >= esperas.length || sinal?.parar) { e.extra = { ...(e.extra || {}), enviadas: r.enviadas }; throw e; }
        avisar({ tentando: t + 1 });
        await new Promise((ok) => setTimeout(ok, esperas[t]));
      }
    }
  };
  let primeiro = true;
  while (r.enviadas < linhas.length) {
    if (sinal?.parar) { r.parada = true; return r; }
    const parte = linhas.slice(r.enviadas, r.enviadas + LOTE_IMPORTACAO);
    const d = await comRetentativa(() => rpc('importar_lista_lote', { p_meta: primeiro ? { ...meta, total: linhas.length } : meta, p_linhas: parte }));
    primeiro = false;
    r.enviadas += parte.length;
    r.gravadas += Number(d?.gravadas) || 0; r.iguais += Number(d?.iguais) || 0; r.invalidas += Number(d?.invalidas) || 0; r.bancoMb = d?.bancoMb ?? r.bancoMb;
    avisar();
  }
  const f = await comRetentativa(() => rpc('recalcular_lista', { p_lista: meta.id }));
  try { await recarregarTabela('listas'); } catch (e) { /* realtime traz */ }
  _cacheMunicipio.clear();
  if (_estado.estado === 'offline' && globalThis.navigator?.onLine !== false) ressincronizar().catch(() => {});
  return { ...r, total: Number(f?.total) || 0 };
}

// Pura: indicadores da lista cruzando empresas com origemListaId (mesma da Fase 1).
export function indicadoresLista(store, listaId) {
  const st = store || {};
  const meta = (st.listas || []).find((l) => l._id === listaId) || {};
  const emps = (st.empresas || []).filter((e) => e.origemListaId === listaId);
  const ids = new Set(emps.map((e) => `${e._carteira}|${e._id}`));
  const ops = (st.oportunidades || []).filter((o) => ids.has(`${o._carteira}|${o.empresaId}`));
  const empresasCom = (f) => new Set(ops.filter(f).map((o) => `${o._carteira}|${o.empresaId}`)).size;
  const viuProposta = (o) => (ETAPA_POR_ID[o.etapa]?.ordem >= 6 && o.etapa !== 'perdido') || (o.historico || []).some((h) => h.etapa === 'apresentacao');
  const ganhos = ops.filter((o) => o.etapa === 'ganho');
  const porExecutivo = {};
  for (const e of emps) porExecutivo[e._carteira] = (porExecutivo[e._carteira] || 0) + 1;
  const statusLista = (st.listaStatus || []).filter((x) => x._path && x._path.startsWith(`listas/${listaId}/status/`));
  return {
    total: Number(meta.total) || 0,
    distribuidas: emps.length,
    descartadas: statusLista.filter((x) => x.status === 'descartada').length,
    comProposta: empresasCom(viuProposta),
    contratos: ganhos.length,
    honorarioFechado: round2(ganhos.reduce((a, o) => a + (Number(o.honorarioEstimado) || 0), 0)),
    mensalFechado: round2(ganhos.reduce((a, o) => a + (Number(o.valorMensal) || 0), 0)),
    porExecutivo,
  };
}
