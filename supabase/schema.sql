-- =====================================================================================================
-- CKS⁴ CRM – Fase 2 – Supabase (Postgres + Auth + RLS)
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
  cnpj               text constraint empresas_cnpj_check check (cnpj is null or (crm_priv.cnpj_valido(cnpj) and cnpj ~ '^\d{14}$')),   -- vazio (null) = lead rápido, ainda sem CNPJ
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
-- Lead rápido: a empresa pode nascer sem CNPJ (null; nunca '' e nunca um número inventado). Nulos não se repetem nas regras de CNPJ único.
alter table public.empresas alter column cnpj drop not null;
do $$ begin
  if (select pg_get_constraintdef(oid) from pg_constraint where conname = 'empresas_cnpj_check' and conrelid = 'public.empresas'::regclass) not ilike '%is null%' then
    alter table public.empresas drop constraint empresas_cnpj_check;
    alter table public.empresas add constraint empresas_cnpj_check check (cnpj is null or (crm_priv.cnpj_valido(cnpj) and cnpj ~ '^\d{14}$'));
  end if;
end $$;
alter table public.empresas add column if not exists endereco text not null default '';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'empresas_endereco_tam') then
    alter table public.empresas add constraint empresas_endereco_tam check (length(endereco) <= 250);
  end if;
end $$;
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
  tese                          text not null default '',   -- derivada: nome da 1ª tese dos itens (oportunidade_teses)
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

-- Último contato de verdade fora de visita (próxima ação cumprida): data e o que foi feito. É o que tira o negócio de "parado".
alter table public.oportunidades add column if not exists ultimo_contato_em date;
alter table public.oportunidades add column if not exists ultimo_contato text not null default '';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'oportunidades_ultimo_contato_tam') then
    alter table public.oportunidades add constraint oportunidades_ultimo_contato_tam check (length(ultimo_contato) <= 200);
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
-- exclusão em conjunto (excluir_empresa): o mesmo lote marca tudo o que saiu junto
alter table public.auditoria add column if not exists lote uuid;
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
  -- recálculo interno (função do banco, não "authenticated") com crm.sem_carimbo = on: não mexe nos carimbos
  if tg_op = 'UPDATE' and current_user <> 'authenticated' and current_setting('crm.sem_carimbo', true) = 'on' then
    new.criado_em := old.criado_em; new.criado_por := old.criado_por; new.atualizado_em := old.atualizado_em; new.atualizado_por := old.atualizado_por;
    return new;
  end if;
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
  insert into public.auditoria (por, tabela, registro_id, acao, dados, lote)
  values (auth.uid(), tg_table_name, coalesce(to_jsonb(old) ->> 'id', ''), 'excluir', to_jsonb(old), nullif(current_setting('crm.lote', true), '')::uuid);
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

-- =====================================================================================================
-- LEAD RÁPIDO E VIDA NA RUA
-- * criar_lead: nome + telefone; cria a empresa SEM CNPJ e a oportunidade numa transação só. Reenviar com o mesmo id não duplica.
-- * Sem CNPJ não entra em Apresentação, Negociação nem Ganho (gatilho crm_exige_cnpj); informado, o CNPJ não pode mais ser apagado.
-- =====================================================================================================
create or replace function crm_priv.tg_oportunidade_exige_cnpj() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.ultimo_contato_em > current_date then new.ultimo_contato_em := current_date; end if;
  if new.etapa in ('apresentacao', 'negociacao', 'ganho')
     and (tg_op = 'INSERT' or new.etapa is distinct from old.etapa or new.empresa_id is distinct from old.empresa_id)
     and exists (select 1 from public.empresas e where e.id = new.empresa_id and e.cnpj is null) then
    perform crm_priv.erro('falta_cnpj', 'Informe o CNPJ da empresa para entrar em Apresentação, Negociação ou Ganho.', '23514');
  end if;
  return new;
end $$;
drop trigger if exists crm_exige_cnpj on public.oportunidades;
create trigger crm_exige_cnpj before insert or update of etapa, empresa_id, ultimo_contato_em on public.oportunidades
  for each row execute function crm_priv.tg_oportunidade_exige_cnpj();

create or replace function crm_priv.tg_empresa_cnpj_fica() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform crm_priv.erro('cnpj_nao_apaga', 'O CNPJ desta empresa não pode ser apagado, só corrigido.', '23514');
  return new;
end $$;
drop trigger if exists crm_cnpj_fica on public.empresas;
create trigger crm_cnpj_fica before update of cnpj on public.empresas for each row
  when (old.cnpj is not null and new.cnpj is null) execute function crm_priv.tg_empresa_cnpj_fica();
revoke all on function crm_priv.tg_oportunidade_exige_cnpj(), crm_priv.tg_empresa_cnpj_fica() from public, anon, authenticated;
grant execute on function crm_priv.tg_oportunidade_exige_cnpj(), crm_priv.tg_empresa_cnpj_fica() to service_role;

-- p_empresa: {id, carteira_id, nome_fantasia, telefone, contatos, municipio, uf, parceiro_origem_id, data_indicacao, observacoes}; p_dados/p_teses/p_participantes: como em salvar_oportunidade
create or replace function public.criar_lead(p_empresa jsonb, p_dados jsonb, p_teses jsonb, p_participantes jsonb default '[]'::jsonb) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare v_id text := nullif(p_empresa ->> 'id', ''); v_op text := nullif(p_dados ->> 'id', ''); v_cart uuid := nullif(p_empresa ->> 'carteira_id', '')::uuid; r jsonb;
begin
  if not crm_priv.aprovado() then perform crm_priv.erro('sem_acesso', 'Sem acesso.'); end if;
  if v_id is null or v_op is null then perform crm_priv.erro('validacao', 'Lead sem identificação.', '22023'); end if;
  if exists (select 1 from public.empresas where id = v_id) then   -- o envio anterior chegou, só a resposta se perdeu
    r := public.salvar_oportunidade(v_op);
    return r || jsonb_build_object('empresa', (select to_jsonb(e) from public.empresas e where e.id = v_id));
  end if;
  if btrim(coalesce(p_empresa ->> 'nome_fantasia', '')) = '' then perform crm_priv.erro('validacao', 'Informe o nome.', '23514'); end if;
  if length(regexp_replace(coalesce(p_empresa ->> 'telefone', ''), '\D', '', 'g')) < 10 then perform crm_priv.erro('validacao', 'Informe o telefone com DDD.', '23514'); end if;
  if coalesce(p_dados ->> 'etapa', 'prospeccao') <> 'prospeccao' then perform crm_priv.erro('validacao', 'O lead começa em Prospecção.', '23514'); end if;
  insert into public.empresas (id, carteira_id, cnpj, nome_fantasia, telefone, contatos, municipio, uf, parceiro_origem_id, data_indicacao, observacoes)
  values (v_id, v_cart, null, btrim(p_empresa ->> 'nome_fantasia'), regexp_replace(p_empresa ->> 'telefone', '\D', '', 'g'), coalesce(p_empresa -> 'contatos', '[]'::jsonb),
    coalesce(p_empresa ->> 'municipio', ''), coalesce(p_empresa ->> 'uf', ''), nullif(p_empresa ->> 'parceiro_origem_id', ''), nullif(p_empresa ->> 'data_indicacao', '')::date,
    coalesce(p_empresa ->> 'observacoes', ''));
  r := public.salvar_oportunidade(null, p_dados || jsonb_build_object('empresa_id', v_id), p_teses, p_participantes);
  return r || jsonb_build_object('empresa', (select to_jsonb(e) from public.empresas e where e.id = v_id));
