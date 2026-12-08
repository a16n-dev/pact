import type { Store } from '@a16n/pact-client';
import { type ReactNode, useEffect, useMemo, useState } from 'react';
import { PactContext } from './context';
import { LiveCache } from './liveCache';
import { createPactSync } from './syncHooks';

type OpenStore = { store: Store<any>; cache: LiveCache };

// Shared by every provider, not kept per instance: a remount (a new `key`, an
// error boundary's reset) is a new instance, and its store must not open on
// the same database while the previous one is still open.
let previousClose: Promise<void> = Promise.resolve();

export type PactProviderProps = {
  /** Opens the app's store, including any post-open migrations. Called once per mount. */
  open: () => Promise<Store<any>>;
  appId: string;
  /** Shown to the user and the admin on the server. */
  deviceName: string;
  /** Where the server's sign-in page sends the browser back; must be registered for the app. */
  redirectUri: string;
  children: ReactNode;
};

/**
 * Opens the store, renders its children once it is open, syncs once, and
 * disposes the store on unmount. A failure to open is thrown to the nearest
 * error boundary.
 */
export function PactProvider({
  open,
  appId,
  deviceName,
  redirectUri,
  children,
}: PactProviderProps) {
  const [opened, setOpened] = useState<OpenStore | null>(null);
  const [openFailure, setOpenFailure] = useState<{ error: unknown } | null>(null);
  useEffect(() => {
    let cancelled = false;
    // One whose effect was already cleaned up (StrictMode's first mount) is skipped.
    const opening = previousClose.then(async (): Promise<OpenStore | null> => {
      if (cancelled) return null;
      const store = await open();
      return { store, cache: new LiveCache(store) };
    });
    opening.then(
      (next) => {
        if (next && !cancelled) setOpened(next);
      },
      (error: unknown) => {
        if (!cancelled) setOpenFailure({ error });
      }
    );
    return () => {
      cancelled = true;
      setOpened(null);
      const closing = opening.then(
        (next) => {
          next?.cache.dispose();
          next?.store.dispose();
        },
        () => {}
      );
      previousClose = Promise.all([previousClose, closing]).then(() => {});
    };
  }, []);

  useEffect(() => {
    opened?.store.sync.syncNow().catch(() => {});
  }, [opened]);

  const value = useMemo(
    () =>
      opened
        ? {
            ...opened,
            sync: createPactSync(opened.store, { appId, deviceName, redirectUri }),
          }
        : null,
    [opened, appId, deviceName, redirectUri]
  );

  if (openFailure) throw openFailure.error;
  if (!value) return null;
  return <PactContext value={value}>{children}</PactContext>;
}
