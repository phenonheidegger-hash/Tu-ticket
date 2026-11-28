-- Round 2: problem categories with a "what to bring" list, reporter symptom notes,
-- and link codes for external presenters.

create table categories (
  code text primary key,
  label text not null,
  bring text[] not null default '{}',
  sort_order int not null default 0,
  active boolean not null default true
);

insert into categories (code, label, sort_order) values
  ('computer', 'คอมพิวเตอร์', 1),
  ('facility', 'facility', 2),
  ('internet', 'internet', 3),
  ('other', 'อื่น ๆ', 4);

-- What reporters typed. Personal data: deleted after 90 days (cron tick) and when
-- the reporter unsends the chat message it came from.
create table ticket_notes (
  id uuid primary key default gen_random_uuid(),
  ticket_id uuid not null references tickets (id),
  reporter_line_id text not null,
  text text not null check (char_length(text) between 1 and 500),
  line_message_id text,
  created_at timestamptz not null default now(),
  -- Insertion order: notes written in one transaction share created_at.
  seq bigint generated always as identity
);
create index ticket_notes_ticket_idx on ticket_notes (ticket_id, seq);
create unique index ticket_notes_message_idx on ticket_notes (line_message_id) where line_message_id is not null;
create index ticket_notes_created_idx on ticket_notes (created_at);

alter table staff_link_codes alter column staff_id drop not null;
alter table staff_link_codes add column presenter_id uuid references external_presenters (id);
alter table staff_link_codes add constraint staff_link_codes_one_target
  check (num_nonnulls(staff_id, presenter_id) = 1);
