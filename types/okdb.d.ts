import type { EventEmitter } from 'events';
import type { Server, IncomingMessage, ServerResponse } from 'http';
import type {
    OKDBOptions,
    OKDBEnvironmentConfig,
    OKDBPrimaryKey,
    OKDBIndexKey,
    OKDBIndexSpec,
    OKDBFilter,
    OKDBRangeOptions,
    OKDBPrefixOptions,
    OKDBQueryOptions,
    OKDBHybridQueryOptions,
    OKDBIndexRangeOptions,
    OKDBGeoQueryOptions,
    OKDBFtsQueryOptions,
    OKDBWriteOptions,
    OKDBRemoveOptions,
    OKDBTransactionOptions,
    OKDBEntry,
    OKDBIndexEntry,
    OKDBQueryEntry,
    OKDBChangeEntry,
    OKDBRangeIterable,
    OKDBIndexDefinition,
    OKDBRegisterIndexOptions,
    OKDBEnsureDefinition,
    OKDBTypeSchema,
    OKDBRemoveEnvironmentResult,
    OKDBTtlListOptions,
    OKDBTtlInfo,
    OKDBTtlListResult,
    OKDBTtlStats,
    OKDBTtlSweepResult,
    OKDBResolvedOptions,
    OKDBRoleFlags,
    OKDBInfoResult,
} from './options';
import type {
    OKDBEnvironment,
    OKDBEnvProcessor,
    OKDBProcessorStatus,
    OKDBTransaction,
    OKDBTransactionFacade,
    OKDBTransactionOp,
    OKDBTxnResult,
} from './environment';
import type { OKDBQueue } from './features/queue';
import type { OKDBFiles } from './features/files';
import type { OKDBSync } from './features/sync';
import type { OKDBAuth } from './features/auth';
import type { OKDBEmbeddings } from './features/embeddings';
import type { OKDBFts, OKDBFtsSearchResult } from './features/fts';
import type { OKDBEngines } from './features/engines';
import type { OKDBFunctions } from './features/functions';
import type { OKDBPipelines } from './features/pipelines';
import type { OKDBMcp } from './features/mcp';
import type { OKDBAdmin } from './features/admin';
import type { OKDBApi } from './features/api';
import type { OKDBLicenses } from './features/licenses';

// ── HTTP ──────────────────────────────────────────────────────────────────────

/** Request object seen by middleware, guards and route handlers. */
export interface OKDBHttpRequest {
    method: string;
    path: string;
    headers: Record<string, string | string[] | undefined>;
    body: unknown;
    query: Record<string, unknown>;
    params?: Record<string, string | undefined>;
    cookies?: Record<string, string>;
    context: Record<string, unknown>;
    [key: string]: unknown;
}

/** A normalized response (`handle()` resolves to one). JSON bodies use the
 *  `{ data, error, meta }` envelope. */
export interface OKDBHttpResponse {
    status: number;
    headers: Record<string, string>;
    body: unknown;
}

/** Route handler input: `{ params, query, headers, body, context, … }`. Return
 *  `{ result }`, `{ status, body, headers }`, a stream/buffer/string, or nothing. */
export type OKDBHttpRouteHandler = (req: OKDBHttpRequest & Record<string, any>) => unknown;

