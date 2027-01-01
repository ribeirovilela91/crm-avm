-- Cliente em atendimento: bloqueia cadastro e negócio novo quando o CNPJ, a matriz/filial ou o grupo econômico já roda com outro executivo.
-- Só acrescenta: uma tabela interna, 9 funções e 7 gatilhos, e troca 2 funções. Não altera nem apaga cadastro. Pode rodar de novo.
-- Banco primeiro, site logo depois (a tela antiga continua funcionando e mostra o texto do bloqueio ao salvar).
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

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

-- a checagem do CNPJ passa a dizer também se está bloqueado: {..., bloqueado, tipo, atende, texto}. O executivo recebe só o nome de quem atende.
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

notify pgrst, 'reload schema';
commit;
