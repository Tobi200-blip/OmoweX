-- Duty rosters (assembly, gate, and others). Staff rotate fairly through a pool; swaps need an admin's approval.
create table if not exists duty_types (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references schools(id),
  name       text not null check (length(name) between 2 and 60),
  per_day    int  not null default 1 check (per_day between 1 and 10),
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, school_id),
  unique (school_id, name)
);
create table if not exists duty_pool (
  duty_type_id uuid not null,
  user_id      uuid not null,
  school_id    uuid not null references schools(id),
  primary key (duty_type_id, user_id),
  foreign key (duty_type_id, school_id) references duty_types(id, school_id) on delete cascade,
  foreign key (user_id, school_id) references users(id, school_id)
);
create table if not exists duty_assignments (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references schools(id),
  duty_type_id uuid not null,
  user_id      uuid not null,
  on_date      date not null,
  status       text not null default 'scheduled' check (status in ('scheduled', 'swapped', 'completed', 'cancelled')),
  created_at   timestamptz not null default now(),
  unique (id, school_id),
  unique (duty_type_id, on_date, user_id),
  foreign key (duty_type_id, school_id) references duty_types(id, school_id) on delete cascade,
  foreign key (user_id, school_id) references users(id, school_id)
);
create index if not exists duty_assignments_date_idx on duty_assignments (school_id, on_date);
create index if not exists duty_assignments_user_idx on duty_assignments (user_id, on_date);
create table if not exists duty_swap_requests (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references schools(id),
  assignment_id uuid not null,
  requester_id  uuid not null,
  target_id     uuid not null,
  status        text not null default 'pending' check (status in ('pending', 'approved', 'declined', 'cancelled')),
  decided_by    uuid,
  decided_at    timestamptz,
  created_at    timestamptz not null default now(),
  foreign key (assignment_id, school_id) references duty_assignments(id, school_id) on delete cascade,
  foreign key (requester_id, school_id) references users(id, school_id),
  foreign key (target_id, school_id) references users(id, school_id),
  foreign key (decided_by, school_id) references users(id, school_id),
  check (requester_id <> target_id)
);
create unique index if not exists duty_swap_one_pending on duty_swap_requests (assignment_id) where status = 'pending';

do $$ declare t text; begin
  foreach t in array array['duty_types','duty_pool','duty_assignments','duty_swap_requests'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant_isolation on %I using (school_id = app_school_id()) with check (school_id = app_school_id())', t);
    execute format('revoke all on %I from app_user', t);
    execute format('grant select, insert, update, delete on %I to app_user', t);
  end loop;
end $$;
