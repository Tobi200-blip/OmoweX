-- CA and exam question submission and vetting.
-- Pipeline: submitted -> returned or approved -> sent_to_print -> printed.
-- Files live in Postgres (bytea), private to the school by RLS, and are only served through an authenticated route
-- that writes an audit entry for every download. A new "secretary" role can see only what is sent to print.
alter table users drop constraint if exists users_role_check;
alter table users add constraint users_role_check check (role in ('proprietor','admin','teacher','parent','secretary'));

create table if not exists question_submissions (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references schools(id),
  term_id     uuid not null,
  class_id    uuid not null,
  subject_id  uuid not null,
  assessment  text not null,                       -- matches an assessment component name (CA1, CA2, Exam)
  author_id   uuid not null,
  notes       text check (notes is null or length(notes) <= 500),
  file_name   text not null,
  file_type   text not null,
  file_size   int  not null check (file_size > 0),
  file_data   bytea not null,
  version     int  not null default 1,
  status      text not null default 'submitted' check (status in ('draft','submitted','returned','approved','sent_to_print','printed')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (id, school_id),
  unique (term_id, class_id, subject_id, assessment),
  foreign key (term_id, school_id) references terms(id, school_id),
  foreign key (class_id, school_id) references classes(id, school_id),
  foreign key (subject_id, school_id) references subjects(id, school_id),
  foreign key (author_id, school_id) references users(id, school_id)
);
create index if not exists question_submissions_status_idx on question_submissions (school_id, status, updated_at desc);

create table if not exists question_reviews (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references schools(id),
  submission_id uuid not null,
  reviewer_id   uuid not null,
  decision      text not null check (decision in ('returned','approved')),
  comments      text check (comments is null or length(comments) <= 1000),
  version       int not null,
  created_at    timestamptz not null default now(),
  foreign key (submission_id, school_id) references question_submissions(id, school_id) on delete cascade,
  foreign key (reviewer_id, school_id) references users(id, school_id)
);

create table if not exists question_deadlines (
  school_id  uuid not null references schools(id),
  term_id    uuid not null,
  assessment text not null,
  due_on     date not null,
  primary key (term_id, assessment),
  foreign key (term_id, school_id) references terms(id, school_id)
);

do $$ declare t text; begin
  foreach t in array array['question_submissions','question_reviews','question_deadlines'] loop
    execute format('alter table %I enable row level security', t);
    execute format('create policy tenant_isolation on %I using (school_id = app_school_id()) with check (school_id = app_school_id())', t);
    execute format('revoke all on %I from app_user', t);
    execute format('grant select, insert, update, delete on %I to app_user', t);
  end loop;
end $$;
