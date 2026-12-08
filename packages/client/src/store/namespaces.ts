import type { z } from 'zod';
import type { BlobAdapter } from '../blobs/blobAdapter';
import type { DocCipher } from '../crypto/types';
import type { TaskDefinition } from '../tasks/task';
import type { ApiDefinition, CredentialValues } from '../apis/api';
import type { Storable } from '../types';

export type StoreBackup = {
  /**
   * Packs every stored record, tombstones included, into a portable archive,
   * bundling local blobs by default when a blob adapter is present.
   * Internal `_*` state never travels.
   */
  create(opts?: { blobs?: boolean }): Promise<Uint8Array>;
  /**
   * `merge` (the default) runs each archived record through the same merge
   * as sync, so it is safe on a live or partially-synced store. `replace`
   * clears every collection the archive carries, and all blobs if it holds
   * any, then loads it verbatim.
   */
  restore(archive: Uint8Array, opts?: { mode?: RestoreMode }): Promise<RestoreResult>;
};

export type RestoreMode = 'merge' | 'replace';

export type RestoreResult = {
  mode: RestoreMode;
  /** Collections present in the archive. */
  collections: string[];
  /** Archive collections this Store has no definition for; their docs were not restored. */
  collectionsSkipped: string[];
  docsWritten: number;
  /** Merge only: records that changed nothing locally, or were held for a newer schema. */
  docsSkipped: number;
  blobsWritten: number;
  /** Blobs in the archive that could not be restored because the store has no blob adapter. */
  blobsSkipped: number;
};

/**
 * Content-addressed: the key is the SHA-256 of the bytes, so writes are
 * idempotent and dedupe automatically. Requires `StoreOptions.blobs`; the
 * methods that touch bytes throw without one.
 */
export type StoreBlobs = {
  /** null on doc-only stores. */
  readonly adapter: BlobAdapter | null;
  /**
   * Hashes, writes locally, and best-effort pushes to the sync server.
   * Returns the SHA-256 hex digest, which is the blob's identity in every
   * layer. A failed push is retried by `push()`. Bytes over 50 MB are refused.
   */
  write(bytes: Uint8Array, mimeType: string): Promise<string>;
  /** Renderable URI (e.g. `file://…`), or null when the blob is not held locally. */
  uri(hash: string): string | null;
  /** Whether the blob is held locally. */
  has(hash: string): Promise<boolean>;
  /** Hashes of every blob held locally. */
  list(): Promise<string[]>;
  /**
   * Local-only, like `prune`: the server's copy stays, so a document still
   * referencing this hash re-pulls it on the next sync.
   */
  delete(hash: string): Promise<void>;
  /**
   * Uploads the local blobs the server lacks: one round trip for the
   * server's hash set, then PUTs the difference. Idempotent.
   */
  push(): Promise<void>;
  /** Downloads the named blobs where missing locally. Prefer `pullReferenced`. */
  pull(referencedHashes: Iterable<string>): Promise<void>;
  /**
   * Downloads every blob the local documents reference but do not hold.
   * Downloads nothing without a `StoreOptions.blobHashes` extractor.
   */
  pullReferenced(): Promise<void>;
  /** Union of hashes referenced by every live document; empty without an extractor. */
  referencedHashes(): Promise<Set<string>>;
  /**
   * Deletes local blobs no live document references. Local-only: other
   * devices may still reference a blob, so the server's bucket is untouched.
   * Throws without a `blobHashes` extractor; no-op without a blob adapter.
   */
  prune(): Promise<{ deleted: string[] }>;
  /**
   * Signals a local blob-set change made outside these methods (a direct
   * adapter write, an out-of-band delete). Routed through the `change`
   * channel as `_blobs` so UI invalidation can hang off one subscription.
   */
  notifyChanged(): void;
};

/**
 * Runs models through the Pact server's AI routes, signed in as this store.
 * Throws `SyncError` when signed out or when the server refuses, and
 * `UnauthorizedError` (signing the store out) when the token is gone.
 * Aborting `signal` cancels the request; pass a task's signal from `run`.
 */
export type StoreAi = {
  /** Generates one image and returns its bytes, whatever form the model gave them in. */
  image(request: ImageRequest, opts?: { signal?: AbortSignal }): Promise<GeneratedImage>;
  /** Asks a decision model the questions about the state. Returns the answers by question key. */
  decide<Q extends Record<string, unknown>>(
    request: DecisionRequest<Q>,
    opts?: { signal?: AbortSignal }
  ): Promise<Record<keyof Q, unknown>>;
};

