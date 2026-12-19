-- Live2D Instant SaaS schema, RLS policies, and Storage buckets
-- Apply to a dedicated Supabase project (do not expose service_role in clients).

-- 1. User credit balances (server-managed; clients can only read their own row)
create table if not exists public.user_credits (
  user_id uuid primary key references auth.users (id) on delete cascade,
  balance integer not null default 0 check (balance >= 0),
  updated_at timestamptz not null default now()
);

alter table public.user_credits enable row level security;

create policy "user_credits_select_own"
  on public.user_credits
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

-- 2. Immutable credit transaction ledger (owner read-only)
create table if not exists public.credit_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  delta integer not null,
  reason text not null,
  reference_id text,
  created_at timestamptz not null default now()
);

create index if not exists credit_transactions_user_created_idx
  on public.credit_transactions (user_id, created_at desc);

alter table public.credit_transactions enable row level security;

create policy "credit_transactions_select_own"
  on public.credit_transactions
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

-- 3. Character generation jobs
create table if not exists public.character_jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  character_name text not null check (char_length(character_name) between 1 and 80),
  master_path text not null,
  pack_url text,
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'completed', 'failed')),
  cost_credits integer not null default 1 check (cost_credits >= 0),
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists character_jobs_user_created_idx
  on public.character_jobs (user_id, created_at desc);

create index if not exists character_jobs_status_idx
  on public.character_jobs (status)
  where status in ('pending', 'processing');

alter table public.character_jobs enable row level security;

create policy "character_jobs_select_own"
  on public.character_jobs
  for select
  to authenticated
  using ((select auth.uid()) = user_id);

create policy "character_jobs_insert_own"
  on public.character_jobs
  for insert
  to authenticated
  with check (
    (select auth.uid()) = user_id
    and status = 'pending'
    and pack_url is null
    and error_message is null
  );

-- 4. Updated_at trigger helper
create or replace function public.set_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_user_credits_updated_at on public.user_credits;
create trigger trg_user_credits_updated_at
  before update on public.user_credits
  for each row execute function public.set_updated_at();

drop trigger if exists trg_character_jobs_updated_at on public.character_jobs;
create trigger trg_character_jobs_updated_at
  before update on public.character_jobs
  for each row execute function public.set_updated_at();

-- 5. Storage buckets: private master uploads + generated character packs
insert into storage.buckets (id, name, public)
values
  ('character-masters', 'character-masters', false),
  ('character-packs', 'character-packs', true)
on conflict (id) do nothing;

-- Owner-scoped upload/read for character-masters: path format `<user_id>/<filename>`
create policy "masters_select_own"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'character-masters'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "masters_insert_own"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'character-masters'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "masters_update_own"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'character-masters'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'character-masters'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "masters_delete_own"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'character-masters'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- Public read for generated character packs; writes reserved for service_role Edge Function
create policy "packs_public_read"
  on storage.objects
  for select
  to anon, authenticated
  using (bucket_id = 'character-packs');

-- 6. Private schema for privileged credit mutation (never callable by anon/authenticated)
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create or replace function private.consume_credits(
  p_user_id uuid,
  p_amount integer,
  p_reason text,
  p_reference_id text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new_balance integer;
begin
  if p_amount <= 0 then
    raise exception 'amount must be positive';
  end if;

  update public.user_credits
  set balance = balance - p_amount
  where user_id = p_user_id and balance >= p_amount
  returning balance into v_new_balance;

  if v_new_balance is null then
    raise exception 'insufficient_credits';
  end if;

  insert into public.credit_transactions (user_id, delta, reason, reference_id)
  values (p_user_id, -p_amount, p_reason, p_reference_id);

  return v_new_balance;
end;
$$;

create or replace function private.grant_credits(
  p_user_id uuid,
  p_amount integer,
  p_reason text,
  p_reference_id text default null
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_new_balance integer;
begin
  if p_amount <= 0 then
    raise exception 'amount must be positive';
  end if;

  insert into public.user_credits (user_id, balance)
  values (p_user_id, p_amount)
  on conflict (user_id) do update
    set balance = public.user_credits.balance + excluded.balance
  returning balance into v_new_balance;

  insert into public.credit_transactions (user_id, delta, reason, reference_id)
  values (p_user_id, p_amount, p_reason, p_reference_id);

  return v_new_balance;
end;
$$;

revoke all on function private.consume_credits(uuid, integer, text, text) from public, anon, authenticated;
revoke all on function private.grant_credits(uuid, integer, text, text) from public, anon, authenticated;
