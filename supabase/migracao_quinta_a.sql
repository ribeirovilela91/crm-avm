-- =====================================================================================================
-- CRM AVM – MIGRAÇÃO "Quinta A": matriz e filiais, todas as listas numa tela só.
-- Só o delta: produção já tem a busca de prospect (migracao_busca_prospect.sql). Cole no SQL Editor do Supabase e clique em "Run".
-- Troca o corpo de buscar_lista e municipios_lista (mesma assinatura) para a empresa repetida mostrar a situação real.
-- Idempotente e só aditiva: pode rodar de novo. Não altera nem apaga empresa, oportunidade ou lista existente. Não cria índice em listas_empresas.
-- Rodar ANTES de publicar o site novo. O site antigo continua funcionando com ela.
-- =====================================================================================================
begin;
set local lock_timeout='5s';   -- se alguém estiver gravando, desiste em 5 s em vez de travar o CRM (é só rodar de novo)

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

-- ----------------------------------------------------------------------------- "Todas as listas"
-- Mesmos filtros de buscar_lista, em todas as listas, sem repetir CNPJ. Situação: vale a de qualquer lista em que a empresa esteja.
-- lista_id de cada item = a lista onde a ação deve ser feita (onde está a situação; senão, a da linha mostrada).
-- Por nome: pelo menos uma palavra com 3+ letras; "ltda", "me", "brasil" etc. não contam (varreriam a base inteira) -> {total: 0, itens: [], curto: true}.
create or replace function public.buscar_listas(p_uf text default null, p_municipio text default null, p_regimes text[] default null, p_porte text default null,
  p_texto text default null, p_status text default null, p_limite int default 50, p_offset int default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_w text := 'true'; v_de text; v_lim int := least(greatest(coalesce(p_limite, 50), 1), 500); v_off int := greatest(coalesce(p_offset, 0), 0);
  v_total int; v_ord text; v_inv boolean; v_n int; w text; v_nb text := 'crm_priv.norm_busca(e.razao_social || '' '' || e.nome_fantasia)'; v_dig text; v_pal text[]; j jsonb;
  c_st text := 'st as materialized (select distinct on (s.cnpj) s.cnpj, s.lista_id, s.status, s.carteira_id from public.listas_status s order by s.cnpj, (s.status = ''distribuida'') desc, s.em desc)';
  c_itens text := 'select coalesce(jsonb_agg(to_jsonb(e) || jsonb_build_object(''lista_id'', coalesce(st.lista_id, e.lista_id), ''status'', st.status, ''carteira_id'', st.carteira_id)
      order by e.municipio collate "C", e.razao_social collate "C", e.cnpj collate "C"), ''[]''::jsonb)
    from pag join public.listas_empresas e on e.lista_id = pag.lista_id and e.cnpj = pag.cnpj left join st on st.cnpj = e.cnpj';
begin
  if not crm_priv.ve_tudo() then perform crm_priv.erro('listas_so_gestor_assistente', 'Listas: só gestor e assistente.'); end if;
  -- "= any(todas as listas)" deixa usar os índices que começam pela lista (município, UF, regime)
  if p_uf is not null or p_municipio is not null then v_w := v_w || format(' and e.lista_id = any (%L::text[])', array(select l.id from public.listas l)); end if;
  if p_uf is not null then v_w := v_w || format(' and e.uf = %L', upper(p_uf)); end if;
  if p_municipio is not null then v_w := v_w || format(' and e.municipio = %L', upper(p_municipio)); end if;
  if p_regimes is not null then v_w := v_w || format(' and e.regime_tributario = any (%L::text[])', p_regimes); end if;
  if p_porte is not null then v_w := v_w || format(' and e.porte = %L', p_porte); end if;
  v_dig := regexp_replace(coalesce(p_texto, ''), '\D', '', 'g');
  if crm_priv.norm_busca(p_texto) ~ '[a-z]' then
    v_pal := array(select x from regexp_split_to_table(crm_priv.norm_busca(left(p_texto, 80)), ' ') with ordinality t(x, n)
      where x <> all (array['ltda','ltd','eireli','me','mei','epp','sa','s','a','o','e','de','da','do','das','dos','em','cia','brasil']) group by x order by min(n) limit 6);
    if not exists (select 1 from unnest(v_pal) x where length(x) >= 3) then return '{"total": 0, "itens": [], "curto": true}'; end if;
    foreach w in array v_pal loop v_w := v_w || format(' and %s like %L', v_nb, '%' || w || '%'); end loop;
  elsif v_dig <> '' then v_w := v_w || format(' and e.cnpj like %L', left(v_dig, 14) || '%');
  elsif btrim(coalesce(p_texto, '')) <> '' then return '{"total": 0, "itens": [], "curto": true}'; end if;
  if p_status = 'livre' then v_w := v_w || ' and not exists (select 1 from st where st.cnpj = e.cnpj)';
  elsif p_status is not null then v_w := v_w || format(' and exists (select 1 from st where st.cnpj = e.cnpj and st.status = %L)', p_status); end if;
  v_de := ' from public.listas_empresas e where ' || v_w || ' and not exists (select 1 from crm_priv.listas_repetidas r where r.cnpj = e.cnpj and r.lista_id = e.lista_id)';
  if crm_priv.norm_busca(p_texto) ~ '[a-z]' then   -- por nome: uma passada só (conferir o nome é a parte cara)
    execute 'with ' || c_st || ', m as materialized (select e.lista_id, e.cnpj, e.municipio, e.razao_social' || v_de || '),
      pag as (select * from m e order by e.municipio collate "C", e.razao_social collate "C", e.cnpj collate "C"' || format(' limit %s offset %s', v_lim, v_off) || ')
      select jsonb_build_object(''total'', (select count(*) from m), ''itens'', (' || c_itens || '))' into j;
    return j;
  end if;
  execute 'with ' || c_st || ' select count(*)' || v_de into v_total;
  -- da metade para o fim, ordena ao contrário: a última página custa o mesmo que a primeira
  v_inv := v_off > v_total / 2; v_n := least(v_lim, greatest(v_total - v_off, 0));
  v_ord := case when v_inv then 'e.municipio collate "C" desc, e.razao_social collate "C" desc, e.cnpj collate "C" desc' else 'e.municipio collate "C", e.razao_social collate "C", e.cnpj collate "C"' end;
  execute 'with ' || c_st || ', pag as (select e.lista_id, e.cnpj' || v_de || ' order by ' || v_ord || format(' limit %s offset %s', v_n, case when v_inv then greatest(v_total - v_off - v_n, 0) else v_off end) || ')
    ' || c_itens into j;
  return jsonb_build_object('total', v_total, 'itens', j);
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

