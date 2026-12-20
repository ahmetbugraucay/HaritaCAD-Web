-- HaritaCAD Cloud — Supabase Auth / 30-Day Free Trial / AI Quota Schema
-- Run this SQL inside Supabase SQL Editor when launching the cloud backend.

create table if not exists public.plans (
  id text primary key,
  name text not null,
  trial_days integer not null default 0,
  monthly_ai_quota integer not null default 100,
  price_try integer not null default 0,
  is_active boolean not null default true
);

insert into public.plans (id, name, trial_days, monthly_ai_quota, price_try, is_active) values
  ('beta_trial', 'Erken Erişim Beta (30 Gün)', 30, 100, 0, true),
  ('pro_monthly', 'Bireysel Pro', 0, 1000, 0, false),
  ('office_monthly', 'Büro & LİHKAB', 0, 5000, 0, false)
on conflict (id) do nothing;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  company text,
  created_at timestamptz not null default now()
);

create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  plan_id text not null references public.plans(id),
  status text not null default 'trialing' check (status in ('trialing', 'active', 'expired', 'canceled')),
  trial_ends_at timestamptz not null default (now() + interval '30 days'),
  ai_quota_limit integer not null default 100,
  ai_quota_used integer not null default 0,
  -- Future payment provider fields (iyzico / PayTR)
  payment_provider text,
  external_subscription_id text,
  updated_at timestamptz not null default now()
);

create table if not exists public.ai_usage_logs (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  prompt_chars integer not null default 0,
  response_chars integer not null default 0,
  model text not null default 'gemini-2.5-flash',
  app_version text,
  created_at timestamptz not null default now()
);

-- Enable Row Level Security (users can only view their own profile & quota)
alter table public.profiles enable row level security;
alter table public.subscriptions enable row level security;
alter table public.ai_usage_logs enable row level security;

create policy "Users view own profile" on public.profiles
  for select using (auth.uid() = id);
create policy "Users update own profile" on public.profiles
  for update using (auth.uid() = id);

create policy "Users view own subscription" on public.subscriptions
  for select using (auth.uid() = user_id);

create policy "Users view own ai logs" on public.ai_usage_logs
  for select using (auth.uid() = user_id);

-- Automatic 30-day free trial + 100 AI credits on signup
create or replace function public.handle_new_haritacad_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)))
  on conflict (id) do nothing;

  insert into public.subscriptions (user_id, plan_id, status, trial_ends_at, ai_quota_limit, ai_quota_used)
  values (new.id, 'beta_trial', 'trialing', now() + interval '30 days', 100, 0)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created_haritacad on auth.users;
create trigger on_auth_user_created_haritacad
  after insert on auth.users
  for each row execute procedure public.handle_new_haritacad_user();

-- Atomic quota decrement helper (called by ai-proxy Edge Function via service_role)
create or replace function public.consume_ai_quota(p_user_id uuid)
returns table (allowed boolean, remaining integer, reason text, trial_ends_at timestamptz)
language plpgsql
security definer set search_path = public
as $$
declare
  sub public.subscriptions%rowtype;
begin
  select * into sub from public.subscriptions where user_id = p_user_id for update;
  if not found then
    return query select false, 0, 'Abonelik kaydı bulunamadı.', null::timestamptz;
    return;
  end if;

  if sub.status = 'trialing' and now() > sub.trial_ends_at then
    update public.subscriptions set status = 'expired', updated_at = now() where user_id = p_user_id;
    return query select false, 0, '30 günlük ücretsiz deneme süreniz sona erdi.', sub.trial_ends_at;
    return;
  end if;

  if sub.status not in ('trialing', 'active') then
    return query select false, 0, 'Aktif deneme veya aboneliğiniz bulunmuyor.', sub.trial_ends_at;
    return;
  end if;

  if sub.ai_quota_used >= sub.ai_quota_limit then
    return query select false, 0, 'AI sorgu kotanız doldu.', sub.trial_ends_at;
    return;
  end if;

  update public.subscriptions
  set ai_quota_used = ai_quota_used + 1, updated_at = now()
  where user_id = p_user_id
  returning * into sub;

  return query select true, (sub.ai_quota_limit - sub.ai_quota_used), 'ok', sub.trial_ends_at;
end;
$$;

-- Beta Feedback submissions (optional anonymous or authenticated)
create table if not exists public.beta_feedback (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete set null,
  email text,
  category text not null default 'Oneri',
  message text not null,
  app_version text,
  created_at timestamptz not null default now()
);

alter table public.beta_feedback enable row level security;
create policy "Anyone can submit beta feedback" on public.beta_feedback
  for insert with check (true);

