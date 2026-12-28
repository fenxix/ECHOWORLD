/// <reference types="vite/client" />
/** Слой Supabase. SDK грузится только при входе в «Совместную игру», одиночная игра от него не зависит. */
import type { SupabaseClient } from '@supabase/supabase-js';

export interface Profile { id: string; nickname: string; avatar_url: string | null }

let client: Promise<SupabaseClient> | null = null;

export function supabase(): Promise<SupabaseClient> {
  client ??= import('@supabase/supabase-js').then(({ createClient }) => {
    const url = import.meta.env.VITE_SUPABASE_URL;
    const key = import.meta.env.VITE_SUPABASE_KEY;
    if (!url || !key) throw new Error('Supabase не настроен (.env)');
    return createClient(url, key);
  }).catch((e) => { client = null; throw e; });
  return client;
}

function check<T>(r: { data: T; error: { message: string; code?: string } | null }): T {
  if (r.error) throw new Error(r.error.code === '23505' ? 'Такой никнейм уже занят' : r.error.message);
  return r.data;
}

/** Сессия хранится SDK и восстанавливается после перезагрузки. */
export async function currentUserId(): Promise<string | null> {
  const { data, error } = await (await supabase()).auth.getSession();
  if (error) throw error;
  return data.session?.user.id ?? null;
}

export async function signUp(email: string, password: string): Promise<boolean> {
  const r = await (await supabase()).auth.signUp({ email, password, options: { emailRedirectTo: location.href.split('#')[0] } });
  return check(r).session !== null; // false: нужно подтвердить почту
}

export async function signIn(email: string, password: string): Promise<void> {
  check(await (await supabase()).auth.signInWithPassword({ email, password }));
}

export async function signOut(): Promise<void> {
  const { error } = await (await supabase()).auth.signOut({ scope: 'local' });
  if (error) throw error;
}

export async function getProfile(id: string): Promise<Profile | null> {
  return check(await (await supabase()).from('profiles').select('id,nickname,avatar_url').eq('id', id).maybeSingle());
}

export async function saveNickname(id: string, nickname: string): Promise<void> {
  check(await (await supabase()).from('profiles').upsert({ id, nickname }));
}