-- cidades de um estado, somando todas as listas (sem repetir empresa)
create or replace function public.municipios_listas(p_uf text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare j jsonb; v_l text[] := array(select id from public.listas);
begin
  if not crm_priv.ve_tudo() then perform crm_priv.erro('listas_so_gestor_assistente', 'Listas: só gestor e assistente.'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('municipio', x.municipio, 'total', x.n) order by x.municipio), '[]'::jsonb) into j
    from (select e.municipio, count(*) as n from public.listas_empresas e where e.lista_id = any (v_l) and e.uf = upper(p_uf)
      and not exists (select 1 from crm_priv.listas_repetidas r where r.cnpj = e.cnpj and r.lista_id = e.lista_id) group by 1) x;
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
    'total', (select count(*) from public.listas_empresas) - (select count(*) from crm_priv.listas_repetidas),
    'distribuidas', (select count(*) from st where dist), 'descartadas', (select count(*) from st where not dist),
    'comProposta', (select count(distinct empresa_id) from ops where etapa in ('apresentacao', 'negociacao', 'ganho') or historico @> '[{"etapa":"apresentacao"}]'),
    'contratos', (select count(*) from ops where etapa = 'ganho'),
    'honorarioFechado', (select coalesce(sum(honorario_estimado), 0) from ops where etapa = 'ganho'),
    'mensalFechado', (select coalesce(sum(valor_mensal), 0) from ops where etapa = 'ganho'),
    'porExecutivo', (select coalesce(jsonb_object_agg(carteira_id, n), '{}'::jsonb) from (select carteira_id, count(*) n from emps group by 1) x)) into j;
  return j;
end $$;

revoke all on function crm_priv.nome_carteira(uuid), crm_priv.matriz_do_cnpj(text), crm_priv.recalcular_repetidas(text[]), crm_priv.tg_repetidas_ins(), crm_priv.tg_repetidas_del() from public, anon, authenticated;
grant execute on function crm_priv.nome_carteira(uuid), crm_priv.matriz_do_cnpj(text), crm_priv.recalcular_repetidas(text[]), crm_priv.tg_repetidas_ins(), crm_priv.tg_repetidas_del() to service_role;
revoke all on function public.empresas_do_grupo(text, int), public.contar_filiais(), public.checar_grupo_cnpj(text, text, uuid),
  public.buscar_listas(text, text, text[], text, text, text, int, int), public.municipios_listas(text), public.indicadores_listas() from public, anon;
grant execute on function public.empresas_do_grupo(text, int), public.contar_filiais(), public.checar_grupo_cnpj(text, text, uuid),
  public.buscar_listas(text, text, text[], text, text, text, int, int), public.municipios_listas(text), public.indicadores_listas() to authenticated, service_role;

-- ----------------------------------------------------------------------------- busca do cadastro: matriz primeiro e a matriz de cada filial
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
revoke all on function public.buscar_prospect(text, int) from public, anon;
grant execute on function public.buscar_prospect(text, int) to authenticated, service_role;

notify pgrst, 'reload schema';
commit;
