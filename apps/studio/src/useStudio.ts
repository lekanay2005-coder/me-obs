import { useSyncExternalStore } from 'react';
import { studio } from './studio/Studio';
import type { StudioState } from './studio/types';

export function useStudio(): StudioState {
  return useSyncExternalStore(studio.subscribe, studio.getSnapshot);
}

export { studio };
