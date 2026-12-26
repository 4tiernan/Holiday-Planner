import type { QueryClient } from '@tanstack/react-query';
import type { User } from '@hp/shared';
import { ApiError, api } from '../api.ts';
import { setNetUser } from './net.ts';
import { clearSaved, savedUser, setOwner } from './store.ts';

/** Who is signed in. Without a connection, whoever was last signed in on this device. */
export async function loadMe(): Promise<User | null> {
  let user: User | null;
  try {
    user = await api<User>('GET', '/auth/me', undefined, AbortSignal.timeout(10_000));
    await setOwner(user).catch(() => {});
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      await clearSaved().catch(() => {});
      return null;
    }
    user = e instanceof ApiError && e.code === 'offline' ? await savedUser().catch(() => null) : null;
    if (!user) throw e;
  }
  setNetUser(user.id);
  return user;
}

export async function signedIn(qc: QueryClient, user: User) {
  await setOwner(user).catch(() => {});
  setNetUser(user.id);
  qc.setQueryData(['me'], user);
}

/** Shows the login page and forgets everything else. Not qc.clear(): that detaches the mounted "me" query. */
export function forgetUser(qc: QueryClient) {
  qc.setQueryData(['me'], null);
  qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
  setNetUser(null);
  void clearSaved().catch(() => {}); // changes still waiting to sync are kept
}
