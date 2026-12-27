-- =====================================================================================================
-- CRM AVM – MIGRAÇÃO "Busca de prospect e importação de listas".
-- Só o delta: produção já tem o schema com Produtos (0ddca98). Cole no SQL Editor do Supabase e clique em "Run".
-- Idempotente: pode rodar de novo. Não altera nem apaga empresa, oportunidade ou lista existente.
-- Rodar ANTES de publicar o site novo (data.js, ui.js, app.css). O site antigo continua funcionando com ela.
-- =====================================================================================================
begin;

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
-- -> {itens: [{cnpj, razaoSocial, nomeFantasia, municipio, uf, regimeTributario, matrizFilial, listaId, descartada, conflito}], mais, curto}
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
    ord as (select u.*, row_number() over (order by (u.nb like $1 || '%%') desc, (' ' || u.nb like '%% ' || $1 || '%%') desc,
                                           (upper(u.matriz_filial) = 'MATRIZ') desc, u.razao_social, u.cnpj) as n from unico u)
    select jsonb_build_object('curto', false, 'mais', (select count(*) > $2 from ord), 'itens', coalesce(jsonb_agg(jsonb_build_object(
      'cnpj', o.cnpj, 'razaoSocial', o.razao_social, 'nomeFantasia', o.nome_fantasia, 'municipio', o.municipio, 'uf', o.uf,
      'regimeTributario', o.regime_tributario, 'matrizFilial', o.matriz_filial, 'listaId', o.lista_id,
      'descartada', exists (select 1 from public.listas_status s where s.lista_id = o.lista_id and s.cnpj = o.cnpj and s.status = 'descartada'),
      'conflito', public.checar_conflito_cnpj(o.cnpj)) order by o.n), '[]'::jsonb))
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

notify pgrst, 'reload schema';
commit;
