-- =====================================================================================================
-- CRM AVM – MIGRAÇÃO "Produtos" (cadastro de produtos/teses, vários produtos e vários participantes por oportunidade).
-- Só o delta: produção já tem o schema com as alçadas da assistente. Cole no SQL Editor do Supabase e clique em "Run".
-- Idempotente: pode rodar de novo (não duplica produtos, itens nem participantes).
-- O que faz:
--  * tabelas teses (produtos, com âmbito e regimes), oportunidade_teses e oportunidade_participantes, com RLS e auditoria;
--  * valores da oportunidade passam a ser derivados dos produtos e participantes (gatilho crm_derivados);
--  * RPC salvar_oportunidade (cria/edita com produtos e participantes numa transação);
--  * distribuir_da_lista usa o cadastro de produtos; carimbo aceita recálculo interno sem mexer em atualizado_em;
--  * MIGRA cada oportunidade existente para 1 produto (a tese atual) e os 3 participantes atuais (parceiro, sub, indicador).
-- Depois de rodar: publicar o site novo (data.js, ui.js, relatorios.js, index.html, app.css, demo.js).
-- =====================================================================================================
begin;

-- cópia de segurança das oportunidades antes da migração (fica no schema crm_priv, fora da API)
create table if not exists crm_priv.bkp_oportunidades_pre_teses as select * from public.oportunidades;
revoke all on crm_priv.bkp_oportunidades_pre_teses from public, anon, authenticated;

-- ----------------------------------------------------------------------------- funções alteradas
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


-- ----------------------------------------------------------------------------- tabelas, gatilhos, RLS e RPC novos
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
    'data_fechamento', 'data_perda', 'motivo_perda', 'motivo_perda_texto', 'proxima_acao', 'proxima_acao_data', 'observacoes', 'motivo_etapa_inicial'];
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

-- ----------------------------------------------------------------------------- RPC alteradas
create or replace function public.distribuir_da_lista(p_lista text, p_cnpjs text[], p_carteira uuid, p_tese text default 'Revisão geral') returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_cnpj text; st record; it public.listas_empresas; l public.listas; v_emp text; v_op text; v_reg text; v_nome text;
  criadas jsonb := '[]'::jsonb; puladas jsonb := '[]'::jsonb; e record; v_tese record;
begin
  if not crm_priv.eh_gestor() then perform crm_priv.erro('listas_so_gestor', 'Só o gestor distribui empresas das listas.'); end if;
  select * into l from public.listas where id = p_lista;
  if not found then perform crm_priv.erro('nao_encontrado', 'Lista não encontrada.', 'P0002'); end if;
  if not exists (select 1 from public.carteiras where id = p_carteira and ativo) then perform crm_priv.erro('carteira_invalida', 'Escolha o executivo.', '22023'); end if;
  select * into v_tese from public.teses where (id = p_tese or lower(nome) = lower(btrim(coalesce(p_tese, '')))) and ativo order by (id = p_tese) desc limit 1;
  if not found then perform crm_priv.erro('tese_invalida', 'Tese inválida ou desativada.', '22023'); end if;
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
      insert into public.oportunidades (carteira_id, empresa_id, titulo, etapa, probabilidade)
      values (p_carteira, v_emp, left(v_tese.nome || ' – ' || coalesce(nullif(it.nome_fantasia, ''), v_nome), 120), 'prospeccao', 5)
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


-- ----------------------------------------------------------------------------- dados: cada oportunidade vira 1 produto + participantes
-- (sem mexer em atualizado_em/atualizado_por: recálculo interno com crm.sem_carimbo)
select set_config('crm.sem_carimbo', 'on', true);
insert into public.oportunidade_teses (oportunidade_id, carteira_id, tese_id, credito_estimado, honorario_pct, honorario_manual, honorario_estimado, valor_mensal)
  select o.id, o.carteira_id, coalesce((select s.id from public.teses s where lower(s.nome) = lower(o.tese) limit 1), 'outro'),
         o.credito_estimado, o.honorario_pct,
         -- honorário gravado diferente da fórmula (ex.: Ganho com valor fechado) vira manual: nenhum valor muda na migração
         o.honorario_manual or o.honorario_estimado is distinct from round(o.credito_estimado * o.honorario_pct / 100, 2),
         o.honorario_estimado, o.valor_mensal
  from public.oportunidades o
  where not exists (select 1 from public.oportunidade_teses t where t.oportunidade_id = o.id);
insert into public.oportunidade_participantes (oportunidade_id, carteira_id, parceiro_id, papel, comissao_pct, ordem)
  select o.id, o.carteira_id, x.pid, x.papel, x.pct, 0
  from public.oportunidades o
  cross join lateral (values (o.parceiro_id, 'parceiro', o.comissao_parceiro_pct), (o.subparceiro_id, 'subparceiro', o.comissao_subparceiro_pct),
                             (o.indicador_id, 'indicador', o.comissao_indicador_pct)) as x(pid, papel, pct)
  where x.pid is not null
    and not exists (select 1 from public.oportunidade_participantes p where p.oportunidade_id = o.id and p.parceiro_id = x.pid and p.papel = x.papel);
update public.oportunidades set atualizado_em = atualizado_em;   -- recalcula os derivados de todas
select set_config('crm.sem_carimbo', 'off', true);

-- ----------------------------------------------------------------------------- tempo real
do $$
declare t text;
begin
  foreach t in array array['teses', 'oportunidade_teses', 'oportunidade_participantes'] loop
    if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
       and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

commit;
-- Conferir (deve dar 0 linhas): select o.id from public.oportunidades o join crm_priv.bkp_oportunidades_pre_teses b using (id)
--   where (o.credito_estimado, o.honorario_estimado, o.valor_mensal, o.comissao_total_estimada) is distinct from (b.credito_estimado, b.honorario_estimado, b.valor_mensal, b.comissao_total_estimada);
-- Conferir: select count(*) from public.oportunidades o where not exists (select 1 from public.oportunidade_teses t where t.oportunidade_id = o.id);  -- deve dar 0