export interface OKDBHttp {
    /**
     * Start the built-in HTTP server (REST API + admin UI). Single-process only — a
     * `{ workers }` option throws HTTP_CLUSTER_REMOVED (use the `okdb` CLI's cluster, or run
     * several processes behind a load balancer).
     * `host` binds one address (default: all interfaces); an array binds each address with its
     * own server sharing one request handler. Returns the Node `http.Server` — for an array, the
     * one bound to the first address (all of them are on `servers`; an 'error' from any is
     * re-emitted on the returned one; `close()` closes them all). A string / array second
     * argument is shorthand for `{ host }`.
     */
    listen(port: number, opts?: string | string[] | { host?: string | string[] }): Server;
    /** Stop every server started by listen(). */
    close(options?: Record<string, unknown>): Promise<void>;
    /** The server returned by the last listen(), or null. */
    readonly server: Server | null;
    /** Every server the last listen() started (one per bound host). */
    readonly servers: Server[];
    /** Max JSON request body in bytes (default 5 MB). */
    maxBodyBytes: number;
    /** Add a middleware: `(req, res, next) => …`; call `await next()` to continue. */
    use(fn: (req: OKDBHttpRequest, res: unknown, next: () => Promise<unknown>) => unknown): void;
    /** Add a guard: runs before middleware for matching requests; return false to deny. */
    guard(match: (req: OKDBHttpRequest) => boolean, handler: (req: OKDBHttpRequest, res: unknown) => unknown): void;
    /** Register a route. Path params use `:name`; a trailing `/*` matches a subtree. */
    add(method: string, path: string, handler: OKDBHttpRouteHandler, meta?: Record<string, unknown>): void;
    /** Register a raw-body route (`context.rawStream` carries the unparsed request body). */
    addRaw(method: string, path: string, handler: OKDBHttpRouteHandler, meta?: Record<string, unknown>): void;
    /** Register a Server-Sent Events endpoint. `setup` returns an optional cleanup function. */
    addSSE(
        path: string,
        setup: (conn: {
            send(event: string, data: unknown): void;
            close(): void;
            query: Record<string, unknown>;
            headers: Record<string, unknown>;
            context: { req?: IncomingMessage; res?: ServerResponse; [key: string]: unknown };
            setHeader(name: string, value: string): void;
        }) => unknown,
        meta?: Record<string, unknown>,
    ): void;
    /** Dispatch a request through guards, middleware and routes without a server (bring your own
     *  framework). */
    handle(
        method: string,
        path: string,
        request?: {
            body?: unknown;
            query?: Record<string, unknown>;
            headers?: Record<string, unknown>;
            [key: string]: unknown;
        },
        context?: { req?: IncomingMessage; res?: ServerResponse; [key: string]: unknown },
    ): Promise<OKDBHttpResponse>;
    listRoutes(): Array<{ method: string; path: string; meta: Record<string, unknown>; [key: string]: unknown }>;
}

// ── Processors facade ─────────────────────────────────────────────────────────

/**
 * `db.processors` — processing participation control + status.
 * Removed: `process()`, `processRest()`, `processEverything()` (throw — use `processors: true`).
 */
export interface OKDBProcessors {
    /** Begin participating — un-gate lease claiming; the first call also runs the per-store
     *  view boot that open() skips on a non-participating node. Resolves true on state change. */
    start(): Promise<boolean>;
    /** Cease participating — finish in-flight quanta, release leases (peers fail over), park
     *  registrations. Resolves true on state change. */
    stop(): Promise<boolean>;
    /** Leased (`single`) processors across user envs. */
    status(): { participate: boolean; processors: Array<OKDBProcessorStatus & { env: string }> };
}

export interface OKDBPressure {
    /** Max oldest-pending commit age across open envs (THE stall signal). */
    writerStallMs: number;
    writerDepth: number;
    /** Max durable processor lag (clock units) across user envs. */
    maxDurableLag: number;
    /** Pending + retry jobs across user envs (workload context; not in `score`). */
    queuePending: number;
    loopLagMs: number;
    /** Max of the normalized distress signals: ≥ 1 ≈ at the documented limits. */
    score: number;
}

// ── Migration and plugins ─────────────────────────────────────────────────────

export interface OKDBMigrate {
    /** Streaming NDJSON export (`{ env?, types?, changes?, blobs? }`). */
    exportToStream(stream: NodeJS.WritableStream, options?: Record<string, unknown>): Promise<unknown>;
    exportToFile(filePath: string, options?: Record<string, unknown>): Promise<unknown>;
    exportEnvsToStream(stream: NodeJS.WritableStream, options?: Record<string, unknown>): Promise<unknown>;
    importFromStream(stream: NodeJS.ReadableStream, options?: Record<string, unknown>): Promise<unknown>;
    importFromFile(filePath: string, options?: Record<string, unknown>): Promise<unknown>;
    /** Hot backup into a new directory (unrestricted from code; HTTP/MCP backups stay under `backup.root`). */
    backup(destDir: string, options?: Record<string, unknown>): Promise<unknown>;
    backupRoot(): string;
    resolveBackupDest(destDir: string): string;
    export(options?: Record<string, unknown>): Promise<unknown>;
    import(data: unknown, options?: Record<string, unknown>): Promise<unknown>;
    exportJSON(options?: Record<string, unknown>): Promise<unknown>;
    importJSON(json: unknown): Promise<unknown>;
    exportBlobs(targetDir: string): Promise<unknown>;
    importBlobs(sourceDir: string): Promise<unknown>;
    validateBlobIntegrity(): Promise<unknown>;
    repairBlobRefs(): Promise<unknown>;
}

