-- Limpeza única da planilha `public.apostas`.
-- Rode no SQL Editor do Supabase. Mantém a linha de menor id
-- e apaga cópias idênticas (fixture + mercado + odd + stake,
-- ou jogo + mercado + odd + stake quando não há fixture).
-- Também aceita o Método U e o Método F na coluna `metodo`.

update public.apostas
set metodo = case
  when metodo is null or btrim(metodo) = '' then metodo
  when upper(btrim(metodo)) in ('U', 'METODO U', 'MÉTODO U')
    or metodo ilike 'método u%'
    or metodo ilike 'metodo u%'
    or metodo ilike '%sniper xg%' then 'U'
  when upper(btrim(metodo)) in ('F', 'METODO F', 'MÉTODO F')
    or metodo ilike '%tiro curto%' then 'F'
  when upper(btrim(metodo)) in ('A+', 'METODO A+', 'MÉTODO A+')
    or metodo ilike 'método a+%'
    or metodo ilike 'metodo a+%' then 'A+'
  when upper(btrim(metodo)) in ('A', 'METODO A', 'MÉTODO A')
    or metodo ilike 'método a %'
    or metodo ilike 'metodo a %'
    or metodo ilike 'método a(%'
    or metodo ilike 'metodo a(%' then 'A'
  when upper(btrim(metodo)) in ('B', 'METODO B', 'MÉTODO B')
    or metodo ilike 'método b%'
    or metodo ilike 'metodo b%' then 'B'
  when upper(btrim(metodo)) in ('ABAFA', 'ABAFA FINAL')
    or metodo ilike 'abafa%' then 'ABAFA'
  when upper(btrim(metodo)) = 'MANUAL'
    or metodo ilike '%fora de padrão%'
    or metodo ilike '%fora de padrao%' then 'MANUAL'
  else metodo
end
where metodo is not null;

do $$
declare
  restricao record;
begin
  for restricao in
    select c.conname
    from pg_constraint c
    join pg_class t on t.oid = c.conrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'apostas'
      and c.contype = 'c'
      and pg_get_constraintdef(c.oid) ilike '%metodo%'
  loop
    execute format('alter table public.apostas drop constraint %I', restricao.conname);
  end loop;
end $$;

do $$
begin
  if not exists (
    select 1
    from public.apostas
    where metodo is not null
      and btrim(metodo) <> ''
      and upper(btrim(metodo)) not in ('A+', 'A', 'B', 'F', 'U', 'U28', 'L', 'ABAFA', 'MANUAL')
  ) then
    alter table public.apostas
      drop constraint if exists apostas_metodo_check;
    alter table public.apostas
      add constraint apostas_metodo_check
      check (
        metodo is null
        or btrim(metodo) = ''
        or upper(btrim(metodo)) in ('A+', 'A', 'B', 'F', 'U', 'U28', 'L', 'ABAFA', 'MANUAL')
      );
  end if;
end $$;

with duplicadas as (
  select
    id,
    row_number() over (
      partition by
        coalesce(fixture_id, 0),
        lower(regexp_replace(coalesce(mercado, ''), '\s+', ' ', 'g')),
        coalesce(odd, -1),
        coalesce(stake, -1),
        case
          when fixture_id is null then lower(regexp_replace(regexp_replace(coalesce(jogo, ''), '\s+vs\.?\s+', ' x ', 'gi'), '\s+', ' ', 'g'))
          else ''
        end
      order by id
    ) as ordem
  from public.apostas
  where coalesce(mercado, '') not in ('__aporte__', '__shadow_lab__')
    and coalesce(jogo, '') not in ('__aporte__', '__shadow_lab__')
)
delete from public.apostas
where id in (select id from duplicadas where ordem > 1);

delete from public.apostas fantasma
using public.apostas original
where fantasma.id <> original.id
  and fantasma.stake is null
  and original.stake is not null
  and lower(regexp_replace(coalesce(fantasma.mercado, ''), '\s+', ' ', 'g'))
    = lower(regexp_replace(coalesce(original.mercado, ''), '\s+', ' ', 'g'))
  and fantasma.odd is not distinct from original.odd
  and coalesce(fantasma.mercado, '') not in ('__aporte__', '__shadow_lab__')
  and coalesce(fantasma.jogo, '') not in ('__aporte__', '__shadow_lab__')
  and (
    (fantasma.fixture_id is not null and fantasma.fixture_id = original.fixture_id)
    or (
      fantasma.fixture_id is null
      and lower(regexp_replace(regexp_replace(coalesce(fantasma.jogo, ''), '\s+vs\.?\s+', ' x ', 'gi'), '\s+', ' ', 'g'))
        = lower(regexp_replace(regexp_replace(coalesce(original.jogo, ''), '\s+vs\.?\s+', ' x ', 'gi'), '\s+', ' ', 'g'))
    )
  );
