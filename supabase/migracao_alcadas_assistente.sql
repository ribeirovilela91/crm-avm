-- =====================================================================================================
-- CRM AVM – MIGRAÇÃO "Alçadas da assistente" (só o delta; produção já tem o schema anterior).
-- Cole no SQL Editor do Supabase e clique em "Run". Idempotente: pode rodar de novo sem efeito colateral.
-- O que muda:
--  * assistente cria/edita empresas, oportunidades, visitas e parceiros de QUALQUER carteira (pode_operar);
--  * gatilho crm_alcada_assistente: Ganho, % de comissão/honorário, conflito de CNPJ ficam com o gestor; o banco
--    recalcula honorário/comissões/ponderados que a assistente gravar; motivo
--    obrigatório para criar oportunidade depois de Prospecção, Perdido "Outro", cancelar visita e descartar da Lista;
--  * auditoria de tudo o que a assistente grava (antes/depois dos campos alterados) + carteira afetada + "visto";
--  * botão Cobrar nas tarefas (delegacoes.cobrancas, RPC cobrar_delegacao);
--  * RPC alteracoes_assistente / marcar_alteracoes_vistas (bloco do executivo e filtro do gestor);
--  * descartar_da_lista aceita a assistente (com motivo). Exclusões continuam só com pode_escrever (sem assistente).
-- Depois de rodar: publicar data.js / ui.js / app.css novos no site.
-- =====================================================================================================
begin;

-- ----------------------------------------------------------------------------- colunas novas
alter table public.oportunidades add column if not exists motivo_etapa_inicial text not null default '';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'oportunidades_motivo_etapa_inicial_tam') then
    alter table public.oportunidades add constraint oportunidades_motivo_etapa_inicial_tam check (length(motivo_etapa_inicial) <= 300);
  end if;
end $$;
alter table public.delegacoes add column if not exists cobrancas jsonb not null default '[]'::jsonb;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'delegacoes_cobrancas_lista') then
    alter table public.delegacoes add constraint delegacoes_cobrancas_lista check (jsonb_typeof(cobrancas) = 'array' and jsonb_array_length(cobrancas) <= 50);
  end if;
end $$;
alter table public.auditoria add column if not exists carteira_id uuid;
alter table public.auditoria add column if not exists visto_em timestamptz;
create index if not exists auditoria_assistente on public.auditoria (carteira_id, id desc) where acao like 'assistente:%';

-- ----------------------------------------------------------------------------- permissão: pode_operar
create or replace function crm_priv.pode_operar(c uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select case crm_priv.papel() when 'gestor' then true when 'assistente' then true
    when 'executivo' then c = (select auth.uid()) else false end
$$;
revoke all on function crm_priv.pode_operar(uuid) from public, anon, authenticated;
grant execute on function crm_priv.pode_operar(uuid) to authenticated;

-- ----------------------------------------------------------------------------- gatilhos
create or replace function crm_priv.tg_delegacao_nova() returns trigger
language plpgsql set search_path = '' as $$
begin
  if auth.uid() is not null and not crm_priv.eh_gestor() then
    new.status := 'aberta'; new.concluida_em := null; new.concluida_por := null; new.comentario_conclusao := ''; new.cancelada_em := null;
  end if;
  if auth.uid() is not null then new.cobrancas := '[]'::jsonb; end if;   -- cobranças só pela RPC cobrar_delegacao
  return new;
end $$;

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

revoke all on function crm_priv.tg_alcada_assistente(), crm_priv.tg_auditoria_assistente() from public, anon, authenticated;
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

-- ----------------------------------------------------------------------------- políticas (INSERT/UPDATE com pode_operar; DELETE inalterado)
do $$
declare t text;
begin
  foreach t in array array['empresas', 'visitas', 'oportunidades'] loop
    execute format('drop policy if exists %1$s_criar on public.%1$I', t);
    execute format('create policy %1$s_criar on public.%1$I for insert to authenticated with check ((select crm_priv.pode_operar(carteira_id)))', t);
    execute format('drop policy if exists %1$s_editar on public.%1$I', t);
    execute format('create policy %1$s_editar on public.%1$I for update to authenticated using ((select crm_priv.pode_operar(carteira_id))) with check ((select crm_priv.pode_operar(carteira_id)))', t);
  end loop;
end $$;
drop policy if exists parceiros_criar on public.parceiros;
create policy parceiros_criar on public.parceiros for insert to authenticated with check ((select crm_priv.papel()) in ('gestor', 'executivo', 'assistente'));
drop policy if exists parceiros_editar on public.parceiros;
create policy parceiros_editar on public.parceiros for update to authenticated
  using ((select crm_priv.eh_gestor()) or ((select crm_priv.papel()) in ('executivo', 'assistente') and criado_por = (select auth.uid())))
  with check ((select crm_priv.eh_gestor()) or ((select crm_priv.papel()) in ('executivo', 'assistente') and criado_por = (select auth.uid())));

-- ----------------------------------------------------------------------------- RPC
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

revoke all on function public.descartar_da_lista(text, text[], text), public.cobrar_delegacao(text, text),
  public.alteracoes_assistente(uuid, boolean, int), public.marcar_alteracoes_vistas(bigint) from public, anon;
grant execute on function public.descartar_da_lista(text, text[], text), public.cobrar_delegacao(text, text),
  public.alteracoes_assistente(uuid, boolean, int), public.marcar_alteracoes_vistas(bigint) to authenticated, service_role;

commit;
-- Fim. Conferir: select proname from pg_proc where proname in ('pode_operar', 'tg_alcada_assistente', 'cobrar_delegacao', 'alteracoes_assistente');