// ── Restore points (docs/restore-points.md) ───────────────────────────────────

/** The result of the last verify of a point. */
export interface OKDBRestorePointCheck {
    state: 'unchecked' | 'trusted' | 'failed';
    level?: 'quick' | 'deep';
    at?: string;
    detail?: string;
}

/** `state.json`: the mutable part of a point. */
export interface OKDBRestorePointState {
    check: OKDBRestorePointCheck;
    pin: boolean;
    /** Who set the pin (only while `pin`): `upgrade` = the automatic pin of an upgrade point, released by the next one. */
    pinnedBy?: 'user' | 'upgrade';
}

/** One member of a point's family (its files are in `members/<n>/`). */
export interface OKDBRestorePointMember {
    n: number;
    role: 'records' | 'keyring' | 'time-machine' | 'vectors';
    env: string;
    dir?: string;
    clock?: number;
    entries?: number;
    bytes: number;
    sha256: string;
    compacted?: boolean;
    registry?: unknown;
}

/** `manifest.json` of a point: written once, never rewritten. */
export interface OKDBRestorePointManifest {
    format: number;
    id: string;
    env: string;
    kind: 'base';
    chain: string;
    parent: string | null;
    group: string | null;
    takenAt: string;
    reason: string | null;
    trigger: 'manual' | 'app' | 'upgrade' | 'rebuild' | 'repair';
    /** Opaque JSON of the app; okdb stores it and hands it back. */
    stamp: unknown;
    /** The okdb version that took the point. */
    okdb: string;
    /** The store's storage-version stamp at the moment of the point (`version` is what the version rules compare). */
    layout: { version?: string; packageVersion?: string } | null;
    storeId: string;
    instant: boolean;
    encrypted: boolean;
    userKeyId: string | null;
    policy: { vectors: boolean };
    members: OKDBRestorePointMember[];
    files: { count: number; bytes: number; sha256: string };
    lacks: string[];
}

/** A point as `list` / `get` / `take` return it: manifest plus state. */
export type OKDBRestorePoint = OKDBRestorePointManifest & OKDBRestorePointState;

/** Points taken at one instant, one per env. */
export interface OKDBRestorePointGroup {
    format: number;
    id: string;
    takenAt: string;
    reason: string | null;
    trigger: 'manual' | 'app' | 'upgrade' | 'rebuild' | 'repair';
    stamp: unknown;
    /** env name → point id. */
    points: Record<string, string>;
}

/** The newest point of an env. */
export interface OKDBRestorePointLast {
    id: string;
    takenAt: string;
    /** The point's check state. */
    check: OKDBRestorePointCheck['state'];
}

export interface OKDBRestorePointList {
    /** `licensed: false`: taking new points needs a license with `restorePoints` (or `timeMachine`, which implies it);
     *  every operation on existing points (verify, restore, pin, remove…) still works. */
    repo: { dir: string; bytes: number; sameVolume: boolean; licensed: boolean };
    /** Per env, points newest first. */
    /** `live: false` — the env was removed; only its points are left (an in-place restore re-creates it). */
    envs: Record<
        string,
        { included: boolean; live: boolean; last: OKDBRestorePointLast | null; points: OKDBRestorePoint[] }
    >;
    groups: OKDBRestorePointGroup[];
}

export interface OKDBRestorePointStatus {
    envs: Record<string, { included: boolean; last: OKDBRestorePointLast | null }>;
    /** The operation running on the store in any process (`env: null` for a group), else `null`. */
    running: {
        env: string | null;
        op: 'take' | 'verify' | 'materialize' | 'restore' | 'remove';
        pid: number;
        since: string;
    } | null;
    /** `false`: taking new points (manual or automatic) needs a license with `restorePoints` (or `timeMachine`, which
     *  implies it); restore and every other operation on existing points still work. */
    licensed: boolean;
}

