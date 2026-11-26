import { type ReactNode, createContext, useContext, useSyncExternalStore } from 'react';
import type { AppState, MoiradiAppStore } from './store.js';

const StoreContext = createContext<MoiradiAppStore | null>(null);

export interface StoreProviderProps {
  readonly store: MoiradiAppStore;
  readonly children: ReactNode;
}

export function StoreProvider({ store, children }: StoreProviderProps) {
  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
}

export function useAppStore(): MoiradiAppStore {
  const store = useContext(StoreContext);
  if (!store) {
    throw new Error('useAppStore must be used inside <StoreProvider>');
  }
  return store;
}

export function useStoreSelector<TSelected>(selector: (state: AppState) => TSelected): TSelected {
  const store = useAppStore();
  return useSyncExternalStore(
    store.subscribe,
    () => selector(store.getState()),
    () => selector(store.getState()),
  );
}