/**
 * Calls third-party APIs through the Pact server, which adds the credentials
 * it holds for the app. Credentials are shared by everyone using the app and
 * can be replaced or deleted but never read back. Throws `SyncError` when
 * signed out or when the server refuses, and `UnauthorizedError` (signing
 * the store out) when the token is gone.
 */
export type StoreApis = {
  /**
   * Validates `input`, sends the request the method builds, and parses the
   * response with its schema. Throws `ApiResponseError` when the API answers
   * outside 2xx, redirects included.
   */
  call<Api extends ApiDefinition, Method extends keyof Api['methods'] & string>(
    api: Api,
    method: Method,
    input: z.input<Api['methods'][Method]['request']>,
    opts?: { signal?: AbortSignal }
  ): Promise<z.output<Api['methods'][Method]['response']>>;
  /** Replaces every stored credential for the API, saving them for its current `baseUrl`. */
  setCredentials<Api extends ApiDefinition>(api: Api, values: CredentialValues<Api>): Promise<void>;
  deleteCredentials(api: ApiDefinition): Promise<void>;
  /** Null when none are set. */
  credentials(api: ApiDefinition): Promise<ApiCredentialsStatus | null>;
};

export type ApiCredentialsStatus = {
  baseUrl: string;
  fields: string[];
  updatedAt: number;
  /** Saved for the definition's current `baseUrl`, with every field it declares. */
  ready: boolean;
};

export type ImageRequest = {
  /** A Workers AI model, e.g. `openai/gpt-image-1`. */
  model: string;
  prompt: string;
  size?: string;
  quality?: string;
  background?: 'transparent' | 'opaque' | 'auto';
  /** Resized and converted on the server. Without it the model's image comes back as it is. */
  output?: ImageOutput;
};

export type ImageOutput = {
  /** 16–2048 px. */
  width?: number;
  /** 16–2048 px. */
  height?: number;
  /** `contain` (the default) fits within the box, `cover` fills it and crops, `scale-down` never enlarges. */
  fit?: 'contain' | 'cover' | 'scale-down';
  format: 'png' | 'webp' | 'jpeg' | 'avif';
  /** 1–100, for the lossy formats. */
  quality?: number;
};

export type GeneratedImage = { bytes: Uint8Array; mimeType: string };

export type DecisionRequest<Q extends Record<string, unknown> = Record<string, unknown>> = {
  /** A Workers AI decision model, e.g. `typesafe/jev`. */
  model: string;
  state?: unknown;
  /** In the shape the model takes, keyed by the names the answers come back under. */
  questions: Q;
};

export type StoreEncryption = {
  /**
   * Goes up each time the store switches lens, synchronously with the
   * switch. A read that started under an earlier value may hold documents
   * from another lens.
   */
  readonly lensVersion: number;
  /**
   * Switches the lens: the store shows the documents sealed under `cipher`,
   * or the plain ones when null. Documents in other lenses stay stored and
   * keep syncing but never interact with this one, so the same id can hold
   * a different document in each. Every collection emits a change, running
   * tasks stop, and tasks in the new lens start. A key never used before
   * opens an empty lens.
   */
  setKey(cipher: DocCipher | null): Promise<void>;
  /**
   * Moves every live document in the current lens to `cipher`'s lens, or to
   * the plain documents when null, then switches to it. A document already
   * there under the same id merges by the usual rules and is revived if it
   * was deleted. Each move tombstones
   * the old copy, so a device that edits it offline under the old key edits
   * a deleted document. A document that cannot move, because it fails its
   * schema or the target holds it at a newer schema version, stays in the
   * old lens and counts as skipped. Safe to rerun after an interruption.
   */
  moveToKey(cipher: DocCipher | null): Promise<{ moved: number; skipped: number }>;
};

export type SignInStart = {
  /** The Pact server origin, e.g. `https://sync.example.com`. */
  url: string;
  appId: string;
  /** Shown to the user and the admin, 1–100 chars. */
  deviceName: string;
  /** Must be registered for the app on the server. */
  redirectUri: string;
};

export type SignInResult =
  | { ok: true }
  | { ok: false; reason: 'state' | 'code' | 'network' | 'server' };

export type Registration = { url: string; appId: string; deviceId: string; deviceName: string };

export type SyncConnection = { url: string; deviceName: string };

export type Session = {
  appId: string;
  user: string | null;
  deviceName: string;
  /**
   * Set by the server admin. A read-only session's pushes, blob uploads, task
   * claims, AI and API calls are refused.
   */
  access: 'read' | 'write';
};

export type PullResult = {
  applied: number;
  skipped: { drift: number; sealed: number };
  held: number;
};