/** What `take()` without `env` returns. Tell it from a point with `'points' in result` (a point has a `group` field too). */
export interface OKDBRestorePointGroupTake {
    group: OKDBRestorePointGroup;
    points: OKDBRestorePoint[];
}

/** What `restore` returns. */
export interface OKDBRestorePointRestoreResult {
    /** The env restored (a point). */
    env?: string;
    /** The group restored (a group id). */
    group?: string;
    /** The id restored. */
    point: string;
    /** Where the replaced live files were moved (`<store>-before-restore-<time>/`, kept until you delete it); `null` for `as`. */
    aside: string | null;
    /** Derived data being rebuilt in the background (`fts`, `vectors-dir`, `vectors`, `storage-migration`, …). */
    rebuilding: string[];
}

/** Error codes of `db.restorePoints.*` (`err.code`), besides okdb's usual ones (`INVALID_ARGUMENT`, `ENV_NOT_FOUND`, …). */
export type OKDBRestorePointErrorCode =
    | 'POINT_NOT_CONFIGURED'
    | 'POINT_NOT_FOUND'
    | 'POINT_NOT_TRUSTED'
    | 'POINT_BUSY'
    | 'POINT_NO_ROOM'
    | 'POINT_KEY_MISMATCH'
    | 'POINT_STAMP_REFUSED'
    | 'POINT_LAYOUT_OLDER'
    | 'POINT_LAYOUT_UNSUPPORTED'
    | 'POINT_LAYOUT_NEWER'
    | 'POINT_FORMAT_NEWER'
    | 'POINT_PROTECTED'
    | 'POINT_INVALID'
    | 'POINT_DEST_NOT_EMPTY'
    | 'POINT_DEST_OVERLAPS'
    | 'STORE_IN_USE'
    | 'STORE_NOT_FOUND'
    | 'POINT_RESTORE_FAILED'
    | 'POINT_RESTORE_UNFINISHED'
    | 'POINT_PATH_OUTSIDE_ROOT'
    | 'POINT_ENV_OUTSIDE_STORE'
    | 'SWAP_FINISH_PENDING'
    | 'SWAP_FAILED'
    | 'SWAP_JOURNAL_CONFLICT'
    | 'SWAP_JOURNAL_CORRUPT'
    | 'SWAP_JOURNAL_FOREIGN'
    | 'UPGRADE_LOCK_TIMEOUT';

/**
 * Restore points (`db.restorePoints`, docs/restore-points.md). Off unless the `restorePoints` option is set: every method then
 * rejects with `POINT_NOT_CONFIGURED`. Errors carry an {@link OKDBRestorePointErrorCode} in `err.code`. Every call blocks the
 * thread while it runs (like `migrate.backup`); call `take` / `verify` / `restore` / `remove` outside a write group
 * (inside one they reject with `POINT_BUSY`).
 */
export interface OKDBRestorePoints {
    /** A point of `env`, or (no env) a group of every included env and `~system`. */
    take(options?: {
        env?: string;
        reason?: string;
        stamp?: unknown;
        trigger?: 'manual' | 'app' | 'upgrade' | 'rebuild' | 'repair';
        pin?: boolean;
        verify?: boolean;
    }): Promise<OKDBRestorePoint | OKDBRestorePointGroupTake>;
    list(options?: { env?: string }): Promise<OKDBRestorePointList>;
    /** Manifest + state of a point, or the group record. */
    get(id: string): Promise<OKDBRestorePoint | OKDBRestorePointGroup>;
    verify(id: string, options?: { deep?: boolean }): Promise<OKDBRestorePointCheck>;
    materialize(
        id: string,
        dir: string,
    ): Promise<{ dir: string; members: Array<{ env: string; role: string; dir: string; bytes: number }> }>;
    /**
     * Restore a point or a group. With `as`: a separate store at that directory (absent or empty; new identity), the live
     * store untouched. Without: a point of ONE env goes back in place on the live store (other processes let go of the env
     * for a moment; `POINT_BUSY` with `details.retryable` = nothing changed, retry; `SWAP_FINISH_PENDING` = restored, a
     * registry update finishes at the next open); a group in place rejects with `STORE_IN_USE` (it needs the store closed:
     * `okdb points restore <groupId> --path <store>`). `acceptStamp` (if given) judges the point's stamp first; `false` refuses
     * with `POINT_STAMP_REFUSED`. `force` changes no check.
     */
    restore(id: string, options?: { as?: string; force?: boolean }): Promise<OKDBRestorePointRestoreResult>;
    /** Refuses the newest trusted point of an env and pinned points (`POINT_PROTECTED`) unless `force`; a group id removes its points. */
    remove(id: string, options?: { force?: boolean }): Promise<{ removed: string[]; freedBytes: number }>;
    /** Keep a point out of retention (`pinnedBy: 'user'`); returns the point's state. A group id is not accepted. */
    pin(id: string): Promise<OKDBRestorePointState>;
    /** Release a point's pin (a user pin or an automatic upgrade pin); returns the point's state. */
    unpin(id: string): Promise<OKDBRestorePointState>;
    status(): Promise<OKDBRestorePointStatus>;
}

