-- Round 1: audit log, account linking, morning summary, LINE platform rules.
-- See docs/superpowers/specs/2026-11-28-vercel-line-login-admin-design.md sections 10 and 17.

create table admin_audit (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor text not null,
  action text not null,
  target text not null,
  payload jsonb not null default '{}'::jsonb
);

create function admin_audit_block_mutation() returns trigger
language plpgsql as $$
begin
  raise exception 'admin_audit is append-only';
end;
$$;

create trigger admin_audit_append_only
  before update or delete on admin_audit
  for each row execute function admin_audit_block_mutation();

-- Only the SHA-256 of the code is stored, so a database read does not hand out working links.
create table staff_link_codes (
  code_hash text primary key,
  staff_id uuid not null references staff (id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at timestamptz
);

create table daily_summaries_sent (
  staff_id uuid not null references staff (id),
  summary_date date not null,
  sent_at timestamptz not null default now(),
  primary key (staff_id, summary_date)
);

create table line_webhook_events (
  webhook_event_id text primary key,
  received_at timestamptz not null default now()
);

create table line_api_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  direction text not null check (direction in ('out', 'in')),
  method text not null,
  endpoint text not null,
  status int,
  request_id text
);

alter table staff add column line_blocked_at timestamptz;
alter table assignments add column push_retry_key uuid;
