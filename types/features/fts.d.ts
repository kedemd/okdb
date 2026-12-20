import type { OKDBEnvironment } from '../environment';

/**
 * The trailing `env` argument: an environment object (e.g. `db.env('name')`) or an env name;
 * omitted = the default env.
 */
export type OKDBFtsEnvArg = OKDBEnvironment | string;

/** Tokenizer settings. Defaults: min 2, max 64 (longer tokens truncated), keepNumbers true, toLower true. */
export interface OKDBFtsTokenizerOptions {
    minTokenLength?: number;
    maxTokenLength?: number;
    keepNumbers?: boolean;
    toLower?: boolean;
    stopwords?: string[];
}

export interface OKDBFtsConfig {
    /**
     * `'word'` (default): BM25 word index. `'trigram'`: code-point trigram index for sound case-insensitive substring
     * pre-filtering via `contains()` (no `search()`); see docs/fts.md "Trigram indexes".
     */
    kind?: 'word' | 'trigram';
    /** Non-empty list of field paths to index. */
    fields: string[];
    /** Word indexes only. */
    tokenizer?: OKDBFtsTokenizerOptions;
}

/** Persisted status of one FTS index. */
export type OKDBFtsIndexStatus = 'creating' | 'resetting' | 'ready' | 'waiting' | 'dropping' | 'error';

export interface OKDBFtsListEntry {
    name: string;
    status: OKDBFtsIndexStatus | null;
    config: OKDBFtsConfig | null;
    created: number | null;
    updated: number | null;
    error: { message: string; timestamp: number } | null;
    /**
     * Per-TYPE async processor state. Repeated identically on every entry of the same type.
     * Reflects the single processor that drives all FTS indexes on this type.
     */
    processorState: 'building' | 'online' | 'error' | 'waiting' | null;
    /**
     * Per-TYPE number of changes the async processor has not yet indexed. Repeated identically
     * on every entry of the same type. 0 = caught up.
     */
    lag: number | null;
    /**
     * Approximate bytes stored for this index (excludes env-level shared dictionaries). `null` unless `list(.., { stats: true })`:
     * computing it reads the whole index.
     */
    sizeBytes: number | null;
    /** A live build (this process or another) owns the index right now. */
    building: boolean;
    /** `config.kind` (`'word'` when unset). */
    kind: 'word' | 'trigram';
    /**
     * Trigram indexes: the extractor tag `"<version>/<unicode>"` the postings were built with (`contains` answers only when it
     * equals {@link OKDBFtsCapabilities.trigramVersion}; a mismatch is rebuilt on open). `null` for word indexes, and for a
     * trigram index whose tag is not stored yet.
     */
    trigramVersion: string | null;
}

/** `fts.capabilities()`: feature detection without probing. */
export interface OKDBFtsCapabilities {
    kinds: Array<'word' | 'trigram'>;
    /** The tag a trigram index built by this binary gets, e.g. `'2/16.0.0'`. */
    trigramVersion: string;
    /** `contains(..., { detail: true })` is supported. */
    containsDetail: boolean;
    /** A build waiting for an async field resolver parks and is resumed (it is not restarted). */
    buildParks: boolean;
    /** `containsQuery()` is supported. */
    containsQuery: boolean;
}

/** An FTS index as reported by fts.list(). Alias of {@link OKDBFtsListEntry}. */
export type OKDBFtsIndex = OKDBFtsListEntry;

export interface OKDBFtsContainsOptions {
    /** More candidates than this → null (scan instead). Not a truncation: the result is always a complete superset. */
    limit?: number;
    /** Return `{keys, unvouched, pending}` instead of their union (a word index always has empty `unvouched` / `pending`). */
    detail?: boolean;
    /**
     * `containsQuery` (and a trigram literal's own early stop): stop narrowing an AND once it has at most this many candidates
     * (default 8). Never affects soundness.
     */
    stopAt?: number;
}

/**
 * A `containsQuery` tree: a literal on the call's index, `{ lit, index }` on another FTS index of the same type, or AND / OR of
 * subtrees (no NOT). At most 64 literals, nesting depth 8; violations throw `INVALID_FTS`.
 */
