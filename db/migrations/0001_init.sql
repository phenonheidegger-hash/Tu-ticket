-- Initial schema, from docs/superpowers/specs/2026-11-28-classroom-incident-design.md section 6.

create table programs (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,              -- PHD / MASTER / LLB / LLM / REGULAR
  name text not null,
  coordinator_staff_id uuid
);

create table rooms (
  id uuid primary key default gen_random_uuid(),
  building text not null,
  floor int,
  room_no text not null,
  capacity int,
  equipment text,
  zone text not null,
  unique (building, room_no)
);

create table staff (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text,
  zones text[] not null default '{}',
  line_user_id text unique,
  role text not null default 'staff'
    check (role in ('staff', 'coordinator', 'shift_supervisor', 'admin')),
  status text not null default 'ACTIVE' check (status in ('ACTIVE', 'SUSPENDED'))
);

alter table programs
  add constraint programs_coordinator_fk
  foreign key (coordinator_staff_id) references staff (id);

create table external_presenters (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  contact text,
  line_user_id text unique,
  status text not null default 'PENDING'
    check (status in ('PENDING', 'APPROVED', 'SUSPENDED'))
);

create table import_batches (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  actor text not null,
  created_at timestamptz not null default now()
);

create table sessions (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references rooms (id),
  program_id uuid references programs (id),
  start_at timestamptz not null,
  end_at timestamptz not null,
  instructor_name text,
  external_presenter_id uuid references external_presenters (id),
  import_batch_id uuid references import_batches (id),
  check (end_at > start_at)
);

create table shifts (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references staff (id),
  zone text not null,
  start_at timestamptz not null,
  end_at timestamptz not null,
  check (end_at > start_at)
);

create table tickets (
  id uuid primary key default gen_random_uuid(),
  room_id uuid not null references rooms (id),
  session_id uuid references sessions (id),
  reporter_type text not null check (reporter_type in ('internal', 'external')),
  reporter_line_id text not null,
  category text not null,
  urgency text not null default 'normal' check (urgency in ('normal', 'urgent')),
  status text not null default 'NEW' check (status in (
    'NEW', 'NOTIFIED', 'ACCEPTED', 'EN_ROUTE', 'ON_SITE',
    'RESOLVED', 'CLOSED', 'ESCALATED', 'CANCELLED')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table assignments (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references tickets (id),
  staff_id uuid not null references staff (id),
  role text not null default 'substitute' check (role in ('primary', 'substitute')),
  parent_assignment_id uuid references assignments (id),
  status text not null default 'SENT' check (status in (
    'SENT', 'ACCEPTED', 'DECLINED', 'TIMED_OUT', 'ARRIVED', 'DONE', 'REPLACED')),
  decline_reason text,
  overridden_by text,
  sent_at timestamptz,
  accepted_at timestamptz,
  arrived_at timestamptz,
  done_at timestamptz,
  created_at timestamptz not null default now()
);

create table events (
  id bigserial primary key,
  ticket_id uuid not null references tickets (id),
  assignment_id uuid references assignments (id),
  actor text not null,
  action text not null,
  at timestamptz not null default now(),
  payload jsonb not null default '{}'::jsonb
);

create function events_block_mutation() returns trigger
language plpgsql as $$
begin
  raise exception 'events is append-only';
end;
$$;

create trigger events_append_only
  before update or delete on events
  for each row execute function events_block_mutation();

create table phone_views (
  id bigserial primary key,
  viewer text not null,
  staff_id uuid not null references staff (id),
  at timestamptz not null default now()
);

create table room_visits (
  id bigserial primary key,
  staff_id uuid not null references staff (id),
  room_id uuid not null references rooms (id),
  ticket_id uuid references tickets (id),
  arrived_at timestamptz not null,
  left_at timestamptz
);