/** A plugin module: `register()` runs synchronously at registration (no IO) and may return start/stop hooks. */
export interface OKDBPluginModule<O = Record<string, unknown>> {
    name: string;
    /** Names of plugins that must be registered first (PLUGIN_DEPENDENCY_MISSING otherwise). */
    requires?: string[];
    register(okdb: OKDB, options: O): void | { start?(okdb: OKDB): unknown; stop?(okdb: OKDB): unknown };
}

export interface OKDBPluginRegistry {
    /** Register before open() (INVALID_STATE after). start() hooks run after open() completes, stop() hooks in reverse
     *  order inside close(). */
    register<O>(module: OKDBPluginModule<O>, options?: O): void;
}

// ── Main class ────────────────────────────────────────────────────────────────

/**
 * The top-level okdb instance. Document operations on `db` delegate to the `default`
 * environment; use `db.env(name)` for others.
 *
 * Removed: `db.workers` (throws WORKERS_REMOVED — run more processes with `processors: true`).
 */
export declare class OKDB {
    /** Default values of the storage options (`maxDbs`, `pageSize`, `compression`, `mapSize`, `durability`, …). */
    static readonly defaults: OKDBOptions;
    /** Every constructor option name okdb recognizes; an unknown key logs a warning (once per process). */
    static readonly KNOWN_OPTIONS: ReadonlySet<string>;
    /** Which core this process runs: always `'native'` in okdb 3. */
    static readonly implementation: 'native';
    /** Absolute path of the native file this process loaded (`native/<platform>/okdb-node.<platform>.node`, or the
     *  `OKDB_NATIVE_BINARY` override). A C-bridge host in the same process dlopens this file. */
    static readonly nativeBinaryPath: string | null;
    /** Sentinel Buffer for open-ended index range ends: `end: [prefix, OKDB.HIGH_SENTINEL]`. */
    static HIGH_SENTINEL: Buffer;
    /**
     * Register a named custom bucket projection, process-wide. Views reference it by name
     * (`bucket: { field, granularity, project: '<name>' }`) — a function can't be persisted.
     * Call before open() in every process that opens the store; a stored view whose projection
     * is unregistered at open() is held back (getMeta → state 'error') until registered + rebuilt.
     */
    static registerBucketProjection(name: string, fn: (value: unknown) => string | null | undefined): void;
    /**
     * Register a named custom view reducer, process-wide (all envs). Like
     * `env.views.registerReducer`, but callable before open() so a stored view using it is
     * live from boot. Name must start with '$' and not be a built-in or `$ref`.
     */
    static registerViewReducer(name: string, reducer: import('./features/views').OKDBCustomReducer): void;
    /**
     * Copy a CLOSED store to `dstPath` (must not exist or be empty) as a distinct store: its first
     * open gives it a fresh identity (new id, bus group, token secret, sync keypair; no sync
     * membership; leases dropped) while every document, index, view, FTS index, time-machine
     * history and processor cursor carries over — nothing is rebuilt. Throws STORE_IN_USE when
     * the source is open (detected on Linux), CLONE_DEST_NOT_EMPTY, CLONE_DEST_OVERLAPS_SOURCE,
     * STORE_NOT_FOUND. For a live store: `db.migrate.backup(dir)` then `OKDB.reidentify(dir)`.
     */
    static clone(srcPath: string, dstPath: string): Promise<{ path: string; files: number; bytes: number; ms: number }>;
    /**
     * Mark a closed copy of a store (cp, a restored backup) to take a fresh identity on its next
     * open — the step `clone()` ends with. Idempotent; applied exactly once by the first open.
     */
    static reidentify(storePath: string): { path: string; pending: true; alreadyPending: boolean };

