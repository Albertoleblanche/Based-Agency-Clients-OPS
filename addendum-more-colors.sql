-- ============================================================================
-- addendum-more-colors.sql (Dec 2)
--
-- Four more colors for tasks, notes and Plan's sprints: teal, indigo, pink and
-- brown, beside red, yellow, green, blue, purple and gray.
--
-- Safe to run more than once. Until it has been run, the app saves a new color
-- as no color and says so once; the six colors from before keep working.
-- ============================================================================

alter table public.tasks drop constraint if exists tasks_color_check;
alter table public.tasks add constraint tasks_color_check
  check (color is null or color in ('red', 'yellow', 'green', 'teal', 'blue', 'indigo', 'purple', 'pink', 'brown', 'gray'));

alter table public.notes drop constraint if exists notes_color_check;
alter table public.notes add constraint notes_color_check
  check (color is null or color in ('red', 'yellow', 'green', 'teal', 'blue', 'indigo', 'purple', 'pink', 'brown', 'gray'));

alter table public.plan_sprints drop constraint if exists plan_sprints_color_check;
alter table public.plan_sprints add constraint plan_sprints_color_check
  check (color is null or color in ('red', 'yellow', 'green', 'teal', 'blue', 'indigo', 'purple', 'pink', 'brown', 'gray'));
