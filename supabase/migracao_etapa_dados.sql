-- Etapa dados: histórico de alterações, exclusão segura de empresa, tela "Excluídos" e atualização só do que mudou.
-- Só acrescenta (1 coluna e 4 índices na auditoria, 1 tabela interna, funções e gatilhos). Não altera nem apaga cadastro. Pode rodar de novo.
-- Rode ANTES de publicar o site novo. Se der "lock timeout", alguém estava gravando: é só rodar de novo.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '180s';

-- exclusão em conjunto (excluir_empresa): o mesmo lote marca tudo o que saiu junto
alter table public.auditoria add column if not exists lote uuid;
-- exclusões passam a guardar o lote
create or replace function crm_priv.tg_auditoria() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.auditoria (por, tabela, registro_id, acao, dados, lote)
  values (auth.uid(), tg_table_name, coalesce(to_jsonb(old) ->> 'id', ''), 'excluir', to_jsonb(old), nullif(current_setting('crm.lote', true), '')::uuid);
  return old;
end $$;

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
commit;