    constructor(dbPath: string, options?: OKDBOptions);

    readonly path: string;
    /** Instance identity (set at open()). */
    readonly id: string;
    /** Identities this store had before it was cloned / re-identified, oldest first ([] for an original). */
    readonly formerIds: string[];
    readonly options: OKDBOptions;
    readonly events: EventEmitter;
    /** The okdb package version (no env needs to be open). */
    readonly version: string;
    /** Lifecycle state. */
    readonly state: string;

    // ── Subsystems ────────────────────────────────────────────────────────────
    readonly http: OKDBHttp;
    readonly auth: OKDBAuth;
    readonly log: unknown;
    /** The local UDP bus that wakes peer processes on the same store (`{ state, isRunning, emit }`); null before open() /
     *  after close() or when the bus is off. */
    readonly bus: {
        readonly state: string;
        readonly isRunning: boolean;
        emit(event: string, data?: string): void;
    } | null;
    /** Not available in okdb 3: any member call throws NOT_IMPLEMENTED_NATIVE (null when constructed with `admin: false`).
     *  The admin UI itself is served by `db.http.listen()`. */
    readonly admin: OKDBAdmin | null;
    /** Not available in okdb 3: any member call throws NOT_IMPLEMENTED_NATIVE. Add routes with `db.http.add()`. */
    readonly api: OKDBApi;
    readonly sync: OKDBSync;
    readonly embeddings: OKDBEmbeddings;
    readonly fts: OKDBFts;
    /** Engine orchestrator (per-env engines live on `env.engines`). */
    readonly engines: OKDBEngines;
    /** Read-only pipeline coordinator (create/update on `env.pipelines`). */
    readonly pipelines: OKDBPipelines;
    /** Install / list / inspect licenses from code (after open()). */
    readonly licenses: OKDBLicenses;
    /** Functions registered in `~system` (per-env functions live on `env.functions`). */
    readonly functions: OKDBFunctions;
    readonly mcp: OKDBMcp;
    readonly processors: OKDBProcessors;
    /** Process registry (the `/api/processes` census). */
    readonly processes: unknown;
    readonly meta: unknown;
    /** Export / import / backup (see docs/migration.md). */
    readonly migrate: OKDBMigrate;
    /** Restore points (needs the `restorePoints` option; docs/restore-points.md). */
    readonly restorePoints: OKDBRestorePoints;
    /** Plugin registry (see docs/plugins.md): register before open(). */
    readonly plugins: OKDBPluginRegistry;
    /** Named cross-process mutexes in `~system`. */
    readonly locks: unknown;
    /** The default env's processor. */
    readonly processor: OKDBEnvProcessor;
    /** The default env's views (`db.env('default').views`). */
    readonly views: import('./features/views').OKDBViews;
    /** C-bridge attach helpers (see docs/c-bridge.md): the handle for `attach()`, the address of this image's
     *  `OkdbBridgeV1` table for ABI 1, and the path of the loaded native file. */
    readonly _native: { bridgeHandle(): number; bridgeTable(): bigint; bridgeLibPath(): string };

    // ── Queue and files are shortcuts to the default env ──────────────────────
    readonly queue: OKDBQueue;
    readonly files: OKDBFiles;