export type OKDBFtsContainsQuery =
    | string
    | { lit: string; index?: string }
    | { and: OKDBFtsContainsQuery[] }
    | { or: OKDBFtsContainsQuery[] };

/** `contains(..., { detail: true })`. Candidates = `keys ∪ unvouched ∪ pending`. */
export interface OKDBFtsContainsDetail {
    /** Vouched candidates (docId order). */
    keys: string[];
    /** Docs the index cannot vouch for (changed since the build, non-text field values, too large, failed field resolve). */
    unvouched: string[];
    /** Keys put after the index's durable drain position — not evaluated. */
    pending: string[];
}

export interface OKDBFtsSearchOptions {
    /** Max results (integer >= 1). Default 50. */
    limit?: number;
    /** 'and' (default): every query token must match; 'or': any token, ranked by score. */
    mode?: 'and' | 'or';
    /** Match query tokens as prefixes (an exact word scores above a prefix-only completion). */
    prefix?: boolean;
}

/** One hydrated hit from fts.searchDocs(). */
export interface OKDBFtsSearchResult {
    key: string;
    /** The document, or null if it vanished between search and hydration. */
    value: unknown;
    version: number | null;
    /** BM25 relevance score (higher = more relevant). */
    score: number | null;
    /** Number of unique query tokens. */
    numTerms: number;
    /** The query's BM25 upper bound (Σ idf·(k1+1)); score / maxScore ∈ (0, 1). */
    maxScore: number;
}

/** A searchDocs() hit. Alias of {@link OKDBFtsSearchResult}. */
export type OKDBFtsQueryResult = OKDBFtsSearchResult;

/** Return of fts.envSize(). */
export interface OKDBFtsEnvSize {
    /** ~fts/<env>/ + ~fts/<env>_docs/ data.mdb file sizes. */
    diskBytes: number;
    /** Stored bytes (index payloads + shared dictionaries). */
    payloadBytes: number;
    indexPayloadBytes: number;
    sharedDictBytes: number;
    /** LMDB free pages (reclaimable). */
    slackBytes: number;
    indexes: Array<{ type: string; name: string; sizeBytes: number }>;
}

/** Return of fts.compactStorage(). */
export interface OKDBFtsCompactResult {
    ok: true;
    sizeBefore: number;
    sizeAfter: number;
    saved: number;
    savedPct: number;
}

/**
 * Full-text search (`db.fts`). Every method takes an optional trailing `env` — an environment
 * OBJECT (e.g. `db.env('name')`), not a name string; omitted = the 'default' env.
 */
export declare class OKDBFts {
    /**
     * Register a new FTS index on a type. The build runs in the background; await ready(type).
     * Throws ALREADY_EXISTS, INVALID_FTS, or a type-not-registered error.
     */
    register(type: string, name: string, config: OKDBFtsConfig, timestamp?: number, env?: OKDBFtsEnvArg): Promise<void>;

    /** Idempotent register — no-op if an index with this name already exists (config is not compared). */
    ensure(type: string, name: string, config: OKDBFtsConfig, env?: OKDBFtsEnvArg): Promise<void>;

    /** Drop an FTS index. No-op if it does not exist. Storage is reclaimed in the background. */
    drop(type: string, name: string, env?: OKDBFtsEnvArg): Promise<void>;

    /**
     * Rebuild an FTS index in the background (`clear` defaults to true). Throws NOT_FOUND, or FTS_BUILD_TAKEN_OVER when another
     * process (or a reset / drop) took the build over and the index is not ready yet (await ready(type)).
     */
    reset(type: string, name: string, clear?: boolean, env?: OKDBFtsEnvArg): Promise<void>;

    /** Returns true if the FTS index exists. */
    has(type: string, name: string, env?: OKDBFtsEnvArg): boolean;

    /** Returns the index status, or null if not registered. */
    status(type: string, name: string, env?: OKDBFtsEnvArg): OKDBFtsIndexStatus | null;

    /** List all FTS indexes for a type. */
    list(type: string, env?: OKDBFtsEnvArg, options?: { stats?: boolean }): OKDBFtsListEntry[];

    /** Supported index kinds and the current trigram extractor tag. */
    capabilities(): OKDBFtsCapabilities;

