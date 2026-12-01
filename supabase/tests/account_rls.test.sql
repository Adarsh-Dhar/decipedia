begin;
create extension if not exists pgtap with schema extensions;
select no_plan();

insert into auth.users (id, email)
values
  ('11111111-1111-4111-8111-111111111111', 'rls-user-a@example.test'),
  ('22222222-2222-4222-8222-222222222222', 'rls-user-b@example.test'),
  ('33333333-3333-4333-8333-333333333333', 'rls-user-c@example.test')
on conflict (id) do nothing;

select is((select count(*) from public.profiles where id = '11111111-1111-4111-8111-111111111111'), 1::bigint, 'new auth user receives an own profile');
select is((select count(*) from public.profiles where id = '33333333-3333-4333-8333-333333333333'), 1::bigint, 'profile trigger creates profiles for new users');
delete from public.profiles where id = '33333333-3333-4333-8333-333333333333';

insert into public.drafts (id, user_id, title, content) values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', '11111111-1111-4111-8111-111111111111', 'A draft', 'A content'),
  ('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1', '22222222-2222-4222-8222-222222222222', 'B draft', 'B content');
insert into public.bookmarks (user_id, article_slug) values
  ('11111111-1111-4111-8111-111111111111', 'a-article'),
  ('22222222-2222-4222-8222-222222222222', 'b-article');
insert into public.user_preferences (user_id, theme) values
  ('11111111-1111-4111-8111-111111111111', 'dark'),
  ('22222222-2222-4222-8222-222222222222', 'light');

