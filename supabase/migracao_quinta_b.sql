-- =====================================================================================================
-- CRM AVM – MIGRAÇÃO "Quinta B": grupo econômico manual e tarefas administrativas do gestor.
-- Rodar DEPOIS de migracao_quinta_a.sql. Cole no SQL Editor do Supabase e clique em "Run".
-- Idempotente e só aditiva: cria 3 tabelas novas; não altera nem apaga nada do que existe. O site sem o pacote B continua funcionando.
-- =====================================================================================================
begin;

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

notify pgrst, 'reload schema';
commit;