export type StoreSync = {
  /**
   * Starts OAuth sign-in: fetches the server's discovery document, generates
   * PKCE material and persists it, and returns the URL to open in a browser.
   * Finish with `completeSignIn` once the browser lands on `redirectUri`.
   */
  beginSignIn(start: SignInStart): Promise<{ authorizeUrl: string; state: string }>;
  /** Exchanges the code from the redirect for a token and starts syncing. */
  completeSignIn(input: { code: string; state: string }): Promise<SignInResult>;
  /** Tells the server, forgets the token and closes realtime. Local data is kept. */
  signOut(): Promise<void>;
  /** Asks the server about the stored token; null when not signed in. */
  session(): Promise<Session | null>;
  /** The persisted registration, no network; null before the first sign-in. */
  registration(): Promise<Registration | null>;
  /**
   * The server and device name this device is signed in as, no network;
   * null when signed out. A signed-out device keeps its registration.
   */
  connection(): Promise<SyncConnection | null>;
  /**
   * Origin and token for direct HTTP calls, such as pointing an
   * OpenAI-compatible SDK at `<url>/ai`. Null when not signed in.
   */
  credentials(): Promise<{ url: string; token: string } | null>;
  /** Pulls every version after the local cursor and merges it in. */
  pull(): Promise<PullResult>;
  /** Fetches every writer's version of one document and merges them all. Does not move the cursor. */
  pullDocument(collection: string, id: string): Promise<void>;
  /**
   * Drains the outbox only: retries the writes the server has not yet
   * accepted. Cost scales with the backlog, so this is what "sync now" paths
   * (app foreground, pull-to-refresh) want. Throws when a chunk fails.
   */
  drain(): Promise<void>;
  /**
   * Drains the outbox, then pushes every record in every synced collection.
   * Cost scales with the database; routine sync paths should use `drain()`.
   */
  push(): Promise<void>;
  /**
   * Routine sync for app launch, foreground and pull-to-refresh: drains the
   * outbox, pulls, then pushes blobs and pulls the referenced ones when the
   * store has a blob adapter. A no-op when signed out, and stops quietly at
   * a sign-out made while the drain runs. When the drain fails
   * it still pulls, unless the device was signed out, then throws the
   * drain's error without the blob step.
   */
  syncNow(): Promise<void>;
  /** Documents written locally but not yet accepted by the server. */
  pending(): Promise<number>;
  /**
   * Drops all local state except `_config`, including the outbox, resets
   * the cursor and pulls everything again. Callers with unsynced writes that
   * matter must `push()` first.
   */
  resync(): Promise<PullResult>;
  /** When this device last completed a full pull. */
  lastSyncedAt(): Promise<Date | null>;
};

/**
 * Slow work, usually a network call, that must finish later and write its
 * result into documents. Tasks sync like documents; a device claims one
 * through the server before running it, so it runs once across devices and
 * another device takes over within about 90 s if the claimer disappears.
 */
export type StoreTasks = {
  /**
   * Queues the task, which must be one of `StoreOptions.tasks`, under `key`
   * (1–239 chars without `@`, e.g. `parse:sl-123`). Enqueuing under a key
   * that already has a task replaces it: its input, attempts and failure are
   * reset, and a run of the old input never applies.
   */
  enqueue<Schema extends z.ZodType<Storable>>(
    task: TaskDefinition<Schema, any>,
    key: string,
    input: z.input<Schema>
  ): Promise<void>;
  /** Deletes the task. A run in progress here is aborted and does not apply. */
  cancel(key: string): Promise<void>;
  /** Resets a failed task's attempts so it runs again. */
  retry(key: string): Promise<void>;
  /** Null when no task is queued under `key`, which includes one that finished. */
  get(key: string): Promise<TaskState | null>;
  /** Calls `listener` with the current state, then on every change. Returns an unsubscribe. */
  watch(key: string, listener: (state: TaskState | null) => void): () => void;
  /** Every queued task, or only those of `task`, sorted by key. */
  list(task?: TaskDefinition<any, any>): Promise<TaskState[]>;
  /** Like `list`, called now and on every change. Returns an unsubscribe. */
  watchAll(listener: (states: TaskState[]) => void, task?: TaskDefinition<any, any>): () => void;
};

export type TaskState = {
  key: string;
  name: string;
  /** `running` only on the device running it; other devices see `pending`. */
  status: 'pending' | 'running' | 'failed';
  attempts: number;
  /** The last attempt's error. */
  error: string | null;
  /** When the next attempt may start, after a failed one. */
  retryAt: Date | null;
};
