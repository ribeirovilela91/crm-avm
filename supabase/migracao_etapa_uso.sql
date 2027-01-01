-- Etapa uso: lead rápido (empresa sem CNPJ), endereço, último contato e prazo do primeiro contato na distribuição.
-- Só acrescenta: 3 colunas, 1 função nova, 3 gatilhos e a nova versão de 4 funções; o CNPJ deixa de ser obrigatório no cadastro.
-- Não altera nem apaga cadastro. Pode rodar de novo sem problema. O site anterior continua funcionando com ela.
-- Rode ANTES de publicar o site novo.
begin;
set local lock_timeout = '5s';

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

-- Último contato de verdade fora de visita (próxima ação cumprida): data e o que foi feito. É o que tira o negócio de "parado".
alter table public.oportunidades add column if not exists ultimo_contato_em date;
alter table public.oportunidades add column if not exists ultimo_contato text not null default '';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'oportunidades_ultimo_contato_tam') then
    alter table public.oportunidades add constraint oportunidades_ultimo_contato_tam check (length(ultimo_contato) <= 200);
  end if;
end $$;

-- distribuição com prazo do primeiro contato (a função anterior é trocada pela nova, que aceita as mesmas chamadas)
drop function if exists public.distribuir_da_lista(text, text[], uuid, text);
create or replace function public.distribuir_da_lista(p_lista text, p_cnpjs text[], p_carteira uuid, p_tese text default 'Revisão geral', p_prazo date default null) returns jsonb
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
revoke all on function public.distribuir_da_lista(text, text[], uuid, text, date) from public, anon;
grant execute on function public.distribuir_da_lista(text, text[], uuid, text, date) to authenticated, service_role;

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
drop trigger if exists crm_empresa_lista_status_cnpj on public.empresas;
create trigger crm_empresa_lista_status_cnpj after update of cnpj on public.empresas for each row
  when (old.cnpj is null and new.cnpj is not null) execute function crm_priv.tg_empresa_lista_status();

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

notify pgrst, 'reload schema';
commit;
