alter table public.lab_demo_actions
  drop constraint if exists lab_demo_actions_result_check;

alter table public.lab_demo_actions
  add constraint lab_demo_actions_result_check
  check (result = any (array['WIN'::text,'LOSS'::text,'DRAW'::text,'FLAT'::text,'UNKNOWN'::text]));
