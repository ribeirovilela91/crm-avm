-- =====================================================================================================
-- CRM AVM – Fase 2 – Supabase (Postgres + Auth + RLS)
-- Cole este arquivo INTEIRO no SQL Editor do Supabase e clique em "Run". Pode rodar de novo (idempotente
-- para funções, políticas, gatilhos e índices; tabelas existentes não são recriadas).
-- =====================================================================================================

-- GESTOR: este script NÃO cria gestor sozinho. Depois de rodar, o gestor cria e confirma a conta pelo site e
-- roda no SQL Editor (só o dono do banco consegue):   select crm_priv.promover_gestor('seu-email@...');
-- (falha se o e-mail não existir, não estiver confirmado ou se já houver gestor). Veja README.md, passo 6.
create schema if not exists crm_priv;
drop table if exists crm_priv.config;   -- versão anterior (promoção automática) — removida por segurança

revoke all on schema crm_priv from public, anon;
grant usage on schema crm_priv to authenticated;      -- só para as políticas chamarem as funções auxiliares
-- crm_priv NÃO deve ser adicionado em "Exposed schemas" da API (fica fora do PostgREST).

-- ----------------------------------------------------------------------------- funções puras
create or replace function crm_priv.cnpj_valido(p text) returns boolean
language plpgsql immutable set search_path = '' as $$
declare d text := regexp_replace(coalesce(p, ''), '\D', '', 'g'); s int; r int; d1 int; d2 int; i int;
  p1 int[] := array[5,4,3,2,9,8,7,6,5,4,3,2]; p2 int[] := array[6,5,4,3,2,9,8,7,6,5,4,3,2];
begin
  if length(d) <> 14 or d ~ '^(\d)\1{13}$' then return false; end if;
  s := 0; for i in 1..12 loop s := s + substr(d, i, 1)::int * p1[i]; end loop;
  r := s % 11; d1 := case when r < 2 then 0 else 11 - r end;
  s := 0; for i in 1..13 loop s := s + (case when i = 13 then d1 else substr(d, i, 1)::int end) * p2[i]; end loop;
  r := s % 11; d2 := case when r < 2 then 0 else 11 - r end;
  return substr(d, 13, 2) = d1::text || d2::text;
end $$;

-- =====================================================================================================
-- TABELAS
-- Convenções: nomes camelCase do data.js -> snake_case (razaoSocial -> razao_social). Datas de calendário
-- = date (o front troca "" <-> null); momentos = timestamptz; dinheiro = numeric(16,2); % = numeric(6,2);
-- listas (contatos, sócios, histórico) = jsonb. IDs de registros = text (aceita os ids da Fase 1 na
-- importação; novos = uuid em texto). Carteira de usuário: carteiras.id = auth.users.id (= perfis.id).
-- =====================================================================================================
create table if not exists public.perfis (
  id            uuid primary key references auth.users (id) on delete cascade,
  nome          text not null default '' check (length(nome) <= 80),
  email         text not null default '',
  papel         text not null default 'executivo' check (papel in ('gestor', 'assistente', 'executivo')),
  ativo         boolean not null default true,
  aprovado      boolean not null default false,
  aprovado_em   timestamptz,
  aprovado_por  uuid,
  criado_em     timestamptz not null default now(),
  atualizado_em timestamptz not null default now()
);

create table if not exists public.carteiras (
  id             uuid primary key default gen_random_uuid(),
  dono           uuid unique references public.perfis (id) on delete set null,
  gerenciada     boolean not null default false,
  nome           text not null default '' check (length(nome) <= 60),      -- nome gravado (gerenciadas)
  tipo           text not null default '' check (tipo in ('', 'executivo', 'parceiro-executivo')),
  apelido        text not null default '' check (length(apelido) <= 40),   -- "Renomear carteira" (gestor)
  ativo          boolean not null default true,
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  criado_por     uuid,
  atualizado_por uuid,
  constraint carteiras_dono_id check (dono is null or dono = id),
  constraint carteiras_gerenciada_sem_dono check (not gerenciada or dono is null),
  constraint carteiras_gerenciada_nome check (not gerenciada or nome <> '')
);

create table if not exists public.parceiros (
  id             text primary key default gen_random_uuid()::text,
  nome           text not null check (nome <> '' and length(nome) <= 100),
  categoria      text not null default 'parceiro' check (categoria in ('parceiro', 'subparceiro', 'indicador')),
  parceiro_pai_id text references public.parceiros (id) on delete restrict,
  empresa        text not null default '' check (length(empresa) <= 120),
  tipo           text not null check (tipo in ('Contador', 'Escritório contábil', 'Representante', 'Advogado', 'Indicador', 'Outro')),
  municipio      text not null default '' check (length(municipio) <= 80),
  uf             text not null default '' check (uf = '' or uf in ('AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO')),
  telefone       text not null check (telefone ~ '^\d{1,13}$'),
  email          text not null default '' check (length(email) <= 120),
  comissao_pct   numeric(6,2) not null default 10 check (comissao_pct between 0 and 100),
  ativo          boolean not null default true,
  observacoes    text not null default '' check (length(observacoes) <= 1000),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  criado_por     uuid,
  atualizado_por uuid,
  constraint parceiros_pai_so_sub check (categoria = 'subparceiro' or parceiro_pai_id is null),
  constraint parceiros_pai_nao_proprio check (parceiro_pai_id is null or parceiro_pai_id <> id)
);

create table if not exists public.listas (
  id                   text primary key check (id ~ '^[A-Za-z0-9_.-]{1,60}$'),
  nome                 text not null check (nome <> '' and length(nome) <= 120),
  uf                   text not null default '',
  municipio            text not null default '',
  regimes              text[] not null default '{}',
  fonte                text not null default 'Receita – dados abertos',
  data_base            date,
  ano_regime           int,
  total                int not null default 0,
  totais_por_regime    jsonb not null default '{}'::jsonb,
  totais_por_municipio jsonb not null default '{}'::jsonb,
  totais_por_uf        jsonb not null default '{}'::jsonb,
  criado_em            timestamptz not null default now(),
  atualizado_em        timestamptz not null default now(),
  criado_por           uuid,
  atualizado_por       uuid
);

create table if not exists public.empresas (
  id                 text primary key default gen_random_uuid()::text,
  carteira_id        uuid not null references public.carteiras (id) on delete restrict,
  cnpj               text not null check (crm_priv.cnpj_valido(cnpj) and cnpj ~ '^\d{14}$'),
  cnpj_status        text not null default 'pendente' check (cnpj_status in ('pendente', 'consultado', 'erro', 'invalido', 'nao_encontrado')),
  cnpj_erro          text not null default '' check (length(cnpj_erro) <= 300),
  cnpj_fonte         text not null default '',
  cnpj_consultado_em date,
  razao_social       text not null default '' check (length(razao_social) <= 150),
  nome_fantasia      text not null default '' check (length(nome_fantasia) <= 150),
  situacao           text not null default '',
  cnae               text not null default '',
  cnae_descricao     text not null default '',
  porte              text not null default '',
  natureza_juridica  text not null default '',
  municipio          text not null default '' check (length(municipio) <= 80),
  uf                 text not null default '' check (uf = '' or uf in ('AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO')),
  telefone           text not null default '' check (telefone ~ '^\d{0,13}$'),
  email              text not null default '' check (length(email) <= 120),
  regime_tributario  text not null default '' check (regime_tributario in ('', 'Lucro Real', 'Lucro Presumido', 'Lucro Arbitrado', 'Imune/Isenta', 'Simples Nacional', 'MEI', 'Desconhecido')),
  ano_regime         int,
  regime_ecf         text not null default '',
  ano_ecf            int,
  simples            boolean not null default false,
  mei                boolean not null default false,
  socios             jsonb not null default '[]'::jsonb check (jsonb_typeof(socios) = 'array' and jsonb_array_length(socios) <= 30),
  segmento           text not null default '' check (segmento in ('', 'Agronegócio', 'Posto de combustível', 'Supermercado', 'Indústria', 'Comércio', 'Serviços', 'Transporte', 'Saúde', 'Órgão público', 'Outro')),
  contatos           jsonb not null default '[]'::jsonb check (jsonb_typeof(contatos) = 'array' and jsonb_array_length(contatos) <= 5),
  parceiro_origem_id text references public.parceiros (id) on delete restrict,
  data_indicacao     date,
  observacoes        text not null default '' check (length(observacoes) <= 2000),
  conflito_cnpj      boolean not null default false,
  matriz_filial      text not null default '' check (length(matriz_filial) <= 10),
  origem_lista_id    text references public.listas (id) on delete set null,
  origem_lista_nome  text not null default '' check (length(origem_lista_nome) <= 120),
  criado_em          timestamptz not null default now(),
  atualizado_em      timestamptz not null default now(),
  criado_por         uuid,
  atualizado_por     uuid,
  constraint empresas_nome check (razao_social <> '' or nome_fantasia <> ''),
  constraint empresas_id_carteira unique (id, carteira_id),
  constraint empresas_cnpj_na_carteira unique (carteira_id, cnpj)
);
-- Um "dono oficial" por CNPJ (substitui o índice cnpjs/ da Fase 1). Quem cadastra o mesmo CNPJ em OUTRA carteira
-- precisa marcar conflito_cnpj = true (o front pergunta antes). Violação -> o front traduz para conflito_cnpj.
create unique index if not exists empresas_cnpj_oficial on public.empresas (cnpj) where not conflito_cnpj;
create index if not exists empresas_carteira on public.empresas (carteira_id);
create index if not exists empresas_cnpj on public.empresas (cnpj);
create index if not exists empresas_parceiro on public.empresas (parceiro_origem_id) where parceiro_origem_id is not null;
create index if not exists empresas_lista on public.empresas (origem_lista_id) where origem_lista_id is not null;