    /**
     * Resolves true when all FTS indexes on the type finish their build. Rejects with
     * FTS_BUILD_FAILED if a build failed (reset() retries). `name` is accepted but ignored.
     */
    ready(type: string, name?: string, env?: OKDBFtsEnvArg): Promise<boolean>;

    /**
     * Waits for the type's FTS processor to reach the current write position (or error), then
     * compacts the live tier into the frozen tier. Use when a write must be searchable immediately.
     */
    flush(type: string, env?: OKDBFtsEnvArg): Promise<void>;
    /** The waiting half of flush(): resolves once the type's FTS processor applied every write made so far; no compaction. */
    catchUp(type: string, env?: OKDBFtsEnvArg): Promise<void>;
    /** Where the type's FTS processor is, without waiting: `pending = head - applied` (0: every write is searchable). */
    pending(type: string, env?: OKDBFtsEnvArg): { head: number; applied: number; pending: number };

    /** Roll every live-tier posting of the type's indexes into the frozen tier (flush() does this). */
    compact(type: string, env?: OKDBFtsEnvArg): Promise<void>;

    /** Env-level FTS storage summary. */
    envSize(env?: OKDBFtsEnvArg): OKDBFtsEnvSize;

    /** Rewrite the env's ~fts store files to reclaim LMDB slack (env.compact() calls this). */
    compactStorage(env?: OKDBFtsEnvArg): Promise<OKDBFtsCompactResult>;

    /** Search an index. Returns matching document keys (at most `limit`, default 50). Throws NOT_FOUND. */
    search(type: string, name: string, query: string, options?: OKDBFtsSearchOptions, env?: OKDBFtsEnvArg): string[];

    /**
     * Candidate pre-filter for case-insensitive SUBSTRING search: the keys (docId order) of a SUPERSET of the documents whose
     * indexed text contains `literal` (ASCII case folding), from the existing term dictionary — or `null` when the index cannot
     * answer soundly (literal without an indexable run, index not ready / lagging, more than `options.limit` candidates).
     * On a `kind: 'trigram'` index: Unicode simple case folding (sound for ASCII-ci, Unicode-ci and `(?i)` regex literals),
     * matching within one line of one field value; the result is `keys ∪ unvouched ∪ pending` (see `detail`); `null` for a
     * 1-char literal, a too-common 2-char pair, a not-ready / version-mismatched index or more than 4096 pending changes.
     * Verify each candidate yourself. Throws NOT_FOUND.
     */
    contains(
        type: string,
        name: string,
        literal: string,
        options?: OKDBFtsContainsOptions & { detail?: false },
        env?: OKDBFtsEnvArg,
    ): string[] | null;
    contains(
        type: string,
        name: string,
        literal: string,
        options: OKDBFtsContainsOptions & { detail: true },
        env?: OKDBFtsEnvArg,
    ): OKDBFtsContainsDetail | null;

    /**
     * `contains` over a boolean tree of literals: a SUPERSET of the docs satisfying `query`, as one answer (`keys ∪ unvouched ∪
     * pending`), or `null` = unknown. AND drops unknown children (all unknown → null); OR with an unknown child is unknown. Word
     * leaves keep the word contract (ASCII / lowercase-commuting folding): gate them yourself. Throws INVALID_FTS on a bad query,
     * NOT_FOUND for an unknown `name`.
     */
    containsQuery(
        type: string,
        name: string,
        query: OKDBFtsContainsQuery,
        options?: OKDBFtsContainsOptions & { detail?: false },
        env?: OKDBFtsEnvArg,
    ): string[] | null;
    containsQuery(
        type: string,
        name: string,
        query: OKDBFtsContainsQuery,
        options: OKDBFtsContainsOptions & { detail: true },
        env?: OKDBFtsEnvArg,
    ): OKDBFtsContainsDetail | null;

    /** Search and return hydrated documents with scores. */
    searchDocs(
        type: string,
        name: string,
        query: string,
        options?: OKDBFtsSearchOptions & { keysOnly?: false },
        env?: OKDBFtsEnvArg,
    ): OKDBFtsSearchResult[];
    /** `keysOnly: true` behaves exactly like search(). */
    searchDocs(
        type: string,
        name: string,
        query: string,
        options: OKDBFtsSearchOptions & { keysOnly: true },
        env?: OKDBFtsEnvArg,
    ): string[];
}