set local role authenticated;
set local request.jwt.claim.sub = '11111111-1111-4111-8111-111111111111';
select is((select count(*) from public.profiles where id = '11111111-1111-4111-8111-111111111111'), 1::bigint, 'A reads own profile');
select is((select count(*) from public.profiles where id = '22222222-2222-4222-8222-222222222222'), 0::bigint, 'A cannot read B profile');
select is((select count(*) from public.drafts where user_id = '11111111-1111-4111-8111-111111111111'), 1::bigint, 'A reads own draft');
select is((select count(*) from public.drafts where user_id = '22222222-2222-4222-8222-222222222222'), 0::bigint, 'A cannot read B draft');
select is((select count(*) from public.bookmarks where user_id = '11111111-1111-4111-8111-111111111111'), 1::bigint, 'A reads own bookmark');
select is((select count(*) from public.bookmarks where user_id = '22222222-2222-4222-8222-222222222222'), 0::bigint, 'A cannot read B bookmark');
select is((select count(*) from public.user_preferences where user_id = '11111111-1111-4111-8111-111111111111'), 1::bigint, 'A reads own preferences');
select is((select count(*) from public.user_preferences where user_id = '22222222-2222-4222-8222-222222222222'), 0::bigint, 'A cannot read B preferences');
with changed as (update public.profiles set bio = 'A updated' where id = '11111111-1111-4111-8111-111111111111' returning id)
select is((select count(*) from changed), 1::bigint, 'A updates own profile');
with changed as (update public.drafts set title = 'A updated' where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1' returning id)
select is((select count(*) from changed), 1::bigint, 'A updates own draft');
with changed as (update public.bookmarks set saved_at = now() where user_id = '11111111-1111-4111-8111-111111111111' returning article_slug)
select is((select count(*) from changed), 1::bigint, 'A updates own bookmark');
with changed as (update public.user_preferences set theme = 'system' where user_id = '11111111-1111-4111-8111-111111111111' returning user_id)
select is((select count(*) from changed), 1::bigint, 'A updates own preferences');

set local request.jwt.claim.sub = '22222222-2222-4222-8222-222222222222';
select is((select count(*) from public.profiles where id = '22222222-2222-4222-8222-222222222222'), 1::bigint, 'B reads own profile');
select is((select count(*) from public.profiles where id = '11111111-1111-4111-8111-111111111111'), 0::bigint, 'B cannot read A profile');
select is((select count(*) from public.drafts where user_id = '22222222-2222-4222-8222-222222222222'), 1::bigint, 'B reads own draft');
select is((select count(*) from public.drafts where user_id = '11111111-1111-4111-8111-111111111111'), 0::bigint, 'B cannot read A draft');
select is((select count(*) from public.bookmarks where user_id = '22222222-2222-4222-8222-222222222222'), 1::bigint, 'B reads own bookmark');
select is((select count(*) from public.bookmarks where user_id = '11111111-1111-4111-8111-111111111111'), 0::bigint, 'B cannot read A bookmark');
select is((select count(*) from public.user_preferences where user_id = '22222222-2222-4222-8222-222222222222'), 1::bigint, 'B reads own preferences');
select is((select count(*) from public.user_preferences where user_id = '11111111-1111-4111-8111-111111111111'), 0::bigint, 'B cannot read A preferences');
with changed as (update public.profiles set bio = 'spoof' where id = '11111111-1111-4111-8111-111111111111' returning id)
select is((select count(*) from changed), 0::bigint, 'B cannot update A profile');
with changed as (delete from public.profiles where id = '11111111-1111-4111-8111-111111111111' returning id)
select is((select count(*) from changed), 0::bigint, 'B cannot delete A profile');
with changed as (update public.drafts set title = 'spoof' where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1' returning id)
select is((select count(*) from changed), 0::bigint, 'B cannot update A draft');
with changed as (delete from public.drafts where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1' returning id)
select is((select count(*) from changed), 0::bigint, 'B cannot delete A draft');
with changed as (update public.bookmarks set saved_at = now() where user_id = '11111111-1111-4111-8111-111111111111' returning article_slug)
select is((select count(*) from changed), 0::bigint, 'B cannot update A bookmark');
with changed as (delete from public.bookmarks where user_id = '11111111-1111-4111-8111-111111111111' returning article_slug)
select is((select count(*) from changed), 0::bigint, 'B cannot delete A bookmark');
with changed as (update public.user_preferences set theme = 'dark' where user_id = '11111111-1111-4111-8111-111111111111' returning user_id)
select is((select count(*) from changed), 0::bigint, 'B cannot update A preferences');
with changed as (delete from public.user_preferences where user_id = '11111111-1111-4111-8111-111111111111' returning user_id)
select is((select count(*) from changed), 0::bigint, 'B cannot delete A preferences');

select throws_ok($$insert into public.profiles (id, display_name) values ('33333333-3333-4333-8333-333333333333', 'spoof')$$, '42501', null, 'B cannot insert profile owned by C');
select throws_ok($$insert into public.drafts (user_id, title) values ('11111111-1111-4111-8111-111111111111', 'spoof')$$, '42501', null, 'B cannot insert draft owned by A');
select throws_ok($$insert into public.drafts (user_id, title) values ('33333333-3333-4333-8333-333333333333', 'spoof')$$, '42501', null, 'B cannot insert draft owned by C');
select throws_ok($$insert into public.bookmarks (user_id, article_slug) values ('33333333-3333-4333-8333-333333333333', 'spoof')$$, '42501', null, 'B cannot insert bookmark owned by C');
select throws_ok($$insert into public.user_preferences (user_id, theme) values ('33333333-3333-4333-8333-333333333333', 'dark')$$, '42501', null, 'B cannot insert preferences owned by C');

-- Anonymous users must not be able to access private account data.
reset role;
set local role anon;

select throws_ok(
  $$select * from public.profiles$$,
  '42501',
  null,
  'anon cannot read profiles'
);

select throws_ok(
  $$insert into public.profiles (id, display_name)
    values ('33333333-3333-4333-8333-333333333333', 'anon')$$,
  '42501',
  null,
  'anon cannot insert profiles'
);

select throws_ok(
  $$update public.profiles set bio = 'anon' where id = '11111111-1111-4111-8111-111111111111'$$,
  '42501',
  null,
  'anon cannot update profiles'
);

select throws_ok(
  $$delete from public.profiles where id = '11111111-1111-4111-8111-111111111111'$$,
  '42501',
  null,
  'anon cannot delete profiles'
);

select throws_ok(
  $$select * from public.drafts$$,
  '42501',
  null,
  'anon cannot read drafts'
);

select throws_ok(
  $$insert into public.drafts (user_id, title)
    values ('33333333-3333-4333-8333-333333333333', 'anon')$$,
  '42501',
  null,
  'anon cannot insert drafts'
);

select throws_ok(
  $$update public.drafts set title = 'anon' where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'$$,
  '42501',
  null,
  'anon cannot update drafts'
);

select throws_ok(
  $$delete from public.drafts where id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'$$,
  '42501',
  null,
  'anon cannot delete drafts'
);

select throws_ok(
  $$select * from public.bookmarks$$,
  '42501',
  null,
  'anon cannot read bookmarks'
);

select throws_ok(
  $$insert into public.bookmarks (user_id, article_slug)
    values ('33333333-3333-4333-8333-333333333333', 'anon-article')$$,
  '42501',
  null,
  'anon cannot insert bookmarks'
);

select throws_ok(
  $$update public.bookmarks set saved_at = now() where user_id = '11111111-1111-4111-8111-111111111111'$$,
  '42501',
  null,
  'anon cannot update bookmarks'
);

select throws_ok(
  $$delete from public.bookmarks where user_id = '11111111-1111-4111-8111-111111111111'$$,
  '42501',
  null,
  'anon cannot delete bookmarks'
);

select throws_ok(
  $$select * from public.user_preferences$$,
  '42501',
  null,
  'anon cannot read preferences'
);

select throws_ok(
  $$insert into public.user_preferences (user_id, theme)
    values ('33333333-3333-4333-8333-333333333333', 'dark')$$,
  '42501',
  null,
  'anon cannot insert preferences'
);

select throws_ok(
  $$update public.user_preferences set theme = 'dark' where user_id = '11111111-1111-4111-8111-111111111111'$$,
  '42501',
  null,
  'anon cannot update preferences'
);

select throws_ok(
  $$delete from public.user_preferences where user_id = '11111111-1111-4111-8111-111111111111'$$,
  '42501',
  null,
  'anon cannot delete preferences'
);

reset role;

select * from finish();
rollback;