create table if not exists public.oportunidades (
  id                            text primary key default gen_random_uuid()::text,
  carteira_id                   uuid not null,
  empresa_id                    text not null,
  titulo                        text not null default '' check (length(titulo) <= 120),
  tese                          text not null check (tese in ('PIS/COFINS', 'INSS/Previdenciário', 'IRPJ/CSLL', 'ICMS', 'ICMS-ST', 'Revisão geral', 'Planejamento', 'Outro')),
  etapa                         text not null default 'prospeccao' check (etapa in ('prospeccao', 'primeiro_contato', 'aguardando_material', 'aguardando_calculo', 'calculo_pronto', 'apresentacao', 'negociacao', 'ganho', 'perdido')),
  etapa_em                      timestamptz not null default now(),
  parceiro_id                   text references public.parceiros (id) on delete restrict,
  comissao_parceiro_pct         numeric(6,2) not null default 0 check (comissao_parceiro_pct between 0 and 100),
  subparceiro_id                text references public.parceiros (id) on delete restrict,
  comissao_subparceiro_pct      numeric(6,2) not null default 0 check (comissao_subparceiro_pct between 0 and 100),
  indicador_id                  text references public.parceiros (id) on delete restrict,
  comissao_indicador_pct        numeric(6,2) not null default 0 check (comissao_indicador_pct between 0 and 100),
  credito_estimado              numeric(16,2) not null default 0 check (credito_estimado >= 0),
  honorario_pct                 numeric(6,2) not null default 30 check (honorario_pct between 0 and 100),
  honorario_manual              boolean not null default false,
  honorario_estimado            numeric(16,2) not null default 0 check (honorario_estimado >= 0),
  valor_mensal                  numeric(16,2) not null default 0 check (valor_mensal >= 0),
  comissao_parceiro_estimada    numeric(16,2) not null default 0,
  comissao_parceiro_mensal      numeric(16,2) not null default 0,
  comissao_subparceiro_estimada numeric(16,2) not null default 0,
  comissao_subparceiro_mensal   numeric(16,2) not null default 0,
  comissao_indicador_estimada   numeric(16,2) not null default 0,
  comissao_indicador_mensal     numeric(16,2) not null default 0,
  comissao_total_estimada       numeric(16,2) not null default 0,
  comissao_total_mensal         numeric(16,2) not null default 0,
  probabilidade                 numeric(6,2) not null default 5 check (probabilidade between 0 and 100),
  valor_ponderado               numeric(16,2) not null default 0,
  valor_mensal_ponderado        numeric(16,2) not null default 0,
  previsao_fechamento           date,
  proposta_link                 text not null default '' check (proposta_link = '' or (proposta_link ~* '^https?://\S+$' and length(proposta_link) <= 500)),
  proposta_valor                numeric(16,2) not null default 0 check (proposta_valor >= 0),
  data_fechamento               date,
  data_perda                    date,
  motivo_perda                  text not null default '' check (motivo_perda in ('', 'Sem crédito relevante', 'Simples/MEI ou regime inadequado', 'Já atendido por concorrente', 'Preço/honorário', 'Contador do cliente barrou', 'Receio de fiscalização/risco', 'Sem retorno', 'Sem decisor/timing', 'Documentos não enviados', 'Outro')),
  motivo_perda_texto            text not null default '' check (length(motivo_perda_texto) <= 300),
  proxima_acao                  text not null default '' check (length(proxima_acao) <= 200),
  proxima_acao_data             date,
  historico                     jsonb not null default '[]'::jsonb check (jsonb_typeof(historico) = 'array'),
  observacoes                   text not null default '' check (length(observacoes) <= 2000),
  criado_em                     timestamptz not null default now(),
  atualizado_em                 timestamptz not null default now(),
  criado_por                    uuid,
  atualizado_por                uuid,
  constraint oportunidades_empresa foreign key (empresa_id, carteira_id)
    references public.empresas (id, carteira_id) on update cascade on delete restrict,
  constraint oportunidades_id_carteira unique (id, carteira_id),
  constraint oportunidades_ganho check (etapa <> 'ganho' or data_fechamento is not null),
  constraint oportunidades_perdido check (etapa <> 'perdido' or (motivo_perda <> '' and data_perda is not null)),
  constraint oportunidades_previsao check (etapa not in ('apresentacao', 'negociacao', 'ganho') or previsao_fechamento is not null)
);
create index if not exists oportunidades_carteira on public.oportunidades (carteira_id);
create index if not exists oportunidades_empresa_idx on public.oportunidades (empresa_id);
create index if not exists oportunidades_etapa on public.oportunidades (carteira_id, etapa);
create index if not exists oportunidades_parceiro on public.oportunidades (parceiro_id) where parceiro_id is not null;
create index if not exists oportunidades_subparceiro on public.oportunidades (subparceiro_id) where subparceiro_id is not null;
create index if not exists oportunidades_indicador on public.oportunidades (indicador_id) where indicador_id is not null;
-- Alçadas da assistente: motivo/justificativa de quem cria a oportunidade já em etapa avançada (> Prospecção).
-- Exigido pelo banco quando quem cria é a assistente (gatilho crm_alcada_assistente). Colunas novas entram por ALTER
-- (o script é reaplicável em bancos que já têm a tabela).
alter table public.oportunidades add column if not exists motivo_etapa_inicial text not null default '';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'oportunidades_motivo_etapa_inicial_tam') then
    alter table public.oportunidades add constraint oportunidades_motivo_etapa_inicial_tam check (length(motivo_etapa_inicial) <= 300);
  end if;
end $$;

create table if not exists public.visitas (
  id                  text primary key default gen_random_uuid()::text,
  carteira_id         uuid not null,
  empresa_id          text not null,
  oportunidade_id     text,
  data                date not null,
  hora                text not null default '' check (hora = '' or hora ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  tipo                text not null default 'Presencial' check (tipo in ('Presencial', 'Online', 'Telefone')),
  status              text not null default 'Agendada' check (status in ('Agendada', 'Realizada', 'Cancelada', 'Reagendada')),
  objetivo            text not null default '' check (length(objetivo) <= 300),
  local               text not null default '' check (length(local) <= 200),
  resultado           text not null default '' check (length(resultado) <= 1000),
  proximo_passo       text not null default '' check (length(proximo_passo) <= 200),
  proximo_passo_data  date,
  motivo_cancelamento text not null default '' check (length(motivo_cancelamento) <= 200),
  reagendada_para     text references public.visitas (id) on delete set null,
  criado_em           timestamptz not null default now(),
  atualizado_em       timestamptz not null default now(),
  criado_por          uuid,
  atualizado_por      uuid,
  constraint visitas_empresa foreign key (empresa_id, carteira_id)
    references public.empresas (id, carteira_id) on update cascade on delete restrict,
  constraint visitas_oportunidade foreign key (oportunidade_id, carteira_id)
    references public.oportunidades (id, carteira_id) on update cascade on delete set null (oportunidade_id),
  constraint visitas_realizada check (status <> 'Realizada' or (resultado <> '' and proximo_passo <> '' and proximo_passo_data is not null))
);
create index if not exists visitas_carteira on public.visitas (carteira_id, data);
create index if not exists visitas_empresa_idx on public.visitas (empresa_id);
create index if not exists visitas_oportunidade_idx on public.visitas (oportunidade_id) where oportunidade_id is not null;

create table if not exists public.delegacoes (
  id                   text primary key default gen_random_uuid()::text,
  carteira_id          uuid not null references public.carteiras (id) on delete cascade,
  titulo               text not null check (titulo <> '' and length(titulo) <= 120),
  descricao            text not null default '' check (length(descricao) <= 2000),
  empresa_id           text,
  oportunidade_id      text,
  prazo                date not null,
  prioridade           text not null default 'normal' check (prioridade in ('normal', 'alta')),
  status               text not null default 'aberta' check (status in ('aberta', 'concluida', 'cancelada')),
  concluida_em         timestamptz,
  concluida_por        uuid,
  comentario_conclusao text not null default '' check (length(comentario_conclusao) <= 1000),
  cancelada_em         timestamptz,
  criado_em            timestamptz not null default now(),
  atualizado_em        timestamptz not null default now(),
  criado_por           uuid,
  atualizado_por       uuid,
  constraint delegacoes_empresa foreign key (empresa_id, carteira_id)
    references public.empresas (id, carteira_id) on update cascade on delete set null (empresa_id),
  constraint delegacoes_oportunidade foreign key (oportunidade_id, carteira_id)
    references public.oportunidades (id, carteira_id) on update cascade on delete set null (oportunidade_id)
);
create index if not exists delegacoes_carteira on public.delegacoes (carteira_id, status, prazo);
-- Cobranças (botão "Cobrar" do gestor/assistente): [{em, por, nota}], gravadas só pela RPC cobrar_delegacao.
alter table public.delegacoes add column if not exists cobrancas jsonb not null default '[]'::jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'delegacoes_cobrancas_lista') then
    alter table public.delegacoes add constraint delegacoes_cobrancas_lista check (jsonb_typeof(cobrancas) = 'array' and jsonb_array_length(cobrancas) <= 50);
  end if;
end $$;

-- Uma linha por empresa da lista (importada do CSV do Colab). Só gestor/assistente leem; só o gestor (ou a
-- chave de serviço, na importação) grava.
create table if not exists public.listas_empresas (
  lista_id          text not null references public.listas (id) on delete cascade,
  cnpj              text not null check (cnpj ~ '^\d{14}$'),
  razao_social      text not null default '',
  nome_fantasia     text not null default '',
  matriz_filial     text not null default '',
  cnae              text not null default '',
  cnae_descricao    text not null default '',
  porte             text not null default '',
  municipio         text not null default '',
  uf                text not null default '',
  telefone          text not null default '',
  email             text not null default '',
  regime_tributario text not null default '',
  ano_regime        int,
  primary key (lista_id, cnpj)
);
create index if not exists listas_empresas_mun on public.listas_empresas (lista_id, uf, municipio);
create index if not exists listas_empresas_municipio on public.listas_empresas (lista_id, municipio);
create index if not exists listas_empresas_regime on public.listas_empresas (lista_id, regime_tributario);
create index if not exists listas_empresas_cnpj on public.listas_empresas (cnpj);

create table if not exists public.listas_status (
  lista_id    text not null,
  cnpj        text not null,
  status      text not null check (status in ('distribuida', 'descartada')),
  carteira_id uuid references public.carteiras (id) on delete set null,
  empresa_id  text references public.empresas (id) on delete set null,
  em          timestamptz not null default now(),
  por         uuid,
  motivo      text not null default '' check (length(motivo) <= 200),
  primary key (lista_id, cnpj),
  constraint listas_status_item foreign key (lista_id, cnpj) references public.listas_empresas (lista_id, cnpj) on delete cascade
);
create index if not exists listas_status_carteira on public.listas_status (carteira_id) where carteira_id is not null;

-- Trilha de auditoria (só leitura do gestor; gravada por gatilho).
create table if not exists public.auditoria (
  id          bigint generated always as identity primary key,
  em          timestamptz not null default now(),
  por         uuid,
  tabela      text not null,
  registro_id text not null,
  acao        text not null,
  dados       jsonb
);
create index if not exists auditoria_em on public.auditoria (em desc);
-- Alterações feitas pela assistente: carteira afetada (bloco "Alterações na sua carteira" do executivo) e quando ele viu.
alter table public.auditoria add column if not exists carteira_id uuid;
alter table public.auditoria add column if not exists visto_em timestamptz;
create index if not exists auditoria_assistente on public.auditoria (carteira_id, id desc) where acao like 'assistente:%';

-- =====================================================================================================
-- FUNÇÕES AUXILIARES DE PERMISSÃO (security definer, search_path fixo; usadas nas políticas)
-- =====================================================================================================
create or replace function crm_priv.papel() returns text
language sql stable security definer set search_path = '' as $$
  select p.papel from public.perfis p where p.id = (select auth.uid()) and p.aprovado and p.ativo