    // ── Lifecycle ─────────────────────────────────────────────────────────────
    /** Open the store. If it throws (any phase: env open, storage version check, a plugin's
     *  start(), …), everything it had opened is released before the error propagates and the
     *  instance is left `stopped`: close() is then a no-op, and a retry needs a NEW instance. */
    open(): Promise<void>;
    /** Close the instance. A no-op on a stopped instance (after close() or a failed open()). */
    close(): Promise<void>;
    /** Resolved role flags. `engines`/`compaction` are fixed for the instance's lifetime;
     *  `processors` reflects CURRENT participation (see processors.start/stop). */
    readonly role: OKDBRoleFlags;
    /** Composite load signal for this node (cached 250 ms; safe to poll per claim). The
     *  standard admission policy is `() => db.pressure().score < 1`. */
    pressure(): OKDBPressure;
    /** OKDB_DIAG snapshot (`{ enabled: false, … }` unless OKDB_DIAG=1). */
    diag(): Record<string, unknown>;
    /** @deprecated Pools were removed; use per-processor pause/resume instead. */
    setProcessingConfig(config: Record<string, unknown>): Promise<void>;
    /** Boot the stored runtime declarations (engines/pipelines when `engines` is on, views on a participating node) —
     *  what open() does unless constructed with `runtimeDeclarations: false`. */
    bootRuntimeDeclarations(): Promise<void>;

    // ── Environment management ────────────────────────────────────────────────
    readonly default: OKDBEnvironment;
    /** An already-open env (throws ENV_NOT_FOUND otherwise — use openEnv() for lazy open). */
    env(name?: string): OKDBEnvironment;
    /** Open a registered env on demand (envs always open lazily). Idempotent; throws
     *  ENV_NOT_FOUND for an unregistered name. */
    openEnv(name: string): Promise<OKDBEnvironment>;
    /** Create (register + open) an env; idempotent. The name is one directory inside the store: an empty name, `.`, or one
     *  with `..`, `/`, a backslash or NUL throws INVALID_ARGUMENT (an env already registered under such a name still opens). */
    createEnvironment(name: string, config?: OKDBEnvironmentConfig): Promise<OKDBEnvironment>;
    removeEnvironment(name: string, options?: { keepSubEnvs?: string[] }): Promise<OKDBRemoveEnvironmentResult>;
    /** Envs that failed to open at boot: `{ [name]: { path, error, at } }`. */
    readonly quarantinedEnvs: Record<string, { path: string; error: unknown; at: number }>;

    // ── Info ──────────────────────────────────────────────────────────────────
    readonly info: OKDBInfoResult;
    getResolvedOptions(): OKDBResolvedOptions;

    // ── Transactions ──────────────────────────────────────────────────────────
    transaction(options?: OKDBTransactionOptions): OKDBTransaction;
    txn(
        work: ((txn: OKDBTransactionFacade) => unknown) | OKDBTransactionOp[],
        options?: OKDBTransactionOptions,
    ): Promise<OKDBTxnResult>;

    // ── CRUD (default env) ────────────────────────────────────────────────────
    put(type: string, key: OKDBPrimaryKey, value: unknown, options?: OKDBWriteOptions): Promise<void>;
    update(type: string, key: OKDBPrimaryKey, value: unknown, options?: OKDBWriteOptions): Promise<void>;
    patch(type: string, key: OKDBPrimaryKey, patch: Record<string, unknown>, options?: OKDBWriteOptions): Promise<void>;
    create(type: string, key: OKDBPrimaryKey, value: unknown, options?: OKDBWriteOptions): Promise<void>;
    remove(type: string, key: OKDBPrimaryKey, options?: OKDBRemoveOptions): Promise<void>;

    // ── Read (synchronous) ────────────────────────────────────────────────────
    get<T = unknown>(type: string, key: OKDBPrimaryKey, options?: Record<string, unknown>): T | undefined;
    getMany<T = unknown>(type: string, keys: OKDBPrimaryKey[], options?: Record<string, unknown>): (T | undefined)[];
    getEntry<T = unknown>(
        type: string,
        key: OKDBPrimaryKey,
        options?: Record<string, unknown>,
    ): OKDBEntry<T> | undefined;
    getRange<T = unknown>(type: string, options?: OKDBRangeOptions): OKDBRangeIterable<OKDBEntry<T>>;
    getValues<T = unknown>(type: string, options?: OKDBRangeOptions): OKDBRangeIterable<T>;
    getKeys(type: string, options?: OKDBRangeOptions): OKDBRangeIterable<OKDBPrimaryKey>;
    getCount(type: string, options?: OKDBRangeOptions): number;
    getByPrefix<T = unknown>(
        type: string,
        prefix: string,
        options?: OKDBPrefixOptions,
    ): OKDBRangeIterable<OKDBEntry<T>>;

