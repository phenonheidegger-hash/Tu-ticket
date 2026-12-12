-- Rooms are named as in the faculty's booking sheet ("211", "221 (ห้องสัมผัส พึ่งประดิษฐ์)").
-- A room with no building is named by room_no alone; older rooms keep "<building>-<room_no>".
alter table rooms add column code text
  generated always as (case when building = '' then room_no else building || '-' || room_no end) stored;
create unique index rooms_code_key on rooms (code);

-- The booking sheet's topic for a class (หัวข้อ).
alter table sessions add column title text;
