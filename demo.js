// demo.js – dados de EXEMPLO só em memória (modo demonstração). Nunca toca no banco nem no DOM.
// gerarDemo({ meId, isOwner, meNome, hoje }) -> { store, nomes:{uid:{nome,email}} }
// O store tem o mesmo formato de D.STORE (itens com _id, _carteira, _path), para R.* e a tela lerem igual.

function rng(seed) { // mulberry32 – determinístico (as telas ficam iguais a cada abertura)
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pad = n => String(n).padStart(2, '0');
function somar(dia, n) { const [y, m, d] = dia.split('-').map(Number); const x = new Date(Date.UTC(y, m - 1, d + n)); return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(x.getUTCDate())}`; }
function mesOffset(dia, k, d) { const [y, m] = dia.split('-').map(Number); const x = new Date(Date.UTC(y, m - 1 + k, 1)); const ult = new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate(); return `${x.getUTCFullYear()}-${pad(x.getUTCMonth() + 1)}-${pad(Math.min(d, ult))}`; }
const iso = (dia, h = 12) => `${dia}T${pad(h)}:00:00.000Z`;
const r2 = n => Math.round(n * 100) / 100;
function cnpjDe(base12) {
  const d = base12.split('').map(Number);
  for (const w of [[5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2], [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]]) {
    const s = w.reduce((acc, p, i) => acc + p * d[i], 0); const r = s % 11; d.push(r < 2 ? 0 : 11 - r);
  }
  return d.join('');
}

const PROB = { prospeccao: 5, primeiro_contato: 10, aguardando_material: 20, aguardando_calculo: 30, calculo_pronto: 40, apresentacao: 55, negociacao: 75, ganho: 100, perdido: 0 };
const ORDEM = ['prospeccao', 'primeiro_contato', 'aguardando_material', 'aguardando_calculo', 'calculo_pronto', 'apresentacao', 'negociacao'];

const PARCEIROS = [
  ['Marcos Tavares', 'Contábil Cerrado', 'Contador', 'Rio Verde', 'GO', 10],
  ['Luciana Mendes', 'Escritório Fiscal Chapadão', 'Escritório contábil', 'Sorriso', 'MT', 12],
  ['Ricardo Lima', 'Rep. Norte Agro', 'Representante', 'Paragominas', 'PA', 15],
  ['Fernanda Rocha', 'Assessoria Triângulo', 'Escritório contábil', 'Uberlândia', 'MG', 10],
  ['Paulo Henrique Alves', 'Alves & Prado Advocacia', 'Advogado', 'Jataí', 'GO', 8],
];
// [nome fantasia, razão social, segmento, regime, município, UF]
const EMPRESAS = [
  ['Fazenda Boa Esperança', 'BOA ESPERANCA AGROPECUARIA LTDA', 'Agronegócio', 'Lucro Real', 'Rio Verde', 'GO'],
  ['Grãos do Oeste', 'GRAOS DO OESTE ARMAZENS GERAIS LTDA', 'Agronegócio', 'Lucro Real', 'Sorriso', 'MT'],
  ['Posto Estrela do Cerrado', 'ESTRELA DO CERRADO COMBUSTIVEIS LTDA', 'Posto de combustível', 'Lucro Presumido', 'Rio Verde', 'GO'],
  ['Supermercado Bom Preço', 'BOM PRECO SUPERMERCADOS LTDA', 'Supermercado', 'Lucro Real', 'Jataí', 'GO'],
  ['Cerealista Planalto', 'CEREALISTA PLANALTO LTDA', 'Agronegócio', 'Lucro Presumido', 'Lucas do Rio Verde', 'MT'],
  ['Transportadora Rota Sul', 'ROTA SUL TRANSPORTES E LOGISTICA LTDA', 'Transporte', 'Lucro Real', 'Rondonópolis', 'MT'],
  ['Agropecuária Vale do Verdão', 'VALE DO VERDAO AGROPECUARIA S/A', 'Agronegócio', 'Lucro Real', 'Montividiu', 'GO'],
  ['Rede Ipê Combustíveis', 'IPE COMERCIO DE COMBUSTIVEIS LTDA', 'Posto de combustível', 'Lucro Real', 'Uberlândia', 'MG'],
  ['Laticínios Serra Azul', 'SERRA AZUL INDUSTRIA DE LATICINIOS LTDA', 'Indústria', 'Lucro Real', 'Patos de Minas', 'MG'],
  ['Atacadão Paragominas', 'ATACADISTA PARAGOMINAS LTDA', 'Comércio', 'Lucro Presumido', 'Paragominas', 'PA'],
  ['Sementes Horizonte', 'HORIZONTE SEMENTES E INSUMOS LTDA', 'Agronegócio', 'Lucro Real', 'Chapadão do Sul', 'MS'],
  ['Frigorífico Cerrado Bom', 'CERRADO BOM ALIMENTOS LTDA', 'Indústria', 'Lucro Real', 'Mineiros', 'GO'],
  ['Posto Rodoviário BR-060', 'AUTO POSTO RODOVIARIO 060 LTDA', 'Posto de combustível', 'Lucro Presumido', 'Rio Verde', 'GO'],
  ['Supermercados Família', 'FAMILIA COMERCIO DE ALIMENTOS LTDA', 'Supermercado', 'Lucro Presumido', 'Santa Helena de Goiás', 'GO'],
  ['Algodoeira Nova Era', 'NOVA ERA BENEFICIAMENTO DE ALGODAO LTDA', 'Agronegócio', 'Lucro Real', 'Primavera do Leste', 'MT'],
  ['Clínica Vida Plena', 'VIDA PLENA SERVICOS MEDICOS LTDA', 'Saúde', 'Lucro Presumido', 'Rio Verde', 'GO'],
  ['Revenda Agro Forte', 'AGRO FORTE MAQUINAS E IMPLEMENTOS LTDA', 'Comércio', 'Lucro Real', 'Cristalina', 'GO'],
  ['Usina Santa Clara', 'USINA SANTA CLARA ACUCAR E ETANOL S/A', 'Indústria', 'Lucro Real', 'Quirinópolis', 'GO'],
  ['Granja Três Irmãos', 'TRES IRMAOS AVICULTURA LTDA', 'Agronegócio', 'Lucro Presumido', 'Rio Verde', 'GO'],
  ['Mercado Central Belém', 'MERCADO CENTRAL DO PARA LTDA', 'Supermercado', 'Lucro Real', 'Belém', 'PA'],
  ['Construtora Alicerce', 'ALICERCE CONSTRUCOES E INCORPORACOES LTDA', 'Serviços', 'Lucro Presumido', 'Goiânia', 'GO'],
  ['Armazém São Jorge', 'ARMAZEM SAO JORGE LTDA', 'Agronegócio', 'Simples Nacional', 'Acreúna', 'GO'],
  ['Café Bom Dia', 'BOM DIA CAFES ESPECIAIS LTDA', 'Indústria', 'Lucro Presumido', 'Patrocínio', 'MG'],
  ['Pet Shop Amigo Fiel', 'AMIGO FIEL PET SHOP LTDA', 'Comércio', 'Simples Nacional', 'Rio Verde', 'GO'],
  ['Cooperativa Agromais', 'COOPERATIVA AGROPECUARIA AGROMAIS', 'Agronegócio', '', 'Sinop', 'MT'],
];
const CONTATOS = ['Ana Paula (financeiro)', 'Carlos Eduardo (diretor)', 'Juliana (controladoria)', 'Roberto (sócio)', 'Patrícia (contadora)', 'Diego (fiscal)'];
const RESULTADOS = ['Cliente com bom volume de PIS/COFINS a recuperar; pediu proposta.', 'Reunião com o financeiro; vão enviar SPED dos últimos 5 anos.',
  'Contador interno resistente; marcar nova conversa com o sócio.', 'Interesse em revisão de INSS sobre verbas; aguardando folha.',
  'Diagnóstico feito; potencial de ICMS-ST relevante.', 'Apresentação feita; decisor pediu referência de clientes.'];
const PROXIMOS = ['Enviar proposta', 'Cobrar documentos (SPED)', 'Ligar para o sócio', 'Cobrar o cálculo da equipe técnica', 'Reunião com o contador', 'Enviar minuta do contrato'];
const OBJETIVOS = ['Diagnóstico inicial', 'Apresentação da solução', 'Negociação de honorários', 'Coleta de documentos', 'Visita de relacionamento', 'Assinatura do contrato'];

export function gerarDemo({ meId = 'demo-me', isOwner = true, meNome = '', hoje }) {
  const rnd = rng(20261225);
  const pick = arr => arr[Math.floor(rnd() * arr.length)];
  const entre = (a, b) => a + Math.floor(rnd() * (b - a + 1));
  const nomes = {};
  let execs;
  if (isOwner) {
    execs = [{ uid: 'demo-gabriel', nome: 'Gabriel Dias', email: 'gabriel@exemplo.com.br' }, { uid: 'demo-elisson', nome: 'Elisson Luiz', email: 'elisson@exemplo.com.br' },
      { uid: 'demo-kaio', nome: 'Kaio Araújo', email: 'kaio@exemplo.com.br' },
      // carteira gerenciada (sem login): o gestor lança os dados pelo Ivo
      { uid: 'g-ivo', nome: 'Ivo Reis', email: '', gerenciada: true, tipo: 'parceiro-executivo' }];
    nomes[meId] = { nome: meNome || 'Sérgio', email: '' };
  } else {
    // executivo: gera a equipe inteira (3 carteiras) e depois fica só com a dele – números de 1 carteira, não da empresa toda
    execs = [{ uid: meId, nome: meNome || 'Você', email: '' }, { uid: 'demo-x1', nome: 'Colega 1', email: '' }, { uid: 'demo-x2', nome: 'Colega 2', email: '' }];
  }
  for (const x of execs) nomes[x.uid] = { nome: x.nome, email: x.email, gerenciada: !!x.gerenciada, tipo: x.tipo || '' };
  const carteiras = Object.entries(nomes).map(([uid, n]) => ({ _id: uid, _path: 'carteiras/' + uid, criadoEm: iso(somar(hoje, -200)), ativo: true, apelido: '', nome: n.nome, email: n.email, gerenciada: !!n.gerenciada, tipo: n.tipo || '' }));
  const execDe = i => execs[i % execs.length].uid;
  const store = { carteiras, parceiros: [], empresas: [], oportunidades: [], visitas: [] };

  PARCEIROS.forEach(([nome, empresa, tipo, municipio, uf, comissaoPct], i) => {
    store.parceiros.push({ _id: 'dp' + i, _carteira: null, _path: 'parceiros/dp' + i, nome, empresa, tipo, municipio, uf, comissaoPct,
      telefone: '6499' + String(1000000 + i * 13579).slice(0, 7), email: nome.split(' ')[0].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '') + '@exemplo.com.br',
      categoria: 'parceiro', parceiroPaiId: null,
      ativo: true, observacoes: '', criadoEm: iso(somar(hoje, -300)), atualizadoEm: iso(somar(hoje, -30)) });
  });
  // subparceiros (ligados a um parceiro principal) e indicadores de negócio
  [['ds0', 'Rafael Souza', 'Souza Contabilidade', 'subparceiro', 'Montividiu', 'GO', 5, 'dp0'],
   ['ds1', 'Camila Duarte', 'Duarte Assessoria', 'subparceiro', 'Dom Eliseu', 'PA', 5, 'dp2'],
   ['di0', 'João Pedro Martins', '', 'indicador', 'Rio Verde', 'GO', 3, null],
   ['di1', 'Beatriz Nogueira', 'Agro Consultoria', 'indicador', 'Sinop', 'MT', 4, null]].forEach(([id, nome, empresa, categoria, municipio, uf, comissaoPct, pai], k) => {
    store.parceiros.push({ _id: id, _carteira: null, _path: 'parceiros/' + id, nome, empresa, tipo: categoria === 'indicador' ? 'Indicador' : 'Escritório contábil', municipio, uf, comissaoPct,
      telefone: '6498' + String(2000000 + k * 24680).slice(0, 7), email: '', categoria, parceiroPaiId: pai, ativo: true, observacoes: '',
      criadoEm: iso(somar(hoje, -200)), atualizadoEm: iso(somar(hoje, -20)) });
  });

  EMPRESAS.forEach(([nomeFantasia, razaoSocial, segmento, regime, municipio, uf], i) => {
    const pendente = i >= 22; // 3 empresas aguardando a consulta em lote
    const simples = regime === 'Simples Nacional';
    const c = cnpjDe(String(10234567 + i * 7919).padStart(8, '0').slice(0, 8) + '0001');
    const uid = execDe(i);
    const parc = i % 3 === 2 ? null : 'dp' + (i % 5);
    const ct = CONTATOS[i % CONTATOS.length];
    store.empresas.push({ _id: 'de' + i, _carteira: uid, _path: `carteiras/${uid}/empresas/de${i}`,
      cnpj: c, cnpjStatus: pendente ? 'pendente' : 'consultado', cnpjFonte: pendente ? '' : 'minhareceita', cnpjConsultadoEm: pendente ? '' : somar(hoje, -entre(5, 60)), cnpjErro: '',
      razaoSocial: pendente ? '' : razaoSocial, nomeFantasia, situacao: pendente ? '' : 'ATIVA',
      cnae: pendente ? '' : ({ 'Agronegócio': '0115600', 'Posto de combustível': '4731800', 'Supermercado': '4711302', 'Indústria': '1052000', 'Transporte': '4930202', 'Comércio': '4623199', 'Saúde': '8630503', 'Serviços': '4120400' }[segmento] || ''),
      cnaeDescricao: pendente ? '' : ({ 'Agronegócio': 'Cultivo de soja', 'Posto de combustível': 'Comércio varejista de combustíveis', 'Supermercado': 'Supermercados', 'Indústria': 'Fabricação de laticínios', 'Transporte': 'Transporte rodoviário de carga', 'Comércio': 'Comércio atacadista de grãos', 'Saúde': 'Atividade médica ambulatorial', 'Serviços': 'Construção de edifícios' }[segmento] || ''),
      porte: pendente ? '' : (i % 4 === 0 ? 'Demais' : 'Empresa de pequeno porte'), naturezaJuridica: pendente ? '' : (razaoSocial.includes('S/A') ? 'Sociedade Anônima Fechada' : 'Sociedade Empresária Limitada'),
      municipio, uf, endereco: pendente ? '' : 'Rua ' + (10 + i) + ', ' + (100 + i * 7) + ', Centro', telefone: '64' + String(30001000 + i * 1111), email: pendente ? '' : 'financeiro@' + nomeFantasia.split(' ')[0].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '') + '.com.br',
      regimeTributario: pendente ? '' : regime, anoRegime: pendente ? null : 2025, regimeEcf: '', anoEcf: null, simples, mei: false,
      socios: pendente ? [] : ['JOSE ANTONIO PEREIRA', 'MARIA HELENA PEREIRA'].slice(0, 1 + (i % 2)), segmento,
      contatos: [{ nome: ct.split(' (')[0], cargo: ct.split('(')[1].replace(')', ''), telefone: '6499' + String(8100000 + i * 371), email: '' }],
      parceiroOrigemId: parc, dataIndicacao: parc ? somar(hoje, -entre(20, 170)) : '', observacoes: '', conflitoCnpj: false,
      criadoEm: iso(somar(hoje, pendente ? -entre(2, 18) : -entre(160, 230))), atualizadoEm: iso(somar(hoje, -entre(1, 9))) });
  });

  // ---- oportunidades: 30 do momento (todas as etapas) + histórico de ganhos/perdas dos últimos 5 meses
  const TESES = ['PIS/COFINS', 'INSS/Previdenciário', 'IRPJ/CSLL', 'ICMS', 'ICMS-ST', 'Revisão geral', 'Planejamento'];
  const plano = [];
  const atual = { prospeccao: 4, primeiro_contato: 4, aguardando_material: 4, aguardando_calculo: 4, calculo_pronto: 3, apresentacao: 4, negociacao: 3, ganho: 3, perdido: 2 };
  for (const [et, n] of Object.entries(atual)) for (let k = 0; k < n; k++) plano.push({ et, mes: 0 });
  const hist = [[-1, 3, 1], [-2, 2, 1], [-3, 2, 0], [-4, 1, 1], [-5, 2, 0]]; // [mês, ganhos, perdidos]
  for (const [m, g, p] of hist) { for (let k = 0; k < g; k++) plano.push({ et: 'ganho', mes: m }); for (let k = 0; k < p; k++) plano.push({ et: 'perdido', mes: m }); }
  const empAtivas = store.empresas.filter(e => !e.simples);
  plano.forEach(({ et, mes }, i) => {
    const pool = empAtivas.filter(e => e._carteira === execDe(i)); const emp = pool[Math.floor(i / execs.length) % pool.length];
    const tese = TESES[i % TESES.length];
    const credito = Math.round((80 + rnd() * 1100)) * 1000;
    const honorarioPct = [20, 25, 30, 30, 30][i % 5];
    const temMensal = tese === 'Planejamento' || i % 6 === 0 || (et === 'ganho' && i % 2 === 0);
    const valorMensal = temMensal ? [1800, 2500, 3200, 4500, 6000][i % 5] : 0;
    const parceiroId = emp.parceiroOrigemId || (i % 4 === 0 ? 'dp' + (i % 5) : null);
    let parceiroIdF = parceiroId;
    const gAtual = et === 'ganho' && mes === 0;
    const subparceiroId = (i % 5 === 1 || (gAtual && i % 3 !== 2)) ? 'ds' + (i % 2) : null;
    const sub = subparceiroId ? store.parceiros.find(p => p._id === subparceiroId) : null;
    if (sub && !parceiroIdF) parceiroIdF = sub.parceiroPaiId;      // subparceiro puxa o parceiro principal
    const indicadorId = (i % 7 === 2 || (gAtual && i % 3 !== 1)) ? 'di' + (i % 2) : null;
    const comPct = parceiroIdF ? store.parceiros.find(p => p._id === parceiroIdF).comissaoPct : 0;
    const subPct = sub ? sub.comissaoPct : 0;
    const indPct = indicadorId ? store.parceiros.find(p => p._id === indicadorId).comissaoPct : 0;
    const honorario = r2(credito * honorarioPct / 100);
    const prob = PROB[et];
    const ordem = ORDEM.indexOf(et);
    const fechouDia = et === 'ganho' || et === 'perdido' ? (mes === 0 ? somar(hoje, -entre(Number(hoje.slice(8, 10)) > 1 ? 1 : 0, Number(hoje.slice(8, 10)) - 1)) : mesOffset(hoje, mes, entre(3, 27))) : '';
    const criadoDia = fechouDia ? somar(fechouDia, -entre(25, 70)) : somar(hoje, -entre(8, 60));
    const etapaDia = fechouDia || somar(hoje, -entre(1, 12));
    const historico = [{ em: iso(criadoDia, 11), etapa: 'prospeccao', por: emp._carteira }];
    if (et === 'ganho' || ordem >= 5) historico.push({ em: iso(somar(etapaDia, et === 'ganho' ? -12 : 0), 15), etapa: 'apresentacao', por: emp._carteira });
    if (et !== 'prospeccao' && et !== 'apresentacao') historico.push({ em: iso(etapaDia, 16), etapa: et, por: emp._carteira });
    const ab = et !== 'ganho' && et !== 'perdido';
    // alertas variados para o Início ter o que mostrar
    let proximaAcao = ab ? pick(PROXIMOS) : '', proximaAcaoData = ab ? somar(hoje, entre(1, 10)) : '';
    if (ab && i % 5 === 1) proximaAcaoData = somar(hoje, -entre(1, 6));               // follow-up vencido
    if (ab && i % 7 === 3) { proximaAcao = ''; proximaAcaoData = ''; }                  // sem próxima ação
    let atualizado = iso(somar(hoje, -entre(0, 4)));
    if (ab && i % 9 === 4) atualizado = iso(somar(hoje, -entre(18, 30)));               // parado
    let previsao = ordem >= 5 || et === 'ganho' ? somar(hoje, entre(5, 40)) : (ordem >= 2 ? somar(hoje, entre(20, 70)) : '');
    if (ab && ordem >= 5 && i % 4 === 2) previsao = somar(hoje, -entre(2, 9));         // previsão vencida
    if (!ab) previsao = fechouDia;
    const uid = emp._carteira;
    store.oportunidades.push({ _id: 'do' + i, _carteira: uid, _path: `carteiras/${uid}/oportunidades/do${i}`,
      empresaId: emp._id, titulo: `${tese} – ${emp.nomeFantasia}`, tese, etapa: et, etapaEm: iso(etapaDia, 16), parceiroId: parceiroIdF, comissaoParceiroPct: comPct,
      subparceiroId, comissaoSubparceiroPct: subPct, indicadorId, comissaoIndicadorPct: indPct,
      comissaoSubparceiroEstimada: r2(honorario * subPct / 100), comissaoSubparceiroMensal: r2(valorMensal * subPct / 100),
      comissaoIndicadorEstimada: r2(honorario * indPct / 100), comissaoIndicadorMensal: r2(valorMensal * indPct / 100),
      comissaoTotalEstimada: r2(r2(honorario * comPct / 100) + r2(honorario * subPct / 100) + r2(honorario * indPct / 100)),
      comissaoTotalMensal: r2(r2(valorMensal * comPct / 100) + r2(valorMensal * subPct / 100) + r2(valorMensal * indPct / 100)),
      creditoEstimado: credito, honorarioPct, honorarioManual: false, honorarioEstimado: honorario, valorMensal,
      comissaoParceiroEstimada: r2(honorario * comPct / 100), comissaoParceiroMensal: r2(valorMensal * comPct / 100), probabilidade: prob,
      valorPonderado: r2(honorario * prob / 100), valorMensalPonderado: r2(valorMensal * prob / 100),
      previsaoFechamento: previsao, propostaLink: ordem >= 5 || et === 'ganho' ? 'https://drive.google.com/' : '', propostaValor: 0,
      dataFechamento: et === 'ganho' ? fechouDia : '', dataPerda: et === 'perdido' ? fechouDia : '',
      motivoPerda: et === 'perdido' ? ['Já atendido por concorrente', 'Preço/honorário', 'Contador do cliente barrou', 'Sem retorno'][i % 4] : '', motivoPerdaTexto: '',
      proximaAcao, proximaAcaoData, historico, observacoes: '',
      criadoEm: iso(criadoDia, 11), atualizadoEm: atualizado, criadoPor: uid, atualizadoPor: uid });
  });

  // ---- visitas: 40 no mês atual + histórico dos 5 meses anteriores
  const diaHoje = Number(hoje.slice(8, 10));
  const ultimo = Number(somar(mesOffset(hoje, 1, 1), -1).slice(8, 10));
  let vi = 0;
  const addVisita = (dia, hora, status, emp) => {
    const op = store.oportunidades.find(o => o.empresaId === emp._id && o.etapa !== 'ganho' && o.etapa !== 'perdido') || store.oportunidades.find(o => o.empresaId === emp._id);
    const real = status === 'Realizada';
    const id = 'dv' + (vi++);
    store.visitas.push({ _id: id, _carteira: emp._carteira, _path: `carteiras/${emp._carteira}/visitas/${id}`, empresaId: emp._id, oportunidadeId: op ? op._id : null,
      data: dia, hora, tipo: vi % 5 === 0 ? 'Online' : vi % 7 === 0 ? 'Telefone' : 'Presencial', status, objetivo: pick(OBJETIVOS), local: emp.municipio + '/' + emp.uf,
      resultado: real ? pick(RESULTADOS) : '', proximoPasso: real ? pick(PROXIMOS) : '', proximoPassoData: real ? (op ? somar(dia, entre(3, 12)) : somar(hoje, entre(2, 12))) : '',
      motivoCancelamento: status === 'Cancelada' ? 'Cliente pediu para remarcar' : '', reagendadaPara: null,
      criadoEm: iso(somar(dia, -3)), atualizadoEm: iso(dia, 18) });
  };
  const horas = ['08:00', '09:00', '09:30', '10:30', '11:00', '14:00', '15:00', '16:30', '17:00'];
  const empsVis = store.empresas;
  // hoje: 3 agendadas; atrasadas: 2; futuro do mês: o restante agendado; passado: realizadas/canceladas
  ['09:00', '14:00', '16:30'].forEach((h, k) => addVisita(hoje, h, 'Agendada', empsVis[(k * 5 + 1) % empsVis.length]));
  addVisita(somar(hoje, -1), '10:00', 'Agendada', empsVis[8]);
  addVisita(somar(hoje, -2), '15:00', 'Agendada', empsVis[13]);
  let n = 5;
  const futuros = Math.max(0, ultimo - diaHoje);
  for (let k = 0; k < Math.min(6, futuros * 2) && n < 40; k++, n++) addVisita(somar(hoje, 1 + (k % Math.max(1, futuros))), horas[k % horas.length], 'Agendada', empsVis[(k * 3 + 2) % empsVis.length]);
  for (let k = 0; n < 40; k++, n++) {
    const dia = mesOffset(hoje, 0, 1 + (k % Math.max(1, diaHoje - 3)));
    addVisita(dia, horas[(k * 2) % horas.length], k % 11 === 5 ? 'Cancelada' : 'Realizada', empsVis[(k * 7 + 3) % empsVis.length]);
  }
  for (let m = -5; m <= -1; m++) {
    const qt = 18 + ((m + 7) * 3) % 9;
    for (let k = 0; k < qt; k++) addVisita(mesOffset(hoje, m, 1 + ((k * 3) % 27)), horas[k % horas.length], k % 9 === 4 ? 'Cancelada' : 'Realizada', empsVis[(k * 11 + m + 30) % empsVis.length]);
  }
  // tarefas delegadas (gestor/assistente → executivo): abertas, vencidas, concluídas e uma cancelada
  store.delegacoes = [];
  const TAREFAS = [['Levar a proposta revisada ao financeiro', 4, 'alta', 'aberta'], ['Cobrar os SPEDs dos últimos 5 anos', -3, 'alta', 'aberta'],
    ['Agendar reunião com o contador do cliente', 2, 'normal', 'aberta'], ['Atualizar o cadastro de contatos', -6, 'normal', 'concluida'],
    ['Confirmar assinatura do contrato', -1, 'normal', 'aberta'], ['Visitar a filial de Jataí', -10, 'normal', 'cancelada']];
  let ti = 0, xi = 0;
  for (const x of execs) {
    xi++;
    const emps = store.empresas.filter(e => e._carteira === x.uid);
    TAREFAS.slice(0, x.gerenciada ? 2 : 4).forEach(([titulo, d, prioridade, status], k) => {
      const tt = TAREFAS[(k + xi * 2) % TAREFAS.length];
      const e = emps[k % Math.max(1, emps.length)];
      const op = e ? store.oportunidades.find(o => o.empresaId === e._id && o.etapa !== 'ganho' && o.etapa !== 'perdido') : null;
      const id = 'dt' + (ti++);
      store.delegacoes.push({ _id: id, _carteira: x.uid, _path: `delegacoes/${x.uid}/itens/${id}`, titulo: tt[0], descricao: '', empresaId: e ? e._id : null, oportunidadeId: op ? op._id : null,
        prazo: somar(hoje, tt[1]), prioridade: tt[2], status: tt[3], concluidaEm: tt[3] === 'concluida' ? iso(somar(hoje, -1)) : '', comentarioConclusao: tt[3] === 'concluida' ? 'Feito por telefone; cliente enviou os dados.' : '',
        canceladaEm: tt[3] === 'cancelada' ? iso(somar(hoje, -2)) : '', criadoPor: meId, criadoEm: iso(somar(hoje, -7)), atualizadoEm: iso(somar(hoje, -1)) });
    });
  }
  // matriz e filiais: a Rede Ipê tem uma filial cadastrada em outra carteira e mais duas só nas listas; o Bom Preço, uma só na lista
  const ipe = store.empresas.find(e => e.nomeFantasia === 'Rede Ipê Combustíveis'), bom = store.empresas.find(e => e.nomeFantasia === 'Supermercado Bom Preço');
  const lista = [];
  const filial = (e, ordem, fantasia, municipio, uf) => ({ cnpj: cnpjDe(e.cnpj.slice(0, 8) + ordem), razaoSocial: e.razaoSocial, nomeFantasia: fantasia, municipio, uf, naLista: true, conflito: { conflito: false } });
  if (ipe) {
    const f2 = filial(ipe, '0002', 'Posto Ipê Araguari', 'Araguari', 'MG'), outro = execs[(execs.findIndex(x => x.uid === ipe._carteira) + 1) % execs.length];
    store.empresas.push({ ...ipe, _id: 'de-ipe2', _carteira: outro.uid, _path: `carteiras/${outro.uid}/empresas/de-ipe2`, cnpj: f2.cnpj, nomeFantasia: f2.nomeFantasia, municipio: 'Araguari', uf: 'MG', contatos: [], conflitoCnpj: false });
    lista.push({ ...f2, conflito: { conflito: true, executivo: outro.nome } }, filial(ipe, '0003', 'Posto Ipê Uberaba', 'Uberaba', 'MG'), filial(ipe, '0004', 'Posto Ipê Itumbiara', 'Itumbiara', 'GO'));
  }
  if (bom) lista.push(filial(bom, '0002', 'Bom Preço Mineiros', 'Mineiros', 'GO'));
  // negócios parados: sem contato de verdade (etapa antiga e nenhuma visita realizada desde então)
  for (const o of store.oportunidades.filter((x, i) => i % 9 === 4 && x.etapa !== 'ganho' && x.etapa !== 'perdido')) {
    o.etapaEm = iso(somar(hoje, -28), 16); if (o.criadoEm > o.etapaEm) o.criadoEm = o.etapaEm;
    o.historico = o.historico.map(h => h.em > o.etapaEm ? { ...h, em: o.etapaEm } : h);
    store.visitas = store.visitas.filter(v => v.empresaId !== o.empresaId || v.status !== 'Realizada' || v.data < somar(hoje, -28));
  }
  // distribuídas da lista (esperando o primeiro contato, com prazo) e um lead rápido ainda sem CNPJ, para duas carteiras
  const DISTR = ['Armazém Boa Safra', 'Cerealista Três Irmãos', 'Auto Posto Pioneiro', 'Mercado Nova Era'], modeloE = store.empresas[0], modeloO = store.oportunidades.find(o => o.etapa === 'prospeccao') || store.oportunidades[0];
  const dois = [execs.find(x => x.uid === meId) || execs[0], execs.find(x => x.uid !== meId)].filter(Boolean);
  dois.forEach((x, xk) => [...DISTR, 'Posto do Joãozinho'].forEach((nome, k) => {
    const lead = k === DISTR.length, ide = `dx${xk}-${k}`, nasc = iso(somar(hoje, lead ? -1 : -6)), prazo = somar(hoje, lead ? 2 : 1);
    const nomeF = xk ? nome.replace('Joãozinho', 'Zé Carlos') + (lead ? '' : ' II') : nome;
    store.empresas.push({ ...modeloE, _id: ide, _carteira: x.uid, _path: `carteiras/${x.uid}/empresas/${ide}`, cnpj: lead ? '' : cnpjDe(String(41234567 + xk * 9001 + k * 7919).slice(0, 8) + '0001'), cnpjStatus: lead ? 'pendente' : 'consultado',
      razaoSocial: lead ? '' : nomeF.toUpperCase() + ' LTDA', nomeFantasia: nomeF, municipio: 'Rio Verde', uf: 'GO', endereco: lead ? '' : 'Av. Presidente Vargas, ' + (100 + k * 50) + ', Centro', telefone: '6499' + String(7300000 + xk * 5000 + k * 137),
      contatos: lead ? [{ nome: 'João', cargo: '', telefone: '6499' + String(7300000 + xk * 5000 + k * 137), email: '' }] : [], socios: [], parceiroOrigemId: null, dataIndicacao: '', conflitoCnpj: false, origemListaNome: lead ? '' : 'Lista de Rio Verde', criadoEm: nasc, atualizadoEm: nasc });
    const op = { ...modeloO, _id: 'o' + ide, _carteira: x.uid, _path: `carteiras/${x.uid}/oportunidades/o${ide}`, empresaId: ide, tese: 'Revisão geral', titulo: 'Revisão geral – ' + nomeF, etapa: 'prospeccao', etapaEm: nasc, parceiroId: null, subparceiroId: null, indicadorId: null,
      creditoEstimado: lead ? 200000 : 0, honorarioPct: 30, honorarioEstimado: lead ? 60000 : 0, valorMensal: 0, probabilidade: 5, valorPonderado: lead ? 3000 : 0, valorMensalPonderado: 0, previsaoFechamento: '', proximaAcao: lead ? 'Ligar para pegar o CNPJ' : 'Fazer o primeiro contato', proximaAcaoData: prazo,
      historico: [{ em: nasc, etapa: 'prospeccao', por: x.uid }], criadoEm: nasc, atualizadoEm: nasc };
    for (const c of Object.keys(op)) if (/^comissao/.test(c)) op[c] = 0;
    store.oportunidades.push(op);
  }));
  if (!isOwner) {
    store.delegacoes = store.delegacoes.filter(x => x._carteira === meId);
    for (const k of ['empresas', 'oportunidades', 'visitas']) store[k] = store[k].filter(x => x._carteira === meId);
    store.carteiras = store.carteiras.filter(c => c._id === meId);
    delete nomes['demo-x1']; delete nomes['demo-x2'];
  }
  // grupo econômico: duas empresas de CNPJ diferentes da mesma carteira
  const posto = store.empresas.find(e => e.nomeFantasia === 'Posto Estrela do Cerrado') || store.empresas[0];
  const par = posto && store.empresas.find(e => e._id !== posto._id && e._carteira === posto._carteira && e.cnpj.slice(0, 8) !== posto.cnpj.slice(0, 8) && !(ipe && e.cnpj.slice(0, 8) === ipe.cnpj.slice(0, 8)));
  store.grupos = par ? [{ _id: 'dg1', nome: 'Grupo do Cerrado' }] : [];
  store.grupoEmpresas = par ? [posto, par].map(e => ({ empresaId: e._id, grupoId: 'dg1' })) : [];
  store.tarefasGestor = isOwner ? [{ _id: 'tg1', titulo: 'Conferir o contrato do novo parceiro', descricao: '', prazo: hoje, prioridade: 'alta', cliente: 'Escritório Central', empresaId: null, status: 'aberta', concluidaEm: '', criadoEm: iso(hoje) },
    { _id: 'tg2', titulo: 'Organizar os documentos do escritório', descricao: '', prazo: '', prioridade: 'normal', cliente: '', empresaId: null, status: 'aberta', concluidaEm: '', criadoEm: iso(hoje) }] : [];
  return { store, nomes, lista };
}
