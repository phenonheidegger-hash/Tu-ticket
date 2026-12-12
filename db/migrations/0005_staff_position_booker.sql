-- Each person writes their own job title (แม่บ้าน, ช่าง IT ...). It is shown only; it routes no work.
alter table staff add column position text;

-- booker: a head who books rooms and uploads the booking file; gets no tickets and no escalations.
alter table staff drop constraint staff_role_check;
alter table staff add constraint staff_role_check check (role in ('staff', 'coordinator', 'shift_supervisor', 'admin', 'booker'));