$$;
create or replace function crm_priv.eh_gestor() returns boolean
language sql stable security definer set search_path = '' as $$ select coalesce(crm_priv.papel() = 'gestor', false) $$;
create or replace function crm_priv.ve_tudo() returns boolean
language sql stable security definer set search_path = '' as $$ select coalesce(crm_priv.papel() in ('gestor', 'assistente'), false) $$;
create or replace function crm_priv.aprovado() returns boolean
language sql stable security definer set search_path = '' as $$ select crm_priv.papel() is not null $$;
-- leitura de uma carteira: gestor/assistente todas; executivo só a dele (carteiras.id = auth.uid())
create or replace function crm_priv.pode_ler(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case crm_priv.papel() when 'gestor' then true when 'assistente' then true
    when 'executivo' then c = (select auth.uid()) else false end
$$;
-- escrita de dados numa carteira: gestor todas; executivo só a dele; assistente nenhuma (somente leitura)
create or replace function crm_priv.pode_escrever(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case crm_priv.papel() when 'gestor' then true when 'executivo' then c = (select auth.uid()) else false end
$$;
-- operar (criar/editar) dados numa carteira: gestor todas; executivo só a dele; assistente todas, dentro da alçada
-- (gatilho crm_alcada_assistente). Usada só nas políticas de INSERT/UPDATE; DELETE continua com pode_escrever.
create or replace function crm_priv.pode_operar(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case crm_priv.papel() when 'gestor' then true when 'assistente' then true
    when 'executivo' then c = (select auth.uid()) else false end
$$;
create or replace function crm_priv.erro(p_motivo text, p_texto text, p_code text default '42501') returns void
language plpgsql volatile set search_path = '' as $$
begin raise exception using errcode = p_code, message = p_motivo, detail = p_texto; end $$;

revoke all on all functions in schema crm_priv from public, anon, authenticated;
grant execute on function crm_priv.papel(), crm_priv.eh_gestor(), crm_priv.ve_tudo(), crm_priv.aprovado(),
  crm_priv.pode_ler(uuid), crm_priv.pode_escrever(uuid), crm_priv.pode_operar(uuid), crm_priv.cnpj_valido(text), crm_priv.erro(text, text, text) to authenticated;

-- =====================================================================================================
-- GATILHOS
-- =====================================================================================================
-- Carimbos: criado_em/criado_por na criação e atualizado_em/atualizado_por em toda alteração.
-- Chamadas sem usuário (chave de serviço = importação) mantêm os valores enviados.
create or replace function crm_priv.tg_carimbo() returns trigger
language plpgsql set search_path = '' as $$
declare u uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    if u is not null then new.criado_em := now(); new.criado_por := u; new.atualizado_em := now(); new.atualizado_por := u;
    else new.criado_em := coalesce(new.criado_em, now()); new.atualizado_em := coalesce(new.atualizado_em, new.criado_em); end if;
  else
    new.criado_em := old.criado_em; new.criado_por := old.criado_por;
    if u is not null then new.atualizado_em := now(); new.atualizado_por := u;
    elsif new.atualizado_em is not distinct from old.atualizado_em then new.atualizado_em := now(); end if;
  end if;
  return new;
end $$;

create or replace function crm_priv.tg_perfil_carimbo() returns trigger
language plpgsql set search_path = '' as $$
begin new.atualizado_em := now(); new.criado_em := old.criado_em; return new; end $$;

-- Só o gestor muda a carteira de um registro (transferência). Cascatas de FK do gestor passam.
create or replace function crm_priv.tg_guarda_carteira() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.carteira_id is distinct from old.carteira_id and auth.uid() is not null and not crm_priv.eh_gestor() then
    perform crm_priv.erro('transferir_so_gestor', 'Só o gestor pode transferir registros entre carteiras.');
  end if;
  return new;
end $$;

-- Oportunidade: etapa_em/histórico/probabilidade coerentes e trava do Ganho (só gestor reabre).
create or replace function crm_priv.tg_oportunidade() returns trigger
language plpgsql set search_path = '' as $$
declare ultimo jsonb; u uuid := auth.uid();
  livres text[] := array['proxima_acao', 'proxima_acao_data', 'observacoes', 'atualizado_em', 'atualizado_por', 'historico', 'etapa_em'];
begin
  if tg_op = 'UPDATE' and old.etapa = 'ganho' and u is not null and not crm_priv.eh_gestor() then
    if new.etapa <> 'ganho' then
      perform crm_priv.erro('ganho_so_gestor', 'Só o gestor pode reabrir um contrato fechado (Ganho).');
    end if;
    -- contrato fechado: executivo só mexe em próxima ação e observações (valores, %, participantes e datas: só o gestor)
    if (to_jsonb(new) - livres) is distinct from (to_jsonb(old) - livres) then
      perform crm_priv.erro('ganho_so_gestor', 'Contrato fechado (Ganho): só o gestor altera valores, participantes e datas.');
    end if;
  end if;
  -- histórico de etapas é do banco: quem está logado não regrava (a importação com a chave de serviço mantém o enviado)
  if u is not null then
    new.historico := case when tg_op = 'INSERT' then '[]'::jsonb else coalesce(old.historico, '[]'::jsonb) end;
    if tg_op = 'UPDATE' and new.etapa is not distinct from old.etapa then new.etapa_em := old.etapa_em; end if;
  end if;
  if new.etapa = 'ganho' then new.probabilidade := 100; elsif new.etapa = 'perdido' then new.probabilidade := 0; end if;
  if tg_op = 'INSERT' or new.etapa is distinct from old.etapa then
    if tg_op = 'UPDATE' and new.etapa_em is not distinct from old.etapa_em then new.etapa_em := now(); end if;
    new.etapa_em := coalesce(new.etapa_em, now());
    ultimo := new.historico -> -1;
    if ultimo is null or ultimo ->> 'etapa' is distinct from new.etapa then
      new.historico := coalesce(new.historico, '[]'::jsonb) ||
        jsonb_build_array(jsonb_build_object('em', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'etapa', new.etapa, 'por', coalesce(u::text, '')));
    end if;
  end if;
  if jsonb_array_length(new.historico) > 50 then
    new.historico := (select coalesce(jsonb_agg(e order by n), '[]'::jsonb)
                      from jsonb_array_elements(new.historico) with ordinality as t(e, n)
                      where n > jsonb_array_length(new.historico) - 50);
  end if;
  return new;
end $$;

-- Delegações: tarefa nasce sempre aberta (quem não é gestor não insere tarefa já concluída/cancelada).
create or replace function crm_priv.tg_delegacao_nova() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is not null and not crm_priv.eh_gestor() then
    new.status := 'aberta'; new.concluida_em := null; new.concluida_por := null; new.comentario_conclusao := ''; new.cancelada_em := null;
  end if;
  if auth.uid() is not null then new.cobrancas := '[]'::jsonb; end if;   -- cobranças só pela RPC cobrar_delegacao
  return new;
end $$;
-- Delegações: assistente cria/edita/cancela mas não conclui; executivo só conclui as próprias (sem editar o resto).
create or replace function crm_priv.tg_delegacao() returns trigger
language plpgsql set search_path = '' as $$
declare p text := crm_priv.papel(); livres text[] := array['status', 'concluida_em', 'concluida_por', 'comentario_conclusao', 'atualizado_em', 'atualizado_por'];
begin
  -- cobranças: só pela RPC cobrar_delegacao (security definer: current_user é o dono, não "authenticated")
  if new.cobrancas is distinct from old.cobrancas and current_user = 'authenticated' then
    perform crm_priv.erro('cobranca_so_pelo_botao', 'Use o botão "Cobrar" para registrar a cobrança (data e autor são gravados pelo banco).');
  end if;
  if auth.uid() is null or p = 'gestor' then return new; end if;
  if p = 'assistente' then
    if new.status = 'concluida' and old.status is distinct from 'concluida' then
      perform crm_priv.erro('assistente_nao_conclui', 'A assistente não conclui tarefas; quem conclui é o executivo.');
    end if;
    if old.status <> 'aberta' then perform crm_priv.erro('tarefa_fechada', 'A tarefa não está aberta.', 'P0001'); end if;
    return new;
  end if;
  if p = 'executivo' then
    if old.carteira_id <> auth.uid() then perform crm_priv.erro('sem_permissao', 'Esta tarefa não é sua.'); end if;
    if old.status <> 'aberta' or new.status <> 'concluida' then
      perform crm_priv.erro('executivo_so_conclui', 'Você só pode concluir tarefas abertas.');
    end if;
    if (to_jsonb(new) - livres) is distinct from (to_jsonb(old) - livres) then
      perform crm_priv.erro('executivo_so_conclui', 'Você só pode concluir a tarefa (com comentário).');
    end if;
    new.concluida_por := auth.uid();
    new.concluida_em := coalesce(new.concluida_em, now());
    return new;
  end if;
  perform crm_priv.erro('sem_permissao', 'Sem permissão.');
  return null;
end $$;

-- Auditoria: exclusões; mudanças de etapa que entram/saem de Ganho; mudanças de papel/aprovação.
create or replace function crm_priv.tg_auditoria() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.auditoria (por, tabela, registro_id, acao, dados)
  values (auth.uid(), tg_table_name, coalesce(to_jsonb(old) ->> 'id', ''), 'excluir', to_jsonb(old));
  return old;
end $$;
create or replace function crm_priv.tg_auditoria_ganho() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.etapa is distinct from old.etapa and (new.etapa = 'ganho' or old.etapa = 'ganho') then
    insert into public.auditoria (por, tabela, registro_id, acao, dados)
    values (auth.uid(), tg_table_name, new.id, 'etapa:' || old.etapa || '->' || new.etapa, jsonb_build_object('antes', to_jsonb(old)));
  end if;
  return new;
end $$;
create or replace function crm_priv.tg_auditoria_perfil() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (new.papel, new.aprovado, new.ativo) is distinct from (old.papel, old.aprovado, old.ativo) then
    insert into public.auditoria (por, tabela, registro_id, acao, dados)
    values (auth.uid(), tg_table_name, new.id::text, 'perfil',
            jsonb_build_object('antes', jsonb_build_object('papel', old.papel, 'aprovado', old.aprovado, 'ativo', old.ativo),
                               'depois', jsonb_build_object('papel', new.papel, 'aprovado', new.aprovado, 'ativo', new.ativo)));
  end if;
  return new;
end $$;

-- Pré-autorização: e-mails cadastrados pelo gestor (SQL Editor) entram já aprovados, com o papel definido,
-- e (opcional) assumem uma carteira gerenciada. Regras de segurança (revisão do crítico):
--  * só com e-mail CONFIRMADO e só para conta SEM SENHA na confirmação (criada por "Invite user" no painel):
--    impede o pré-sequestro (alguém cadastra o e-mail antes com senha própria e herda a carteira);
--  * nunca rebaixa gestor nem reaplica em perfil já aprovado (salvo p_forcar, manual, no SQL Editor);
--  * erro na migração não derruba a confirmação do Auth: fica registrado na auditoria.
create table if not exists crm_priv.pre_autorizados (
  email               text primary key check (email = lower(btrim(email)) and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  papel               text not null check (papel in ('assistente', 'executivo')),
  carteira_gerenciada uuid references public.carteiras (id) on delete set null,
  criado_em           timestamptz not null default now(),
  constraint pre_autorizados_carteira_so_exec check (papel = 'executivo' or carteira_gerenciada is null)
);
create unique index if not exists pre_autorizados_carteira_unica
  on crm_priv.pre_autorizados (carteira_gerenciada) where carteira_gerenciada is not null;
revoke all on crm_priv.pre_autorizados from public, anon, authenticated;

create or replace function crm_priv.aplicar_pre_autorizacao(p_usuario uuid, p_forcar boolean default false) returns text
language plpgsql security definer set search_path = '' as $$
declare u record; pa crm_priv.pre_autorizados; pf public.perfis; v_old uuid;
begin
  select id, lower(btrim(email)) as email, email_confirmed_at, coalesce(encrypted_password, '') as senha
    into u from auth.users where id = p_usuario;
  if not found or u.email_confirmed_at is null then return 'ignorado: conta inexistente ou e-mail não confirmado'; end if;
  select * into pa from crm_priv.pre_autorizados where email = u.email for update;
  if not found then return 'ignorado: e-mail não pré-autorizado'; end if;
  select * into pf from public.perfis where id = p_usuario for update;
  if not found then return 'ignorado: sem perfil'; end if;
  if pf.papel = 'gestor' then return 'ignorado: conta de gestor'; end if;
  if not p_forcar then
    if pf.aprovado then return 'ignorado: perfil já aprovado (rode com p_forcar => true)'; end if;
    if u.senha <> '' then return 'ignorado: conta criada com senha antes da confirmação (use Convidar usuário)'; end if;
  end if;
  update public.perfis set aprovado = true, ativo = true, papel = pa.papel, aprovado_em = now() where id = p_usuario;
  if pa.papel = 'executivo' then
    insert into public.carteiras (id, dono) values (p_usuario, p_usuario) on conflict (id) do update set ativo = true;
    select id into v_old from public.carteiras where id = pa.carteira_gerenciada and gerenciada and dono is null for update;
    if v_old is not null then
      update public.empresas set carteira_id = p_usuario where carteira_id = v_old;
      update public.oportunidades set carteira_id = p_usuario where carteira_id = v_old;
      update public.visitas set carteira_id = p_usuario where carteira_id = v_old;
      update public.delegacoes set carteira_id = p_usuario where carteira_id = v_old;
      update public.listas_status set carteira_id = p_usuario where carteira_id = v_old;
      update public.carteiras c set apelido = case when c.apelido = '' then o.apelido else c.apelido end,
                                    tipo    = case when c.tipo = ''    then o.tipo    else c.tipo end
        from public.carteiras o where c.id = p_usuario and o.id = v_old;
      delete from public.carteiras where id = v_old;
    end if;
  end if;
  delete from crm_priv.pre_autorizados where email = u.email;
  insert into public.auditoria (por, tabela, registro_id, acao, dados)
  values (auth.uid(), 'pre_autorizados', p_usuario::text, 'pre_autorizacao',
          jsonb_build_object('email', u.email, 'papel', pa.papel, 'carteira_gerenciada', v_old));
  return 'OK: ' || u.email || ' aprovado como ' || pa.papel || coalesce(' (assumiu a carteira ' || v_old || ')', '');
end $$;
revoke all on function crm_priv.aplicar_pre_autorizacao(uuid, boolean) from public, anon, authenticated;

-- Novo usuário do Auth -> perfil aguardando aprovação (ninguém vira gestor sozinho), salvo pré-autorizado.
create or replace function crm_priv.tg_auth_usuario() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_email text := lower(btrim(coalesce(new.email, ''))); v_nome text; v_res text;
begin
  v_nome := left(coalesce(nullif(trim(new.raw_user_meta_data ->> 'nome'), ''), split_part(v_email, '@', 1)), 80);
  insert into public.perfis (id, email, nome) values (new.id, v_email, v_nome)
    on conflict (id) do update set email = excluded.email;
  if new.email_confirmed_at is not null
     and (tg_op = 'INSERT' or old.email_confirmed_at is null or new.email is distinct from old.email)
     and exists (select 1 from crm_priv.pre_autorizados where email = v_email) then
    begin
      v_res := crm_priv.aplicar_pre_autorizacao(new.id);
      if v_res like 'ignorado:%' then
        insert into public.auditoria (por, tabela, registro_id, acao, dados)
        values (null, 'pre_autorizados', new.id::text, 'pre_autorizacao_ignorada', jsonb_build_object('email', v_email, 'motivo', v_res));
      end if;
    exception when others then
      insert into public.auditoria (por, tabela, registro_id, acao, dados)
      values (null, 'pre_autorizados', new.id::text, 'pre_autorizacao_falhou',
              jsonb_build_object('email', v_email, 'erro', sqlerrm, 'sqlstate', sqlstate));
    end;
  end if;
  return new;
end $$;

-- Promove o PRIMEIRO gestor. Só o dono do banco (SQL Editor) ou a chave de serviço executam.
-- Falha se o e-mail não existe, não confirmou, está desativado, ou se já existe gestor.
create or replace function crm_priv.promover_gestor(p_email text) returns text
language plpgsql security definer set search_path = '' as $$
declare u record; v_email text := lower(trim(coalesce(p_email, '')));
begin
  if exists (select 1 from public.perfis where papel = 'gestor' and aprovado and ativo) then
    raise exception 'Já existe gestor. Novos gestores: aba Usuários do CRM (aprovar como Gestor).';
  end if;
  select id, email_confirmed_at into u from auth.users where lower(email) = v_email;
  if not found then raise exception 'Nenhuma conta com o e-mail %. Crie a conta pelo site primeiro.', v_email; end if;
  if u.email_confirmed_at is null then raise exception 'O e-mail % ainda não foi confirmado (clique no link do e-mail).', v_email; end if;
  insert into public.perfis (id, email) values (u.id, v_email) on conflict (id) do nothing;
  update public.perfis set papel = 'gestor', aprovado = true, ativo = true, aprovado_em = now() where id = u.id;
  insert into public.carteiras (id, dono) values (u.id, u.id) on conflict (id) do update set ativo = true;
  return 'OK: ' || v_email || ' agora é gestor. Entre no site.';
end $$;

-- Parceiros: % de comissão só o gestor altera depois de criado (o executivo só edita os que ele criou: política RLS).
create or replace function crm_priv.tg_parceiro() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is not null and not crm_priv.eh_gestor() then
    if new.comissao_pct is distinct from old.comissao_pct then
      perform crm_priv.erro('comissao_so_gestor', 'Só o gestor altera a % de comissão de um parceiro.');
    end if;
  end if;
  return new;
end $$;

-- =====================================================================================================
-- ALÇADAS DA ASSISTENTE (decisão do gestor): ela cria/edita empresas, oportunidades, visitas e parceiros de
-- QUALQUER carteira, move o funil até Negociação, marca Perdido e descarta das Listas — sempre com motivo.
-- Só o gestor: Ganho (marcar/reabrir), % de comissão e de honorário, valores de contrato fechado, transferir
-- (carteira_id), distribuir das Listas, decidir conflito de CNPJ, usuários e qualquer exclusão.
-- Recusa com 42501 (alçada) ou 23514 (motivo ausente); detail = texto em português para a tela.
-- =====================================================================================================
create or replace function crm_priv.tg_alcada_assistente() returns trigger
language plpgsql set search_path = '' as $$
declare j jsonb := to_jsonb(new); jo jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
  papeis text[][] := array[['parceiro_id', 'comissao_parceiro_pct'], ['subparceiro_id', 'comissao_subparceiro_pct'], ['indicador_id', 'comissao_indicador_pct']];
  i int; v_id text; v_pct numeric; v_cad numeric; v_nome_etapa text; v_prob numeric;
begin
  if auth.uid() is null or crm_priv.papel() is distinct from 'assistente' then return new; end if;
  if tg_table_name = 'empresas' then
    if (tg_op = 'INSERT' and new.conflito_cnpj) or (tg_op = 'UPDATE' and new.conflito_cnpj is distinct from old.conflito_cnpj) then
      perform crm_priv.erro('conflito_so_gestor', 'Este CNPJ já está em outra carteira. Só o gestor decide conflito de CNPJ: avise o gestor.');
    end if;
    if tg_op = 'UPDATE' and old.conflito_cnpj and new.cnpj is distinct from old.cnpj then
      perform crm_priv.erro('conflito_so_gestor', 'Esta empresa está em conflito de CNPJ: só o gestor muda o CNPJ dela.');
    end if;
  elsif tg_table_name = 'oportunidades' then
    if new.etapa = 'ganho' and (tg_op = 'INSERT' or old.etapa is distinct from 'ganho') then
      perform crm_priv.erro('ganho_so_gestor', 'Só o gestor marca uma oportunidade como Ganho (contrato fechado).');
    end if;
    if tg_op = 'INSERT' and new.etapa <> 'prospeccao' and length(btrim(coalesce(new.motivo_etapa_inicial, ''))) < 5 then
      v_nome_etapa := replace(new.etapa, '_', ' ');
      perform crm_priv.erro('motivo_obrigatorio', 'Informe o motivo para criar a oportunidade já na etapa "' || v_nome_etapa || '" (mínimo 5 letras).', '23514');
    end if;
    if tg_op = 'UPDATE' and new.motivo_etapa_inicial is distinct from old.motivo_etapa_inicial then
      perform crm_priv.erro('motivo_imutavel', 'O motivo da criação em etapa avançada não pode ser alterado.');
    end if;
    if new.etapa = 'perdido' and new.motivo_perda = 'Outro' and btrim(new.motivo_perda_texto) = ''
       and (tg_op = 'INSERT' or old.etapa is distinct from 'perdido' or new.motivo_perda_texto is distinct from old.motivo_perda_texto) then
      perform crm_priv.erro('motivo_obrigatorio', 'Descreva o motivo da perda.', '23514');
    end if;
    -- % de honorário e honorário manual: só o gestor (a assistente usa o padrão de 30% e o cálculo automático)
    if tg_op = 'INSERT' then
      if new.honorario_pct <> 30 or new.honorario_manual then
        perform crm_priv.erro('comissao_so_gestor', 'Só o gestor define a % de honorário ou um honorário manual. Use o padrão (30%).');
      end if;
    elsif new.honorario_pct is distinct from old.honorario_pct or new.honorario_manual is distinct from old.honorario_manual
          or (new.honorario_manual and new.honorario_estimado is distinct from old.honorario_estimado) then
      perform crm_priv.erro('comissao_so_gestor', 'Só o gestor altera a % de honorário ou o honorário manual.');
    end if;
    -- % dos participantes: a assistente não digita %; vale a % do cadastro de quem entra (0 sem participante)
    for i in 1..3 loop
      v_id := j ->> papeis[i][1];
      v_pct := (j ->> papeis[i][2])::numeric;
      if tg_op = 'UPDATE' and v_pct is not distinct from (jo ->> papeis[i][2])::numeric and v_id is not distinct from (jo ->> papeis[i][1]) then continue; end if;
      if tg_op = 'UPDATE' and v_id is not distinct from (jo ->> papeis[i][1]) then
        perform crm_priv.erro('comissao_so_gestor', 'Só o gestor altera a % de comissão de uma oportunidade.');
      end if;
      v_cad := case when v_id is null then 0 else (select p.comissao_pct from public.parceiros p where p.id = v_id) end;
      if v_pct is distinct from coalesce(v_cad, 0) then
        perform crm_priv.erro('comissao_so_gestor', 'A % de comissão vem do cadastro do participante; só o gestor muda a % na oportunidade.');
      end if;
    end loop;
    -- valores calculados: o banco recalcula (mesmas fórmulas de calcularEstimativas do data.js); a assistente não grava
    -- honorário/comissões/ponderados "na mão". Contrato fechado (Ganho) fica com a trava de tg_oportunidade.
    if tg_op = 'INSERT' or old.etapa is distinct from 'ganho' then
      v_prob := case new.etapa when 'ganho' then 100 when 'perdido' then 0 else new.probabilidade end;
      if not new.honorario_manual then new.honorario_estimado := round(new.credito_estimado * new.honorario_pct / 100, 2); end if;
      new.comissao_parceiro_estimada    := round(new.honorario_estimado * new.comissao_parceiro_pct / 100, 2);
      new.comissao_parceiro_mensal      := round(new.valor_mensal * new.comissao_parceiro_pct / 100, 2);
      new.comissao_subparceiro_estimada := round(new.honorario_estimado * new.comissao_subparceiro_pct / 100, 2);
      new.comissao_subparceiro_mensal   := round(new.valor_mensal * new.comissao_subparceiro_pct / 100, 2);
      new.comissao_indicador_estimada   := round(new.honorario_estimado * new.comissao_indicador_pct / 100, 2);
      new.comissao_indicador_mensal     := round(new.valor_mensal * new.comissao_indicador_pct / 100, 2);
      new.comissao_total_estimada := new.comissao_parceiro_estimada + new.comissao_subparceiro_estimada + new.comissao_indicador_estimada;
      new.comissao_total_mensal   := new.comissao_parceiro_mensal + new.comissao_subparceiro_mensal + new.comissao_indicador_mensal;
      new.valor_ponderado        := round(new.honorario_estimado * v_prob / 100, 2);
      new.valor_mensal_ponderado := round(new.valor_mensal * v_prob / 100, 2);
    end if;
  elsif tg_table_name = 'visitas' then
    if new.status = 'Cancelada' and (tg_op = 'INSERT' or old.status is distinct from 'Cancelada') and length(btrim(new.motivo_cancelamento)) < 5 then
      perform crm_priv.erro('motivo_obrigatorio', 'Informe o motivo do cancelamento da visita (mínimo 5 letras).', '23514');
    end if;
  elsif tg_table_name = 'parceiros' then
    if tg_op = 'INSERT' and new.comissao_pct <> 10 then
      perform crm_priv.erro('comissao_so_gestor', 'Cadastre com a % padrão (10%); só o gestor altera a % de comissão de um parceiro.');
    end if;
  end if;
  return new;
end $$;

-- Auditoria do que a assistente grava: antes/depois só dos campos alterados, autor e carteira afetada.
create or replace function crm_priv.tg_auditoria_assistente() returns trigger
language plpgsql security definer set search_path = '' as $$
declare jn jsonb := to_jsonb(new); jo jsonb; antes jsonb := '{}'::jsonb; depois jsonb := '{}'::jsonb; k text;
  ign text[] := array['atualizado_em', 'atualizado_por', 'criado_em', 'criado_por', 'historico', 'etapa_em'];
begin
  if auth.uid() is null or crm_priv.papel() is distinct from 'assistente' then return null; end if;
  if tg_op = 'INSERT' then
    depois := jn - ign;
  else
    jo := to_jsonb(old);
    for k in select jsonb_object_keys(jn) loop
      if k = any (ign) then continue; end if;
      if (jn -> k) is distinct from (jo -> k) then
        antes := antes || jsonb_build_object(k, jo -> k);
        depois := depois || jsonb_build_object(k, jn -> k);
      end if;
    end loop;
    if depois = '{}'::jsonb then return null; end if;
  end if;
  insert into public.auditoria (por, tabela, registro_id, acao, dados, carteira_id)
  values (auth.uid(), tg_table_name, coalesce(jn ->> 'id', ''), 'assistente:' || case tg_op when 'INSERT' then 'criar' else 'editar' end,
          jsonb_build_object('antes', antes, 'depois', depois), nullif(jn ->> 'carteira_id', '')::uuid);
  return null;
end $$;

revoke all on all functions in schema crm_priv from public, anon, authenticated;
grant execute on function crm_priv.papel(), crm_priv.eh_gestor(), crm_priv.ve_tudo(), crm_priv.aprovado(),
  crm_priv.pode_ler(uuid), crm_priv.pode_escrever(uuid), crm_priv.pode_operar(uuid), crm_priv.cnpj_valido(text), crm_priv.erro(text, text, text) to authenticated;
grant execute on function crm_priv.promover_gestor(text) to service_role;

drop trigger if exists crm_auth_usuario on auth.users;
create trigger crm_auth_usuario after insert or update of email, email_confirmed_at on auth.users
  for each row execute function crm_priv.tg_auth_usuario();

do $$
declare t text;
begin
  foreach t in array array['carteiras', 'parceiros', 'listas', 'empresas', 'oportunidades', 'visitas', 'delegacoes'] loop
    execute format('drop trigger if exists crm_carimbo on public.%I', t);
    execute format('create trigger crm_carimbo before insert or update on public.%I for each row execute function crm_priv.tg_carimbo()', t);
  end loop;
  foreach t in array array['empresas', 'oportunidades', 'visitas', 'delegacoes'] loop
    execute format('drop trigger if exists crm_guarda_carteira on public.%I', t);
    execute format('create trigger crm_guarda_carteira before update of carteira_id on public.%I for each row execute function crm_priv.tg_guarda_carteira()', t);
  end loop;
  foreach t in array array['carteiras', 'parceiros', 'empresas', 'oportunidades', 'visitas', 'delegacoes'] loop
    execute format('drop trigger if exists crm_auditoria on public.%I', t);
    execute format('create trigger crm_auditoria after delete on public.%I for each row execute function crm_priv.tg_auditoria()', t);
  end loop;
end $$;
drop trigger if exists crm_perfil_carimbo on public.perfis;
create trigger crm_perfil_carimbo before update on public.perfis for each row execute function crm_priv.tg_perfil_carimbo();
drop trigger if exists crm_auditoria_upd on public.perfis;
create trigger crm_auditoria_upd after update on public.perfis for each row execute function crm_priv.tg_auditoria_perfil();
drop trigger if exists crm_oportunidade on public.oportunidades;
create trigger crm_oportunidade before insert or update on public.oportunidades for each row execute function crm_priv.tg_oportunidade();
drop trigger if exists crm_auditoria_upd on public.oportunidades;
create trigger crm_auditoria_upd after update of etapa on public.oportunidades for each row execute function crm_priv.tg_auditoria_ganho();
drop trigger if exists crm_delegacao on public.delegacoes;
create trigger crm_delegacao before update on public.delegacoes for each row execute function crm_priv.tg_delegacao();
drop trigger if exists crm_delegacao_nova on public.delegacoes;
create trigger crm_delegacao_nova before insert on public.delegacoes for each row execute function crm_priv.tg_delegacao_nova();
drop trigger if exists crm_parceiro on public.parceiros;
create trigger crm_parceiro before update on public.parceiros for each row execute function crm_priv.tg_parceiro();
-- alçada da assistente (nome "crm_alcada_*" roda antes dos outros gatilhos BEFORE, que vão em ordem alfabética)
do $$
declare t text;
begin
  foreach t in array array['empresas', 'oportunidades', 'visitas', 'parceiros'] loop
    execute format('drop trigger if exists crm_alcada_assistente on public.%I', t);
    execute format('create trigger crm_alcada_assistente before insert or update on public.%I for each row execute function crm_priv.tg_alcada_assistente()', t);
  end loop;
  foreach t in array array['empresas', 'oportunidades', 'visitas', 'parceiros', 'delegacoes'] loop
    execute format('drop trigger if exists crm_auditoria_assistente on public.%I', t);
    execute format('create trigger crm_auditoria_assistente after insert or update on public.%I for each row execute function crm_priv.tg_auditoria_assistente()', t);
  end loop;
end $$;

-- =====================================================================================================
-- RLS
-- =====================================================================================================
alter table public.perfis          enable row level security;
alter table public.carteiras       enable row level security;
alter table public.parceiros       enable row level security;
alter table public.listas          enable row level security;
alter table public.empresas        enable row level security;
alter table public.oportunidades   enable row level security;
alter table public.visitas         enable row level security;
alter table public.delegacoes      enable row level security;
alter table public.listas_empresas enable row level security;
alter table public.listas_status   enable row level security;
alter table public.auditoria       enable row level security;

-- privilégios de tabela (a RLS filtra as linhas). anon (sem login) não acessa nada.
revoke all on public.perfis, public.carteiras, public.parceiros, public.listas, public.empresas, public.oportunidades,
  public.visitas, public.delegacoes, public.listas_empresas, public.listas_status, public.auditoria from anon, public;
grant select, insert, update, delete on public.carteiras, public.parceiros, public.listas, public.empresas,
  public.oportunidades, public.visitas, public.delegacoes, public.listas_empresas, public.listas_status to authenticated;
grant select on public.perfis, public.auditoria to authenticated;
revoke insert, update, delete on public.perfis from authenticated;
grant update (nome) on public.perfis to authenticated;            -- cada um só troca o próprio nome
grant all on all tables in schema public to service_role;
-- defesa extra: TRUNCATE ignora a RLS; os "default privileges" do Supabase dão estes a anon/authenticated
revoke truncate, references, trigger on all tables in schema public from anon, authenticated;

-- perfis: o próprio; gestor/assistente veem todos; aprovados veem gestor e assistente (nome em tarefas)
drop policy if exists perfis_ler on public.perfis;
create policy perfis_ler on public.perfis for select to authenticated
  using (id = (select auth.uid()) or (select crm_priv.ve_tudo())
         or ((select crm_priv.aprovado()) and papel in ('gestor', 'assistente') and aprovado));
drop policy if exists perfis_nome on public.perfis;
create policy perfis_nome on public.perfis for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- carteiras: leitura por pode_ler; só gestor cria/edita; só gestor exclui, e só gerenciada
drop policy if exists carteiras_ler on public.carteiras;
create policy carteiras_ler on public.carteiras for select to authenticated using ((select crm_priv.pode_ler(id)));
drop policy if exists carteiras_criar on public.carteiras;
create policy carteiras_criar on public.carteiras for insert to authenticated with check ((select crm_priv.eh_gestor()));
drop policy if exists carteiras_editar on public.carteiras;
create policy carteiras_editar on public.carteiras for update to authenticated
  using ((select crm_priv.eh_gestor())) with check ((select crm_priv.eh_gestor()));
drop policy if exists carteiras_excluir on public.carteiras;
create policy carteiras_excluir on public.carteiras for delete to authenticated using ((select crm_priv.eh_gestor()) and gerenciada);

-- empresas / visitas / oportunidades: ler = pode_ler; criar/editar = pode_operar (gestor tudo, executivo a dele,
-- assistente todas dentro da alçada); excluir = pode_escrever (assistente não exclui)
do $$
declare t text;
begin
  foreach t in array array['empresas', 'visitas', 'oportunidades'] loop
    execute format('drop policy if exists %1$s_ler on public.%1$I', t);
    execute format('create policy %1$s_ler on public.%1$I for select to authenticated using ((select crm_priv.pode_ler(carteira_id)))', t);
    execute format('drop policy if exists %1$s_criar on public.%1$I', t);
    execute format('create policy %1$s_criar on public.%1$I for insert to authenticated with check ((select crm_priv.pode_operar(carteira_id)))', t);
    execute format('drop policy if exists %1$s_editar on public.%1$I', t);
    execute format('create policy %1$s_editar on public.%1$I for update to authenticated using ((select crm_priv.pode_operar(carteira_id))) with check ((select crm_priv.pode_operar(carteira_id)))', t);
    execute format('drop policy if exists %1$s_excluir on public.%1$I', t);
  end loop;
end $$;
create policy empresas_excluir on public.empresas for delete to authenticated using ((select crm_priv.pode_escrever(carteira_id)));
create policy visitas_excluir on public.visitas for delete to authenticated using ((select crm_priv.pode_escrever(carteira_id)));
-- oportunidade em Ganho: só o gestor exclui
create policy oportunidades_excluir on public.oportunidades for delete to authenticated
  using ((select crm_priv.pode_escrever(carteira_id)) and (etapa <> 'ganho' or (select crm_priv.eh_gestor())));

-- parceiros: todos os aprovados leem; gestor, executivos e assistente cadastram (a assistente com a % padrão);
-- editam o gestor ou quem cadastrou (a % só o gestor muda: gatilho); só o gestor exclui
drop policy if exists parceiros_ler on public.parceiros;
create policy parceiros_ler on public.parceiros for select to authenticated using ((select crm_priv.aprovado()));
drop policy if exists parceiros_criar on public.parceiros;
create policy parceiros_criar on public.parceiros for insert to authenticated with check ((select crm_priv.papel()) in ('gestor', 'executivo', 'assistente'));
drop policy if exists parceiros_editar on public.parceiros;
create policy parceiros_editar on public.parceiros for update to authenticated
  using ((select crm_priv.eh_gestor()) or ((select crm_priv.papel()) in ('executivo', 'assistente') and criado_por = (select auth.uid())))
  with check ((select crm_priv.eh_gestor()) or ((select crm_priv.papel()) in ('executivo', 'assistente') and criado_por = (select auth.uid())));
drop policy if exists parceiros_excluir on public.parceiros;
create policy parceiros_excluir on public.parceiros for delete to authenticated using ((select crm_priv.eh_gestor()));

-- delegações: ler = pode_ler; criar = gestor/assistente; editar = gestor/assistente ou o executivo dono
-- (o gatilho limita o executivo a concluir); excluir = gestor
drop policy if exists delegacoes_ler on public.delegacoes;
create policy delegacoes_ler on public.delegacoes for select to authenticated using ((select crm_priv.pode_ler(carteira_id)));
drop policy if exists delegacoes_criar on public.delegacoes;
create policy delegacoes_criar on public.delegacoes for insert to authenticated with check ((select crm_priv.ve_tudo()));
drop policy if exists delegacoes_editar on public.delegacoes;
create policy delegacoes_editar on public.delegacoes for update to authenticated
  using ((select crm_priv.ve_tudo()) or ((select crm_priv.papel()) = 'executivo' and carteira_id = (select auth.uid())))
  with check ((select crm_priv.ve_tudo()) or ((select crm_priv.papel()) = 'executivo' and carteira_id = (select auth.uid())));
drop policy if exists delegacoes_excluir on public.delegacoes;
create policy delegacoes_excluir on public.delegacoes for delete to authenticated using ((select crm_priv.eh_gestor()));

-- listas: gestor/assistente leem; só o gestor grava (distribuir/descartar pelas funções abaixo)
do $$
declare t text;
begin
  foreach t in array array['listas', 'listas_empresas', 'listas_status'] loop
    execute format('drop policy if exists %1$s_ler on public.%1$I', t);
    execute format('create policy %1$s_ler on public.%1$I for select to authenticated using ((select crm_priv.ve_tudo()))', t);
    execute format('drop policy if exists %1$s_gravar on public.%1$I', t);
    execute format('create policy %1$s_gravar on public.%1$I for all to authenticated using ((select crm_priv.eh_gestor())) with check ((select crm_priv.eh_gestor()))', t);
  end loop;
end $$;

drop policy if exists auditoria_ler on public.auditoria;
create policy auditoria_ler on public.auditoria for select to authenticated using ((select crm_priv.eh_gestor()));

-- =====================================================================================================
-- FUNÇÕES (RPC) – security definer, search_path fixo; cada uma confere o papel antes de agir
-- =====================================================================================================
-- Usuários -------------------------------------------------------------------------------------------
create or replace function public.aprovar_usuario(p_usuario uuid, p_papel text default 'executivo') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.perfis;
begin
  if not crm_priv.eh_gestor() then perform crm_priv.erro('usuarios_so_gestor', 'Só o gestor aprova usuários.'); end if;
  if p_papel not in ('gestor', 'assistente', 'executivo') then perform crm_priv.erro('papel_invalido', 'Papel inválido.', '22023'); end if;
  update public.perfis set aprovado = true, ativo = true, papel = p_papel, aprovado_em = now(), aprovado_por = auth.uid()
    where id = p_usuario returning * into r;
  if not found then perform crm_priv.erro('nao_encontrado', 'Usuário não encontrado.', 'P0002'); end if;
  if p_papel in ('gestor', 'executivo') then
    insert into public.carteiras (id, dono, criado_por) values (p_usuario, p_usuario, auth.uid()) on conflict (id) do update set ativo = true;
  end if;
  return to_jsonb(r);
end $$;

create or replace function public.definir_papel(p_usuario uuid, p_papel text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.perfis;
begin
  if not crm_priv.eh_gestor() then perform crm_priv.erro('usuarios_so_gestor', 'Só o gestor muda papéis.'); end if;
  if p_papel not in ('gestor', 'assistente', 'executivo') then perform crm_priv.erro('papel_invalido', 'Papel inválido.', '22023'); end if;
  if p_papel <> 'gestor' and exists (select 1 from public.perfis where id = p_usuario and papel = 'gestor')
     and (select count(*) from public.perfis where papel = 'gestor' and aprovado and ativo) <= 1 then
    perform crm_priv.erro('ultimo_gestor', 'Não é possível tirar o último gestor.', 'P0001');
  end if;
  update public.perfis set papel = p_papel where id = p_usuario returning * into r;
  if not found then perform crm_priv.erro('nao_encontrado', 'Usuário não encontrado.', 'P0002'); end if;
  if r.aprovado and p_papel in ('gestor', 'executivo') then
    insert into public.carteiras (id, dono, criado_por) values (p_usuario, p_usuario, auth.uid()) on conflict (id) do nothing;
  end if;
  return to_jsonb(r);
end $$;

create or replace function public.desativar_usuario(p_usuario uuid, p_ativo boolean default false) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.perfis;
begin
  if not crm_priv.eh_gestor() then perform crm_priv.erro('usuarios_so_gestor', 'Só o gestor desativa usuários.'); end if;
  if p_usuario = auth.uid() and not p_ativo then perform crm_priv.erro('proprio_usuario', 'Você não pode desativar a si mesmo.', 'P0001'); end if;
  update public.perfis set ativo = p_ativo where id = p_usuario returning * into r;
  if not found then perform crm_priv.erro('nao_encontrado', 'Usuário não encontrado.', 'P0002'); end if;
  update public.carteiras set ativo = p_ativo where dono = p_usuario;
  return to_jsonb(r);
end $$;

-- CNPJ: conflito entre carteiras (o executivo não enxerga as outras carteiras; devolve só ids, como o índice da Fase 1)
create or replace function public.checar_conflito_cnpj(p_cnpj text, p_ignorar text default null, p_carteira uuid default null) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare c text := regexp_replace(coalesce(p_cnpj, ''), '\D', '', 'g'); dest uuid := coalesce(p_carteira, auth.uid()); e record; v_nome text;
begin
  if not crm_priv.aprovado() then perform crm_priv.erro('sem_acesso', 'Sem acesso.'); end if;
  if not crm_priv.cnpj_valido(c) then return jsonb_build_object('conflito', false, 'mesmaCarteira', false, 'uid', null, 'empresaId', null); end if;
  select id, carteira_id into e from public.empresas
    where cnpj = c and id is distinct from p_ignorar
    order by (carteira_id = dest) desc, conflito_cnpj, criado_em limit 1;
  if not found then return jsonb_build_object('conflito', false, 'mesmaCarteira', false, 'uid', null, 'empresaId', null); end if;
  v_nome := (select coalesce(nullif(c.apelido, ''), case when c.gerenciada then c.nome end, nullif(p.nome, ''), p.email, 'outro executivo')
             from public.carteiras c left join public.perfis p on p.id = c.dono where c.id = e.carteira_id);
  if crm_priv.ve_tudo() or e.carteira_id = dest and crm_priv.pode_escrever(dest) then
    return jsonb_build_object('conflito', true, 'mesmaCarteira', e.carteira_id = dest, 'uid', e.carteira_id, 'empresaId', e.id, 'executivo', v_nome);
  end if;
  -- executivo: não recebe ids de carteira/empresa de colega, só o nome
  return jsonb_build_object('conflito', true, 'mesmaCarteira', false, 'uid', null, 'empresaId', null, 'executivo', v_nome);
end $$;

-- Transferência (gestor): a FK composta com ON UPDATE CASCADE leva oportunidades, visitas e tarefas juntas.
create or replace function public.transferir_empresa(p_empresa text, p_destino uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_origem uuid; n_op int; n_vis int;
begin
  if not crm_priv.eh_gestor() then perform crm_priv.erro('transferir_so_gestor', 'Só o gestor pode transferir empresas.'); end if;
  if not exists (select 1 from public.carteiras where id = p_destino) then perform crm_priv.erro('nao_encontrado', 'Carteira de destino não encontrada.', 'P0002'); end if;
  select carteira_id into v_origem from public.empresas where id = p_empresa for update;
  if not found then perform crm_priv.erro('nao_encontrado', 'Empresa não encontrada.', 'P0002'); end if;
  if v_origem = p_destino then return jsonb_build_object('empresaId', p_empresa, 'origem', v_origem, 'destino', p_destino, 'oportunidades', 0, 'visitas', 0); end if;
  select count(*) into n_op from public.oportunidades where empresa_id = p_empresa;
  select count(*) into n_vis from public.visitas where empresa_id = p_empresa;
  update public.empresas set carteira_id = p_destino where id = p_empresa;
  return jsonb_build_object('empresaId', p_empresa, 'origem', v_origem, 'destino', p_destino, 'oportunidades', n_op, 'visitas', n_vis);
end $$;

-- Listas -----------------------------------------------------------------------------------------------
create or replace function public.recalcular_lista(p_lista text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare r public.listas;
begin
  if auth.uid() is not null and not crm_priv.eh_gestor() then perform crm_priv.erro('listas_so_gestor', 'Só o gestor gerencia listas.'); end if;
  update public.listas l set
    total = (select count(*) from public.listas_empresas e where e.lista_id = l.id),
    totais_por_regime = coalesce((select jsonb_object_agg(k, n) from (select coalesce(nullif(regime_tributario, ''), 'Desconhecido') k, count(*) n
                                  from public.listas_empresas where lista_id = l.id group by 1) x), '{}'::jsonb),
    totais_por_municipio = coalesce((select jsonb_object_agg(k, n) from (select municipio k, count(*) n
                                  from public.listas_empresas where lista_id = l.id group by 1) x), '{}'::jsonb),
    totais_por_uf = coalesce((select jsonb_object_agg(k, n) from (select uf k, count(*) n
                                  from public.listas_empresas where lista_id = l.id group by 1) x), '{}'::jsonb)
  where l.id = p_lista returning * into r;
  if not found then perform crm_priv.erro('nao_encontrado', 'Lista não encontrada.', 'P0002'); end if;
  return jsonb_build_object('id', r.id, 'total', r.total);
end $$;

-- Distribui CNPJs da lista para a carteira de um executivo. Cada CNPJ é atômico (empresa + oportunidade em
-- Prospecção + status) e erros de um não desfazem os outros. Pula: já distribuída, descartada, já em carteira.
create or replace function public.distribuir_da_lista(p_lista text, p_cnpjs text[], p_carteira uuid, p_tese text default 'Revisão geral') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_cnpj text; st record; it public.listas_empresas; l public.listas; v_emp text; v_op text; v_reg text; v_nome text;
  criadas jsonb := '[]'::jsonb; puladas jsonb := '[]'::jsonb; e record;
begin
  if not crm_priv.eh_gestor() then perform crm_priv.erro('listas_so_gestor', 'Só o gestor distribui empresas das listas.'); end if;
  select * into l from public.listas where id = p_lista;
  if not found then perform crm_priv.erro('nao_encontrado', 'Lista não encontrada.', 'P0002'); end if;
  if not exists (select 1 from public.carteiras where id = p_carteira and ativo) then perform crm_priv.erro('carteira_invalida', 'Escolha o executivo.', '22023'); end if;
  if p_tese not in ('PIS/COFINS', 'INSS/Previdenciário', 'IRPJ/CSLL', 'ICMS', 'ICMS-ST', 'Revisão geral', 'Planejamento', 'Outro') then
    perform crm_priv.erro('tese_invalida', 'Tese inválida.', '22023');
  end if;
  if coalesce(array_length(p_cnpjs, 1), 0) > 500 then perform crm_priv.erro('lote_grande', 'No máximo 500 CNPJs por chamada.', '22023'); end if;
  perform pg_advisory_xact_lock(hashtext('crm_lista:' || p_lista));
  for v_cnpj in select distinct regexp_replace(x, '\D', '', 'g') from unnest(coalesce(p_cnpjs, '{}')) x loop
    begin
      if not crm_priv.cnpj_valido(v_cnpj) then puladas := puladas || jsonb_build_object('cnpj', v_cnpj, 'motivo', 'cnpj_invalido'); continue; end if;
      select status, carteira_id into st from public.listas_status where lista_id = p_lista and cnpj = v_cnpj;
      if found and st.status = 'distribuida' then puladas := puladas || jsonb_build_object('cnpj', v_cnpj, 'motivo', 'ja_distribuida', 'uid', st.carteira_id); continue; end if;
      if found and st.status = 'descartada' then puladas := puladas || jsonb_build_object('cnpj', v_cnpj, 'motivo', 'descartada'); continue; end if;
      select * into it from public.listas_empresas where lista_id = p_lista and cnpj = v_cnpj;
      if not found then puladas := puladas || jsonb_build_object('cnpj', v_cnpj, 'motivo', 'nao_na_lista'); continue; end if;
      select id, carteira_id into e from public.empresas where cnpj = v_cnpj order by (carteira_id = p_carteira) desc, conflito_cnpj limit 1;
      if found then puladas := puladas || jsonb_build_object('cnpj', v_cnpj, 'motivo', 'ja_em_carteira', 'uid', e.carteira_id, 'empresaId', e.id); continue; end if;
      v_reg := case when it.regime_tributario in ('Lucro Real', 'Lucro Presumido', 'Lucro Arbitrado', 'Imune/Isenta', 'Simples Nacional', 'MEI', 'Desconhecido')
                    then it.regime_tributario when it.regime_tributario <> '' then 'Desconhecido' else '' end;
      v_nome := coalesce(nullif(it.razao_social, ''), nullif(it.nome_fantasia, ''), 'CNPJ ' || v_cnpj);
      insert into public.empresas (carteira_id, cnpj, cnpj_status, cnpj_fonte, cnpj_consultado_em, razao_social, nome_fantasia, cnae,
        cnae_descricao, porte, municipio, uf, telefone, email, regime_tributario, ano_regime, simples, mei, matriz_filial,
        origem_lista_id, origem_lista_nome)
      values (p_carteira, v_cnpj, 'consultado', 'receita-dados-abertos', coalesce(l.data_base, current_date),
        left(case when it.razao_social = '' and it.nome_fantasia = '' then v_nome else it.razao_social end, 150), left(it.nome_fantasia, 150),
        left(regexp_replace(it.cnae, '\D', '', 'g'), 7), it.cnae_descricao, it.porte, left(it.municipio, 80),
        case when upper(it.uf) in ('AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO') then upper(it.uf) else '' end,
        left(regexp_replace(it.telefone, '\D', '', 'g'), 13),
        case when lower(it.email) ~ '^[^\s@]+@[^\s@]+\.[^\s@]+$' then left(lower(it.email), 120) else '' end,
        v_reg, it.ano_regime, v_reg = 'Simples Nacional', v_reg = 'MEI', left(it.matriz_filial, 10), p_lista, left(l.nome, 120))
      returning id into v_emp;
      insert into public.oportunidades (carteira_id, empresa_id, titulo, tese, etapa, probabilidade, honorario_pct)
      values (p_carteira, v_emp, left(p_tese || ' – ' || coalesce(nullif(it.nome_fantasia, ''), v_nome), 120), p_tese, 'prospeccao', 5, 30)
      returning id into v_op;
      insert into public.listas_status (lista_id, cnpj, status, carteira_id, empresa_id, por)
      values (p_lista, v_cnpj, 'distribuida', p_carteira, v_emp, auth.uid())
      on conflict (lista_id, cnpj) do update set status = 'distribuida', carteira_id = excluded.carteira_id, empresa_id = excluded.empresa_id, em = now(), por = excluded.por, motivo = '';
      criadas := criadas || jsonb_build_object('cnpj', v_cnpj, 'empresaId', v_emp, 'oportunidadeId', v_op);
    exception when others then
      puladas := puladas || jsonb_build_object('cnpj', v_cnpj, 'motivo', 'erro: ' || sqlerrm);
    end;
  end loop;
  return jsonb_build_object('criadas', criadas, 'puladas', puladas);
end $$;

create or replace function public.descartar_da_lista(p_lista text, p_cnpjs text[], p_motivo text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_cnpj text; st text; n int := 0; puladas jsonb := '[]'::jsonb; feitas text[] := '{}'; v_assist boolean := crm_priv.papel() = 'assistente';
begin
  if not crm_priv.ve_tudo() then perform crm_priv.erro('listas_so_gestor', 'Só o gestor e a assistente descartam empresas das listas.'); end if;
  if v_assist and length(btrim(coalesce(p_motivo, ''))) < 5 then
    perform crm_priv.erro('motivo_obrigatorio', 'Informe o motivo do descarte (mínimo 5 letras).', '23514');
  end if;
  for v_cnpj in select distinct regexp_replace(x, '\D', '', 'g') from unnest(coalesce(p_cnpjs, '{}')) x loop
    if not exists (select 1 from public.listas_empresas where lista_id = p_lista and cnpj = v_cnpj) then
      puladas := puladas || jsonb_build_object('cnpj', v_cnpj, 'motivo', 'nao_na_lista'); continue; end if;
    select status into st from public.listas_status where lista_id = p_lista and cnpj = v_cnpj;
    if st is not null then puladas := puladas || jsonb_build_object('cnpj', v_cnpj, 'motivo', case st when 'distribuida' then 'ja_distribuida' else 'descartada' end); continue; end if;
    insert into public.listas_status (lista_id, cnpj, status, por, motivo) values (p_lista, v_cnpj, 'descartada', auth.uid(), left(btrim(coalesce(p_motivo, '')), 200));
    n := n + 1; feitas := feitas || v_cnpj;
  end loop;
  if v_assist and n > 0 then
    insert into public.auditoria (por, tabela, registro_id, acao, dados)
    values (auth.uid(), 'listas_status', p_lista, 'assistente:descartar',
            jsonb_build_object('antes', '{}'::jsonb, 'depois', jsonb_build_object('cnpjs', to_jsonb(feitas), 'motivo', left(btrim(p_motivo), 200))));
  end if;
  return jsonb_build_object('descartadas', n, 'puladas', puladas);
end $$;

-- Tarefas: "Cobrar" (gestor/assistente) registra a cobrança na tarefa aberta, com data e autor gravados pelo banco.
create or replace function public.cobrar_delegacao(p_id text, p_nota text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d public.delegacoes; v_nota text := btrim(coalesce(p_nota, ''));
begin
  if not crm_priv.ve_tudo() then perform crm_priv.erro('cobrar_so_gestor_assistente', 'Só o gestor e a assistente cobram tarefas.'); end if;
  if length(v_nota) > 300 then perform crm_priv.erro('validacao', 'O lembrete da cobrança tem no máximo 300 letras.', '22023'); end if;
  select * into d from public.delegacoes where id = p_id for update;
  if not found then perform crm_priv.erro('nao_encontrado', 'Tarefa não encontrada.', 'P0002'); end if;
  if d.status <> 'aberta' then perform crm_priv.erro('tarefa_fechada', 'Só tarefas abertas podem ser cobradas.', 'P0001'); end if;
  update public.delegacoes set cobrancas = (
      select coalesce(jsonb_agg(e order by n), '[]'::jsonb) from (
        select e, n from jsonb_array_elements(d.cobrancas || jsonb_build_array(jsonb_build_object(
          'em', to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'), 'por', auth.uid(), 'nota', v_nota))) with ordinality as t(e, n)
        order by n desc limit 50) x)
    where id = p_id returning * into d;
  return to_jsonb(d);
end $$;

-- Alterações feitas pela assistente (auditoria). Executivo: só a carteira dele (empresas, oportunidades, visitas);
-- gestor: qualquer carteira (p_carteira) ou todas (null), inclusive parceiros, tarefas e descartes das Listas.
create or replace function public.alteracoes_assistente(p_carteira uuid default null, p_so_nao_vistas boolean default false, p_limite int default 100) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_papel text := crm_priv.papel(); v_cart uuid := p_carteira;
begin
  if v_papel is null or v_papel = 'assistente' then perform crm_priv.erro('auditoria_so_gestor', 'Só o gestor e o executivo dono da carteira veem as alterações da assistente.'); end if;
  if v_papel = 'executivo' then v_cart := auth.uid(); end if;
  return coalesce((select jsonb_agg(x order by x.id desc) from (
    select a.id, a.em, a.por, coalesce(nullif(p.nome, ''), p.email, '') as por_nome, a.tabela, a.registro_id, a.acao, a.carteira_id, a.visto_em, a.dados
    from public.auditoria a left join public.perfis p on p.id = a.por
    where a.acao like 'assistente:%'
      and (v_cart is null or a.carteira_id = v_cart)
      and (v_papel = 'gestor' or a.tabela in ('empresas', 'oportunidades', 'visitas'))
      and (not coalesce(p_so_nao_vistas, false) or a.visto_em is null)
    order by a.id desc
    limit least(greatest(coalesce(p_limite, 100), 1), 500)) x), '[]'::jsonb);
end $$;

-- O dono da carteira marca como vistas as alterações da assistente (até p_ate; null = todas).
create or replace function public.marcar_alteracoes_vistas(p_ate bigint default null) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if crm_priv.papel() is null or crm_priv.papel() = 'assistente' then perform crm_priv.erro('sem_permissao', 'Só o dono da carteira marca as alterações como vistas.'); end if;
  update public.auditoria set visto_em = now()
    where carteira_id = auth.uid() and acao like 'assistente:%' and tabela in ('empresas', 'oportunidades', 'visitas')
      and visto_em is null and (p_ate is null or id <= p_ate);
  get diagnostics n = row_count;
  return n;
end $$;

-- Volta CNPJs descartados para "livre" (gestor)
create or replace function public.reativar_da_lista(p_lista text, p_cnpjs text[]) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not crm_priv.eh_gestor() then perform crm_priv.erro('listas_so_gestor', 'Só o gestor gerencia listas.'); end if;
  delete from public.listas_status where lista_id = p_lista and status = 'descartada'
    and cnpj in (select regexp_replace(x, '\D', '', 'g') from unnest(p_cnpjs) x);
  get diagnostics n = row_count;
  return n;
end $$;

-- Municípios de uma lista com contagens (para a tela escolher o município sem baixar a lista)
create or replace function public.municipios_lista(p_lista text)
returns table (uf text, municipio text, total bigint, distribuidas bigint, descartadas bigint)
language sql stable security invoker set search_path = '' as $$
  select e.uf, e.municipio, count(*), count(*) filter (where s.status = 'distribuida'), count(*) filter (where s.status = 'descartada')
  from public.listas_empresas e left join public.listas_status s on s.lista_id = e.lista_id and s.cnpj = e.cnpj
  where e.lista_id = p_lista group by e.uf, e.municipio order by e.uf, e.municipio
$$;

-- Busca filtrada numa lista (estado inteiro sem baixar tudo no celular). p_status: livre | distribuida | descartada
create or replace function public.buscar_lista(p_lista text, p_uf text default null, p_municipio text default null, p_regimes text[] default null,
  p_porte text default null, p_cnae text default null, p_matriz_filial text default null, p_texto text default null, p_status text default null,
  p_limite int default 50, p_offset int default 0) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare j jsonb; v_txt text; v_dig text := regexp_replace(coalesce(p_texto, ''), '\D', '', 'g');
begin
  if not crm_priv.ve_tudo() then perform crm_priv.erro('listas_so_gestor_assistente', 'Listas: só gestor e assistente.'); end if;
  v_txt := nullif(replace(replace(replace(trim(coalesce(p_texto, '')), '\', '\\'), '%', '\%'), '_', '\_'), '');
  with base as (
    select e.*, s.status, s.carteira_id
    from public.listas_empresas e left join public.listas_status s on s.lista_id = e.lista_id and s.cnpj = e.cnpj
    where e.lista_id = p_lista
      and (p_uf is null or e.uf = upper(p_uf))
      and (p_municipio is null or e.municipio = upper(p_municipio))
      and (p_regimes is null or e.regime_tributario = any (p_regimes))
      and (p_porte is null or e.porte = p_porte)
      and (p_cnae is null or e.cnae like regexp_replace(p_cnae, '\D', '', 'g') || '%')
      and (p_matriz_filial is null or e.matriz_filial = p_matriz_filial)
      and (v_txt is null or e.razao_social ilike '%' || v_txt || '%' or e.nome_fantasia ilike '%' || v_txt || '%'
           or (length(v_dig) >= 4 and e.cnpj like v_dig || '%'))
      and (p_status is null or (p_status = 'livre' and s.status is null) or s.status = p_status))
  select jsonb_build_object('total', (select count(*) from base),
    'itens', coalesce((select jsonb_agg(to_jsonb(b) order by b.municipio, b.razao_social, b.cnpj)
                       from (select * from base order by municipio, razao_social, cnpj
                             limit least(greatest(coalesce(p_limite, 50), 1), 500) offset greatest(coalesce(p_offset, 0), 0)) b), '[]'::jsonb))
  into j;
  return j;
end $$;

-- Indicadores de uma lista: total, distribuídas, descartadas, viraram proposta / contrato, por executivo
create or replace function public.indicadores_lista(p_lista text) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare j jsonb;
begin
  if not crm_priv.ve_tudo() then perform crm_priv.erro('listas_so_gestor_assistente', 'Listas: só gestor e assistente.'); end if;
  with emps as (select id, carteira_id from public.empresas where origem_lista_id = p_lista),
       ops as (select o.* from public.oportunidades o join emps e on e.id = o.empresa_id)
  select jsonb_build_object(
    'total', (select total from public.listas where id = p_lista),
    'distribuidas', (select count(*) from public.listas_status where lista_id = p_lista and status = 'distribuida'),
    'descartadas', (select count(*) from public.listas_status where lista_id = p_lista and status = 'descartada'),
    'comProposta', (select count(distinct empresa_id) from ops where (etapa in ('apresentacao', 'negociacao', 'ganho'))
                     or historico @> '[{"etapa":"apresentacao"}]'),
    'contratos', (select count(*) from ops where etapa = 'ganho'),
    'honorarioFechado', (select coalesce(sum(honorario_estimado), 0) from ops where etapa = 'ganho'),
    'mensalFechado', (select coalesce(sum(valor_mensal), 0) from ops where etapa = 'ganho'),
    'porExecutivo', (select coalesce(jsonb_object_agg(carteira_id, n), '{}'::jsonb) from (select carteira_id, count(*) n from emps group by 1) x)
  ) into j;
  return j;
end $$;

-- Indicadores por carteira no mês (RLS se aplica: executivo só vê a dele)
create or replace function public.indicadores_carteiras(p_ano int, p_mes int) returns jsonb
language sql stable security invoker set search_path = '' as $$
  with per as (select make_date(p_ano, p_mes, 1) ini, (make_date(p_ano, p_mes, 1) + interval '1 month - 1 day')::date fim)
  select coalesce(jsonb_agg(jsonb_build_object(
    'carteira', c.id,
    'empresas', (select count(*) from public.empresas e where e.carteira_id = c.id),
    'abertas', (select count(*) from public.oportunidades o where o.carteira_id = c.id and o.etapa not in ('ganho', 'perdido')),
    'pipelinePonderado', (select coalesce(sum(o.valor_ponderado), 0) from public.oportunidades o where o.carteira_id = c.id and o.etapa not in ('ganho', 'perdido')),
    'ganhosMes', (select count(*) from public.oportunidades o, per where o.carteira_id = c.id and o.etapa = 'ganho' and o.data_fechamento between per.ini and per.fim),
    'honorarioMes', (select coalesce(sum(o.honorario_estimado), 0) from public.oportunidades o, per where o.carteira_id = c.id and o.etapa = 'ganho' and o.data_fechamento between per.ini and per.fim),
    'mensalMes', (select coalesce(sum(o.valor_mensal), 0) from public.oportunidades o, per where o.carteira_id = c.id and o.etapa = 'ganho' and o.data_fechamento between per.ini and per.fim),
    'visitasRealizadasMes', (select count(*) from public.visitas v, per where v.carteira_id = c.id and v.status = 'Realizada' and v.data between per.ini and per.fim),
    'tarefasAbertas', (select count(*) from public.delegacoes d where d.carteira_id = c.id and d.status = 'aberta'),
    'tarefasVencidas', (select count(*) from public.delegacoes d where d.carteira_id = c.id and d.status = 'aberta' and d.prazo < current_date)
  )), '[]'::jsonb)
  from public.carteiras c
$$;

-- permissões das RPC: só usuários logados (cada função confere o papel)
revoke all on function public.aprovar_usuario(uuid, text), public.definir_papel(uuid, text), public.desativar_usuario(uuid, boolean),
  public.checar_conflito_cnpj(text, text, uuid), public.transferir_empresa(text, uuid), public.recalcular_lista(text),
  public.distribuir_da_lista(text, text[], uuid, text), public.descartar_da_lista(text, text[], text), public.reativar_da_lista(text, text[]),
  public.municipios_lista(text), public.indicadores_lista(text), public.indicadores_carteiras(int, int),
  public.buscar_lista(text, text, text, text[], text, text, text, text, text, int, int),
  public.cobrar_delegacao(text, text), public.alteracoes_assistente(uuid, boolean, int), public.marcar_alteracoes_vistas(bigint) from public, anon;
grant execute on function public.aprovar_usuario(uuid, text), public.definir_papel(uuid, text), public.desativar_usuario(uuid, boolean),
  public.checar_conflito_cnpj(text, text, uuid), public.transferir_empresa(text, uuid), public.recalcular_lista(text),
  public.distribuir_da_lista(text, text[], uuid, text), public.descartar_da_lista(text, text[], text), public.reativar_da_lista(text, text[]),
  public.municipios_lista(text), public.indicadores_lista(text), public.indicadores_carteiras(int, int),
  public.buscar_lista(text, text, text, text[], text, text, text, text, text, int, int),
  public.cobrar_delegacao(text, text), public.alteracoes_assistente(uuid, boolean, int), public.marcar_alteracoes_vistas(bigint) to authenticated, service_role;

-- =====================================================================================================
-- REALTIME (atualiza a tela ao vivo; a RLS vale também para os eventos). listas_empresas fica de fora (grande).
-- =====================================================================================================
do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array['perfis', 'carteiras', 'parceiros', 'empresas', 'oportunidades', 'visitas', 'delegacoes', 'listas', 'listas_status'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- Usuários que se cadastraram ANTES de rodar este script ganham perfil (aguardando aprovação).
insert into public.perfis (id, email, nome)
  select u.id, lower(coalesce(u.email, '')), left(coalesce(nullif(trim(u.raw_user_meta_data ->> 'nome'), ''), split_part(lower(coalesce(u.email, '')), '@', 1)), 80)
  from auth.users u on conflict (id) do nothing;
-- Fim.