end $$;
revoke all on function public.criar_lead(jsonb, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.criar_lead(jsonb, jsonb, jsonb, jsonb) to authenticated, service_role;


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
declare v_nome_etapa text;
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
    -- % de honorário/comissão e valores: agora nos itens (oportunidade_teses) e participantes (oportunidade_participantes),
    -- com a alçada nos gatilhos deles; os campos da oportunidade são derivados (crm_derivados).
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
declare jn jsonb := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end; jo jsonb; antes jsonb := '{}'::jsonb; depois jsonb := '{}'::jsonb; k text;
  ign text[] := array['atualizado_em', 'atualizado_por', 'criado_em', 'criado_por', 'historico', 'etapa_em'];
begin
  if auth.uid() is null or crm_priv.papel() is distinct from 'assistente' then return null; end if;
  if tg_op = 'DELETE' then
    antes := jn - ign;
  elsif tg_op = 'INSERT' then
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
  values (auth.uid(), tg_table_name, coalesce(jn ->> 'id', ''), 'assistente:' || case tg_op when 'INSERT' then 'criar' when 'DELETE' then 'remover' else 'editar' end,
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
declare c text := regexp_replace(coalesce(p_cnpj, ''), '\D', '', 'g'); dest uuid := coalesce(p_carteira, auth.uid()); e record; b record; v_blq jsonb := jsonb_build_object('bloqueado', false); v_nome text;
begin
  if not crm_priv.aprovado() then perform crm_priv.erro('sem_acesso', 'Sem acesso.'); end if;
  if not crm_priv.cnpj_valido(c) then return jsonb_build_object('conflito', false, 'mesmaCarteira', false, 'uid', null, 'empresaId', null) || v_blq; end if;
  -- gestor e assistente só têm resposta quando dizem para qual carteira é
  if not crm_priv.ve_tudo() or p_carteira is not null then
    select * into b from crm_priv.conta_rodando(c, p_ignorar, case when crm_priv.ve_tudo() then dest else auth.uid() end);
    if found then v_blq := jsonb_build_object('bloqueado', true, 'tipo', b.tipo, 'atende', crm_priv.nome_carteira(b.carteira_id), 'texto', crm_priv.texto_conta_rodando(b.carteira_id, b.tipo)); end if;
  end if;
  select id, carteira_id into e from public.empresas
    where cnpj = c and id is distinct from p_ignorar
    order by (carteira_id = dest) desc, conflito_cnpj, criado_em limit 1;
  if not found then return jsonb_build_object('conflito', false, 'mesmaCarteira', false, 'uid', null, 'empresaId', null) || v_blq; end if;
  v_nome := crm_priv.nome_carteira(e.carteira_id);
  if crm_priv.ve_tudo() or e.carteira_id = dest and crm_priv.pode_escrever(dest) then
    return jsonb_build_object('conflito', true, 'mesmaCarteira', e.carteira_id = dest, 'uid', e.carteira_id, 'empresaId', e.id, 'executivo', v_nome) || v_blq;
  end if;
  return jsonb_build_object('conflito', true, 'mesmaCarteira', false, 'uid', null, 'empresaId', null, 'executivo', v_nome) || v_blq;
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
-- p_prazo (opcional): até quando fazer o primeiro contato; vira a próxima ação de cada oportunidade.
drop function if exists public.distribuir_da_lista(text, text[], uuid, text);   -- a de baixo atende também quem chama sem o prazo
create or replace function public.distribuir_da_lista(p_lista text, p_cnpjs text[], p_carteira uuid, p_tese text default 'Revisão geral', p_prazo date default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_cnpj text; st record; it public.listas_empresas; l public.listas; v_emp text; v_op text; v_reg text; v_nome text;
  criadas jsonb := '[]'::jsonb; puladas jsonb := '[]'::jsonb; e record; b record; v_tese record;
begin
  if not crm_priv.eh_gestor() then perform crm_priv.erro('listas_so_gestor', 'Só o gestor distribui empresas das listas.'); end if;
  select * into l from public.listas where id = p_lista;
  if not found then perform crm_priv.erro('nao_encontrado', 'Lista não encontrada.', 'P0002'); end if;
  if not exists (select 1 from public.carteiras where id = p_carteira and ativo) then perform crm_priv.erro('carteira_invalida', 'Escolha o executivo.', '22023'); end if;
  select * into v_tese from public.teses where (id = p_tese or lower(nome) = lower(btrim(coalesce(p_tese, '')))) and ativo order by (id = p_tese) desc limit 1;
  if not found then perform crm_priv.erro('tese_invalida', 'Tese inválida ou desativada.', '22023'); end if;
  if p_prazo < current_date - 1 then perform crm_priv.erro('prazo_passado', 'O prazo do primeiro contato não pode ser uma data que já passou.', '22023'); end if;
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
      select * into b from crm_priv.conta_rodando(v_cnpj, null, p_carteira);   -- matriz/filial ou grupo já em atendimento com outro executivo
      if found then puladas := puladas || jsonb_build_object('cnpj', v_cnpj, 'motivo', 'grupo_em_atendimento', 'uid', b.carteira_id); continue; end if;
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
      insert into public.oportunidades (carteira_id, empresa_id, titulo, etapa, probabilidade, proxima_acao, proxima_acao_data)
      values (p_carteira, v_emp, left(v_tese.nome || ' – ' || coalesce(nullif(it.nome_fantasia, ''), v_nome), 120), 'prospeccao', 5,
        case when p_prazo is null then '' else 'Fazer o primeiro contato' end, p_prazo)
      returning id into v_op;
      insert into public.oportunidade_teses (oportunidade_id, carteira_id, tese_id) values (v_op, p_carteira, v_tese.id);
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
      and (v_papel = 'gestor' or a.tabela in ('empresas', 'oportunidades', 'visitas', 'oportunidade_teses', 'oportunidade_participantes'))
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
    where carteira_id = auth.uid() and acao like 'assistente:%' and tabela in ('empresas', 'oportunidades', 'visitas', 'oportunidade_teses', 'oportunidade_participantes')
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

-- Municípios de uma lista com contagens (para a tela escolher o município sem baixar a lista). Situação: a de qualquer lista em que a empresa esteja.
create or replace function public.municipios_lista(p_lista text)
returns table (uf text, municipio text, total bigint, distribuidas bigint, descartadas bigint)
language sql stable security invoker set search_path = '' as $$
  with st as materialized (select distinct on (s.cnpj) s.cnpj, s.status from public.listas_status s order by s.cnpj, (s.status = 'distribuida') desc, (s.lista_id = p_lista) desc, s.em desc)
  select e.uf, e.municipio, count(*), count(*) filter (where s.status = 'distribuida'), count(*) filter (where s.status = 'descartada')
  from public.listas_empresas e left join st s on s.cnpj = e.cnpj
  where e.lista_id = p_lista group by e.uf, e.municipio order by e.uf, e.municipio
$$;

-- Busca filtrada numa lista (estado inteiro sem baixar tudo no celular). p_status: livre | distribuida | descartada
-- Situação: empresa que está em duas listas mostra a situação real, mesmo dada pela outra; aí o lista_id do item é o da outra (é lá que a ação vale).
create or replace function public.buscar_lista(p_lista text, p_uf text default null, p_municipio text default null, p_regimes text[] default null,
  p_porte text default null, p_cnae text default null, p_matriz_filial text default null, p_texto text default null, p_status text default null,
  p_limite int default 50, p_offset int default 0) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare j jsonb; v_txt text; v_dig text := regexp_replace(coalesce(p_texto, ''), '\D', '', 'g'); v_out jsonb;
begin
  if not crm_priv.ve_tudo() then perform crm_priv.erro('listas_so_gestor_assistente', 'Listas: só gestor e assistente.'); end if;
  v_txt := nullif(replace(replace(replace(trim(coalesce(p_texto, '')), '\', '\\'), '%', '\%'), '_', '\_'), '');
  -- só as empresas DESTA lista cuja situação foi dada por outra lista (poucas): {cnpj: {status, carteira_id, lista_id}}; null = nenhuma
  select jsonb_object_agg(o.cnpj, jsonb_build_object('lista_id', o.lista_id, 'status', o.status, 'carteira_id', o.carteira_id)) into v_out
    from (select distinct on (s.cnpj) s.cnpj, s.lista_id, s.status, s.carteira_id from public.listas_status s
          order by s.cnpj, (s.status = 'distribuida') desc, (s.lista_id = p_lista) desc, s.em desc) o
    cross join lateral (select 1 from public.listas_empresas e where e.lista_id = p_lista and e.cnpj = o.cnpj limit 1) x
    where o.lista_id <> p_lista;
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
      and (p_status is null or (p_status = 'livre' and case when v_out is null then s.status is null else s.status is null and not v_out ? e.cnpj end)
           or case when v_out is null then s.status else coalesce(v_out -> e.cnpj ->> 'status', s.status) end = p_status))
  select jsonb_build_object('total', (select count(*) from base),
    'itens', coalesce((select jsonb_agg(to_jsonb(b) || coalesce(v_out -> b.cnpj, '{}'::jsonb) order by b.municipio, b.razao_social, b.cnpj)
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
  public.distribuir_da_lista(text, text[], uuid, text, date), public.descartar_da_lista(text, text[], text), public.reativar_da_lista(text, text[]),
  public.municipios_lista(text), public.indicadores_lista(text), public.indicadores_carteiras(int, int),
  public.buscar_lista(text, text, text, text[], text, text, text, text, text, int, int),
  public.cobrar_delegacao(text, text), public.alteracoes_assistente(uuid, boolean, int), public.marcar_alteracoes_vistas(bigint) from public, anon;
grant execute on function public.aprovar_usuario(uuid, text), public.definir_papel(uuid, text), public.desativar_usuario(uuid, boolean),
  public.checar_conflito_cnpj(text, text, uuid), public.transferir_empresa(text, uuid), public.recalcular_lista(text),
  public.distribuir_da_lista(text, text[], uuid, text, date), public.descartar_da_lista(text, text[], text), public.reativar_da_lista(text, text[]),
  public.municipios_lista(text), public.indicadores_lista(text), public.indicadores_carteiras(int, int),
  public.buscar_lista(text, text, text, text[], text, text, text, text, text, int, int),
  public.cobrar_delegacao(text, text), public.alteracoes_assistente(uuid, boolean, int), public.marcar_alteracoes_vistas(bigint) to authenticated, service_role;

-- =====================================================================================================
-- PRODUTOS (= teses; nomes técnicos teses/oportunidade_teses), VÁRIOS PRODUTOS E VÁRIOS PARTICIPANTES POR OPORTUNIDADE
-- * teses: o gestor cadastra; cada produto tem âmbito (Federal/Estadual/Municipal) e vale em UM OU MAIS regimes:
--   Lucro Real, Presumido, Arbitrado, Simples Nacional e "Imune/Isenta" (rótulo na tela: Sem fins lucrativos).
--   MEI não é atendido (nenhum produto pode valer para MEI). Todos os aprovados leem.
-- * oportunidade_teses: os produtos da oportunidade, cada um com crédito, % honorário, honorário e mensal.
-- * oportunidade_participantes: quantos parceiros/subparceiros/indicadores quiser, cada um com a sua %.
-- * Os valores da oportunidade (crédito, honorário, mensal, comissões, ponderados, tese/teses e os 3 campos de
--   participante "principal") são DERIVADOS no banco (gatilho crm_derivados). Ganho: só o gestor mexe nos itens.
-- * Criar/editar com produtos e participantes de uma vez: RPC salvar_oportunidade (transação única).
-- =====================================================================================================
create table if not exists public.teses (
  id             text primary key default gen_random_uuid()::text check (id ~ '^[A-Za-z0-9_.-]{1,60}$'),
  nome           text not null check (btrim(nome) <> '' and length(nome) <= 60),
  ambito         text not null default 'Federal' check (ambito in ('Federal', 'Estadual', 'Municipal')),
  regimes        text[] not null check (cardinality(regimes) >= 1
                   and regimes <@ array['Lucro Real', 'Lucro Presumido', 'Lucro Arbitrado', 'Simples Nacional', 'Imune/Isenta']::text[]),
  ativo          boolean not null default true,
  ordem          int not null default 100,
  descricao      text not null default '' check (length(descricao) <= 500),
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  criado_por     uuid,
  atualizado_por uuid
);
create unique index if not exists teses_nome_unico on public.teses (lower(btrim(nome)));
-- semente (marcação provisória; o gestor ajusta na tela Produtos). Não sobrescreve o que já existe.
insert into public.teses (id, nome, ambito, regimes, ordem) values
  ('pis-cofins', 'PIS/COFINS', 'Federal', array['Lucro Real'], 10),
  ('inss', 'INSS/Previdenciário', 'Federal', array['Lucro Real', 'Lucro Presumido', 'Lucro Arbitrado'], 20),
  ('irpj-csll', 'IRPJ/CSLL', 'Federal', array['Lucro Real', 'Lucro Presumido', 'Lucro Arbitrado'], 30),
  ('icms', 'ICMS', 'Estadual', array['Lucro Real', 'Lucro Presumido', 'Lucro Arbitrado', 'Simples Nacional'], 40),
  ('icms-st', 'ICMS-ST', 'Estadual', array['Lucro Real', 'Lucro Presumido', 'Lucro Arbitrado', 'Simples Nacional'], 50),
  ('revisao-geral', 'Revisão geral', 'Federal', array['Lucro Real', 'Lucro Presumido', 'Lucro Arbitrado', 'Simples Nacional'], 60),
  ('planejamento', 'Planejamento', 'Federal', array['Lucro Real', 'Lucro Presumido', 'Lucro Arbitrado', 'Simples Nacional'], 70),
  ('outro', 'Outro', 'Federal', array['Lucro Real', 'Lucro Presumido', 'Lucro Arbitrado', 'Simples Nacional'], 80)
on conflict do nothing;

-- oportunidades: tese = nome do 1º produto (derivado); teses = nomes de todos (derivado)
alter table public.oportunidades alter column tese set default '';
alter table public.oportunidades drop constraint if exists oportunidades_tese_check;
alter table public.oportunidades add constraint oportunidades_tese_check check (length(tese) <= 200);
alter table public.oportunidades add column if not exists teses text[] not null default '{}';

create table if not exists public.oportunidade_teses (
  id                 text primary key default gen_random_uuid()::text,
  oportunidade_id    text not null,
  carteira_id        uuid not null,
  tese_id            text not null references public.teses (id) on delete restrict,
  credito_estimado   numeric(16,2) not null default 0 check (credito_estimado >= 0),
  honorario_pct      numeric(6,2) not null default 30 check (honorario_pct between 0 and 100),
  honorario_manual   boolean not null default false,
  honorario_estimado numeric(16,2) not null default 0 check (honorario_estimado >= 0),
  valor_mensal       numeric(16,2) not null default 0 check (valor_mensal >= 0),
  observacao         text not null default '' check (length(observacao) <= 300),
  criado_em          timestamptz not null default now(),
  atualizado_em      timestamptz not null default now(),
  criado_por         uuid,
  atualizado_por     uuid,
  constraint oportunidade_teses_op foreign key (oportunidade_id, carteira_id)
    references public.oportunidades (id, carteira_id) on update cascade on delete cascade,
  constraint oportunidade_teses_unica unique (oportunidade_id, tese_id)
);
create index if not exists oportunidade_teses_carteira on public.oportunidade_teses (carteira_id);
create index if not exists oportunidade_teses_tese on public.oportunidade_teses (tese_id);

create table if not exists public.oportunidade_participantes (
  id                text primary key default gen_random_uuid()::text,
  oportunidade_id   text not null,
  carteira_id       uuid not null,
  parceiro_id       text not null references public.parceiros (id) on delete restrict,
  papel             text not null check (papel in ('parceiro', 'subparceiro', 'indicador')),
  comissao_pct      numeric(6,2) not null check (comissao_pct between 0 and 100),
  comissao_estimada numeric(16,2) not null default 0,
  comissao_mensal   numeric(16,2) not null default 0,
  ordem             int not null default 0,
  criado_em         timestamptz not null default now(),
  atualizado_em     timestamptz not null default now(),
  criado_por        uuid,
  atualizado_por    uuid,
  constraint oportunidade_participantes_op foreign key (oportunidade_id, carteira_id)
    references public.oportunidades (id, carteira_id) on update cascade on delete cascade,
  constraint oportunidade_participantes_unico unique (oportunidade_id, parceiro_id, papel)
);
create index if not exists oportunidade_participantes_carteira on public.oportunidade_participantes (carteira_id);
create index if not exists oportunidade_participantes_parceiro on public.oportunidade_participantes (parceiro_id);

-- ----------------------------------------------------------------------------- derivação na oportunidade
create or replace function crm_priv.tg_oportunidade_derivados() returns trigger
language plpgsql security definer set search_path = '' as $$
declare n_it int; v_prob numeric; v_logado boolean := auth.uid() is not null; v_pp text; v_pct numeric; pap text;
begin
  select count(*) into n_it from public.oportunidade_teses where oportunidade_id = new.id;
  if n_it > 0 or v_logado then
    select coalesce(sum(t.credito_estimado), 0), coalesce(sum(t.honorario_estimado), 0), coalesce(sum(t.valor_mensal), 0), coalesce(bool_or(t.honorario_manual), false)
      into new.credito_estimado, new.honorario_estimado, new.valor_mensal, new.honorario_manual
      from public.oportunidade_teses t where t.oportunidade_id = new.id;
    new.honorario_pct := case
      when n_it = 1 then (select t.honorario_pct from public.oportunidade_teses t where t.oportunidade_id = new.id)
      when new.credito_estimado > 0 then least(100, round(new.honorario_estimado * 100 / new.credito_estimado, 2))
      else coalesce((select t.honorario_pct from public.oportunidade_teses t join public.teses s on s.id = t.tese_id
                     where t.oportunidade_id = new.id order by s.ordem, s.nome limit 1), 30) end;
    select coalesce(array_agg(s.nome order by s.ordem, s.nome), '{}') into new.teses
      from public.oportunidade_teses t join public.teses s on s.id = t.tese_id where t.oportunidade_id = new.id;
    new.tese := coalesce(new.teses[1], '');
  end if;
  if v_logado or exists (select 1 from public.oportunidade_participantes where oportunidade_id = new.id) then
    foreach pap in array array['parceiro', 'subparceiro', 'indicador'] loop
      v_pp := null; v_pct := 0;
      select p.parceiro_id, p.comissao_pct into v_pp, v_pct from public.oportunidade_participantes p
        where p.oportunidade_id = new.id and p.papel = pap order by p.ordem, p.criado_em, p.id limit 1;
      if pap = 'parceiro' then new.parceiro_id := v_pp; new.comissao_parceiro_pct := coalesce(v_pct, 0);
      elsif pap = 'subparceiro' then new.subparceiro_id := v_pp; new.comissao_subparceiro_pct := coalesce(v_pct, 0);
      else new.indicador_id := v_pp; new.comissao_indicador_pct := coalesce(v_pct, 0); end if;
    end loop;
    select coalesce(sum(round(new.honorario_estimado * p.comissao_pct / 100, 2)) filter (where p.papel = 'parceiro'), 0),
           coalesce(sum(round(new.valor_mensal * p.comissao_pct / 100, 2)) filter (where p.papel = 'parceiro'), 0),
           coalesce(sum(round(new.honorario_estimado * p.comissao_pct / 100, 2)) filter (where p.papel = 'subparceiro'), 0),
           coalesce(sum(round(new.valor_mensal * p.comissao_pct / 100, 2)) filter (where p.papel = 'subparceiro'), 0),
           coalesce(sum(round(new.honorario_estimado * p.comissao_pct / 100, 2)) filter (where p.papel = 'indicador'), 0),
           coalesce(sum(round(new.valor_mensal * p.comissao_pct / 100, 2)) filter (where p.papel = 'indicador'), 0)
      into new.comissao_parceiro_estimada, new.comissao_parceiro_mensal, new.comissao_subparceiro_estimada,
           new.comissao_subparceiro_mensal, new.comissao_indicador_estimada, new.comissao_indicador_mensal
      from public.oportunidade_participantes p where p.oportunidade_id = new.id;
  else   -- importação antiga (chave de serviço, sem participantes): fórmula pelos 3 campos
    new.comissao_parceiro_estimada    := round(new.honorario_estimado * new.comissao_parceiro_pct / 100, 2);
    new.comissao_parceiro_mensal      := round(new.valor_mensal * new.comissao_parceiro_pct / 100, 2);
    new.comissao_subparceiro_estimada := round(new.honorario_estimado * new.comissao_subparceiro_pct / 100, 2);
    new.comissao_subparceiro_mensal   := round(new.valor_mensal * new.comissao_subparceiro_pct / 100, 2);
    new.comissao_indicador_estimada   := round(new.honorario_estimado * new.comissao_indicador_pct / 100, 2);
    new.comissao_indicador_mensal     := round(new.valor_mensal * new.comissao_indicador_pct / 100, 2);
  end if;
  new.comissao_total_estimada := new.comissao_parceiro_estimada + new.comissao_subparceiro_estimada + new.comissao_indicador_estimada;
  new.comissao_total_mensal   := new.comissao_parceiro_mensal + new.comissao_subparceiro_mensal + new.comissao_indicador_mensal;
  v_prob := case new.etapa when 'ganho' then 100 when 'perdido' then 0 else new.probabilidade end;
  new.valor_ponderado        := round(new.honorario_estimado * v_prob / 100, 2);
  new.valor_mensal_ponderado := round(new.valor_mensal * v_prob / 100, 2);
  return new;
end $$;

-- recalcula a oportunidade depois de mudar produtos/participantes (o gatilho crm_derivados faz a conta)
create or replace function crm_priv.tocar_oportunidade(p_id text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.oportunidades set atualizado_em = now() where id = p_id;
end $$;

-- comissão guardada em cada participante acompanha honorário/mensal da oportunidade
create or replace function crm_priv.tg_oportunidade_comissoes() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (new.honorario_estimado, new.valor_mensal) is distinct from (old.honorario_estimado, old.valor_mensal) then
    update public.oportunidade_participantes p set
      comissao_estimada = round(new.honorario_estimado * p.comissao_pct / 100, 2),
      comissao_mensal = round(new.valor_mensal * p.comissao_pct / 100, 2)
    where p.oportunidade_id = new.id;
  end if;
  return null;
end $$;

-- mínimo de 1 produto por oportunidade (conferido no fim da transação; a importação com a chave de serviço passa)
create or replace function crm_priv.tg_oportunidade_min_tese() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and exists (select 1 from public.oportunidades where id = new.id)
     and not exists (select 1 from public.oportunidade_teses where oportunidade_id = new.id) then
    perform crm_priv.erro('tese_obrigatoria', 'Escolha pelo menos 1 produto para a oportunidade.', '23514');
  end if;
  return null;
end $$;

-- rótulo do regime para as mensagens (o dado da Receita "Imune/Isenta" aparece como "Sem fins lucrativos")
create or replace function crm_priv.rotulo_regime(p text) returns text
language sql immutable set search_path = '' as $$
  select case p when 'Imune/Isenta' then 'Sem fins lucrativos' else p end
$$;

-- ----------------------------------------------------------------------------- itens (produtos da oportunidade)
create or replace function crm_priv.tg_oportunidade_tese() returns trigger
language plpgsql set search_path = '' as $$
declare r record; op record; t public.teses; v_reg text; u uuid := auth.uid();
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  select o.etapa, o.carteira_id, e.regime_tributario into op
    from public.oportunidades o left join public.empresas e on e.id = o.empresa_id where o.id = r.oportunidade_id;
  if tg_op = 'DELETE' then
    if u is not null and op.etapa is not null then
      if op.etapa = 'ganho' and not crm_priv.eh_gestor() then
        perform crm_priv.erro('ganho_so_gestor', 'Contrato fechado (Ganho): só o gestor altera os produtos. Novo produto = nova oportunidade.');
      end if;
      if (select count(*) from public.oportunidade_teses where oportunidade_id = old.oportunidade_id) <= 1 then
        perform crm_priv.erro('tese_obrigatoria', 'A oportunidade precisa de pelo menos 1 produto.', '23514');
      end if;
    end if;
    return old;
  end if;
  if new.carteira_id is null then new.carteira_id := op.carteira_id; end if;
  if not new.honorario_manual then new.honorario_estimado := round(new.credito_estimado * new.honorario_pct / 100, 2); end if;
  if u is null then return new; end if;
  -- mudança só de carteira (transferência em cascata): nada a conferir
  if tg_op = 'UPDATE' and (to_jsonb(new) - array['carteira_id', 'atualizado_em', 'atualizado_por']) = (to_jsonb(old) - array['carteira_id', 'atualizado_em', 'atualizado_por']) then
    return new;
  end if;
  if op.etapa = 'ganho' and not crm_priv.eh_gestor() then
    perform crm_priv.erro('ganho_so_gestor', 'Contrato fechado (Ganho): só o gestor altera os produtos e os valores. Novo produto = nova oportunidade.');
  end if;
  if tg_op = 'INSERT' or new.tese_id is distinct from old.tese_id then
    v_reg := coalesce(op.regime_tributario, '');
    select * into t from public.teses where id = new.tese_id;
    if found and not t.ativo then
      perform crm_priv.erro('tese_inativa', 'O produto "' || t.nome || '" está desativado.', '23514');
    end if;
    if found and v_reg not in ('', 'Desconhecido') and not (v_reg = any (t.regimes)) then
      perform crm_priv.erro('tese_regime', 'O produto "' || t.nome || '" não se aplica a ' || crm_priv.rotulo_regime(v_reg) || '.', '23514');
    end if;
  end if;
  if crm_priv.papel() = 'assistente' then
    if tg_op = 'INSERT' then
      if new.honorario_pct <> 30 or new.honorario_manual then
        perform crm_priv.erro('comissao_so_gestor', 'Só o gestor define a % de honorário ou um honorário manual. Use o padrão (30%).');
      end if;
    elsif new.honorario_pct is distinct from old.honorario_pct or new.honorario_manual is distinct from old.honorario_manual
          or (new.honorario_manual and new.honorario_estimado is distinct from old.honorario_estimado) then
      perform crm_priv.erro('comissao_so_gestor', 'Só o gestor altera a % de honorário ou o honorário manual.');
    end if;
  end if;
  return new;
end $$;

create or replace function crm_priv.tg_oportunidade_tese_depois() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.tese_id, new.credito_estimado, new.honorario_pct, new.honorario_manual, new.honorario_estimado, new.valor_mensal)
     is not distinct from (old.tese_id, old.credito_estimado, old.honorario_pct, old.honorario_manual, old.honorario_estimado, old.valor_mensal) then
    return null;
  end if;
  if tg_op = 'DELETE' then perform crm_priv.tocar_oportunidade(old.oportunidade_id);
  else perform crm_priv.tocar_oportunidade(new.oportunidade_id); end if;
  return null;
end $$;

-- ----------------------------------------------------------------------------- participantes
create or replace function crm_priv.tg_oportunidade_participante() returns trigger
language plpgsql set search_path = '' as $$
declare r record; op record; v_cad numeric; u uuid := auth.uid();
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  select o.etapa, o.carteira_id, o.honorario_estimado, o.valor_mensal into op from public.oportunidades o where o.id = r.oportunidade_id;
  if tg_op = 'DELETE' then
    if u is not null and op.etapa = 'ganho' and not crm_priv.eh_gestor() then
      perform crm_priv.erro('ganho_so_gestor', 'Contrato fechado (Ganho): só o gestor altera os participantes.');
    end if;
    return old;
  end if;
  if new.carteira_id is null then new.carteira_id := op.carteira_id; end if;
  v_cad := (select p.comissao_pct from public.parceiros p where p.id = new.parceiro_id);
  if new.comissao_pct is null then new.comissao_pct := coalesce(v_cad, 0); end if;
  new.comissao_estimada := round(coalesce(op.honorario_estimado, 0) * new.comissao_pct / 100, 2);
  new.comissao_mensal := round(coalesce(op.valor_mensal, 0) * new.comissao_pct / 100, 2);
  if u is null then return new; end if;
  -- recálculo da comissão ou transferência em cascata: nada a conferir
  if tg_op = 'UPDATE' and (new.parceiro_id, new.papel, new.comissao_pct, new.ordem) is not distinct from (old.parceiro_id, old.papel, old.comissao_pct, old.ordem) then
    return new;
  end if;
  if op.etapa = 'ganho' and not crm_priv.eh_gestor() then
    perform crm_priv.erro('ganho_so_gestor', 'Contrato fechado (Ganho): só o gestor altera os participantes e as comissões.');
  end if;
  -- assistente: não digita %; vale a % do cadastro de quem entra (ou a que já estava, se o participante não mudou)
  if crm_priv.papel() = 'assistente' then
    if tg_op = 'UPDATE' and (new.parceiro_id, new.papel) is not distinct from (old.parceiro_id, old.papel) then
      if new.comissao_pct is distinct from old.comissao_pct then
        perform crm_priv.erro('comissao_so_gestor', 'Só o gestor altera a % de comissão de um participante.');
      end if;
    elsif new.comissao_pct is distinct from coalesce(v_cad, 0) then
      perform crm_priv.erro('comissao_so_gestor', 'A % de comissão vem do cadastro do participante; só o gestor personaliza a %.');
    end if;
  end if;
  return new;
end $$;

create or replace function crm_priv.tg_oportunidade_participante_depois() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and (new.parceiro_id, new.papel, new.comissao_pct, new.ordem) is not distinct from (old.parceiro_id, old.papel, old.comissao_pct, old.ordem) then
    return null;
  end if;
  if tg_op = 'DELETE' then perform crm_priv.tocar_oportunidade(old.oportunidade_id);
  else perform crm_priv.tocar_oportunidade(new.oportunidade_id); end if;
  return null;
end $$;

-- ----------------------------------------------------------------------------- produto renomeado/reordenado: atualiza tese/teses das oportunidades
create or replace function crm_priv.tg_tese_nome() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.nome is distinct from old.nome or new.ordem is distinct from old.ordem then
    perform set_config('crm.sem_carimbo', 'on', true);
    update public.oportunidades o set atualizado_em = o.atualizado_em
      where exists (select 1 from public.oportunidade_teses t where t.oportunidade_id = o.id and t.tese_id = new.id);
    perform set_config('crm.sem_carimbo', 'off', true);
  end if;
  return null;
end $$;

revoke all on function crm_priv.tg_oportunidade_derivados(), crm_priv.tocar_oportunidade(text), crm_priv.tg_oportunidade_comissoes(),
  crm_priv.tg_oportunidade_min_tese(), crm_priv.tg_oportunidade_tese(), crm_priv.tg_oportunidade_tese_depois(),
  crm_priv.tg_oportunidade_participante(), crm_priv.tg_oportunidade_participante_depois(), crm_priv.tg_tese_nome(),
  crm_priv.rotulo_regime(text) from public, anon;
grant execute on function crm_priv.rotulo_regime(text) to authenticated;
revoke all on function crm_priv.tg_oportunidade_derivados(), crm_priv.tocar_oportunidade(text), crm_priv.tg_oportunidade_comissoes(),
  crm_priv.tg_oportunidade_min_tese(), crm_priv.tg_oportunidade_tese(), crm_priv.tg_oportunidade_tese_depois(),
  crm_priv.tg_oportunidade_participante(), crm_priv.tg_oportunidade_participante_depois(), crm_priv.tg_tese_nome() from authenticated;

drop trigger if exists crm_derivados on public.oportunidades;
create trigger crm_derivados before insert or update on public.oportunidades for each row execute function crm_priv.tg_oportunidade_derivados();
drop trigger if exists crm_comissoes on public.oportunidades;
create trigger crm_comissoes after update on public.oportunidades for each row execute function crm_priv.tg_oportunidade_comissoes();
drop trigger if exists crm_min_tese on public.oportunidades;
create constraint trigger crm_min_tese after insert on public.oportunidades deferrable initially deferred
  for each row execute function crm_priv.tg_oportunidade_min_tese();
drop trigger if exists crm_tese on public.oportunidade_teses;
create trigger crm_tese before insert or update or delete on public.oportunidade_teses for each row execute function crm_priv.tg_oportunidade_tese();
drop trigger if exists crm_tese_depois on public.oportunidade_teses;
create trigger crm_tese_depois after insert or update or delete on public.oportunidade_teses for each row execute function crm_priv.tg_oportunidade_tese_depois();
drop trigger if exists crm_participante on public.oportunidade_participantes;
create trigger crm_participante before insert or update or delete on public.oportunidade_participantes for each row execute function crm_priv.tg_oportunidade_participante();
drop trigger if exists crm_participante_depois on public.oportunidade_participantes;
create trigger crm_participante_depois after insert or update or delete on public.oportunidade_participantes for each row execute function crm_priv.tg_oportunidade_participante_depois();
drop trigger if exists crm_tese_nome on public.teses;
create trigger crm_tese_nome after update on public.teses for each row execute function crm_priv.tg_tese_nome();
do $$
declare t text;
begin
  foreach t in array array['teses', 'oportunidade_teses', 'oportunidade_participantes'] loop
    execute format('drop trigger if exists crm_carimbo on public.%I', t);
    execute format('create trigger crm_carimbo before insert or update on public.%I for each row execute function crm_priv.tg_carimbo()', t);
    execute format('drop trigger if exists crm_auditoria on public.%I', t);
    execute format('create trigger crm_auditoria after delete on public.%I for each row execute function crm_priv.tg_auditoria()', t);
  end loop;
  foreach t in array array['oportunidade_teses', 'oportunidade_participantes'] loop
    execute format('drop trigger if exists crm_guarda_carteira on public.%I', t);
    execute format('create trigger crm_guarda_carteira before update of carteira_id on public.%I for each row execute function crm_priv.tg_guarda_carteira()', t);
    execute format('drop trigger if exists crm_auditoria_assistente on public.%I', t);
    execute format('create trigger crm_auditoria_assistente after insert or update or delete on public.%I for each row execute function crm_priv.tg_auditoria_assistente()', t);
  end loop;
end $$;

-- ----------------------------------------------------------------------------- RLS das tabelas novas
alter table public.teses                      enable row level security;
alter table public.oportunidade_teses         enable row level security;
alter table public.oportunidade_participantes enable row level security;
revoke all on public.teses, public.oportunidade_teses, public.oportunidade_participantes from anon, public;
grant select, insert, update, delete on public.teses, public.oportunidade_teses, public.oportunidade_participantes to authenticated;
grant all on public.teses, public.oportunidade_teses, public.oportunidade_participantes to service_role;
revoke truncate, references, trigger on public.teses, public.oportunidade_teses, public.oportunidade_participantes from anon, authenticated;

-- produtos: todos os aprovados leem; só o gestor cadastra, edita e exclui (excluir em uso: a FK barra)
drop policy if exists teses_ler on public.teses;
create policy teses_ler on public.teses for select to authenticated using ((select crm_priv.aprovado()));
drop policy if exists teses_gravar on public.teses;
create policy teses_gravar on public.teses for all to authenticated using ((select crm_priv.eh_gestor())) with check ((select crm_priv.eh_gestor()));
-- produtos da oportunidade e participantes: mesma lógica da oportunidade (ler = pode_ler; gravar/remover = pode_operar;
-- Ganho, regime e alçada da assistente: gatilhos)
do $$
declare t text;
begin
  foreach t in array array['oportunidade_teses', 'oportunidade_participantes'] loop
    execute format('drop policy if exists %1$s_ler on public.%1$I', t);
    execute format('create policy %1$s_ler on public.%1$I for select to authenticated using ((select crm_priv.pode_ler(carteira_id)))', t);
    execute format('drop policy if exists %1$s_criar on public.%1$I', t);
    execute format('create policy %1$s_criar on public.%1$I for insert to authenticated with check ((select crm_priv.pode_operar(carteira_id)))', t);
    execute format('drop policy if exists %1$s_editar on public.%1$I', t);
    execute format('create policy %1$s_editar on public.%1$I for update to authenticated using ((select crm_priv.pode_operar(carteira_id))) with check ((select crm_priv.pode_operar(carteira_id)))', t);
    execute format('drop policy if exists %1$s_excluir on public.%1$I', t);
    execute format('create policy %1$s_excluir on public.%1$I for delete to authenticated using ((select crm_priv.pode_operar(carteira_id)))', t);
  end loop;
end $$;

-- ----------------------------------------------------------------------------- RPC: salvar oportunidade com produtos e participantes
-- Invocador (RLS e gatilhos valem). p_dados: campos editáveis da oportunidade (snake_case; "id" opcional na criação);
-- p_teses: lista completa [{tese_id, credito_estimado, honorario_pct, honorario_manual, honorario_estimado, valor_mensal, observacao}]
-- (null = não mexe); p_participantes: lista completa [{parceiro_id, papel, comissao_pct (null = do cadastro)}] (null = não mexe).
create or replace function public.salvar_oportunidade(p_id text, p_dados jsonb default '{}'::jsonb, p_teses jsonb default null, p_participantes jsonb default null) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  permitidos text[] := array['empresa_id', 'titulo', 'etapa', 'probabilidade', 'previsao_fechamento', 'proposta_link', 'proposta_valor',
    'data_fechamento', 'data_perda', 'motivo_perda', 'motivo_perda_texto', 'proxima_acao', 'proxima_acao_data', 'observacoes', 'motivo_etapa_inicial',
    'ultimo_contato_em', 'ultimo_contato'];
  d jsonb := coalesce(p_dados, '{}'::jsonb); cols text; v_id text := p_id; v_cart uuid; v_novo boolean := p_id is null; n int;
  ids text[]; chaves text[];
begin
  if not crm_priv.aprovado() then perform crm_priv.erro('sem_acesso', 'Sem acesso.'); end if;
  if p_teses is not null and jsonb_typeof(p_teses) <> 'array' then perform crm_priv.erro('validacao', 'Produtos inválidos.', '22023'); end if;
  if p_participantes is not null and jsonb_typeof(p_participantes) <> 'array' then perform crm_priv.erro('validacao', 'Participantes inválidos.', '22023'); end if;
  if v_novo then
    if p_teses is null or jsonb_array_length(p_teses) = 0 then
      perform crm_priv.erro('tese_obrigatoria', 'Escolha pelo menos 1 produto para a oportunidade.', '23514');
    end if;
    v_id := coalesce(nullif(d ->> 'id', ''), gen_random_uuid()::text);
    select carteira_id into v_cart from public.empresas where id = d ->> 'empresa_id';
    if v_cart is null then perform crm_priv.erro('validacao', 'Escolha a empresa.', '23503'); end if;
    select string_agg(quote_ident(k), ', ') into cols from jsonb_object_keys(d) k where k = any (permitidos);
    execute format('insert into public.oportunidades (id, carteira_id%1$s) select $1, $2%1$s from jsonb_populate_record(null::public.oportunidades, $3)',
      case when cols is null then '' else ', ' || cols end) using v_id, v_cart, d;
  else
    select carteira_id into v_cart from public.oportunidades where id = v_id;
    if v_cart is null then perform crm_priv.erro('nao_encontrado', 'Oportunidade não encontrada.', 'P0002'); end if;
    select string_agg(quote_ident(k), ', '), count(*) into cols, n from jsonb_object_keys(d) k where k = any (permitidos) and k <> 'motivo_etapa_inicial';
    if n = 1 then
      execute format('update public.oportunidades set %1$s = (select %1$s from jsonb_populate_record(null::public.oportunidades, $1)) where id = $2', cols) using d, v_id;
    elsif n > 1 then
      execute format('update public.oportunidades set (%1$s) = (select %1$s from jsonb_populate_record(null::public.oportunidades, $1)) where id = $2', cols) using d, v_id;
    end if;
    if n > 0 then
      get diagnostics n = row_count;
      if n = 0 then perform crm_priv.erro('sem_permissao', 'Você não tem permissão para alterar esta oportunidade.'); end if;
    end if;
  end if;
  if p_teses is not null then
    select coalesce(array_agg(x ->> 'tese_id'), '{}') into ids from jsonb_array_elements(p_teses) x;
    if cardinality(ids) = 0 then perform crm_priv.erro('tese_obrigatoria', 'A oportunidade precisa de pelo menos 1 produto.', '23514'); end if;
    insert into public.oportunidade_teses as t (oportunidade_id, carteira_id, tese_id, credito_estimado, honorario_pct, honorario_manual, honorario_estimado, valor_mensal, observacao)
      select v_id, v_cart, x.tese_id, coalesce(x.credito_estimado, 0), coalesce(x.honorario_pct, 30), coalesce(x.honorario_manual, false),
             coalesce(x.honorario_estimado, 0), coalesce(x.valor_mensal, 0), left(coalesce(x.observacao, ''), 300)
      from jsonb_to_recordset(p_teses) as x(tese_id text, credito_estimado numeric, honorario_pct numeric, honorario_manual boolean,
                                             honorario_estimado numeric, valor_mensal numeric, observacao text)
    on conflict (oportunidade_id, tese_id) do update set credito_estimado = excluded.credito_estimado, honorario_pct = excluded.honorario_pct,
      honorario_manual = excluded.honorario_manual, honorario_estimado = excluded.honorario_estimado, valor_mensal = excluded.valor_mensal,
      observacao = excluded.observacao
      where (t.credito_estimado, t.honorario_pct, t.honorario_manual, t.honorario_estimado, t.valor_mensal, t.observacao)
            is distinct from (excluded.credito_estimado, excluded.honorario_pct, excluded.honorario_manual, excluded.honorario_estimado, excluded.valor_mensal, excluded.observacao);
    delete from public.oportunidade_teses where oportunidade_id = v_id and not (tese_id = any (ids));
  end if;
  if p_participantes is not null then
    if exists (select 1 from jsonb_array_elements(p_participantes) x where coalesce(btrim(x ->> 'parceiro_id'), '') = '') then
      perform crm_priv.erro('participante_sem_parceiro', 'Escolha o parceiro de cada participante (ou remova a linha vazia).', '23514');
    end if;
    select coalesce(array_agg((x ->> 'parceiro_id') || '|' || (x ->> 'papel')), '{}') into chaves from jsonb_array_elements(p_participantes) x;
    insert into public.oportunidade_participantes as p (oportunidade_id, carteira_id, parceiro_id, papel, comissao_pct, ordem)
      select v_id, v_cart, x.parceiro_id, x.papel, x.comissao_pct, coalesce(x.ordem, (o.n - 1)::int)
      from jsonb_array_elements(p_participantes) with ordinality o(e, n),
           jsonb_to_record(o.e) as x(parceiro_id text, papel text, comissao_pct numeric, ordem int)
    on conflict (oportunidade_id, parceiro_id, papel) do update set comissao_pct = coalesce(excluded.comissao_pct, p.comissao_pct), ordem = excluded.ordem
      where (p.comissao_pct, p.ordem) is distinct from (coalesce(excluded.comissao_pct, p.comissao_pct), excluded.ordem);
    delete from public.oportunidade_participantes where oportunidade_id = v_id and not ((parceiro_id || '|' || papel) = any (chaves));
  end if;
  return jsonb_build_object(
    'oportunidade', (select to_jsonb(o) from public.oportunidades o where o.id = v_id),
    'teses', coalesce((select jsonb_agg(to_jsonb(t) order by t.criado_em, t.id) from public.oportunidade_teses t where t.oportunidade_id = v_id), '[]'::jsonb),
    'participantes', coalesce((select jsonb_agg(to_jsonb(p) order by p.ordem, p.id) from public.oportunidade_participantes p where p.oportunidade_id = v_id), '[]'::jsonb));
end $$;
revoke all on function public.salvar_oportunidade(text, jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.salvar_oportunidade(text, jsonb, jsonb, jsonb) to authenticated, service_role;

-- chave de serviço (importação/Colab): os gatilhos consultam crm_priv mesmo quando não há usuário logado
grant usage on schema crm_priv to service_role;
grant execute on all functions in schema crm_priv to service_role;

-- =====================================================================================================
-- BUSCA DE PROSPECT (cadastro de empresa) E IMPORTAÇÃO DE LISTAS PELA TELA
-- * buscar_prospect: qualquer usuário aprovado procura nas listas por CNPJ (4+ dígitos) ou nome (3+ letras). Devolve no
--   máximo 20 linhas, só o básico. A tabela listas_empresas CONTINUA fechada para o executivo (RLS inalterada).
-- * obter_prospect: a ficha de UMA empresa da lista, para preencher o cadastro.
-- * As duas têm cota por executivo (hora e dia), para não virar exportação em massa.
-- * Quem cadastra a partir da busca marca a empresa como distribuída na lista (gatilho; não depende do site).
-- * importar_lista_lote: o gestor, logado, sobe o CSV em lotes. Sem chave secreta.
-- =====================================================================================================
-- texto sem acento, minúsculo, só letras/números separados por 1 espaço (usado no índice: não mudar sem recriar o índice)
create or replace function crm_priv.norm_busca(p text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select btrim(regexp_replace(lower(translate(coalesce(p, ''),
    'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñ', 'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNn')), '[^a-z0-9]+', ' ', 'g'))
$$;
create schema if not exists extensions;
create extension if not exists pg_trgm with schema extensions;
do $$
declare v_esq text;
begin
  if to_regclass('public.listas_empresas_busca') is null then
    select n.nspname into v_esq from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pg_trgm';
    execute format('create index listas_empresas_busca on public.listas_empresas using gin (crm_priv.norm_busca(razao_social || '' '' || nome_fantasia) %I.gin_trgm_ops) with (fastupdate = off)', v_esq);
  end if;
end $$;
-- CNPJ parcial (prefixo) em qualquer collation; substitui o índice antigo, só de igualdade
create index if not exists listas_empresas_cnpj_ini on public.listas_empresas (cnpj text_pattern_ops);
drop index if exists public.listas_empresas_cnpj;

create table if not exists crm_priv.uso_busca (
  usuario uuid primary key references public.perfis (id) on delete cascade,
  hora timestamptz not null, na_hora int not null default 0,
  dia date not null, no_dia int not null default 0
);
revoke all on crm_priv.uso_busca from public, anon, authenticated;

-- cota do executivo: 300 consultas por hora e 1.200 por dia (gestor e assistente já leem as listas: sem cota)
create or replace function crm_priv.contar_busca() returns void
language plpgsql security definer set search_path = '' as $$
declare r crm_priv.uso_busca; v_hora timestamptz := date_trunc('hour', now()); v_dia date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if crm_priv.ve_tudo() then return; end if;
  insert into crm_priv.uso_busca as u (usuario, hora, na_hora, dia, no_dia) values (auth.uid(), v_hora, 1, v_dia, 1)
    on conflict (usuario) do update set
      na_hora = case when u.hora = v_hora then u.na_hora + 1 else 1 end, hora = v_hora,
      no_dia = case when u.dia = v_dia then u.no_dia + 1 else 1 end, dia = v_dia
    returning * into r;
  if r.na_hora > 300 or r.no_dia > 1200 then
    perform crm_priv.erro('limite_busca', 'Você fez muitas buscas seguidas. Aguarde um pouco ou cadastre pelo CNPJ.', 'P0001');
  end if;
end $$;

-- p_termo: CNPJ (com ou sem pontuação, 4+ dígitos) ou nome (3+ letras; todas as palavras precisam aparecer).
-- -> {itens: [{cnpj, razaoSocial, nomeFantasia, municipio, uf, regimeTributario, matrizFilial, listaId, descartada, conflito, filial, matriz}], mais, curto}
-- Matrizes primeiro (a relevância do grupo é a da melhor empresa dele); filial leva a matriz dela, ou matriz = null (fora da base).
-- conflito = exatamente o retorno de checar_conflito_cnpj (nada além do que ela já mostra).
create or replace function public.buscar_prospect(p_termo text, p_limite int default 20) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_t text := left(coalesce(p_termo, ''), 80); v_n text := crm_priv.norm_busca(v_t); v_dig text := regexp_replace(v_t, '\D', '', 'g');
  v_lim int := least(greatest(coalesce(p_limite, 20), 1), 20); v_exp text := 'crm_priv.norm_busca(e.razao_social || '' '' || e.nome_fantasia)';
  v_nome boolean := crm_priv.norm_busca(v_t) ~ '[a-z]'; v_tem text := 'true'; v_pal text[]; w text; r jsonb;
  c_curto jsonb := '{"itens": [], "mais": false, "curto": true}';
begin
  if not crm_priv.aprovado() then perform crm_priv.erro('sem_acesso', 'Sem acesso.'); end if;
  if v_nome then
    -- palavras que quase toda razão social tem não ajudam a achar (e obrigariam a varrer a lista inteira)
    v_pal := array(select x from regexp_split_to_table(v_n, ' ') x where x <> all (array['ltda','eireli','me','epp','sa','s','a','o','e','de','da','do','das','dos','cia']));
    if not exists (select 1 from unnest(v_pal) x where length(x) >= 3) then return c_curto; end if;
    foreach w in array v_pal loop v_tem := v_tem || format(' and %s like %L', v_exp, '%' || w || '%'); end loop;
  else
    if length(v_dig) not between 4 and 14 then return c_curto; end if;
    v_tem := format('e.cnpj like %L', v_dig || '%');
  end if;
  perform crm_priv.contar_busca();
  -- candidatos com teto (termo muito comum não varre a tabela: a pessoa refina digitando mais); depois ordena quem COMEÇA com o termo
  execute format($q$
    with cand as (select e.*, %2$s as nb from public.listas_empresas e where %1$s limit 3000),
    unico as (select distinct on (c.cnpj) c.* from cand c join public.listas l on l.id = c.lista_id order by c.cnpj, l.data_base desc nulls last, c.lista_id),
    grp as (select u.*, substr(u.cnpj, 9, 4) = '0001' as mz, bool_or(u.nb like $1 || '%%') over g as ini, bool_or(' ' || u.nb like '%% ' || $1 || '%%') over g as pal
            from unico u window g as (partition by left(u.cnpj, 8))),
    ord as (select u.*, row_number() over (order by u.ini desc, u.pal desc, u.mz desc, u.razao_social, u.cnpj) as n from grp u)
    select jsonb_build_object('curto', false, 'mais', (select count(*) > $2 from ord), 'itens', coalesce(jsonb_agg(jsonb_build_object(
      'cnpj', o.cnpj, 'razaoSocial', o.razao_social, 'nomeFantasia', o.nome_fantasia, 'municipio', o.municipio, 'uf', o.uf,
      'regimeTributario', o.regime_tributario, 'matrizFilial', o.matriz_filial, 'listaId', o.lista_id,
      'descartada', exists (select 1 from public.listas_status s where s.lista_id = o.lista_id and s.cnpj = o.cnpj and s.status = 'descartada'),
      'conflito', public.checar_conflito_cnpj(o.cnpj),
      'filial', not o.mz, 'matriz', case when not o.mz then crm_priv.matriz_do_cnpj(o.cnpj) end) order by o.n), '[]'::jsonb))
    from ord o where o.n <= $2$q$, v_tem, v_exp) into r using v_n, v_lim;
  return r;
end $$;

-- A ficha de UMA empresa da lista (para preencher o cadastro). Mesmos campos do CSV, mais a lista de origem. null = não está em lista.
create or replace function public.obter_prospect(p_cnpj text, p_lista text default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_cnpj text := regexp_replace(coalesce(p_cnpj, ''), '\D', '', 'g'); r jsonb;
begin
  if not crm_priv.aprovado() then perform crm_priv.erro('sem_acesso', 'Sem acesso.'); end if;
  if length(v_cnpj) <> 14 then perform crm_priv.erro('cnpj_invalido', 'CNPJ inválido.', '22023'); end if;
  perform crm_priv.contar_busca();
  select jsonb_build_object('cnpj', e.cnpj, 'razaoSocial', e.razao_social, 'nomeFantasia', e.nome_fantasia, 'matrizFilial', e.matriz_filial,
      'cnae', e.cnae, 'cnaeDescricao', e.cnae_descricao, 'porte', e.porte, 'municipio', e.municipio, 'uf', e.uf, 'telefone', e.telefone,
      'email', e.email, 'regimeTributario', e.regime_tributario, 'anoRegime', e.ano_regime, 'listaId', l.id, 'listaNome', l.nome,
      'descartada', exists (select 1 from public.listas_status s where s.lista_id = l.id and s.cnpj = e.cnpj and s.status = 'descartada'),
      'conflito', public.checar_conflito_cnpj(e.cnpj))
    into r from public.listas_empresas e join public.listas l on l.id = e.lista_id
    where e.cnpj = v_cnpj order by (e.lista_id is not distinct from p_lista) desc, l.data_base desc nulls last, l.id limit 1;
  return r;
end $$;

-- ----------------------------------------------------------------------------- cadastro a partir da busca -> status na lista
-- nome da lista, só se o CNPJ estiver mesmo nela (o site não consegue inventar a origem)
create or replace function crm_priv.lista_do_cnpj(p_lista text, p_cnpj text) returns text
language sql stable security definer set search_path = '' as $$
  select l.nome from public.listas l join public.listas_empresas e on e.lista_id = l.id where l.id = p_lista and e.cnpj = p_cnpj
$$;
create or replace function crm_priv.tg_empresa_origem() returns trigger
language plpgsql set search_path = '' as $$
declare v_nome text;
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'INSERT' then
    if new.origem_lista_id is not null then
      v_nome := crm_priv.lista_do_cnpj(new.origem_lista_id, new.cnpj);
      if v_nome is null then new.origem_lista_id := null; new.origem_lista_nome := ''; else new.origem_lista_nome := left(v_nome, 120); end if;
    end if;
  elsif old.cnpj is null and new.cnpj is not null and old.origem_lista_id is null and new.origem_lista_id is not null then   -- lead que ganhou CNPJ: vale como cadastro novo
    v_nome := crm_priv.lista_do_cnpj(new.origem_lista_id, new.cnpj);
    if v_nome is null then new.origem_lista_id := null; new.origem_lista_nome := ''; else new.origem_lista_nome := left(v_nome, 120); end if;
  elsif current_user = 'authenticated' then   -- a origem não muda depois (a exclusão da lista, pela FK, continua valendo)
    new.origem_lista_id := old.origem_lista_id; new.origem_lista_nome := old.origem_lista_nome;
  end if;
  return new;
end $$;
-- como a distribuição faz: a empresa sai das "livres" da lista (não tira de quem já a recebeu; conflito fica para o gestor)
create or replace function crm_priv.tg_empresa_lista_status() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or new.origem_lista_id is null or new.conflito_cnpj then return null; end if;
  insert into public.listas_status as s (lista_id, cnpj, status, carteira_id, empresa_id, por)
    values (new.origem_lista_id, new.cnpj, 'distribuida', new.carteira_id, new.id, auth.uid())
    on conflict (lista_id, cnpj) do update set status = 'distribuida', carteira_id = excluded.carteira_id, empresa_id = excluded.empresa_id,
      em = now(), por = excluded.por, motivo = ''
      where s.status = 'descartada' or s.empresa_id is null;
  return null;
end $$;
drop trigger if exists crm_empresa_origem on public.empresas;
create trigger crm_empresa_origem before insert or update of origem_lista_id, origem_lista_nome on public.empresas
  for each row execute function crm_priv.tg_empresa_origem();
drop trigger if exists crm_empresa_lista_status on public.empresas;
create trigger crm_empresa_lista_status after insert on public.empresas for each row execute function crm_priv.tg_empresa_lista_status();
drop trigger if exists crm_empresa_lista_status_cnpj on public.empresas;
create trigger crm_empresa_lista_status_cnpj after update of cnpj on public.empresas for each row
  when (old.cnpj is null and new.cnpj is not null) execute function crm_priv.tg_empresa_lista_status();

-- ----------------------------------------------------------------------------- importação de listas (tela do gestor ou chave de serviço)
-- Trava de espaço: o plano grátis do Supabase tem 500 MB e, se encher, o CRM inteiro fica só leitura. Mudou de plano? Troque o número.
create or replace function crm_priv.limite_banco_mb() returns int language sql immutable set search_path = '' as $$ select 430 $$;

-- Quanto espaço há (a tela confere ANTES de gravar a soma dos arquivos escolhidos). ~500 bytes por empresa, medidos com os índices.
create or replace function crm_priv.bytes_por_empresa() returns int language sql immutable set search_path = '' as $$ select 500 $$;
create or replace function public.espaco_listas() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not crm_priv.eh_gestor() then perform crm_priv.erro('listas_so_gestor', 'Só o gestor importa listas.'); end if;
  return jsonb_build_object('bancoMb', (pg_database_size(current_database()) / 1048576)::int, 'limiteMb', crm_priv.limite_banco_mb(), 'bytesPorEmpresa', crm_priv.bytes_por_empresa(),
    'listas', (select coalesce(jsonb_object_agg(x.lista_id, x.n), '{}'::jsonb) from (select lista_id, count(*) n from public.listas_empresas group by lista_id) x));
end $$;

-- p_meta: {id, nome, uf, municipio, regimes[], fonte, data_base, ano_regime, total?}; p_linhas: até 1.000 empresas com os nomes de coluna do CSV.
-- total (opcional, no 1º lote): quantas empresas virão ao todo; se não couberem no banco, recusa antes de gravar qualquer coisa.
-- Reenviar o mesmo lote não duplica nem regrava o que não mudou (dá para retomar). O status (distribuída/descartada) não é mexido.
-- -> {recebidas, invalidas, gravadas, iguais, bancoMb, limiteMb}
create or replace function public.importar_lista_lote(p_meta jsonb, p_linhas jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id text := p_meta ->> 'id'; v_mb int; v_novas bigint; v_previsto int; n_env int; n_val int; n_grav int;
begin
  if auth.uid() is not null and not crm_priv.eh_gestor() then perform crm_priv.erro('listas_so_gestor', 'Só o gestor importa listas.'); end if;
  if coalesce(v_id, '') !~ '^[A-Za-z0-9_.-]{1,60}$' or btrim(coalesce(p_meta ->> 'nome', '')) = '' then
    perform crm_priv.erro('lista_invalida', 'Informe o nome da lista.', '22023');
  end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) > 1000 then
    perform crm_priv.erro('lote_grande', 'No máximo 1.000 empresas por envio.', '22023');
  end if;
  v_mb := (pg_database_size(current_database()) / 1048576)::int;
  if v_mb >= crm_priv.limite_banco_mb() then
    perform crm_priv.erro('banco_cheio', 'Importação parada: o banco está com ' || v_mb || ' MB dos 500 MB do plano grátis. O que já entrou continua valendo.', 'P0001');
  end if;
  if coalesce(p_meta ->> 'total', '') ~ '^\d{1,8}$' then
    v_novas := greatest((p_meta ->> 'total')::bigint - (select count(*) from public.listas_empresas where lista_id = v_id), 0);
    v_previsto := v_mb + (v_novas * crm_priv.bytes_por_empresa() / 1048576)::int;
    if v_novas > 0 and v_previsto > crm_priv.limite_banco_mb() then
      perform crm_priv.erro('nao_cabe', 'Esta lista não cabe: o banco tem ' || v_mb || ' MB e iria para cerca de ' || v_previsto || ' MB (limite seguro: '
        || crm_priv.limite_banco_mb() || ' MB; plano grátis: 500 MB). Importe só as matrizes ou menos estados.', 'P0001');
    end if;
  end if;
  insert into public.listas as l (id, nome, uf, municipio, regimes, fonte, data_base, ano_regime)
    values (v_id, left(btrim(p_meta ->> 'nome'), 120), left(upper(coalesce(p_meta ->> 'uf', '')), 60), left(upper(coalesce(p_meta ->> 'municipio', '')), 80),
      coalesce((select array_agg(x order by x) from jsonb_array_elements_text(case when jsonb_typeof(p_meta -> 'regimes') = 'array' then p_meta -> 'regimes' else '[]'::jsonb end) x), '{}'),
      left(coalesce(nullif(p_meta ->> 'fonte', ''), 'Receita – dados abertos'), 120), nullif(p_meta ->> 'data_base', '')::date, nullif(p_meta ->> 'ano_regime', '')::int)
    on conflict (id) do update set nome = excluded.nome, uf = excluded.uf, municipio = excluded.municipio, regimes = excluded.regimes,
      fonte = excluded.fonte, data_base = excluded.data_base, ano_regime = excluded.ano_regime
      where (l.nome, l.uf, l.municipio, l.regimes, l.fonte, l.data_base, l.ano_regime)
            is distinct from (excluded.nome, excluded.uf, excluded.municipio, excluded.regimes, excluded.fonte, excluded.data_base, excluded.ano_regime);
  n_env := jsonb_array_length(p_linhas);
  with y as (select e, n, regexp_replace(coalesce(e ->> 'cnpj', ''), '\D', '', 'g') as c from jsonb_array_elements(p_linhas) with ordinality o(e, n)),
  linhas as (
    select distinct on (c) c as cnpj, btrim(left(coalesce(e ->> 'razaoSocial', ''), 200)) as razao_social, btrim(left(coalesce(e ->> 'nomeFantasia', ''), 200)) as nome_fantasia,
      btrim(left(coalesce(e ->> 'matrizFilial', ''), 10)) as matriz_filial, left(regexp_replace(coalesce(e ->> 'cnae', ''), '\D', '', 'g'), 7) as cnae,
      btrim(left(coalesce(e ->> 'cnaeDescricao', ''), 200)) as cnae_descricao, btrim(left(coalesce(e ->> 'porte', ''), 40)) as porte,
      upper(btrim(left(coalesce(e ->> 'municipio', ''), 80))) as municipio, upper(btrim(left(coalesce(e ->> 'uf', ''), 2))) as uf,
      left(regexp_replace(coalesce(e ->> 'telefone', ''), '\D', '', 'g'), 13) as telefone, lower(btrim(left(coalesce(e ->> 'email', ''), 120))) as email,
      btrim(left(coalesce(e ->> 'regimeTributario', ''), 40)) as regime_tributario,
      case when e ->> 'anoRegime' ~ '^\d{4}$' then (e ->> 'anoRegime')::int end as ano_regime
    from y where crm_priv.cnpj_valido(c) order by c, n),
  grav as (
    insert into public.listas_empresas as t (lista_id, cnpj, razao_social, nome_fantasia, matriz_filial, cnae, cnae_descricao, porte, municipio, uf, telefone, email, regime_tributario, ano_regime)
      select v_id, x.* from linhas x
      on conflict (lista_id, cnpj) do update set razao_social = excluded.razao_social, nome_fantasia = excluded.nome_fantasia, matriz_filial = excluded.matriz_filial,
        cnae = excluded.cnae, cnae_descricao = excluded.cnae_descricao, porte = excluded.porte, municipio = excluded.municipio, uf = excluded.uf,
        telefone = excluded.telefone, email = excluded.email, regime_tributario = excluded.regime_tributario, ano_regime = excluded.ano_regime
        where t.* is distinct from excluded.*
      returning 1)
  select (select count(*) from linhas), (select count(*) from grav) into n_val, n_grav;
  return jsonb_build_object('recebidas', n_env, 'invalidas', n_env - n_val, 'gravadas', n_grav, 'iguais', n_val - n_grav, 'bancoMb', v_mb, 'limiteMb', crm_priv.limite_banco_mb());
end $$;

revoke all on function crm_priv.norm_busca(text), crm_priv.contar_busca(), crm_priv.lista_do_cnpj(text, text), crm_priv.tg_empresa_origem(),
  crm_priv.tg_empresa_lista_status(), crm_priv.limite_banco_mb(), crm_priv.bytes_por_empresa() from public, anon;
grant execute on function crm_priv.norm_busca(text), crm_priv.lista_do_cnpj(text, text) to authenticated;
revoke all on function public.buscar_prospect(text, int), public.obter_prospect(text, text), public.importar_lista_lote(jsonb, jsonb), public.espaco_listas() from public, anon;
grant execute on function public.buscar_prospect(text, int), public.obter_prospect(text, text), public.importar_lista_lote(jsonb, jsonb), public.espaco_listas() to authenticated, service_role;
grant usage on schema crm_priv to service_role;
grant execute on all functions in schema crm_priv to service_role;

-- =====================================================================================================
-- PACOTE A: MATRIZ E FILIAIS · TODAS AS LISTAS
-- * empresas_do_grupo: matriz e filiais (mesma raiz de CNPJ) nas listas + as já cadastradas que a pessoa pode ver. Mesma cota da busca.
-- * contar_filiais: quantas empresas há em cada grupo das empresas que a pessoa já vê (o "+ N filiais" do cartão).
-- * checar_grupo_cnpj: SÓ AVISO no cadastro (nunca bloqueia): quem já atende o grupo (só o nome) e qual é a matriz.
-- * buscar_listas / municipios_listas / indicadores_listas: "Todas as listas" (gestor e assistente). Conferem o papel e rodam como
--   dono da função: com a RLS no meio, o Postgres não usa o índice de nome.
-- * crm_priv.listas_repetidas: CNPJ que está em mais de uma lista (só a sobra); mantida por gatilho. Nada é apagado das listas.
-- =====================================================================================================
create or replace function crm_priv.nome_carteira(p uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(nullif(c.apelido, ''), case when c.gerenciada then c.nome end, nullif(p.nome, ''), p.email, 'outro executivo')
  from public.carteiras c left join public.perfis p on p.id = c.dono where c.id = $1
$$;
-- a matriz (ordem 0001) nas listas ou entre as cadastradas que a pessoa vê; null = fora da base
create or replace function crm_priv.matriz_do_cnpj(p_cnpj text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select to_jsonb(m) from (
    (select e.cnpj, e.razao_social as "razaoSocial", e.nome_fantasia as "nomeFantasia", e.municipio, e.uf, e.lista_id as "listaId"
       from public.listas_empresas e join public.listas l on l.id = e.lista_id
      where e.cnpj ~>=~ (left(p_cnpj, 8) || '0001') and e.cnpj ~<~ (left(p_cnpj, 8) || '0001:') order by l.data_base desc nulls last, l.id limit 1)
    union all
    (select x.cnpj, x.razao_social, x.nome_fantasia, x.municipio, x.uf, null from public.empresas x
      where x.cnpj >= left(p_cnpj, 8) || '000100' and x.cnpj <= left(p_cnpj, 8) || '000199' and crm_priv.pode_ler(x.carteira_id) limit 1)
  ) m limit 1
$$;

-- -> {raiz, total, itens: [{cnpj, razaoSocial, nomeFantasia, municipio, uf, matriz, naLista, listaId, conflito}]}; matriz primeiro, depois as cadastradas
-- conflito = exatamente o retorno de checar_conflito_cnpj (o executivo recebe no máximo o nome de quem atende).
create or replace function public.empresas_do_grupo(p_cnpj text, p_limite int default 100) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare v_raiz text := left(regexp_replace(coalesce(p_cnpj, ''), '\D', '', 'g'), 8); v_lim int := least(greatest(coalesce(p_limite, 100), 1), 100); r jsonb;
begin
  if not crm_priv.aprovado() then perform crm_priv.erro('sem_acesso', 'Sem acesso.'); end if;
  if length(v_raiz) <> 8 then perform crm_priv.erro('cnpj_invalido', 'CNPJ inválido.', '22023'); end if;
  perform crm_priv.contar_busca();
  with lst as (select distinct on (e.cnpj) e.cnpj, e.razao_social, e.nome_fantasia, e.municipio, e.uf, e.lista_id
                 from public.listas_empresas e join public.listas l on l.id = e.lista_id
                where e.cnpj ~>=~ v_raiz and e.cnpj ~<~ (v_raiz || ':') order by e.cnpj, l.data_base desc nulls last, l.id),
  cad as (select distinct on (x.cnpj) x.cnpj, x.razao_social, x.nome_fantasia, x.municipio, x.uf from public.empresas x
           where x.cnpj >= v_raiz || '000000' and x.cnpj <= v_raiz || '999999' and crm_priv.pode_ler(x.carteira_id) order by x.cnpj, x.conflito_cnpj, x.criado_em),
  tudo as (select coalesce(c.cnpj, l.cnpj) as cnpj, coalesce(nullif(c.razao_social, ''), l.razao_social, '') as razao, coalesce(nullif(c.nome_fantasia, ''), l.nome_fantasia, '') as fantasia,
             coalesce(nullif(c.municipio, ''), l.municipio, '') as municipio, coalesce(nullif(c.uf, ''), l.uf, '') as uf, l.lista_id, c.cnpj is not null as cadastrada
             from cad c full join lst l on l.cnpj = c.cnpj),
  ord as (select t.*, row_number() over (order by (substr(t.cnpj, 9, 4) = '0001') desc, t.cadastrada desc, t.uf, t.municipio, t.cnpj) as n from tudo t)
  select jsonb_build_object('raiz', v_raiz, 'total', (select count(*) from tudo), 'itens', coalesce(jsonb_agg(jsonb_build_object(
      'cnpj', o.cnpj, 'razaoSocial', o.razao, 'nomeFantasia', o.fantasia, 'municipio', o.municipio, 'uf', o.uf, 'matriz', substr(o.cnpj, 9, 4) = '0001',
      'naLista', o.lista_id is not null, 'listaId', o.lista_id, 'conflito', public.checar_conflito_cnpj(o.cnpj)) order by o.n), '[]'::jsonb))
    into r from ord o where o.n <= v_lim;
  return r;
end $$;

-- -> {"12345678": 7, ...}: total de empresas do grupo (matriz + filiais), só dos grupos com mais de uma. Sem cota: só olha o que a pessoa já tem.
create or replace function public.contar_filiais() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  if not crm_priv.aprovado() then perform crm_priv.erro('sem_acesso', 'Sem acesso.'); end if;
  with minhas as (select distinct x.cnpj from public.empresas x where (select crm_priv.ve_tudo()) or x.carteira_id = auth.uid()),
  raizes as (select distinct left(cnpj, 8) as raiz from minhas)
  select coalesce(jsonb_object_agg(q.raiz, q.n), '{}'::jsonb) into r from (
    select z.raiz, t.n from raizes z cross join lateral (
      select count(*) as n from (select e.cnpj from public.listas_empresas e where e.cnpj ~>=~ z.raiz and e.cnpj ~<~ (z.raiz || ':')
                                 union select m.cnpj from minhas m where left(m.cnpj, 8) = z.raiz) u) t where t.n > 1) q;
  return r;
end $$;

-- -> {executivos: [nomes de quem já tem OUTRA empresa do grupo], filial, matriz: {...}|null, semCota}
-- Conta na cota da busca (diz quem atende e qual é a matriz). Sem cota: volta sem os avisos, sem erro, e o cadastro segue normal.
create or replace function public.checar_grupo_cnpj(p_cnpj text, p_ignorar text default null, p_carteira uuid default null) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare c text := regexp_replace(coalesce(p_cnpj, ''), '\D', '', 'g'); dest uuid; v_filial boolean; v_matriz jsonb; v_ex jsonb;
begin
  if not crm_priv.aprovado() then perform crm_priv.erro('sem_acesso', 'Sem acesso.'); end if;
  if not crm_priv.cnpj_valido(c) then return jsonb_build_object('executivos', '[]'::jsonb, 'filial', false, 'matriz', null, 'semCota', false); end if;
  v_filial := substr(c, 9, 4) <> '0001';
  begin perform crm_priv.contar_busca();
  exception when raise_exception then return jsonb_build_object('executivos', '[]'::jsonb, 'filial', v_filial, 'matriz', null, 'semCota', true); end;
  dest := case when crm_priv.ve_tudo() then coalesce(p_carteira, auth.uid()) else auth.uid() end;
  select coalesce(jsonb_agg(distinct crm_priv.nome_carteira(x.carteira_id)), '[]'::jsonb) into v_ex from public.empresas x
    where x.cnpj >= left(c, 8) || '000000' and x.cnpj <= left(c, 8) || '999999' and x.cnpj <> c and x.carteira_id <> dest and x.id is distinct from p_ignorar;
  if v_filial then v_matriz := crm_priv.matriz_do_cnpj(c); end if;
  return jsonb_build_object('executivos', v_ex, 'filial', v_filial, 'matriz', v_matriz, 'semCota', false);
end $$;

-- ----------------------------------------------------------------------------- CNPJ repetido entre listas (só as sobras)
-- Os gatilhos entram um de cada vez (trava até o commit): em duas importações ao mesmo tempo, a segunda já enxerga o que a primeira gravou.
create table if not exists crm_priv.listas_repetidas (lista_id text not null, cnpj text not null, primary key (cnpj, lista_id));
revoke all on crm_priv.listas_repetidas from public, anon, authenticated;
create or replace function crm_priv.recalcular_repetidas(p_cnpjs text[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from crm_priv.listas_repetidas where cnpj = any (p_cnpjs);
  insert into crm_priv.listas_repetidas (lista_id, cnpj)
    select x.lista_id, x.cnpj from (select e.lista_id, e.cnpj, row_number() over (partition by e.cnpj order by l.data_base desc nulls last, l.id) as n
      from public.listas_empresas e join public.listas l on l.id = e.lista_id where e.cnpj = any (p_cnpjs)) x where x.n > 1
    on conflict do nothing;
end $$;
create or replace function crm_priv.tg_repetidas_ins() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v text[];
begin
  perform pg_advisory_xact_lock(hashtext('crm_priv.listas_repetidas'));
  select array_agg(distinct n.cnpj) into v from novas n where exists (select 1 from public.listas_empresas e where e.cnpj = n.cnpj and e.lista_id <> n.lista_id);
  if v is not null then perform crm_priv.recalcular_repetidas(v); end if;
  return null;
end $$;
create or replace function crm_priv.tg_repetidas_del() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v text[];
begin
  perform pg_advisory_xact_lock(hashtext('crm_priv.listas_repetidas'));
  select array_agg(distinct r.cnpj) into v from crm_priv.listas_repetidas r join velhas o on o.cnpj = r.cnpj;
  if v is not null then perform crm_priv.recalcular_repetidas(v); end if;
  return null;
end $$;
drop trigger if exists crm_repetidas_ins on public.listas_empresas;
create trigger crm_repetidas_ins after insert on public.listas_empresas referencing new table as novas for each statement execute function crm_priv.tg_repetidas_ins();
drop trigger if exists crm_repetidas_del on public.listas_empresas;
create trigger crm_repetidas_del after delete on public.listas_empresas referencing old table as velhas for each statement execute function crm_priv.tg_repetidas_del();
insert into crm_priv.listas_repetidas (lista_id, cnpj)
  select x.lista_id, x.cnpj from (select e.lista_id, e.cnpj, row_number() over (partition by e.cnpj order by l.data_base desc nulls last, l.id) as n
    from public.listas_empresas e join public.listas l on l.id = e.lista_id) x where x.n > 1
  on conflict do nothing;

-- ----------------------------------------------------------------------------- contagem pronta das listas
-- Quantas empresas há em cada lista/UF/cidade/regime/porte. Os gatilhos somam e subtraem só o que mudou em cada envio, então o total
-- das telas é exato sem reler as listas. Guarda as linhas como estão; quem consulta desconta as repetidas (crm_priv.listas_repetidas).
create table if not exists crm_priv.listas_contagem (uf text not null, municipio text not null, regime text not null, porte text not null, lista_id text not null,
  n int not null, primary key (uf, municipio, regime, porte, lista_id)) with (fillfactor = 70);
revoke all on crm_priv.listas_contagem from public, anon, authenticated;
create or replace function crm_priv.tg_listas_contagem() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('crm_priv.listas_repetidas'));   -- a mesma fila dos gatilhos de repetidas
  if tg_op = 'TRUNCATE' then delete from crm_priv.listas_contagem; delete from crm_priv.listas_repetidas; return null; end if;
  if tg_op <> 'DELETE' then
    insert into crm_priv.listas_contagem as c (uf, municipio, regime, porte, lista_id, n)
      select uf, municipio, regime_tributario, porte, lista_id, count(*) from novas group by 1, 2, 3, 4, 5 order by 1, 2, 3, 4, 5
      on conflict (uf, municipio, regime, porte, lista_id) do update set n = c.n + excluded.n;
  end if;
  if tg_op <> 'INSERT' then
    update crm_priv.listas_contagem c set n = c.n - v.n
      from (select uf, municipio, regime_tributario as regime, porte, lista_id, count(*) as n from velhas group by 1, 2, 3, 4, 5) v
      where (c.uf, c.municipio, c.regime, c.porte, c.lista_id) = (v.uf, v.municipio, v.regime, v.porte, v.lista_id);
    delete from crm_priv.listas_contagem where n = 0;
  end if;
  return null;
end $$;
drop trigger if exists crm_contagem_ins on public.listas_empresas;
create trigger crm_contagem_ins after insert on public.listas_empresas referencing new table as novas for each statement execute function crm_priv.tg_listas_contagem();
drop trigger if exists crm_contagem_upd on public.listas_empresas;
create trigger crm_contagem_upd after update on public.listas_empresas referencing old table as velhas new table as novas for each statement execute function crm_priv.tg_listas_contagem();
drop trigger if exists crm_contagem_del on public.listas_empresas;
create trigger crm_contagem_del after delete on public.listas_empresas referencing old table as velhas for each statement execute function crm_priv.tg_listas_contagem();
drop trigger if exists crm_contagem_tru on public.listas_empresas;
create trigger crm_contagem_tru after truncate on public.listas_empresas for each statement execute function crm_priv.tg_listas_contagem();
delete from crm_priv.listas_contagem;
insert into crm_priv.listas_contagem (uf, municipio, regime, porte, lista_id, n)
  select uf, municipio, regime_tributario, porte, lista_id, count(*) from public.listas_empresas group by 1, 2, 3, 4, 5;
-- Ordem da tela (cidade, nome). Só o começo do nome entra, para o índice ficar pequeno; o banco termina de ordenar os poucos empates.
create index if not exists listas_empresas_ordem on public.listas_empresas (municipio collate "C", left(razao_social, 14) collate "C", uf);

-- ----------------------------------------------------------------------------- "Todas as listas"
-- Mesmos filtros de buscar_lista, em todas as listas, sem repetir CNPJ. Situação: vale a de qualquer lista em que a empresa esteja.
-- lista_id de cada item = a lista onde a ação deve ser feita (onde está a situação; senão, a da linha mostrada).
-- Por nome: pelo menos uma palavra com 3+ letras; "ltda", "me", "brasil" etc. não contam (varreriam a base inteira) -> {total: 0, itens: [], curto: true}.
-- Sem texto, o total é exato e vem da contagem pronta. Com nome ou CNPJ, conta até 2.000: passou disso -> {total: 2000, maisDe: true, temMais, itens} ("mais de 2.000").
create or replace function public.buscar_listas(p_uf text default null, p_municipio text default null, p_regimes text[] default null, p_porte text default null,
  p_texto text default null, p_status text default null, p_limite int default 50, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_w text := 'true'; v_c text := 'true'; v_rep text := ' and not exists (select 1 from crm_priv.listas_repetidas r where r.cnpj = e.cnpj and r.lista_id = e.lista_id)';
  v_lim int := least(greatest(coalesce(p_limite, 50), 1), 500); v_off int := greatest(coalesce(p_offset, 0), 0); c_teto int := 2000;
  v_total int; v_n int; v_inv boolean; g record; w text; v_nb text := 'crm_priv.norm_busca(e.razao_social || '' '' || e.nome_fantasia)'; v_dig text; v_pal text[]; v_txt boolean := false; v_mf text; j jsonb;
  c_st text := 'st as materialized (select distinct on (s.cnpj) s.cnpj, s.lista_id, s.status, s.carteira_id from public.listas_status s order by s.cnpj, (s.status = ''distribuida'') desc, s.em desc)';
  c_ord text := 'e.municipio collate "C", left(e.razao_social, 14) collate "C", e.razao_social collate "C", e.cnpj collate "C"';   -- começa como o índice listas_empresas_ordem
  c_itens text := 'coalesce(jsonb_agg(to_jsonb(e) || jsonb_build_object(''lista_id'', coalesce(st.lista_id, e.lista_id), ''status'', st.status, ''carteira_id'', st.carteira_id)
      order by e.municipio collate "C", e.razao_social collate "C", e.cnpj collate "C"), ''[]''::jsonb)';
begin
  if not crm_priv.ve_tudo() then perform crm_priv.erro('listas_so_gestor_assistente', 'Listas: só gestor e assistente.'); end if;
  -- v_w: filtros na lista (e); v_c: os mesmos na contagem (c)
  if p_uf is not null then v_w := v_w || format(' and e.uf = %L', upper(p_uf)); v_c := v_c || format(' and c.uf = %L', upper(p_uf)); end if;
  if p_municipio is not null then v_w := v_w || format(' and e.municipio collate "C" = %L', upper(p_municipio)); v_c := v_c || format(' and c.municipio = %L', upper(p_municipio)); end if;
  if p_regimes is not null then v_w := v_w || format(' and e.regime_tributario = any (%L::text[])', p_regimes); v_c := v_c || format(' and c.regime = any (%L::text[])', p_regimes); end if;
  if p_porte is not null then v_w := v_w || format(' and e.porte = %L', p_porte); v_c := v_c || format(' and c.porte = %L', p_porte); end if;
  v_dig := regexp_replace(coalesce(p_texto, ''), '\D', '', 'g');
  if crm_priv.norm_busca(p_texto) ~ '[a-z]' then
    v_txt := true;
    v_pal := array(select x from regexp_split_to_table(crm_priv.norm_busca(left(p_texto, 80)), ' ') with ordinality t(x, n)
      where x <> all (array['ltda','ltd','eireli','me','mei','epp','sa','s','a','o','e','de','da','do','das','dos','em','cia','brasil']) group by x order by min(n) limit 6);
    if not exists (select 1 from unnest(v_pal) x where length(x) >= 3) then return '{"total": 0, "itens": [], "curto": true}'; end if;
    foreach w in array v_pal loop v_w := v_w || format(' and %s like %L', v_nb, '%' || w || '%'); end loop;
  elsif v_dig <> '' then v_txt := true; v_w := v_w || format(' and e.cnpj like %L', left(v_dig, 14) || '%');
  elsif btrim(coalesce(p_texto, '')) <> '' then return '{"total": 0, "itens": [], "curto": true}'; end if;

  if p_status is not null and p_status <> 'livre' then   -- distribuídas ou descartadas: parte das que têm situação (poucas)
    execute 'with ' || c_st || ', m as materialized (select e.* from st s join public.listas_empresas e on e.cnpj = s.cnpj where ' || format('s.status = %L and ', p_status) || v_w || v_rep || '),
      pag as (select * from m e order by ' || c_ord || format(' limit %s offset %s', v_lim, v_off) || ')
      select jsonb_build_object(''total'', (select count(*) from m), ''itens'', (select ' || c_itens || ' from pag e left join st on st.cnpj = e.cnpj))' into j;
    return j;
  end if;
  v_rep := v_rep || case when p_status = 'livre' then ' and not exists (select 1 from st where st.cnpj = e.cnpj)' else '' end;

  if v_txt then   -- conferir o nome é a parte cara: uma passada só, que para no teto
    execute 'with ' || c_st || ', m as materialized (select e.* from public.listas_empresas e where ' || v_w || v_rep || format(' limit %s', c_teto + 1) || '),
      pag as (select * from m e order by ' || c_ord || format(' limit %s offset %s', v_lim, v_off) || '), q as (select count(*) as n from m)
      select jsonb_build_object(''total'', q.n, ''itens'', case when q.n <= ' || c_teto || ' then (select ' || c_itens || ' from pag e left join st on st.cnpj = e.cnpj) end) from q' into j;
    if (j ->> 'total')::int <= c_teto then return j; end if;
    -- muitos nomes: procura a página só nas primeiras cidades (pela contagem) e avança se não bastar
    v_n := (v_off + v_lim + 1) * 100;
    loop
      execute 'select m from (select m, sum(n) over (order by m) as ate from (select c.municipio collate "C" as m, sum(c.n) as n from crm_priv.listas_contagem c where ' || v_c || ' group by 1) x) y where ate >= $1 order by ate limit 1' into v_mf using v_n;
      execute 'with ' || c_st || ', m as materialized (select e.* from public.listas_empresas e where ' || v_w || v_rep || case when v_mf is null then '' else format(' and e.municipio collate "C" <= %L', v_mf) end || '),
        q as (select count(*) as n from m), pag as (select * from m e order by ' || c_ord || format(' limit %s offset %s', v_lim, v_off) || ')
        select jsonb_build_object(''total'', ' || c_teto || ', ''maisDe'', true, ''temMais'', q.n > ' || v_off + v_lim || ', ''itens'', case when $1 or q.n > ' || v_off + v_lim || ' then (select ' || c_itens || ' from pag e left join st on st.cnpj = e.cnpj) end) from q'
        into j using v_mf is null;
      exit when v_mf is null or (j ->> 'temMais')::boolean;
      v_n := least(v_n::bigint * 5, 2000000000);
    end loop;
    return j;
  end if;

  -- Sem texto: a contagem por cidade dá o total e diz em que cidade a página começa (mi) e termina (mf); só essas cidades são lidas.
  execute 'with ' || c_st || ', g as (select x.municipio collate "C" as m, sum(x.n) as n from (
        select c.municipio, c.n from crm_priv.listas_contagem c where ' || v_c || '
        union all select e.municipio, -1 from crm_priv.listas_repetidas r join public.listas_empresas e on e.lista_id = r.lista_id and e.cnpj = r.cnpj where ' || v_w
    || case when p_status = 'livre' then ' union all select e.municipio, -1 from st join public.listas_empresas e on e.cnpj = st.cnpj where ' || v_w || replace(v_rep, ' and not exists (select 1 from st where st.cnpj = e.cnpj)', '') else '' end || '
      ) x group by 1 having sum(x.n) > 0),
    a as (select m, n, sum(n) over (order by m) as ate, sum(n) over () as total from g)
    select (select total from a limit 1)::int as total, (select m from a where ate > $1 order by ate limit 1) as mi, (select ate - n from a where ate > $1 order by ate limit 1)::int as antes,
      (select m from a where ate >= least($1 + $2, total) order by ate limit 1) as mf, (select ate from a where ate >= least($1 + $2, total) order by ate limit 1)::int as ate' into g using v_off, v_lim;
  v_total := coalesce(g.total, 0); v_n := least(v_lim, v_total - v_off);
  if v_n <= 0 then return jsonb_build_object('total', v_total, 'itens', '[]'::jsonb); end if;
  v_inv := g.ate - v_off - v_n < v_off - g.antes;   -- mais perto do fim: lê de trás para frente (a última página custa o mesmo que a primeira)
  v_w := v_w || case when g.mi = g.mf then format(' and e.municipio collate "C" = %L', g.mi) else format(' and e.municipio collate "C" >= %L and e.municipio collate "C" <= %L', g.mi, g.mf) end;
  execute 'with ' || c_st || ', pag as (select e.* from public.listas_empresas e where ' || v_w || v_rep || ' order by ' || case when v_inv then replace(c_ord, '"C"', '"C" desc') else c_ord end
    || format(' limit %s offset %s', v_n, case when v_inv then g.ate - v_off - v_n else v_off - g.antes end) || ') select ' || c_itens || ' from pag e left join st on st.cnpj = e.cnpj' into j;
  return jsonb_build_object('total', v_total, 'itens', j);
end $$;

-- cidades de um estado, somando todas as listas (sem repetir empresa)
create or replace function public.municipios_listas(p_uf text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare j jsonb;
begin
  if not crm_priv.ve_tudo() then perform crm_priv.erro('listas_so_gestor_assistente', 'Listas: só gestor e assistente.'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('municipio', x.municipio, 'total', x.n) order by x.municipio), '[]'::jsonb) into j
    from (select y.municipio, sum(y.n) as n from (select c.municipio, c.n from crm_priv.listas_contagem c where c.uf = upper(p_uf)
      union all select e.municipio, -1 from crm_priv.listas_repetidas r join public.listas_empresas e on e.lista_id = r.lista_id and e.cnpj = r.cnpj where e.uf = upper(p_uf)) y
      group by 1 having sum(y.n) > 0) x;
  return j;
end $$;

-- soma de todas as listas (mesmos campos de indicadores_lista; empresa repetida conta uma vez)
create or replace function public.indicadores_listas() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare j jsonb;
begin
  if not crm_priv.ve_tudo() then perform crm_priv.erro('listas_so_gestor_assistente', 'Listas: só gestor e assistente.'); end if;
  with emps as (select id, carteira_id from public.empresas where origem_lista_id is not null),
       ops as (select o.* from public.oportunidades o join emps e on e.id = o.empresa_id),
       st as (select cnpj, bool_or(status = 'distribuida') as dist from public.listas_status group by cnpj)
  select jsonb_build_object(
    'total', (select coalesce(sum(n), 0) from crm_priv.listas_contagem) - (select count(*) from crm_priv.listas_repetidas),
    'distribuidas', (select count(*) from st where dist), 'descartadas', (select count(*) from st where not dist),
    'comProposta', (select count(distinct empresa_id) from ops where etapa in ('apresentacao', 'negociacao', 'ganho') or historico @> '[{"etapa":"apresentacao"}]'),
    'contratos', (select count(*) from ops where etapa = 'ganho'),
    'honorarioFechado', (select coalesce(sum(honorario_estimado), 0) from ops where etapa = 'ganho'),
    'mensalFechado', (select coalesce(sum(valor_mensal), 0) from ops where etapa = 'ganho'),
    'porExecutivo', (select coalesce(jsonb_object_agg(carteira_id, n), '{}'::jsonb) from (select carteira_id, count(*) n from emps group by 1) x)) into j;
  return j;
end $$;

revoke all on function crm_priv.tg_listas_contagem() from public, anon, authenticated;
grant execute on function crm_priv.tg_listas_contagem() to service_role;
revoke all on function crm_priv.nome_carteira(uuid), crm_priv.matriz_do_cnpj(text), crm_priv.recalcular_repetidas(text[]), crm_priv.tg_repetidas_ins(), crm_priv.tg_repetidas_del() from public, anon, authenticated;
grant execute on function crm_priv.nome_carteira(uuid), crm_priv.matriz_do_cnpj(text), crm_priv.recalcular_repetidas(text[]), crm_priv.tg_repetidas_ins(), crm_priv.tg_repetidas_del() to service_role;
revoke all on function public.empresas_do_grupo(text, int), public.contar_filiais(), public.checar_grupo_cnpj(text, text, uuid),
  public.buscar_listas(text, text, text[], text, text, text, int, int), public.municipios_listas(text), public.indicadores_listas() from public, anon;
grant execute on function public.empresas_do_grupo(text, int), public.contar_filiais(), public.checar_grupo_cnpj(text, text, uuid),
  public.buscar_listas(text, text, text[], text, text, text, int, int), public.municipios_listas(text), public.indicadores_listas() to authenticated, service_role;

-- =====================================================================================================
-- PACOTE B: GRUPO ECONÔMICO MANUAL · TAREFAS ADMINISTRATIVAS DO GESTOR
-- * grupos / grupo_empresas: empresas de CNPJ diferentes do mesmo dono. A empresa não é alterada: o vínculo mora numa tabela à parte,
--   então tirar, desfazer, transferir ou excluir nunca apaga empresa nem quebra o grupo. Matriz e filiais entram e saem juntas.
-- * Leitura: cada um só vê o vínculo das empresas que já vê. Gravação: só pelas funções abaixo.
-- * tarefas_gestor: só o próprio gestor lê e grava (RLS). Sem gatilho de auditoria e fora do realtime, de propósito.
-- =====================================================================================================
create table if not exists public.grupos (
  id        text primary key default gen_random_uuid()::text,
  nome      text not null check (btrim(nome) <> '' and length(nome) <= 80),
  criado_em timestamptz not null default now()          -- sem "criado por": o executivo não recebe id de colega
);
create table if not exists public.grupo_empresas (
  empresa_id text primary key references public.empresas (id) on delete cascade,
  grupo_id   text not null references public.grupos (id) on delete cascade
);
create index if not exists grupo_empresas_grupo on public.grupo_empresas (grupo_id);
create table if not exists public.tarefas_gestor (
  id             text primary key default gen_random_uuid()::text,
  dono           uuid not null default auth.uid() references public.perfis (id) on delete cascade,
  titulo         text not null check (btrim(titulo) <> '' and length(titulo) <= 120),
  descricao      text not null default '' check (length(descricao) <= 1000),
  prazo          date,
  prioridade     text not null default 'normal' check (prioridade in ('normal', 'alta')),
  cliente        text not null default '' check (length(cliente) <= 120),
  empresa_id     text references public.empresas (id) on delete set null,
  status         text not null default 'aberta' check (status in ('aberta', 'concluida')),
  concluida_em   timestamptz,
  criado_em      timestamptz not null default now(),
  atualizado_em  timestamptz not null default now(),
  criado_por     uuid,
  atualizado_por uuid
);
create index if not exists tarefas_gestor_empresa on public.tarefas_gestor (empresa_id) where empresa_id is not null;
alter table public.grupos         enable row level security;
alter table public.grupo_empresas enable row level security;
alter table public.tarefas_gestor enable row level security;
revoke all on public.grupos, public.grupo_empresas, public.tarefas_gestor from public, anon, authenticated;
grant select on public.grupos, public.grupo_empresas to authenticated;
grant select, insert, update, delete on public.tarefas_gestor to authenticated;
grant all on public.grupos, public.grupo_empresas, public.tarefas_gestor to service_role;
-- as subconsultas respeitam a RLS de empresas e de grupo_empresas
drop policy if exists grupo_empresas_ler on public.grupo_empresas;
create policy grupo_empresas_ler on public.grupo_empresas for select to authenticated using (empresa_id in (select e.id from public.empresas e));
drop policy if exists grupos_ler on public.grupos;
create policy grupos_ler on public.grupos for select to authenticated using (id in (select ge.grupo_id from public.grupo_empresas ge));
drop policy if exists tarefas_gestor_dono on public.tarefas_gestor;
create policy tarefas_gestor_dono on public.tarefas_gestor for all to authenticated
  using ((select crm_priv.eh_gestor()) and dono = (select auth.uid())) with check ((select crm_priv.eh_gestor()) and dono = (select auth.uid()));
drop trigger if exists crm_carimbo on public.tarefas_gestor;
create trigger crm_carimbo before insert or update on public.tarefas_gestor for each row execute function crm_priv.tg_carimbo();

-- tarefa ligada a uma empresa guarda também o nome dela: se a empresa for excluída, o cliente não se perde
create or replace function crm_priv.tg_tarefa_cliente() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.empresa_id is not null and btrim(new.cliente) = '' then
    new.cliente := coalesce((select left(coalesce(nullif(e.nome_fantasia, ''), nullif(e.razao_social, ''), 'CNPJ ' || e.cnpj), 120) from public.empresas e where e.id = new.empresa_id), '');
  end if;
  return new;
end $$;
drop trigger if exists crm_tarefa_cliente on public.tarefas_gestor;
create trigger crm_tarefa_cliente before insert or update on public.tarefas_gestor for each row execute function crm_priv.tg_tarefa_cliente();

-- grupo que ficou sem nenhuma empresa some sozinho
create or replace function crm_priv.tg_grupo_vazio() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.grupos g where g.id in (select v.grupo_id from velhas v) and not exists (select 1 from public.grupo_empresas ge where ge.grupo_id = g.id);
  return null;
end $$;
drop trigger if exists crm_grupo_vazio on public.grupo_empresas;
create trigger crm_grupo_vazio after delete on public.grupo_empresas referencing old table as velhas for each statement execute function crm_priv.tg_grupo_vazio();

-- o que a assistente muda em grupo aparece para o executivo como edição da empresa (sem citar as outras do grupo)
create or replace function crm_priv.auditar_grupo(p_empresas text[], p_antes text, p_depois text) returns void
language sql security definer set search_path = '' as $$
  insert into public.auditoria (por, tabela, registro_id, acao, dados, carteira_id)
  select auth.uid(), 'empresas', e.id, 'assistente:editar', jsonb_build_object('antes', jsonb_build_object('grupo', p_antes), 'depois', jsonb_build_object('grupo', p_depois)), e.carteira_id
  from public.empresas e where e.id = any (p_empresas) and crm_priv.papel() = 'assistente'
$$;
-- quem pode renomear/desfazer: gestor e assistente (desfazer: só gestor), ou o executivo se TODAS as empresas forem dele
create or replace function crm_priv.grupo_todo_meu(p_grupo text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.grupo_empresas where grupo_id = p_grupo)
     and not exists (select 1 from public.grupo_empresas ge join public.empresas e on e.id = ge.empresa_id where ge.grupo_id = p_grupo and e.carteira_id <> auth.uid())
$$;
create or replace function crm_priv.exigir_grupo(p_grupo text) returns text
language plpgsql stable security definer set search_path = '' as $$
declare v_nome text;
begin
  if not crm_priv.aprovado() then perform crm_priv.erro('sem_acesso', 'Sem acesso.'); end if;
  select g.nome into v_nome from public.grupos g where g.id = p_grupo and (crm_priv.ve_tudo() or exists (
    select 1 from public.grupo_empresas ge join public.empresas e on e.id = ge.empresa_id where ge.grupo_id = g.id and e.carteira_id = auth.uid()));
  if v_nome is null then perform crm_priv.erro('nao_encontrado', 'Grupo não encontrado.', 'P0002'); end if;
  return v_nome;
end $$;

-- Cria (p_id null) ou edita o grupo e põe empresas nele, com as filiais/matriz que a pessoa opera.
-- -> {id, executivos: [outros executivos com empresa no grupo — só aviso, só o nome]}
create or replace function public.salvar_grupo(p_id text, p_nome text, p_empresas text[] default '{}') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_id text := p_id; v_nome text := btrim(coalesce(p_nome, '')); v_antes text; v_alvo text[]; v_outro text; v_novas text[];
begin
  if not crm_priv.aprovado() then perform crm_priv.erro('sem_acesso', 'Sem acesso.'); end if;
  if v_nome = '' or length(v_nome) > 80 then perform crm_priv.erro('grupo_nome', 'Dê um nome ao grupo (até 80 letras).', '22023'); end if;
  p_empresas := coalesce(p_empresas, '{}');
  if exists (select 1 from unnest(p_empresas) x left join public.empresas e on e.id = x where e.id is null or not crm_priv.pode_operar(e.carteira_id)) then
    perform crm_priv.erro('grupo_carteira', 'Você só pode juntar empresas da sua carteira.');
  end if;
  if exists (select 1 from public.empresas e where e.id = any (p_empresas) and e.cnpj is null) then
    perform crm_priv.erro('falta_cnpj', 'Informe o CNPJ da empresa antes de colocar no grupo.', '23514');
  end if;
  if v_id is null then
    if cardinality(p_empresas) = 0 then perform crm_priv.erro('grupo_vazio', 'Escolha as empresas do grupo.', '22023'); end if;
  else
    v_antes := crm_priv.exigir_grupo(v_id);
    if v_antes <> v_nome then
      if not (crm_priv.ve_tudo() or crm_priv.grupo_todo_meu(v_id)) then perform crm_priv.erro('grupo_compartilhado', 'Este grupo tem empresa de outro executivo: só o gestor muda o nome.'); end if;
      update public.grupos set nome = v_nome where id = v_id;
      perform crm_priv.auditar_grupo(array(select ge.empresa_id from public.grupo_empresas ge where ge.grupo_id = v_id), v_antes, v_nome);
    end if;
  end if;
  select array_agg(e.id) into v_alvo from public.empresas e
    where left(e.cnpj, 8) in (select left(x.cnpj, 8) from public.empresas x where x.id = any (p_empresas)) and crm_priv.pode_operar(e.carteira_id);
  select g.nome into v_outro from public.grupo_empresas ge join public.grupos g on g.id = ge.grupo_id where ge.empresa_id = any (v_alvo) and g.id is distinct from v_id limit 1;
  if v_outro is not null then perform crm_priv.erro('ja_em_grupo', 'Uma das empresas já está no grupo "' || v_outro || '". Tire de lá primeiro.', 'P0001'); end if;
  if v_id is null then insert into public.grupos (nome) values (v_nome) returning id into v_id; end if;
  if v_alvo is not null then
    if (select count(*) from public.grupo_empresas where grupo_id = v_id) + cardinality(v_alvo) > 500 then perform crm_priv.erro('grupo_grande', 'O grupo pode ter no máximo 500 empresas.', '22023'); end if;
    with ins as (insert into public.grupo_empresas (empresa_id, grupo_id) select x, v_id from unnest(v_alvo) x order by x on conflict (empresa_id) do nothing returning empresa_id)
      select array_agg(empresa_id) into v_novas from ins;
    -- outra pessoa juntou a mesma empresa neste instante: desfaz tudo (inclusive o grupo novo) e avisa
    if (select count(*) from public.grupo_empresas where grupo_id = v_id and empresa_id = any (v_alvo)) < cardinality(v_alvo) then
      perform crm_priv.erro('ja_em_grupo', 'Uma das empresas acabou de entrar em outro grupo. Atualize a tela e confira.', 'P0001');
    end if;
    perform crm_priv.auditar_grupo(v_novas, '', v_nome);
  end if;
  return jsonb_build_object('id', v_id, 'executivos', (select coalesce(jsonb_agg(distinct crm_priv.nome_carteira(e.carteira_id)), '[]'::jsonb)
    from public.grupo_empresas ge join public.empresas e on e.id = ge.empresa_id where ge.grupo_id = v_id
      and case when crm_priv.ve_tudo() then (select count(distinct e2.carteira_id) from public.grupo_empresas g2 join public.empresas e2 on e2.id = g2.empresa_id where g2.grupo_id = v_id) > 1 else e.carteira_id <> auth.uid() end));
end $$;

-- Tira a empresa (e as filiais/matriz dela que a pessoa opera). A empresa continua cadastrada. -> quantas saíram
create or replace function public.tirar_do_grupo(p_empresa text) returns int
language plpgsql security definer set search_path = '' as $$
declare v_g text; v_raiz text; v_ids text[]; v_nome text;
begin
  if not crm_priv.aprovado() then perform crm_priv.erro('sem_acesso', 'Sem acesso.'); end if;
  select left(e.cnpj, 8) into v_raiz from public.empresas e where e.id = p_empresa and crm_priv.pode_operar(e.carteira_id);
  if v_raiz is null then perform crm_priv.erro('grupo_carteira', 'Você só pode mexer nas empresas da sua carteira.'); end if;
  select ge.grupo_id into v_g from public.grupo_empresas ge join public.empresas e on e.id = ge.empresa_id
    where left(e.cnpj, 8) = v_raiz and crm_priv.pode_operar(e.carteira_id) order by (ge.empresa_id = p_empresa) desc limit 1;
  if v_g is null then return 0; end if;
  select nome into v_nome from public.grupos where id = v_g;
  select array_agg(ge.empresa_id) into v_ids from public.grupo_empresas ge join public.empresas e on e.id = ge.empresa_id
    where ge.grupo_id = v_g and left(e.cnpj, 8) = v_raiz and crm_priv.pode_operar(e.carteira_id);
  perform crm_priv.auditar_grupo(v_ids, v_nome, '');
  delete from public.grupo_empresas where empresa_id = any (v_ids);
  return cardinality(v_ids);
end $$;

create or replace function public.desfazer_grupo(p_grupo text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform crm_priv.exigir_grupo(p_grupo);
  if not (crm_priv.eh_gestor() or (crm_priv.papel() = 'executivo' and crm_priv.grupo_todo_meu(p_grupo))) then
    perform crm_priv.erro('grupo_desfazer', 'Só o gestor desfaz este grupo. Você pode tirar a empresa dele.');
  end if;
  delete from public.grupos where id = p_grupo;   -- apaga só os vínculos (cascata em grupo_empresas); as empresas ficam
end $$;

-- Para o executivo: quantas empresas do grupo são de colegas, e o nome deles (nada além disso).
create or replace function public.outros_do_grupo(p_grupo text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform crm_priv.exigir_grupo(p_grupo);
  return (select jsonb_build_object('n', count(*), 'executivos', coalesce(jsonb_agg(distinct crm_priv.nome_carteira(e.carteira_id)), '[]'::jsonb))
    from public.grupo_empresas ge join public.empresas e on e.id = ge.empresa_id where ge.grupo_id = p_grupo and not crm_priv.pode_ler(e.carteira_id));
end $$;

revoke all on function crm_priv.tg_grupo_vazio(), crm_priv.tg_tarefa_cliente(), crm_priv.auditar_grupo(text[], text, text), crm_priv.grupo_todo_meu(text), crm_priv.exigir_grupo(text) from public, anon, authenticated;
grant execute on function crm_priv.tg_grupo_vazio(), crm_priv.tg_tarefa_cliente(), crm_priv.auditar_grupo(text[], text, text), crm_priv.grupo_todo_meu(text), crm_priv.exigir_grupo(text) to service_role;
revoke all on function public.salvar_grupo(text, text, text[]), public.tirar_do_grupo(text), public.desfazer_grupo(text), public.outros_do_grupo(text) from public, anon;
grant execute on function public.salvar_grupo(text, text, text[]), public.tirar_do_grupo(text), public.desfazer_grupo(text), public.outros_do_grupo(text) to authenticated, service_role;

-- =====================================================================================================
-- ETAPA DADOS: HISTÓRICO DE ALTERAÇÕES · EXCLUSÃO SEGURA E "EXCLUÍDOS" · ATUALIZAÇÃO SÓ DO QUE MUDOU
-- * Histórico (auditoria, acao = 'editar'): valor anterior e novo, só dos campos mudados, para gestor e executivo. A assistente já tem o
--   dela ('assistente:editar'). Só o gestor lê (RLS da auditoria). Some sozinho depois de 180 dias; o resto da auditoria fica.
-- * Gravação sem usuário (importação com a chave de serviço, SQL Editor) não entra no histórico: para isso existe a cópia de segurança.
-- * excluir_empresa / restaurar_empresa: tudo ou nada, numa transação. tarefas_gestor continua fora da auditoria.
-- * mudancas: o site busca só as linhas que mudaram desde a última leitura; a RLS de cada um vale.
-- =====================================================================================================
create index if not exists auditoria_registro on public.auditoria (registro_id, id desc);
create index if not exists auditoria_edicao on public.auditoria (em) where acao = 'editar';
create index if not exists auditoria_excl_empresa on public.auditoria ((dados ->> 'empresa_id')) where acao = 'excluir';
create index if not exists auditoria_excl_oport on public.auditoria ((dados ->> 'oportunidade_id')) where acao = 'excluir';

create table if not exists crm_priv.manutencao (chave text primary key, em timestamptz not null default now());
revoke all on crm_priv.manutencao from public, anon, authenticated;
insert into crm_priv.manutencao (chave, em) values ('historico', '2000-01-01') on conflict do nothing;

-- uma vez por dia, na primeira edição do dia: apaga só o histórico de edição com mais de 180 dias (até 5.000 linhas por vez)
create or replace function crm_priv.limpar_historico() returns int
language plpgsql security definer set search_path = '' as $$
declare n int := 0;
begin
  perform 1 from crm_priv.manutencao where chave = 'historico' and em < now() - interval '1 day' for update skip locked;
  if not found then return 0; end if;
  update crm_priv.manutencao set em = now() where chave = 'historico';
  delete from public.auditoria where id in (select a.id from public.auditoria a where a.acao = 'editar' and a.em < now() - interval '180 days' order by a.em limit 5000);
  get diagnostics n = row_count;
  return n;
end $$;

create or replace function crm_priv.tg_historico() returns trigger
language plpgsql security definer set search_path = '' as $$
declare jn jsonb; jo jsonb; antes jsonb := '{}'::jsonb; depois jsonb := '{}'::jsonb; k text; v_consulta boolean := false;
  ign text[] := array['id', 'atualizado_em', 'atualizado_por', 'criado_em', 'criado_por', 'historico', 'etapa_em', 'cobrancas', 'concluida_em', 'concluida_por', 'cancelada_em',
    'cnpj_status', 'cnpj_erro', 'cnpj_fonte', 'cnpj_consultado_em', 'ordem'];
begin
  if auth.uid() is null or crm_priv.papel() = 'assistente' then return null; end if;
  jn := to_jsonb(new); jo := to_jsonb(old);
  if tg_table_name <> 'empresas' then ign := ign || array['carteira_id']; end if;      -- transferência: registra só na empresa
  if tg_table_name = 'empresas' then
    v_consulta := (new.cnpj_status, new.cnpj_consultado_em) is distinct from (old.cnpj_status, old.cnpj_consultado_em);
  elsif tg_table_name = 'oportunidades' then   -- derivados dos produtos e participantes (que têm o próprio histórico)
    ign := ign || array['tese', 'teses', 'parceiro_id', 'subparceiro_id', 'indicador_id', 'credito_estimado', 'honorario_pct', 'honorario_manual', 'honorario_estimado', 'valor_mensal',
      'valor_ponderado', 'valor_mensal_ponderado', 'comissao_parceiro_pct', 'comissao_subparceiro_pct', 'comissao_indicador_pct', 'comissao_parceiro_estimada', 'comissao_parceiro_mensal',
      'comissao_subparceiro_estimada', 'comissao_subparceiro_mensal', 'comissao_indicador_estimada', 'comissao_indicador_mensal', 'comissao_total_estimada', 'comissao_total_mensal'];
    if new.etapa = 'ganho' or old.etapa = 'ganho' then ign := ign || array['etapa']; end if;   -- já gravado por crm_auditoria_upd
  elsif tg_table_name = 'oportunidade_teses' then
    if not (new.honorario_manual or old.honorario_manual) then ign := ign || array['honorario_estimado']; end if;
  elsif tg_table_name = 'oportunidade_participantes' then
    ign := ign || array['comissao_estimada', 'comissao_mensal'];
  end if;
  for k in select jsonb_object_keys(jn) loop
    if k = any (ign) or (jn -> k) is not distinct from (jo -> k) then continue; end if;
    -- consulta do CNPJ preenchendo campo que estava vazio: não há valor anterior a guardar
    if v_consulta and (jo -> k) in ('null'::jsonb, '""'::jsonb, '[]'::jsonb, 'false'::jsonb, '0'::jsonb) then continue; end if;
    antes := antes || jsonb_build_object(k, jo -> k);
    depois := depois || jsonb_build_object(k, jn -> k);
  end loop;
  if depois = '{}'::jsonb then return null; end if;
  insert into public.auditoria (por, tabela, registro_id, acao, dados, carteira_id, lote)
    values (auth.uid(), tg_table_name, jn ->> 'id', 'editar', jsonb_build_object('antes', antes, 'depois', depois), nullif(jn ->> 'carteira_id', '')::uuid,
            nullif(current_setting('crm.lote', true), '')::uuid);
  perform crm_priv.limpar_historico();
  return null;
end $$;
do $$
declare t text;
begin
  foreach t in array array['empresas', 'oportunidades', 'visitas', 'parceiros', 'delegacoes', 'oportunidade_teses', 'oportunidade_participantes'] loop
    execute format('drop trigger if exists crm_historico on public.%I', t);
    execute format('create trigger crm_historico after update on public.%I for each row execute function crm_priv.tg_historico()', t);
  end loop;
end $$;

-- campos que o botão "Voltar este valor" aceita (etapa, carteira e situação de tarefa têm botão próprio, com as regras deles)
create or replace function crm_priv.campos_voltar(p_tabela text) returns text[]
language sql immutable set search_path = '' as $$
  select case p_tabela
    when 'empresas' then array['cnpj', 'razao_social', 'nome_fantasia', 'situacao', 'cnae', 'cnae_descricao', 'porte', 'natureza_juridica', 'municipio', 'uf', 'telefone', 'email', 'regime_tributario',
      'ano_regime', 'regime_ecf', 'ano_ecf', 'simples', 'mei', 'socios', 'segmento', 'contatos', 'parceiro_origem_id', 'data_indicacao', 'observacoes', 'endereco']
    when 'oportunidades' then array['titulo', 'probabilidade', 'previsao_fechamento', 'proposta_link', 'proposta_valor', 'data_fechamento', 'data_perda', 'motivo_perda', 'motivo_perda_texto',
      'proxima_acao', 'proxima_acao_data', 'observacoes', 'ultimo_contato_em', 'ultimo_contato']
    when 'visitas' then array['data', 'hora', 'tipo', 'status', 'objetivo', 'local', 'resultado', 'proximo_passo', 'proximo_passo_data', 'motivo_cancelamento']
    when 'parceiros' then array['nome', 'categoria', 'parceiro_pai_id', 'empresa', 'tipo', 'municipio', 'uf', 'telefone', 'email', 'comissao_pct', 'ativo', 'observacoes']
    when 'delegacoes' then array['titulo', 'descricao', 'prazo', 'prioridade', 'comentario_conclusao']
    when 'oportunidade_teses' then array['credito_estimado', 'honorario_pct', 'honorario_manual', 'honorario_estimado', 'valor_mensal', 'observacao']
    when 'oportunidade_participantes' then array['comissao_pct']
    else '{}'::text[] end
$$;

-- Histórico de um registro, do mais novo para o mais velho. Empresa: junta oportunidades, visitas, tarefas, produtos e participantes dela
-- (inclusive os já excluídos). Oportunidade: junta produtos e participantes.
create or replace function public.historico_registro(p_tabela text, p_id text, p_limite int default 100) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_ops text[] := '{}'; v_ids text[];
begin
  if not crm_priv.eh_gestor() then perform crm_priv.erro('auditoria_so_gestor', 'Só o gestor vê o histórico de alterações.'); end if;
  if p_tabela is null or p_tabela not in ('empresas', 'oportunidades', 'visitas', 'parceiros', 'delegacoes') then perform crm_priv.erro('validacao', 'Registro inválido.', '22023'); end if;
  v_ids := array[p_id];
  if p_tabela = 'empresas' then
    select coalesce(array_agg(x.id), '{}') into v_ops from (select o.id from public.oportunidades o where o.empresa_id = p_id
      union select a.registro_id from public.auditoria a where a.acao = 'excluir' and a.tabela = 'oportunidades' and a.dados ->> 'empresa_id' = p_id) x;
    v_ids := v_ids || v_ops || array(select v.id from public.visitas v where v.empresa_id = p_id union select d.id from public.delegacoes d where d.empresa_id = p_id
      union select a.registro_id from public.auditoria a where a.acao = 'excluir' and a.tabela in ('visitas', 'delegacoes') and a.dados ->> 'empresa_id' = p_id);
  elsif p_tabela = 'oportunidades' then v_ops := array[p_id]; end if;
  if cardinality(v_ops) > 0 then
    v_ids := v_ids || array(select t.id from public.oportunidade_teses t where t.oportunidade_id = any (v_ops) union select p.id from public.oportunidade_participantes p where p.oportunidade_id = any (v_ops)
      union select a.registro_id from public.auditoria a where a.acao = 'excluir' and a.tabela in ('oportunidade_teses', 'oportunidade_participantes') and a.dados ->> 'oportunidade_id' = any (v_ops));
  end if;
  return coalesce((select jsonb_agg(x order by x.id desc) from (
    select a.id, a.em, a.por, coalesce(nullif(p.nome, ''), p.email, '') as por_nome, a.tabela, a.registro_id,
      case when a.acao like 'etapa:%' then 'editar' when a.acao = 'assistente:editar' then 'editar' else a.acao end as acao,
      case when a.acao like 'etapa:%' then jsonb_build_object('etapa', split_part(substr(a.acao, 7), '->', 1))
           when a.acao = 'excluir' then a.dados - array['historico', 'contatos', 'socios', 'criado_por', 'atualizado_por', 'atualizado_em', 'criado_em']
           else coalesce(a.dados -> 'antes', '{}'::jsonb) end as antes,
      case when a.acao like 'etapa:%' then jsonb_build_object('etapa', split_part(substr(a.acao, 7), '->', 2)) else coalesce(a.dados -> 'depois', '{}'::jsonb) end as depois,
      case when a.acao in ('editar', 'assistente:editar') then array(select k from jsonb_object_keys(a.dados -> 'antes') k where k = any (crm_priv.campos_voltar(a.tabela))) else '{}'::text[] end as volta
    from public.auditoria a left join public.perfis p on p.id = a.por
    where a.registro_id = any (v_ids) and a.tabela in ('empresas', 'oportunidades', 'visitas', 'parceiros', 'delegacoes', 'oportunidade_teses', 'oportunidade_participantes')
      and (a.acao in ('editar', 'assistente:editar', 'excluir', 'restaurar') or a.acao like 'etapa:%')
    order by a.id desc limit least(greatest(coalesce(p_limite, 100), 1), 500)) x), '[]'::jsonb);
end $$;

-- Volta UM campo ao valor anterior (gestor). Invocador: passa pelos mesmos gatilhos e travas de uma edição normal e também fica no histórico.
create or replace function public.voltar_valor(p_auditoria bigint, p_campo text, p_forcar boolean default false) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare a public.auditoria; v_atual jsonb; v_antes jsonb; v_msg text;
begin
  if not crm_priv.eh_gestor() then perform crm_priv.erro('auditoria_so_gestor', 'Só o gestor volta um valor anterior.'); end if;
  select * into a from public.auditoria where id = p_auditoria and acao in ('editar', 'assistente:editar');
  if a.id is null then perform crm_priv.erro('nao_encontrado', 'Esta alteração não está mais no histórico.', 'P0002'); end if;
  if p_campo is null or not (p_campo = any (crm_priv.campos_voltar(a.tabela))) or not ((a.dados -> 'antes') ? p_campo) then
    perform crm_priv.erro('nao_volta', 'Este campo não volta por aqui. Use o botão próprio dele na ficha.', 'P0001');
  end if;
  v_antes := a.dados -> 'antes' -> p_campo;
  execute format('select to_jsonb(t) from public.%I t where t.id = $1 for update', a.tabela) into v_atual using a.registro_id;
  if v_atual is null then perform crm_priv.erro('nao_encontrado', 'Este registro foi excluído.', 'P0002'); end if;
  if v_atual -> p_campo = v_antes then perform crm_priv.erro('ja_igual', 'O campo já está com este valor.', 'P0001'); end if;
  if v_atual -> p_campo is distinct from a.dados -> 'depois' -> p_campo and not coalesce(p_forcar, false) then
    perform crm_priv.erro('valor_mudou', 'Este campo mudou de novo depois desta alteração.', 'P0001');
  end if;
  begin
    execute format('update public.%1$I set %2$I = (jsonb_populate_record(null::public.%1$I, jsonb_build_object($1, $2))).%2$I where id = $3', a.tabela, p_campo) using p_campo, v_antes, a.registro_id;
  exception
    when check_violation or not_null_violation then
      get stacked diagnostics v_msg = pg_exception_detail;
      if sqlerrm ~ '^[a-z_]+$' then perform crm_priv.erro(sqlerrm, v_msg, 'P0001'); end if;
      perform crm_priv.erro('nao_combina', 'O valor antigo não combina com a situação atual do registro. Altere pela tela de edição.', 'P0001');
    when foreign_key_violation then perform crm_priv.erro('nao_combina', 'O valor antigo apontava para um cadastro que não existe mais.', 'P0001');
  end;
  execute format('select to_jsonb(t) from public.%I t where t.id = $1', a.tabela) into v_atual using a.registro_id;
  if v_atual -> p_campo is distinct from v_antes then
    perform crm_priv.erro('nao_combina', 'O CRM recalcula este campo sozinho. Altere pela tela de edição.', 'P0001');
  end if;
  return jsonb_build_object('tabela', a.tabela, 'id', a.registro_id, 'campo', p_campo);
end $$;

-- ----------------------------------------------------------------------------- exclusão de empresa
create or replace function crm_priv.exigir_exclusao(p_empresa text) returns public.empresas
language plpgsql security definer set search_path = '' as $$
declare e public.empresas; v_papel text := crm_priv.papel();
begin
  if v_papel is null then perform crm_priv.erro('sem_acesso', 'Sem acesso.'); end if;
  if v_papel = 'assistente' then perform crm_priv.erro('excluir_so_gestor', 'A assistente não exclui empresas; peça ao gestor.'); end if;
  select * into e from public.empresas where id = p_empresa for update;      -- trava: ninguém inclui vínculo no meio
  if e.id is null or not crm_priv.pode_escrever(e.carteira_id) then perform crm_priv.erro('nao_encontrado', 'Empresa não encontrada.', 'P0002'); end if;
  return e;
end $$;
-- o que será apagado (para a confirmação)
create or replace function public.resumo_exclusao_empresa(p_empresa text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e public.empresas := crm_priv.exigir_exclusao(p_empresa);
begin
  return jsonb_build_object('empresaId', e.id, 'nome', coalesce(nullif(e.nome_fantasia, ''), e.razao_social), 'gestor', crm_priv.eh_gestor(),
    'oportunidades', (select count(*) from public.oportunidades where empresa_id = e.id), 'ganhas', (select count(*) from public.oportunidades where empresa_id = e.id and etapa = 'ganho'),
    'visitas', (select count(*) from public.visitas where empresa_id = e.id), 'tarefas', (select count(*) from public.delegacoes where empresa_id = e.id),
    'titulos', (select coalesce(jsonb_agg(x.t), '[]'::jsonb) from (select coalesce(nullif(o.titulo, ''), o.tese) as t from public.oportunidades o where o.empresa_id = e.id order by o.criado_em desc limit 5) x));
end $$;
-- p_oportunidades/p_visitas: os números que a pessoa viu na confirmação. Se mudaram, nada é apagado.
create or replace function public.excluir_empresa(p_empresa text, p_oportunidades int default 0, p_visitas int default 0) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare e public.empresas := crm_priv.exigir_exclusao(p_empresa); n_op int; n_vis int; n_tar int; v_lote uuid := gen_random_uuid(); v_ant text := coalesce(current_setting('crm.lote', true), ''); v_grupo text;
begin
  select count(*) into n_op from public.oportunidades where empresa_id = e.id;
  select count(*) into n_vis from public.visitas where empresa_id = e.id;
  select count(*) into n_tar from public.delegacoes where empresa_id = e.id;
  if not crm_priv.eh_gestor() and n_op + n_vis + n_tar > 0 then
    perform crm_priv.erro('excluir_vinculos_so_gestor', format('Esta empresa tem %s oportunidade(s), %s visita(s) e %s tarefa(s). Só o gestor pode excluir.', n_op, n_vis, n_tar));
  end if;
  if (n_op, n_vis) is distinct from (coalesce(p_oportunidades, 0), coalesce(p_visitas, 0)) then
    perform crm_priv.erro('mudou_na_confirmacao', format('Nada foi excluído: esta empresa tem %s oportunidade(s) e %s visita(s). Confira e confirme de novo.', n_op, n_vis), 'P0001');
  end if;
  select ge.grupo_id into v_grupo from public.grupo_empresas ge where ge.empresa_id = e.id;
  perform set_config('crm.lote', v_lote::text, true);
  delete from public.visitas where empresa_id = e.id;
  delete from public.oportunidades where empresa_id = e.id;
  delete from public.empresas where id = e.id;
  perform set_config('crm.lote', v_ant, true);
  if v_grupo is not null then
    insert into public.auditoria (por, tabela, registro_id, acao, dados, carteira_id, lote) values (auth.uid(), 'grupo_empresas', e.id, 'excluir', jsonb_build_object('grupo_id', v_grupo), e.carteira_id, v_lote);
  end if;
  return jsonb_build_object('empresaId', e.id, 'oportunidades', n_op, 'visitas', n_vis, 'tarefas', n_tar);
end $$;

-- linhas da auditoria apagadas junto com a empresa. Exclusões antigas (sem lote): mesmo autor, até 10 minutos antes.
create or replace function crm_priv.excluidos_junto(p_auditoria bigint) returns setof public.auditoria
language sql stable security definer set search_path = '' as $$
  with a as (select * from public.auditoria where id = p_auditoria and tabela = 'empresas' and acao = 'excluir'),
  dir as (select distinct on (x.tabela, x.registro_id) x.* from a join public.auditoria x on x.acao = 'excluir' and x.tabela in ('oportunidades', 'visitas') and x.dados ->> 'empresa_id' = a.registro_id
      and x.id < a.id and (case when a.lote is not null then x.lote = a.lote else x.lote is null and x.por is not distinct from a.por and x.em between a.em - interval '10 minutes' and a.em end)
    order by x.tabela, x.registro_id, x.id desc),
  fil as (select i.* from dir o join public.auditoria i on o.tabela = 'oportunidades' and i.acao = 'excluir' and i.tabela in ('oportunidade_teses', 'oportunidade_participantes')
      and i.dados ->> 'oportunidade_id' = o.registro_id and i.em = o.em)
  select * from dir union all select * from fil
$$;

create or replace function public.empresas_excluidas(p_dias int default 90) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not crm_priv.eh_gestor() then perform crm_priv.erro('auditoria_so_gestor', 'Só o gestor vê as empresas excluídas.'); end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'em', x.em, 'por_nome', coalesce(nullif(p.nome, ''), p.email, ''), 'empresa_id', x.registro_id,
      'nome', coalesce(nullif(x.dados ->> 'nome_fantasia', ''), nullif(x.dados ->> 'razao_social', ''), 'Empresa'), 'razao_social', x.dados ->> 'razao_social', 'cnpj', x.dados ->> 'cnpj',
      'municipio', x.dados ->> 'municipio', 'uf', x.dados ->> 'uf', 'carteira', x.dados ->> 'carteira_id', 'carteira_nome', crm_priv.nome_carteira((x.dados ->> 'carteira_id')::uuid),
      'carteira_existe', exists (select 1 from public.carteiras c where c.id = (x.dados ->> 'carteira_id')::uuid),
      'oportunidades', (select count(*) from crm_priv.excluidos_junto(x.id) j where j.tabela = 'oportunidades'), 'visitas', (select count(*) from crm_priv.excluidos_junto(x.id) j where j.tabela = 'visitas'),
      'cnpj_em', (select crm_priv.nome_carteira(e.carteira_id) from public.empresas e where e.cnpj = x.dados ->> 'cnpj' order by e.conflito_cnpj limit 1)) order by x.id desc)
    from (select distinct on (a.registro_id) a.* from public.auditoria a where a.tabela = 'empresas' and a.acao = 'excluir' and a.em > now() - make_interval(days => least(greatest(coalesce(p_dias, 90), 1), 90))
            and not exists (select 1 from public.empresas e where e.id = a.registro_id) order by a.registro_id, a.id desc) x
      left join public.perfis p on p.id = x.por), '[]'::jsonb);
end $$;

-- recoloca a linha guardada na auditoria (coluna que não existia na época fica com o padrão)
create or replace function crm_priv.reinserir(p_tabela text, p_dados jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare cols text;
begin
  select string_agg(quote_ident(a.attname), ', ') into cols from pg_catalog.pg_attribute a
    where a.attrelid = format('public.%I', p_tabela)::regclass and a.attnum > 0 and not a.attisdropped and a.attgenerated = '' and a.attidentity = '' and p_dados ? a.attname::text;
  execute format('insert into public.%1$I (%2$s) select %2$s from jsonb_populate_record(null::public.%1$I, $1)', p_tabela, cols) using p_dados;
end $$;

-- Restaura a empresa com oportunidades, produtos, participantes e visitas apagados junto; religa tarefas, grupo e lista. Tudo ou nada.
create or replace function public.restaurar_empresa(p_auditoria bigint, p_carteira uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare a public.auditoria; r public.auditoria; d jsonb; v_u uuid := auth.uid(); v_cart uuid; v_avisos text[] := '{}'; v_conf boolean; n_op int := 0; n_vis int := 0; n_tar int := 0; n int;
  v_carimbo jsonb; v_claims text := coalesce(current_setting('request.jwt.claims', true), ''); v_sub text := coalesce(current_setting('request.jwt.claim.sub', true), '');
begin
  if not crm_priv.eh_gestor() then perform crm_priv.erro('restaurar_so_gestor', 'Só o gestor restaura empresas excluídas.'); end if;
  select * into a from public.auditoria where id = p_auditoria and tabela = 'empresas' and acao = 'excluir' for update;
  if a.id is null then perform crm_priv.erro('nao_encontrado', 'Exclusão não encontrada.', 'P0002'); end if;
  if exists (select 1 from public.empresas where id = a.registro_id) then perform crm_priv.erro('ja_restaurada', 'Esta empresa já foi restaurada.', 'P0001'); end if;
  v_cart := coalesce(p_carteira, (a.dados ->> 'carteira_id')::uuid);
  if not exists (select 1 from public.carteiras where id = v_cart) then perform crm_priv.erro('sem_carteira', 'A carteira desta empresa não existe mais. Escolha outra carteira.', 'P0001'); end if;
  if exists (select 1 from public.empresas where carteira_id = v_cart and cnpj = a.dados ->> 'cnpj') then
    perform crm_priv.erro('cnpj_na_carteira', 'Este CNPJ já foi cadastrado de novo nesta carteira. Exclua ou transfira o cadastro novo antes de restaurar.', 'P0001');
  end if;
  v_conf := exists (select 1 from public.empresas where cnpj = a.dados ->> 'cnpj' and not conflito_cnpj);
  if v_conf then v_avisos := v_avisos || 'O CNPJ já está em outra carteira: a empresa voltou marcada como conflito de CNPJ.'::text; end if;
  v_carimbo := jsonb_build_object('carteira_id', v_cart, 'atualizado_em', now(), 'atualizado_por', v_u);
  -- grava como a importação (sem usuário): os gatilhos mantêm datas, autor da criação, histórico de etapas e valores guardados
  perform set_config('request.jwt.claims', '', true), set_config('request.jwt.claim.sub', '', true);

  d := a.dados || v_carimbo || jsonb_build_object('conflito_cnpj', v_conf);
  if d ->> 'parceiro_origem_id' is not null and not exists (select 1 from public.parceiros where id = d ->> 'parceiro_origem_id') then
    d := d || '{"parceiro_origem_id": null}'; v_avisos := v_avisos || 'O parceiro que indicou a empresa não existe mais.'::text;
  end if;
  if d ->> 'origem_lista_id' is not null and not exists (select 1 from public.listas where id = d ->> 'origem_lista_id') then d := d || '{"origem_lista_id": null}'; end if;
  perform crm_priv.reinserir('empresas', d);

  for r in select * from crm_priv.excluidos_junto(a.id) j where j.tabela = 'oportunidades' order by j.id loop
    d := r.dados || v_carimbo;
    for n in 1..3 loop   -- parceiro/subparceiro/indicador que não existem mais
      if d ->> (array['parceiro_id', 'subparceiro_id', 'indicador_id'])[n] is not null and not exists (select 1 from public.parceiros where id = d ->> (array['parceiro_id', 'subparceiro_id', 'indicador_id'])[n]) then
        d := d || jsonb_build_object((array['parceiro_id', 'subparceiro_id', 'indicador_id'])[n], null);
      end if;
    end loop;
    perform crm_priv.reinserir('oportunidades', d); n_op := n_op + 1;
  end loop;
  for r in select * from crm_priv.excluidos_junto(a.id) j where j.tabela in ('oportunidade_participantes', 'oportunidade_teses') order by j.tabela, j.id loop
    if r.tabela = 'oportunidade_teses' and not exists (select 1 from public.teses where id = r.dados ->> 'tese_id') then v_avisos := v_avisos || ('O produto "' || (r.dados ->> 'tese_id') || '" não existe mais.'); continue; end if;
    if r.tabela = 'oportunidade_participantes' and not exists (select 1 from public.parceiros where id = r.dados ->> 'parceiro_id') then v_avisos := v_avisos || 'Um participante não existe mais no cadastro de parceiros.'::text; continue; end if;
    perform crm_priv.reinserir(r.tabela, r.dados || v_carimbo);
  end loop;
  for r in select * from crm_priv.excluidos_junto(a.id) j where j.tabela = 'visitas' order by j.id loop
    d := r.dados || v_carimbo || '{"reagendada_para": null}';
    if d ->> 'oportunidade_id' is not null and not exists (select 1 from public.oportunidades where id = d ->> 'oportunidade_id') then d := d || '{"oportunidade_id": null}'; end if;
    perform crm_priv.reinserir('visitas', d); n_vis := n_vis + 1;
  end loop;
  update public.visitas v set reagendada_para = j.dados ->> 'reagendada_para' from crm_priv.excluidos_junto(a.id) j
    where j.tabela = 'visitas' and v.id = j.registro_id and exists (select 1 from public.visitas w where w.id = j.dados ->> 'reagendada_para');
  set constraints public.crm_min_tese immediate;   -- confere aqui, ainda como importação (oportunidade antiga pode não ter produto)

  -- tarefas: a mesma pode ter duas linhas (perdeu a oportunidade e depois a empresa)
  for r in select * from public.auditoria j where j.tabela = 'delegacoes' and j.acao = 'editar' and j.em = a.em
      and (j.lote = a.lote or (a.lote is null and j.lote is null and j.dados -> 'antes' ->> 'empresa_id' = a.registro_id)) order by j.id loop
    update public.delegacoes t set
      empresa_id = case when (r.dados -> 'antes') ? 'empresa_id' then coalesce(t.empresa_id, r.dados -> 'antes' ->> 'empresa_id') else t.empresa_id end,
      oportunidade_id = case when (r.dados -> 'antes') ? 'oportunidade_id' then coalesce(t.oportunidade_id, r.dados -> 'antes' ->> 'oportunidade_id') else t.oportunidade_id end
      where t.id = r.registro_id and t.carteira_id = v_cart;
  end loop;
  select count(*) into n_tar from public.delegacoes where empresa_id = a.registro_id;
  for r in select * from public.auditoria j where j.lote = a.lote and j.tabela = 'grupo_empresas' and j.em = a.em loop
    insert into public.grupo_empresas (empresa_id, grupo_id) select a.registro_id, g.id from public.grupos g where g.id = r.dados ->> 'grupo_id' on conflict do nothing;
    if not found then v_avisos := v_avisos || 'O grupo de empresas dela não existe mais.'::text; end if;
  end loop;
  update public.listas_status s set empresa_id = a.registro_id, carteira_id = v_cart where s.lista_id = a.dados ->> 'origem_lista_id' and s.cnpj = a.dados ->> 'cnpj' and s.status = 'distribuida' and s.empresa_id is null;

  perform set_config('request.jwt.claims', v_claims, true), set_config('request.jwt.claim.sub', v_sub, true);
  insert into public.auditoria (por, tabela, registro_id, acao, dados, carteira_id)
    values (v_u, 'empresas', a.registro_id, 'restaurar', jsonb_build_object('exclusao', a.id, 'oportunidades', n_op, 'visitas', n_vis, 'tarefas', n_tar), v_cart);
  return jsonb_build_object('empresaId', a.registro_id, 'oportunidades', n_op, 'visitas', n_vis, 'tarefas', n_tar, 'avisos', to_jsonb(array(select distinct x from unnest(v_avisos) x)));
end $$;

-- ----------------------------------------------------------------------------- atualização só do que mudou
-- parte que lê a auditoria (fechada para o executivo): só ids do que saiu da vista de quem chamou
create or replace function crm_priv.sinc_auditoria(p_ini timestamptz) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'excluidos', coalesce((select jsonb_object_agg(y.tabela, y.ids) from (select x.tabela, jsonb_agg(distinct x.registro_id) as ids from (
        select a.tabela, a.registro_id from public.auditoria a where a.em > p_ini and a.acao = 'excluir'
          and a.tabela in ('carteiras', 'parceiros', 'teses', 'empresas', 'oportunidades', 'oportunidade_teses', 'oportunidade_participantes', 'visitas', 'delegacoes')
          and (crm_priv.ve_tudo() or a.tabela in ('parceiros', 'teses') or a.dados ->> 'carteira_id' = (select auth.uid())::text) limit 3000) x group by x.tabela) y), '{}'::jsonb),
    'sairam', case when crm_priv.ve_tudo() then '[]'::jsonb else coalesce((select jsonb_agg(distinct a.registro_id) from public.auditoria a
        where a.em > p_ini and a.tabela = 'empresas' and a.acao = 'editar' and a.dados -> 'antes' ->> 'carteira_id' = (select auth.uid())::text
          and not exists (select 1 from public.empresas e where e.id = a.registro_id and e.carteira_id = (select auth.uid()))), '[]'::jsonb) end,
    'alteracoes', (select count(*) || '/' || coalesce(max(a.id), 0) from public.auditoria a where a.carteira_id = (select auth.uid()) and a.acao like 'assistente:%' and a.visto_em is null))
  where crm_priv.aprovado()
$$;
-- quantas linhas de cada tabela quem chamou enxerga (mesmas regras da RLS, escritas de um jeito que não confere linha por linha: 35 mil linhas em
-- milésimos em vez de 1,5 s; teste_rls_etapa_dados.sql compara com a RLS para cada papel) e a "assinatura" dos grupos
create or replace function crm_priv.sinc_contagem() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_u uuid := auth.uid(); v_papel text := crm_priv.papel(); v_tudo boolean := crm_priv.ve_tudo(); t text; n int; j jsonb := '{}'::jsonb; v_g text;
begin
  if v_papel is null then return j; end if;
  foreach t in array array['empresas', 'oportunidades', 'oportunidade_teses', 'oportunidade_participantes', 'visitas', 'delegacoes'] loop
    if v_tudo then execute format('select count(*) from public.%I', t) into n; else execute format('select count(*) from public.%I where carteira_id = $1', t) into n using v_u; end if;
    j := j || jsonb_build_object(t, n);
  end loop;
  j := j || jsonb_build_object('parceiros', (select count(*) from public.parceiros), 'teses', (select count(*) from public.teses), 'carteiras', (select count(*) from public.carteiras where v_tudo or id = v_u),
    'perfis', (select count(*) from public.perfis where v_tudo or id = v_u or (papel in ('gestor', 'assistente') and aprovado)));
  if v_tudo then j := j || jsonb_build_object('listas', (select count(*) from public.listas)); end if;
  select md5(coalesce(string_agg(ge.empresa_id || ge.grupo_id || g.nome, ',' order by ge.empresa_id), '')) into v_g from public.grupo_empresas ge join public.grupos g on g.id = ge.grupo_id
    where v_tudo or exists (select 1 from public.empresas e where e.id = ge.empresa_id and e.carteira_id = v_u);
  return j || jsonb_build_object('_grupos', v_g);
end $$;
-- p_desde = o "agora" da resposta anterior (relógio do banco; 2 minutos de folga para gravações que demoraram a terminar). Nulo: só o ponto de
-- partida. Devolve {agora, linhas: {tabela: [...]}, excluidos, sairam, cheias: [tabelas com mudança demais], contagem: {tabela: n visíveis}, assinaturas}.
create or replace function public.mudancas(p_desde timestamptz default null, p_lista text default null) returns jsonb
language plpgsql stable security invoker set search_path = '' as $$
declare t text; v_linhas jsonb := '{}'::jsonb; v_cont jsonb; v_cheias text[] := '{}'; l jsonb; n int; v_ini timestamptz := p_desde - interval '2 minutes'; v_tudo boolean := crm_priv.ve_tudo();
  v_aud jsonb; v_cart text;
begin
  if not crm_priv.aprovado() then perform crm_priv.erro('sem_acesso', 'Sem acesso.'); end if;
  if p_desde is not null then
    foreach t in array array['perfis', 'carteiras', 'parceiros', 'teses', 'empresas', 'oportunidades', 'oportunidade_teses', 'oportunidade_participantes', 'visitas', 'delegacoes', 'listas'] loop
      if t = 'listas' and not v_tudo then continue; end if;
      -- a RLS vale; o filtro de carteira só poupa o banco de conferir a linha dos outros
      v_cart := case when not v_tudo and t in ('empresas', 'oportunidades', 'oportunidade_teses', 'oportunidade_participantes', 'visitas', 'delegacoes') then ' and carteira_id = $2' else '' end;
      execute format('select count(*), coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from (select * from public.%I where atualizado_em > $1%s limit 1001) x', t, v_cart) into n, l using v_ini, auth.uid();
      if n > 1000 then v_cheias := v_cheias || t; elsif n > 0 then v_linhas := v_linhas || jsonb_build_object(t, l); end if;
    end loop;
  end if;
  v_cont := crm_priv.sinc_contagem();
  v_aud := crm_priv.sinc_auditoria(coalesce(v_ini, 'infinity'::timestamptz));
  return jsonb_build_object('agora', now(), 'linhas', v_linhas, 'cheias', to_jsonb(v_cheias), 'contagem', v_cont - '_grupos', 'excluidos', v_aud -> 'excluidos', 'sairam', v_aud -> 'sairam',
    'assinaturas', jsonb_build_object('alteracoes', v_aud -> 'alteracoes', 'grupos', v_cont -> '_grupos',
      'tarefasGestor', (select count(*) || '/' || coalesce(max(tg.atualizado_em)::text, '') from public.tarefas_gestor tg),
      'listaStatus', case when p_lista is null or not v_tudo then null else (select count(*) || '/' || coalesce(max(s.em)::text, '') from public.listas_status s where s.lista_id = p_lista) end));
end $$;

revoke all on function crm_priv.limpar_historico(), crm_priv.tg_historico(), crm_priv.campos_voltar(text), crm_priv.exigir_exclusao(text), crm_priv.excluidos_junto(bigint), crm_priv.reinserir(text, jsonb),
  crm_priv.sinc_auditoria(timestamptz), crm_priv.sinc_contagem() from public, anon, authenticated;
grant execute on function crm_priv.limpar_historico(), crm_priv.tg_historico(), crm_priv.campos_voltar(text), crm_priv.exigir_exclusao(text), crm_priv.excluidos_junto(bigint), crm_priv.reinserir(text, jsonb),
  crm_priv.sinc_auditoria(timestamptz), crm_priv.sinc_contagem() to service_role;
grant execute on function crm_priv.campos_voltar(text), crm_priv.sinc_auditoria(timestamptz), crm_priv.sinc_contagem() to authenticated;
revoke all on function public.historico_registro(text, text, int), public.voltar_valor(bigint, text, boolean), public.resumo_exclusao_empresa(text), public.excluir_empresa(text, int, int),
  public.empresas_excluidas(int), public.restaurar_empresa(bigint, uuid), public.mudancas(timestamptz, text) from public, anon;
grant execute on function public.historico_registro(text, text, int), public.voltar_valor(bigint, text, boolean), public.resumo_exclusao_empresa(text), public.excluir_empresa(text, int, int),
  public.empresas_excluidas(int), public.restaurar_empresa(bigint, uuid), public.mudancas(timestamptz, text) to authenticated, service_role;

-- =====================================================================================================
-- REALTIME (atualiza a tela ao vivo; a RLS vale também para os eventos). listas_empresas fica de fora (grande).
-- =====================================================================================================
do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array['perfis', 'carteiras', 'parceiros', 'empresas', 'oportunidades', 'visitas', 'delegacoes', 'listas', 'listas_status',
                          'teses', 'oportunidade_teses', 'oportunidade_participantes'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- =====================================================================================================
-- CLIENTE EM ATENDIMENTO (decisão do gestor, 01/01/2027): enquanto um executivo tem conta rodando (oportunidade em andamento ou contrato
-- ganho) com uma empresa, ninguém mais começa a trabalhar o mesmo CNPJ, a matriz/filiais dela nem as empresas do mesmo grupo econômico.
-- A tela mostra quem atende e pede para falar com o gestor. O gestor pode tudo: o que ele cadastra, transfere ou distribui fica liberado.
-- Só impede cadastros e negócios NOVOS; o que já existe continua como está. Importações (sem usuário) não passam por aqui.
-- =====================================================================================================
create table if not exists crm_priv.grupo_liberado (empresa_id text primary key references public.empresas (id) on update cascade on delete cascade,
  por uuid, em timestamptz not null default now());
revoke all on crm_priv.grupo_liberado from public, anon, authenticated;

-- Outra carteira com conta rodando no mesmo CNPJ ('cnpj'), na mesma raiz ('filial') ou no mesmo grupo econômico ('grupo'). Nenhuma linha = livre.
create or replace function crm_priv.conta_rodando(p_cnpj text, p_empresa text, p_carteira uuid) returns table (carteira_id uuid, tipo text)
language sql stable security definer set search_path = '' as $$
  with raizes as (
    select left(p_cnpj, 8) as r where length(p_cnpj) = 14
    union
    select left(e2.cnpj, 8) from public.empresas e1 join public.grupo_empresas g1 on g1.empresa_id = e1.id
      join public.grupo_empresas g2 on g2.grupo_id = g1.grupo_id join public.empresas e2 on e2.id = g2.empresa_id
     where length(p_cnpj) = 14 and e1.cnpj >= left(p_cnpj, 8) || '000000' and e1.cnpj <= left(p_cnpj, 8) || '999999' and e2.cnpj is not null),
  rodando as (select e.id, e.cnpj, e.carteira_id, op.desde
    from raizes x join public.empresas e on e.cnpj >= x.r || '000000' and e.cnpj <= x.r || '999999'
    join lateral (select min(o.criado_em) as desde from public.oportunidades o where o.empresa_id = e.id and o.etapa <> 'perdido') op on op.desde is not null)
  select e.carteira_id, case when e.cnpj = p_cnpj then 'cnpj' when left(e.cnpj, 8) = left(p_cnpj, 8) then 'filial' else 'grupo' end
    from rodando e
   where e.carteira_id is distinct from p_carteira and e.id is distinct from p_empresa
     -- quem começou primeiro no grupo não é travado por quem entrou depois (ex.: uma filial que o gestor liberou para outro)
     and e.desde < coalesce((select min(m.desde) from rodando m where m.carteira_id = p_carteira), 'infinity')
   order by (e.cnpj = p_cnpj) desc, (left(e.cnpj, 8) = left(p_cnpj, 8)) desc, e.desde limit 1
$$;
create or replace function crm_priv.texto_conta_rodando(p_carteira uuid, p_tipo text) returns text
language sql stable security definer set search_path = '' as $$
  select 'Este cliente já está sendo trabalhado por ' || crm_priv.nome_carteira(p_carteira)
    || case p_tipo when 'filial' then ', em outra empresa do mesmo grupo (matriz ou filial)' when 'grupo' then ', em outra empresa do mesmo grupo econômico' else '' end
    || '. Por isso está bloqueado para outros executivos. Entre em contato com ' || coalesce((select nullif(btrim(p.nome), '') from public.perfis p where p.papel = 'gestor' and p.aprovado and p.ativo order by p.criado_em limit 1), 'o gestor')
    || ' para alinhar.'
$$;

create or replace function crm_priv.tg_empresa_em_atendimento() returns trigger
language plpgsql security definer set search_path = '' as $$
declare b record;
begin
  if auth.uid() is null or crm_priv.eh_gestor() or new.cnpj is null then return new; end if;
  if tg_op = 'UPDATE' and new.cnpj is not distinct from old.cnpj then return new; end if;
  perform pg_advisory_xact_lock(hashtext('crm_raiz:' || left(new.cnpj, 8)));
  select * into b from crm_priv.conta_rodando(new.cnpj, new.id, new.carteira_id);
  if found then perform crm_priv.erro('cliente_em_atendimento', crm_priv.texto_conta_rodando(b.carteira_id, b.tipo)); end if;
  if tg_op = 'UPDATE' then delete from crm_priv.grupo_liberado where empresa_id = new.id; end if;   -- a liberação valia para o CNPJ antigo
  return new;
end $$;
drop trigger if exists crm_em_atendimento on public.empresas;
create trigger crm_em_atendimento before insert or update of cnpj on public.empresas for each row execute function crm_priv.tg_empresa_em_atendimento();

-- o que o gestor cadastra, transfere ou distribui está liberado: ele já decidiu
create or replace function crm_priv.tg_empresa_liberada() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or not crm_priv.eh_gestor() then return null; end if;
  if tg_op = 'UPDATE' and new.cnpj is not distinct from old.cnpj and new.carteira_id is not distinct from old.carteira_id then return null; end if;
  insert into crm_priv.grupo_liberado (empresa_id, por) values (new.id, auth.uid()) on conflict (empresa_id) do update set por = excluded.por, em = now();
  return null;
end $$;
drop trigger if exists crm_empresa_liberada on public.empresas;
create trigger crm_empresa_liberada after insert or update of cnpj, carteira_id on public.empresas for each row execute function crm_priv.tg_empresa_liberada();

-- negócio novo (ou perdido que volta) em empresa parada, quando o grupo já roda com outro executivo
create or replace function crm_priv.tg_oportunidade_em_atendimento() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_cnpj text; b record;
begin
  if new.etapa = 'perdido' then   -- perdeu o último negócio: a liberação do gestor acaba junto
    if tg_op = 'UPDATE' and old.etapa <> 'perdido' and not exists (select 1 from public.oportunidades o where o.empresa_id = new.empresa_id and o.id <> new.id and o.etapa <> 'perdido') then
      delete from crm_priv.grupo_liberado where empresa_id = new.empresa_id;
    end if;
    return new;
  end if;
  if auth.uid() is null or crm_priv.eh_gestor() then return new; end if;
  if tg_op = 'UPDATE' and old.etapa <> 'perdido' and new.empresa_id = old.empresa_id then return new; end if;
  select e.cnpj into v_cnpj from public.empresas e where e.id = new.empresa_id;
  if v_cnpj is null or exists (select 1 from crm_priv.grupo_liberado l where l.empresa_id = new.empresa_id)
     or exists (select 1 from public.oportunidades o where o.empresa_id = new.empresa_id and o.id <> new.id and o.etapa <> 'perdido') then return new; end if;
  perform pg_advisory_xact_lock(hashtext('crm_raiz:' || left(v_cnpj, 8)));
  select * into b from crm_priv.conta_rodando(v_cnpj, new.empresa_id, new.carteira_id);
  if found then perform crm_priv.erro('cliente_em_atendimento', crm_priv.texto_conta_rodando(b.carteira_id, b.tipo)); end if;
  return new;
end $$;
drop trigger if exists crm_em_atendimento on public.oportunidades;
create trigger crm_em_atendimento before insert or update of etapa, empresa_id on public.oportunidades for each row execute function crm_priv.tg_oportunidade_em_atendimento();

-- apagar o último negócio também encerra a liberação
create or replace function crm_priv.tg_oportunidade_apagada() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.oportunidades o where o.empresa_id = old.empresa_id and o.etapa <> 'perdido') then
    delete from crm_priv.grupo_liberado where empresa_id = old.empresa_id;
  end if;
  return null;
end $$;
drop trigger if exists crm_fim_liberacao on public.oportunidades;
create trigger crm_fim_liberacao after delete on public.oportunidades for each row execute function crm_priv.tg_oportunidade_apagada();

-- apagar a empresa para recadastrar fora do grupo econômico também não
create or replace function crm_priv.tg_empresa_sai_do_grupo() returns trigger
language plpgsql security definer set search_path = '' as $$
declare b record;
begin
  if auth.uid() is null or crm_priv.eh_gestor() or old.cnpj is null then return old; end if;
  select * into b from crm_priv.conta_rodando(old.cnpj, old.id, old.carteira_id);
  if found and b.tipo = 'grupo' then perform crm_priv.erro('cliente_em_atendimento', crm_priv.texto_conta_rodando(b.carteira_id, b.tipo)); end if;
  return old;
end $$;
drop trigger if exists crm_em_atendimento_apagar on public.empresas;
create trigger crm_em_atendimento_apagar before delete on public.empresas for each row execute function crm_priv.tg_empresa_sai_do_grupo();

-- juntar num grupo em que outro executivo já tem conta rodando (ou com empresa da mesma raiz de uma conta dele): só o gestor
create or replace function crm_priv.tg_entra_no_grupo() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_cart uuid; v_outro uuid;
begin
  if auth.uid() is null or crm_priv.eh_gestor() or (tg_op = 'UPDATE' and new.grupo_id = old.grupo_id and new.empresa_id = old.empresa_id) then return new; end if;
  select x.carteira_id into v_cart from public.empresas x where x.id = new.empresa_id;
  select e.carteira_id into v_outro
    from (select left(x.cnpj, 8) as r from public.empresas x where x.cnpj is not null and (x.id = new.empresa_id
            or x.id in (select g.empresa_id from public.grupo_empresas g where g.grupo_id = new.grupo_id)) group by 1) z
    join public.empresas e on e.cnpj >= z.r || '000000' and e.cnpj <= z.r || '999999' and e.carteira_id <> v_cart
   where exists (select 1 from public.oportunidades o where o.empresa_id = e.id and o.etapa <> 'perdido') limit 1;
  if v_outro is not null then perform crm_priv.erro('cliente_em_atendimento', crm_priv.texto_conta_rodando(v_outro, 'grupo')); end if;
  return new;
end $$;
drop trigger if exists crm_entra_no_grupo on public.grupo_empresas;
create trigger crm_entra_no_grupo before insert or update on public.grupo_empresas for each row execute function crm_priv.tg_entra_no_grupo();

-- tirar a empresa do grupo econômico não serve para escapar do bloqueio: com conta rodando de outro executivo no grupo, só o gestor tira
create or replace function crm_priv.tg_grupo_em_atendimento() returns trigger
language plpgsql security definer set search_path = '' as $$
declare e record; b record;
begin
  if auth.uid() is null or crm_priv.eh_gestor() or (tg_op = 'UPDATE' and new.grupo_id = old.grupo_id and new.empresa_id = old.empresa_id) then return case tg_op when 'DELETE' then old else new end; end if;
  select x.id, x.cnpj, x.carteira_id into e from public.empresas x where x.id = old.empresa_id;
  if found and e.cnpj is not null then
    select * into b from crm_priv.conta_rodando(e.cnpj, e.id, e.carteira_id);
    if found then perform crm_priv.erro('cliente_em_atendimento', crm_priv.texto_conta_rodando(b.carteira_id, b.tipo)); end if;
  end if;
  return case tg_op when 'DELETE' then old else new end;
end $$;
drop trigger if exists crm_em_atendimento on public.grupo_empresas;
create trigger crm_em_atendimento before update or delete on public.grupo_empresas for each row execute function crm_priv.tg_grupo_em_atendimento();

revoke all on function crm_priv.conta_rodando(text, text, uuid), crm_priv.texto_conta_rodando(uuid, text), crm_priv.tg_empresa_em_atendimento(), crm_priv.tg_empresa_liberada(), crm_priv.tg_oportunidade_em_atendimento(), crm_priv.tg_grupo_em_atendimento(),
  crm_priv.tg_oportunidade_apagada(), crm_priv.tg_empresa_sai_do_grupo(), crm_priv.tg_entra_no_grupo() from public, anon, authenticated;
grant execute on function crm_priv.conta_rodando(text, text, uuid), crm_priv.texto_conta_rodando(uuid, text), crm_priv.tg_empresa_em_atendimento(), crm_priv.tg_empresa_liberada(), crm_priv.tg_oportunidade_em_atendimento(), crm_priv.tg_grupo_em_atendimento(),
  crm_priv.tg_oportunidade_apagada(), crm_priv.tg_empresa_sai_do_grupo(), crm_priv.tg_entra_no_grupo() to service_role;

-- Usuários que se cadastraram ANTES de rodar este script ganham perfil (aguardando aprovação).
insert into public.perfis (id, email, nome)
  select u.id, lower(coalesce(u.email, '')), left(coalesce(nullif(trim(u.raw_user_meta_data ->> 'nome'), ''), split_part(lower(coalesce(u.email, '')), '@', 1)), 80)
  from auth.users u on conflict (id) do nothing;
-- Fim.
