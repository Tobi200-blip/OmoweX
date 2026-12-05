-- Parent phone + PIN sign-in.
-- An admin makes an invite link for a parent; the parent opens it and chooses a 6-digit PIN; after that
-- they sign in with phone number + PIN. Costs nothing (no SMS). Tokens are stored hashed, single use, 7 days.
create table if not exists parent_invites (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references schools(id),
  user_id     uuid not null,
  token_hash  text not null unique,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  created_at  timestamptz not null default now(),
  foreign key (user_id, school_id) references users (id, school_id) on delete cascade
);
create index if not exists parent_invites_user_idx on parent_invites (school_id, user_id);
alter table parent_invites enable row level security;
create policy tenant_isolation on parent_invites using (school_id = app_school_id()) with check (school_id = app_school_id());
revoke all on parent_invites from app_user;
grant select, insert, update, delete on parent_invites to app_user;

-- Brute-force protection for PIN sign-in: 5 wrong PINs lock the account for 15 minutes.
alter table users add column if not exists pin_failed int not null default 0;
alter table users add column if not exists pin_locked_until timestamptz;
alter table users add column if not exists pin_set boolean not null default false;

-- Pre-tenant lookups (security definer, because nobody is signed in yet).
create or replace function invite_lookup(p_hash text)
returns table (i_school_id uuid, i_user_id uuid, i_name text, i_school text)
language sql stable security definer set search_path = public as $$
  select i.school_id, i.user_id, u.full_name, s.name
  from parent_invites i
  join users u on u.id = i.user_id and u.school_id = i.school_id
  join schools s on s.id = i.school_id
  where i.token_hash = p_hash and i.used_at is null and i.expires_at > now()
    and u.is_active and u.role = 'parent' and u.auth_user_id is not null
$$;

-- Marks the invite used and returns who it was for. Atomic: a second call with the same token returns nothing.
create or replace function invite_accept(p_hash text)
returns table (i_school_id uuid, i_user_id uuid, i_auth_user_id text)
language sql volatile security definer set search_path = public as $$
  update parent_invites i set used_at = now()
  from users u
  where i.token_hash = p_hash and i.used_at is null and i.expires_at > now()
    and u.id = i.user_id and u.school_id = i.school_id
    and u.is_active and u.role = 'parent' and u.auth_user_id is not null
  returning i.school_id, i.user_id, u.auth_user_id
$$;

-- Parents with a PIN who match this phone number. More than one row means the number is in several schools.
create or replace function phone_login_lookup(p_phone text)
returns table (l_user_id uuid, l_email text, l_locked boolean)
language sql stable security definer set search_path = public as $$
  select u.id, a.email, coalesce(u.pin_locked_until > now(), false)
  from users u join "user" a on a.id = u.auth_user_id
  where u.phone = p_phone and u.role = 'parent' and u.is_active and u.pin_set
  limit 2
$$;

create or replace function phone_login_failed(p_user_id uuid)
returns void language sql volatile security definer set search_path = public as $$
  update users set
    pin_failed = case when pin_failed + 1 >= 5 then 0 else pin_failed + 1 end,
    pin_locked_until = case when pin_failed + 1 >= 5 then now() + interval '15 minutes' else pin_locked_until end
  where id = p_user_id
$$;

create or replace function phone_login_ok(p_user_id uuid)
returns void language sql volatile security definer set search_path = public as $$
  update users set pin_failed = 0, pin_locked_until = null where id = p_user_id
$$;

revoke all on function invite_lookup(text), invite_accept(text), phone_login_lookup(text),
  phone_login_failed(uuid), phone_login_ok(uuid) from public;
grant execute on function invite_lookup(text), invite_accept(text), phone_login_lookup(text),
  phone_login_failed(uuid), phone_login_ok(uuid) to app_user;
