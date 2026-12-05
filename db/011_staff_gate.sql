-- Teacher gate attendance (first version): a school-owned device scans each staff member's personal QR,
-- or an admin signs them in by hand with a reason. Manual entries are flagged.
alter table staff_attendance add column if not exists method      text not null default 'qr' check (method in ('qr', 'manual'));
alter table staff_attendance add column if not exists status      text not null default 'on_time' check (status in ('on_time', 'late'));
alter table staff_attendance add column if not exists recorded_by uuid;
alter table staff_attendance add column if not exists reason      text;
alter table staff_attendance add column if not exists out_method  text check (out_method in ('qr', 'manual'));
alter table staff_attendance add column if not exists out_reason  text;

-- Per-school rules. Times are Lagos local time.
create table if not exists staff_attendance_rules (
  school_id     uuid primary key references schools(id),
  start_time    time not null default '07:45',
  grace_minutes int  not null default 15 check (grace_minutes between 0 and 120),
  updated_at    timestamptz not null default now()
);
alter table staff_attendance_rules enable row level security;
create policy tenant_isolation on staff_attendance_rules using (school_id = app_school_id()) with check (school_id = app_school_id());
revoke all on staff_attendance_rules from app_user;
grant select, insert, update, delete on staff_attendance_rules to app_user;

-- One personal QR code per staff member. The code is a random secret, not the user id.
create table if not exists staff_qr (
  user_id    uuid primary key,
  school_id  uuid not null references schools(id),
  code       text not null unique,
  created_at timestamptz not null default now(),
  foreign key (user_id, school_id) references users(id, school_id) on delete cascade
);
alter table staff_qr enable row level security;
create policy tenant_isolation on staff_qr using (school_id = app_school_id()) with check (school_id = app_school_id());
revoke all on staff_qr from app_user;
grant select, insert, update, delete on staff_qr to app_user;
