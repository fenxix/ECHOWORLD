-- Запускать ПОСЛЕ миграции. Всегда заканчивается "ошибкой" RESULT: так все тестовые данные откатываются.
do $t$
declare a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); c uuid := gen_random_uuid(); w uuid; code text; r text := ''; n int;
begin
  insert into auth.users(id,email) values (a,a||'@t.t'),(b,b||'@t.t'),(c,c||'@t.t');
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub',a,'role','authenticated')::text, true);
  insert into public.profiles(id,nickname) values (a,'t_aaa');
  insert into public.worlds(name) values ('x') returning id, invite_code into w, code;
  perform set_config('request.jwt.claims', json_build_object('sub',b,'role','authenticated')::text, true);
  insert into public.profiles(id,nickname) values (b,'t_bbb');
  select count(*) into n from public.profiles; r := r||' b_profiles='||n;
  select count(*) into n from public.worlds; r := r||' b_worlds_before='||n;
  update public.profiles set nickname='hack' where id=a; get diagnostics n = row_count; r := r||' b_edit_a='||n;
  begin insert into public.friendships(requester_id,receiver_id) values (a,b); r := r||' FAKE_OK'; exception when others then r := r||' fake_denied'; end;
  begin insert into public.world_members(world_id,user_id) values (w,b); r := r||' DIRECT_OK'; exception when others then r := r||' direct_denied'; end;
  begin update public.profiles set nickname='T_AAA' where id=b; r := r||' DUP_OK'; exception when unique_violation then r := r||' dup_denied'; end;
  perform public.join_world(code);
  select count(*) into n from public.profiles; r := r||' b_profiles_joined='||n;
  update public.worlds set name='y' where id=w; get diagnostics n = row_count; r := r||' member_rename='||n;
  perform set_config('request.jwt.claims', json_build_object('sub',c,'role','authenticated')::text, true);
  insert into public.profiles(id,nickname) values (c,'t_ccc');
  begin perform public.join_world(code); r := r||' THIRD_OK'; exception when others then r := r||' third_denied'; end;
  select count(*) into n from public.world_members; r := r||' c_members='||n;
  raise exception 'RESULT%', r;
end $t$;