    // ── Index queries ─────────────────────────────────────────────────────────
    getIndex(type: string, index: string[], options?: OKDBIndexRangeOptions): OKDBRangeIterable<OKDBPrimaryKey>;
    byIndex<T = unknown>(
        type: string,
        index: OKDBIndexSpec,
        options?: OKDBIndexRangeOptions,
    ): OKDBRangeIterable<OKDBIndexEntry<T>>;
    countByIndex(type: string, index: OKDBIndexSpec, options?: OKDBIndexRangeOptions): number;
    /** With an `fts` or `vector` signal, query() is async and resolves to an array. */
    query<T = unknown>(type: string, filter: OKDBFilter, options: OKDBHybridQueryOptions): Promise<OKDBQueryEntry<T>[]>;
    query<T = unknown>(type: string, filter?: OKDBFilter, options?: OKDBQueryOptions): Iterable<OKDBQueryEntry<T>>;
    geoQuery<T = unknown>(type: string, field: string, options: OKDBGeoQueryOptions): Iterable<OKDBQueryEntry<T>>;
    ftsQuery(
        type: string,
        name: string,
        text: string,
        filter?: OKDBFilter,
        options?: OKDBFtsQueryOptions,
    ): OKDBFtsSearchResult[];

    // ── Type management ───────────────────────────────────────────────────────
    registerType(type: string, timestamp?: number): Promise<void>;
    ensureType(
        type: string,
        options?: { timestamp?: number; indexes?: Array<string[] | OKDBIndexDefinition> },
    ): Promise<void>;
    ensure(definition: OKDBEnsureDefinition): Promise<void>;
    getSchema(type: string): OKDBTypeSchema | null;
    hasType(type: string): boolean;
    dropType(type: string, timestamp?: number): Promise<void>;

    // ── Index management ──────────────────────────────────────────────────────
    registerIndex(type: string, index: OKDBIndexSpec, options?: OKDBRegisterIndexOptions | number): Promise<void>;
    hasIndex(type: string, index: OKDBIndexSpec): boolean;
    dropIndex(type: string, index: OKDBIndexSpec, timestamp?: number): Promise<void>;
    resetIndex(type: string, index: OKDBIndexSpec, clear?: boolean): Promise<void>;
    indexReady(type: string, index: OKDBIndexSpec): Promise<boolean>;
    getIndexStatus(type: string, index: OKDBIndexSpec): string;
    getUniqueViolations(type?: string | null, index?: OKDBIndexSpec): unknown[];
    hasUniqueViolations(type?: string | null, index?: OKDBIndexSpec): boolean;
    getUniqueViolation(type: string, index: OKDBIndexSpec, indexKey: OKDBIndexKey): unknown;

    // ── Change tracking ───────────────────────────────────────────────────────
    getClock(type?: string | null, options?: Record<string, unknown>): number;
    getChanges(
        type?: string | null,
        from?: number,
        to?: number,
        options?: { snapshot?: boolean | 'tolerant'; limit?: number; transaction?: unknown },
    ): Iterable<OKDBChangeEntry>;

    // ── TTL ───────────────────────────────────────────────────────────────────
    setTTL(type: string, key: OKDBPrimaryKey, ttlMs: number): Promise<void>;
    getTTL(type: string, key: OKDBPrimaryKey): OKDBTtlInfo | null;
    clearTTL(type: string, key: OKDBPrimaryKey): Promise<void>;
    sweepExpiredTTL(batchSize?: number): Promise<OKDBTtlSweepResult>;
    listTTL(options?: OKDBTtlListOptions): OKDBTtlListResult;
    ttlStats(type?: string | null): OKDBTtlStats;
    setDefaultTTL(type: string, ttlMs: number): Promise<void>;
    getDefaultTTL(type: string): number | null;
    clearDefaultTTL(type: string): Promise<void>;

    // ── Utilities ─────────────────────────────────────────────────────────────
    count(iterable: Iterable<unknown>): number;
    /** Yield every item of a range iterable (e.g. a `getRange()` result) or any iterable. */
    range<T>(iterable: Iterable<T>): Generator<T, void, undefined>;
    /** Current HLC time in ms. */
    now(): number;
    /** Deep equality as used by okdb. */
    equal(a: unknown, b: unknown): boolean;
}
