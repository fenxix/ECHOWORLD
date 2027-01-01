-- ECHO WORLDS, этап 1. Имя в игре (username) = существующая колонка profiles.nickname.
alter table public.profiles
  add column if not exists avatar_url text,
  add column if not exists created_at timestamptz not null default now(),
  add column if not exists updated_at timestamptz not null default now();
create unique index if not exists profiles_nickname_uq on public.profiles (lower(nickname));

create table public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles(id) on delete cascade,
  receiver_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending','accepted')),
  created_at timestamptz not null default now(),
  check (requester_id <> receiver_id)
);
create unique index friendships_pair_uq on public.friendships (least(requester_id,receiver_id), greatest(requester_id,receiver_id));
create index on public.friendships (requester_id);
create index on public.friendships (receiver_id);

create table public.worlds (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  invite_code text not null unique default upper(substr(replace(gen_random_uuid()::text,'-',''),1,8)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.worlds (owner_id);

create table public.world_members (
  world_id uuid not null references public.worlds(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('owner','member')),
  joined_at timestamptz not null default now(),
  primary key (world_id, user_id)
);
create index on public.world_members (user_id);

create schema if not exists private;
grant usage on schema private to authenticated;
create function private.is_member(w uuid) returns boolean language sql stable security definer set search_path = '' as
$$ select exists(select 1 from public.world_members where world_id = w and user_id = auth.uid()) $$;

create function private.touch() returns trigger language plpgsql set search_path = '' as
$$ begin new.updated_at = now(); return new; end $$;
create trigger touch before update on public.profiles for each row execute function private.touch();
create trigger touch before update on public.worlds for each row execute function private.touch();

create function private.add_owner() returns trigger language plpgsql security definer set search_path = '' as
$$ begin insert into public.world_members(world_id,user_id,role) values (new.id,new.owner_id,'owner'); return new; end $$;
create trigger add_owner after insert on public.worlds for each row execute function private.add_owner();

create function public.join_world(p_code text) returns uuid language plpgsql security definer set search_path = '' as
$$
declare w uuid;
begin
  if auth.uid() is null then raise exception 'Нужен вход'; end if;
  select id into w from public.worlds where invite_code = upper(trim(p_code)) for update;
  if w is null then raise exception 'Неверное приглашение'; end if;
  if private.is_member(w) then return w; end if;
  if (select count(*) from public.world_members where world_id = w) >= 2 then raise exception 'Мир занят'; end if;
  insert into public.world_members(world_id,user_id) values (w, auth.uid());
  return w;
end $$;
revoke execute on function public.join_world(text) from public, anon;
grant execute on function public.join_world(text) to authenticated;

alter table public.friendships enable row level security;
alter table public.worlds enable row level security;
alter table public.world_members enable row level security;
revoke all on public.friendships, public.worlds, public.world_members from anon, authenticated;
grant select, delete on public.friendships, public.worlds, public.world_members to authenticated;
grant insert (requester_id, receiver_id), update (status) on public.friendships to authenticated;
grant insert (name), update (name) on public.worlds to authenticated;

create policy f_read on public.friendships for select to authenticated using (auth.uid() in (requester_id, receiver_id));
create policy f_add on public.friendships for insert to authenticated with check (requester_id = auth.uid() and status = 'pending');
create policy f_accept on public.friendships for update to authenticated using (receiver_id = auth.uid()) with check (receiver_id = auth.uid() and status = 'accepted');
create policy f_del on public.friendships for delete to authenticated using (auth.uid() in (requester_id, receiver_id));

create policy w_read on public.worlds for select to authenticated using (owner_id = auth.uid() or private.is_member(id));
create policy w_add on public.worlds for insert to authenticated with check (owner_id = auth.uid());
create policy w_edit on public.worlds for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy w_del on public.worlds for delete to authenticated using (owner_id = auth.uid());

create policy m_read on public.world_members for select to authenticated using (private.is_member(world_id));
create policy m_del on public.world_members for delete to authenticated using (
  role <> 'owner' and (user_id = auth.uid() or exists(select 1 from public.worlds w where w.id = world_id and w.owner_id = auth.uid())));

-- Профили: раньше их мог читать любой. Теперь: свой, друзья и напарники по миру.
drop policy if exists "read profiles" on public.profiles;
drop policy if exists "profiles: read profiles" on public.profiles;
create policy p_read on public.profiles for select to authenticated using (
  id = auth.uid()
  or exists(select 1 from public.friendships f where auth.uid() in (f.requester_id,f.receiver_id) and profiles.id in (f.requester_id,f.receiver_id))
  or exists(select 1 from public.world_members m where m.user_id = profiles.id and private.is_member(m.world_id)));
