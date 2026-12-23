import { useSyncExternalStore } from 'react';

export type Route =
  | { name: 'play' }
  | { name: 'signin' }
  | { name: 'dashboard' }
  | { name: 'friends' }
  | { name: 'games' }
  | { name: 'tutorial'; lessonId?: string }
  | { name: 'game'; id: string }
  | { name: 'profile'; id: string | null };

/** Parses `#/dashboard`, `#/profile/<id>`, ... Anything unknown is the play screen. */
export function parseRoute(hash: string): Route {
  const [first, second] = hash.replace(/^#\/?/, '').split('/');
  switch (first) {
    case 'signin': return { name: 'signin' };
    case 'dashboard': return { name: 'dashboard' };
    case 'friends': return { name: 'friends' };
    case 'games': return second ? { name: 'game', id: second } : { name: 'games' };
    case 'tutorial': return { name: 'tutorial', ...(second ? { lessonId: second } : {}) };
    case 'profile': return { name: 'profile', id: second ?? null };
    default: return { name: 'play' };
  }
}

const subscribe = (cb: () => void): (() => void) => {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
};
const snapshot = (): string => window.location.hash;

export function useRoute(): Route {
  return parseRoute(useSyncExternalStore(subscribe, snapshot, () => ''));
}

export const go = (path: string): void => {
  window.location.hash = path.startsWith('#') ? path : `#/${path.replace(/^\//, '')}`;
};
export const profileLink = (id: string): string => `#/profile/${id}`;
