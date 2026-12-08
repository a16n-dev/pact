import type { BaseDocument } from '../types';
import type { CollectionDefinition } from '../collection';
import type { DocCipher } from '../crypto/types';
import type { DatabaseAdapter } from '../adapters/adapter';
import type { BlobAdapter } from '../blobs/blobAdapter';
import type { TaskDefinition } from '../tasks/task';

/**
 * The schemas in `collections` define which collections exist: write
 * validation, migrations, id prefixes, and the sync enumeration are all
 * derived from them, and reads or writes against an undefined collection
 * are rejected. Only internal `_*` collections live outside the list.
 */
export type StoreOptions<
  Defs extends readonly CollectionDefinition[] = readonly CollectionDefinition[],
> = {
  adapter: DatabaseAdapter;
  /** Each defined via `defineCollection`. */
  collections: Defs;
  /**
   * Each defined via `defineTask`. This device runs queued tasks with these
   * names, including ones another device started and abandoned; tasks with
   * other names are left for a device that lists them.
   */
  tasks?: readonly TaskDefinition<any, any>[];
  /** Omit on consumers that only deal in JSON documents. */
  blobs?: BlobAdapter | null;
  /**
   * Blob hashes a document references, unioned across live documents to
   * drive `blobs.prune` and `blobs.pullReferenced`. Omit for domains without
   * blobs: `prune` then refuses to run rather than treat every blob as an
   * orphan. `blobFields` builds this for flat top-level hash fields; write
   * it by hand when references are nested, in arrays, or parsed from a body.
   */
  blobHashes?: (collection: string, doc: BaseDocument) => Iterable<string>;
  /**
   * The key the store opens with; `encryption.setKey` changes it later. Each
   * key is a lens: the store shows only the documents sealed under it, at
   * rest and on the sync wire, and the adapter and server see only `hlc`,
   * `collection`, `id` and the envelope. Pushes of collections with text
   * fields also tell the server how many times the text was compacted, and
   * when a push is a compaction. Without a key the store shows the
   * plain documents. Blob bytes and the internal `_*` collections other than
   * `_tasks` are not encrypted, but any document content they keep is sealed.
   */
  encryption?: { cipher: DocCipher };
  /**
   * How long text edits wait for more edits before the document is pushed,
   * so typing pushes once per pause rather than per keystroke. Lower it when
   * other devices watch edits live. Defaults to 1000.
   */
  textPushDelayMs?: number;
};

/**
 * Subscriber for `store.on('change')`. Blob activity arrives as `_blobs`,
 * outbox changes as `_outbox`, and signing in or out as `_session`.
 */
export type ChangeHandler = (collection: string) => void;
