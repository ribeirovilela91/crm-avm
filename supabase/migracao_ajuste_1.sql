-- Ajuste 1: "Todas as listas" sem reler a base inteira (contagem pronta + índice na ordem da tela).
-- Só acrescenta: uma tabela interna de contagem, seus gatilhos, um índice e a nova versão de 3 funções. Não altera nem apaga cadastro.
-- Pode rodar de novo sem problema. Enquanto roda (alguns segundos), a consulta às listas continua; importar/gravar nas listas espera.
-- Publique o site logo depois: a resposta com "mais de 2.000" só é mostrada certa pela versão nova da tela.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '180s';
lock table public.listas_empresas in share row exclusive mode;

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
revoke all on function crm_priv.tg_listas_contagem() from public, anon, authenticated;
grant execute on function crm_priv.tg_listas_contagem() to service_role;
-- estatísticas: o banco escolhe melhor o caminho quando conhece os nomes mais comuns
analyze public.listas_empresas;
analyze crm_priv.listas_contagem;
commit;
