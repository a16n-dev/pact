import type { Store } from '@a16n/pact-client';
import { useEffect, useState } from 'react';
import { usePactContext } from './context';
import { usePactSync } from './syncHooks';

export type SignInCallbackStatus =
  | { status: 'idle' }
  | { status: 'pending' }
  | { status: 'success' }
  | { status: 'error'; error: Error };

// The code is single-use, and a remount of the callback screen (or StrictMode
// running the effect twice) must take the first send's result, not send again.
const sentCodes = new WeakMap<Store<any>, Map<string, Promise<void>>>();

/**
 * Completes sign-in from the redirect's query parameters, once per code.
 * `idle` while either parameter is missing; the app decides what to show.
 * An error is a `SignInError` when the server refused the code.
 */
export function useSignInCallback(params: {
  code: string | null | undefined;
  state: string | null | undefined;
}): SignInCallbackStatus {
  const { code, state } = params;
  const { store } = usePactContext();
  const { completeSignIn } = usePactSync();
  const [settled, setSettled] = useState<{ code: string; result: SignInCallbackStatus } | null>(
    null
  );

  useEffect(() => {
    if (!code || !state) return;
    let sends = sentCodes.get(store);
    if (!sends) {
      sends = new Map();
      sentCodes.set(store, sends);
    }
    let sending = sends.get(code);
    if (!sending) {
      sending = completeSignIn({ code, state });
      sends.set(code, sending);
    }
    let active = true;
    sending.then(
      () => {
        if (active) setSettled({ code, result: { status: 'success' } });
      },
      (error: unknown) => {
        if (!active) return;
        setSettled({
          code,
          result: {
            status: 'error',
            error: error instanceof Error ? error : new Error(String(error)),
          },
        });
      }
    );
    return () => {
      active = false;
    };
  }, [code, state, store, completeSignIn]);

  if (!code || !state) return { status: 'idle' };
  if (settled?.code === code) return settled.result;
  return { status: 'pending' };
}
