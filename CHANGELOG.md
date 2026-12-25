# Changelog

All notable changes to `@kedem/okdb` are documented here. Format loosely follows
[Keep a Changelog](https://keepachangelog.com/en/1.0.0/); versions follow [SemVer](https://semver.org/).
Dates are release dates.

## [3.5.1] - 2026-12-25

### Fixed

- **`fts.flush` / `fts.ready` no longer wait out their timeout when another process wrote.** The wait for the FTS cursor
  (`catch_up`) runs on the owner thread, and the owner thread is what handles a store wake. When this process held a type's FTS
  lease, had nothing left to drain, and another process of the store wrote to the type, the wake that starts the holder's drain
  was not handled during the wait; no timer was due, and the other process could not drain because this one kept the lease.
  Every process waited for the full timeout (120 s by default), after which the drain ran in milliseconds. Seen with several
  processes opening one store after many writes (two or more okcode processes on one workspace after many files changed: about
  1 run in 5). The wait now does the check a store wake does every 50 ms, so the holder starts its drain.

## [3.5.0] - 2026-12-20

### Added

- **Restore points** ([docs/restore-points.md](docs/restore-points.md)): verified copies of one environment and its family
  (records, keyring, time-machine history, vector envs, file bodies), kept in a repository outside the store
  (`<store>-points/` by default), that the environment can be returned to. A **group** is every included environment plus
  `~system` (and `~log`) at one instant. Off unless the `restorePoints` option is set (`true`, or
  `{ dir, envs: { '*': { include, vectors, keep }, … }, verify, auto, restoreAsDir, acceptStamp }`); with it unset nothing
  changes. **Taking** points is a licensed feature (`restorePoints`, new bit 8 of the license feature mask;
  implied by `timeMachine`, so existing licenses that grant the time machine grant it; not in the free tier). Without it the
  store still opens and every operation on existing points (list, verify, restore of every kind, materialize, pin, remove,
  recover) works; `take` answers `LICENSE_FEATURE_DISABLED`, automatic points are skipped with a warning, and
  `status().licensed` / `list().repo.licensed` say `false`. Plain backups stay free.
    - `db.restorePoints.take / list / get / verify ({ deep }) / pin / remove / materialize / restore / status`. Points are
      checked after they are taken (`trusted` / `failed`); retention keeps the newest `keep` trusted points per env (default 3) plus pinned ones; a pinned point says who pinned it (`pinnedBy: 'user' | 'upgrade'`).
    - **Restore** as a separate store (`{ as: dir }`, new identity, the live store untouched), **one env in place on the
      live store** (other processes let go of the env for a moment; the old files are kept in
      `<store>-before-restore-<time>/`; clocks never go backwards; full-text indexes and vector snapshots rebuild), or a
      **whole group in place** with the store closed (`okdb points restore <groupId> --path <store>`; `okdb points recover`
      rolls back an interrupted one). Version rules refuse a point of a newer layout, and one env of an older layout in
      place. The app may judge a point's stamp with the JS hook `acceptStamp`. Restoring **one env in place on the live
      store is experimental** in this release (see Limits); a restore `as` a separate store and a group in place with the
      store closed are not.
    - **Automatic points:** a pinned group before a storage upgrade (`auto.onUpgrade`; other processes opening the store
      meanwhile wait on `<store>/.okdb-upgrade.lock`, at most `OKDB_UPGRADE_LOCK_TIMEOUT_MS`, default 10 min, then
      `UPGRADE_LOCK_TIMEOUT`), and a point before `compact({ rebuild: true })` / `repair()` (`auto.onRebuild`).
      `auto.onNoRoom: 'continue'` lets the operation go on without a point when the disk is full (default: refuse,
      `POINT_NO_ROOM`, with what to do).
    - **CLI:** `okdb points list | take | verify | restore | materialize | pin | unpin | remove | recover` (the store from `--path`
      like every one-shot command; `--json` on every command;
      the repository comes from `restorePoints` in `.kdbconfig` or `--points-dir`; per-env keys for a group restored in
      place from `encryptionKeys` in `.kdbconfig`, `--env-key <env>=<key>` or `OKDB_ENV_KEYS`).
    - **HTTP:** `GET /api/system/restore-points`, `GET …/status`, `POST …` (take), `POST …/:id/verify`,
      `POST …/:id/pin`, `POST …/:id/unpin`, `POST …/:id/restore { as? }`, `DELETE …/:id`. Over HTTP `as` stays inside the restore
      folder (`restorePoints.restoreAsDir`, default `<store>-restored`); a group in place is refused (`STORE_IN_USE`: the
      server holds the store); with an app `acceptStamp` hook, HTTP restores are refused (`POINT_STAMP_REFUSED`).
    - **MCP:** two tools, `system_restore_points_list` and `system_restore_points_take` (an explicit `env` is required);
      the other routes are not reachable over MCP.
    - **New permission `system:restore`** for restore and remove (not granted by `system:write`, which covers take,
      verify and pin; `system:read` lists).
    - **Admin:** a System → Backup & Restore page (coverage per env, take, verify, pin, remove, restore here / as a new
      folder, deleted environments brought back, an operation running in another process, and the backups), a one-line
      summary on System → Overview, and each environment's status with Take point / Restore… on its DB overview.
- Re-encrypting an env (`db.reencrypt`, `okdb rekey --reencrypt`) refuses with `REKEY_BUSY` while an in-place restore of
  that env is pending (it settles at the env's next open).

### Security

- **`createEnvironment` no longer accepts a name that leads out of the store.** An env's directory is `<store>/<name>`
  (`:` written as `-`), and the name was not checked: `createEnvironment('../x')` created and registered `x` beside the
  store, an absolute name created a directory there, and `a/b` nested one inside another env's directory. A new env's
  name must now be one directory inside the store: not empty, not `.`, without `..`, `/`, `\` or NUL; anything else is
  refused with `INVALID_ARGUMENT` (HTTP 400) before anything is created. This covers JS `createEnvironment`, `POST /api/envs`
  and the MCP `okdb_env` `create` action, the C bridge, functions and `okdb import --env`. The rule is the one the restore
  points routes apply to env names. Names starting with `~` stay allowed as before. An env a store already registered
  under such a name (made by an earlier okdb) still opens and keeps working; only new ones are refused. Present in 3.4.x
  and earlier; found during the restore points review.

### Limits

- **In-place restore of one env on the live store is experimental.** It is tested for one machine (processes of this
  version, with or without multicast, writers and readers attached, full-text and vector envs, crashes at every phase),
  but it replaces an env's files under running processes, and a mistake there costs data that is live. For recovery that
  matters, prefer a restore `as` a separate store (then switch the app to it) or a group in place with the store closed;
  keep the `<store>-before-restore-<time>/` folder an in-place restore leaves until the restored env has been checked.
- **Upgrade all processes on a store together.** An okdb 3.4.x (or older) process on the store does not take part in an
  in-place restore without multicast: for an env without full-text indexes the restore goes ahead, that process keeps its
  in-memory state and may acknowledge a write that landed in the moved-aside files (a silent loss); with a full-text index
  open it blocks the restore (`POINT_BUSY` after `OKDB_SWAP_PEER_WAIT_MS`) while its own calls on the env wait. Processes
  of this version are told through the store's shared memory as well as the bus, so an in-place restore works without
  multicast on one machine.

- Encrypted envs are copied still encrypted with their keyring; there is no key rewrap of the repository: a point taken
  before a key change keeps needing the key it was taken under (`POINT_KEY_MISMATCH` otherwise).
- A group restores in place only with the store closed (every process stopped).
- Taking a point holds the writers of the family for an instant through LMDB's try-lock, which needs POSIX writer mutexes
  (Linux builds). Elsewhere (e.g. macOS) a take copies one env at a time and the point says `instant: false`.
- Windows is untested.
- Not in this release: incremental points (layers), thinning and day-based retention; other repository locations,
  sending / fetching points, moving a repository through okdb; key rewrap and a recovery key; sealed manifests;
  restoring a group in place while other processes have the store open (see the spec,
  [docs/proposals/restore-points.md §9](docs/proposals/restore-points.md#9-not-in-release-1)).

## [3.4.4] - 2026-12-20

### Fixed

- **Two processes writing one environment no longer get write transactions aborted.** Occasionally a write failed with
  `LMDB_-30781` (`MDB_BAD_VALSIZE`), `LMDB_-30798` (`MDB_NOTFOUND`) or `LMDB_-30782` (`MDB_BAD_TXN`), with
  `Invalid zero size key` / `Invalid null txn id` and `mdb_page_alloc error` on stderr. Nothing was written: the transaction
  was rejected and the data stayed intact, but the write was lost unless the caller retried. It happened while the storage engine saved its
  list of free pages at commit: making room for a larger list record, it could read that list's own half-rewritten page.
  Every process that writes an environment another process also writes was exposed (each commit of one makes the other
  reload the list, the moment the read happens); a single process almost never. Measured with two writer processes on one
  env, automatic compaction on (a copy of a 1.2 GB production store): 45 aborted transactions in 15 min on 3.4.3, 0 in
  15 min with this fix.

## [3.4.3] - 2026-12-04

### Fixed

- **A process no longer freezes while another process compacts an env.** Since 3.4.1, a shared-memory wake (any write, lease
  release or drain signal by another process of the store) ran the processors' catch-up check and read the types and clocks of
  every open env, including one another process was draining for compaction. In the drain's swap phase such a read gives the env
  up and waits for the swap to finish, so the woken process's owner thread (in Node, its event loop) stopped for as long as the
  peer's drain lasted. Any multi-process setup was affected. The wake now skips an env under a live drain, as the
  owner loop already did: its drain signal is still handled at once, and its writes are compared at the first wake after the
  drain.

## [3.4.2] - 2026-12-03

### Added

- **`match` on the key range reads: rows filtered by text before they are decoded.** `getRange`, `getValues`, `getKeys`,
  `getCount` and `getByPrefix` take `match: { fields, contains, ignoreCase }` and return only the rows whose value has one of
  the named top-level fields as a string containing `contains` (with `ignoreCase`, both sides lowercased by the Unicode default
  mapping). It is tested on the stored bytes: a row that does not match is never decoded and never crosses to the caller, so a
  substring search over a large type reads only its hits. `limit` / `offset` count matching rows (`getCount`: `offset` only,
  `limit` is ignored as before); not with `snapshot`; a malformed `match` throws `INVALID_OPTIONS`. A row the filter cannot
  read is kept and decoded as before. Also on the C bridge (`dispatch` and `read`); the bridge's `info` request now lists
  `features`, and a consumer that wants to use `match` checks for `rangeMatch` there (an older okdb has no `features`). See
  docs/querying.md "Filtering a range by text".

### Changed

- **Cheaper writes and full-text builds, same bytes on disk.** The msgpackr encoder no longer copies and hashes every object's
  key list (record shapes are looked up by the object's own keys); a put's changelog record is written straight into a reused
  buffer instead of being built as an object first; the env's root `hlc` / `clock` rows are written once per transaction instead
  of once per change; a stored row is encoded into one buffer behind its version prefix. Full-text builds tokenize each document
  into one reused buffer (only its unique terms become strings) and move rows through a field resolver instead of copying them.
  The SSE relay keeps item events in its replay ring as the shared change (its JSON is built only when sent, live or replayed —
  the same frames, order and `_ts` as before), and a full-text build resolves the token ids of a batch in one dictionary pass,
  starting from the dictionary loaded at its first batch (it falls back to lookups as soon as anyone else writes to the index
  files). Everything stored is byte-identical to 3.4.1's (every sub-database of every env, `~fts` included). Replaying the
  writes of a fresh code index of the Django repository takes ~24% fewer instructions than on 3.4.1 (WordPress: ~23%).
- **The standalone `okdb` server uses jemalloc.** The `okdb` executable (server and CLI, linux-x64) now allocates through jemalloc
  instead of the system malloc; the addon it loads binds to it, so the whole server process uses one allocator. Measured on
  the HTTP API against the same addon with the system allocator: 500-put transactions ~30% higher throughput with ~33% less
  server CPU, single PUTs ~10-15% and GETs ~3-9% less server CPU. The cost is ~1 MB more resident memory when idle and ~1-2 MB
  under load. Stored data is identical. The Node addon is unchanged: loaded into Node it keeps using Node's allocator.
  jemalloc's license is in `THIRD_PARTY_NOTICES.md`, now shipped in the package.

## [3.4.1] - 2026-12-01

### Added

- `fts.catchUp(type)`: the waiting half of `fts.flush()` — resolves once the type's processor has applied every write made so far,
  without running the compactor (cheaper than `flush()` after each batch). `fts.pending(type)` never waits and answers
  `{ head, applied, pending }`. Both over the C bridge too (`fts` / `catchUp`, `pending`).
- **Cross-process wake without multicast.** Every POKE, PROC and DRAIN signal also moves a word in the env's shared-memory segment
  and wakes the store's other processes through a shared futex (Linux). Each process compares what moved (per-type changelog
  clocks) and emits the same typed `system:poke` a datagram would: processors, the queue, the change feed, views and `~sub`
  reloads in other processes react within milliseconds on hosts with no multicast route (offline hosts, containers, sandboxes)
  or with `OKDB_BUS=0`. A queue job, a change-feed event and a view created after open used to stay unseen there until a backstop
  (the queue's 30 s) or for good. Multicast still carries remote peers and TYPE_DROP / ENV_RELEASE / REKEY / KEYRING.

### Changed

- **Faster full-text index builds.** A word index whose rows are empty when its build takes it (every first build and reset)
  is built without the live tier: postings are collected in memory and written once as frozen blobs in term order; the
  tokenizer and term extraction take an ASCII fast path and read fields in place; trigram extraction deduplicates as it goes.
  The resulting index is byte-identical to the previous build's. On a 7k-file / 47k-symbol code index: the three builds take
  2.0 s of owner CPU instead of 5.2 s and write ~150 MB instead of ~710 MB; the FTS files are about half the size.
- Bulk writes: item events no longer copy the written values unless a subscriber asked for values or an inline processor of
  the type reads them, and an event nobody listens to is not built or published. The load phase of the same index: −30% owner
  CPU.
- Processors' idle catch-up (`OKDB_PROCESSOR_CATCHUP_MS`): 15 s where the shared-memory wake runs (Linux: it carries every peer
  write, lease release and lease request), 250 ms where it cannot (other platforms, an env segment without the wake words, a
  processor outside an instance). Every shared-memory wake also runs the processors' catch-up check, so a lease holder that
  missed a peer's write drains it at once.
- The env shared-memory segment grows from 4136 to 4152 bytes (the wake words, past the 3.4.0 layout). 3.4.0 and 2.7.1
  processes keep working on the same store: they map their 4136 bytes and neither see nor move the words.

### Fixed

- A rebuild an open scheduled for an interrupted index (waiting for its field resolver) no longer takes the index again after
  the process rebuilt it itself: abandoned at close, it left the index `resetting` with its rows cleared for the next process.
- `fts.flush()` / `compact()` no longer compacts an index a build owns (it could roll rows a peer's build was about to clear).
- Without multicast, a process waiting for a full-text processor lease no longer waits for the catch-up when the holder leaves
  it free over a backlog, or holds it idle over writes it missed.

## [3.4.0] - 2026-11-30

### Behaviour changes

Calls that used to succeed (often silently wrong) and now throw — see UPGRADING.md:

- `getRange` / `getKeys` / `getValues` / `getCount` with a `prefix` option throw `UNKNOWN_RANGE_OPTION` (they ignored it and
  returned every row).
- The same over the C bridge (`dispatch` / `read`): any unknown option of `getRange` / `getKeys` / `getValues` / `getCount` /
  `getByPrefix` / `getIndex` / `byIndex` / `countByIndex` throws `UNKNOWN_RANGE_OPTION` (it was ignored). `countByIndex` with an unknown
  option throws in JavaScript too.
- `getByPrefix` with `start` or `end` in its options throws `UNKNOWN_RANGE_OPTION` (they replaced the prefix bounds).
- `ctx.env.getByPrefix` in functions refuses unknown options, as its `getRange` already did.
- `fts.reset()` can fail with `FTS_BUILD_TAKEN_OVER` when another process (or a `reset` / `drop`) took the build over and the
  index is not ready; `fts.ready(type)` waits for the build that owns it now. `register` / `ensure` do not throw it.
- The plain tool opens (`dump-store`, the source of a store copy: Rust `Env::open`) refuse a truncated data file instead of opening it
  (and possibly crashing).
- **Forward index scans without a lower bound now return the records whose leading indexed field is null or missing** (nulls
  sort first). `byIndex` / `getIndex` / `countByIndex` / `query({ index })` without `start` / `startIndex` / `prefix`, and
  `meta.listIndexKeys`, skipped them forward but returned them with `reverse: true`; both directions now return the same set
  (counts, pages and bookmarks included), on every surface (JavaScript, HTTP, C bridge, functions, the read handle).
- **HTTP `POST /type/:type/query` with `fts` runs the same hybrid query as `env.query()`**: `limit` / `offset` and the index
  constraint apply, so the answer can differ from before (it was a bare FTS search: 50 rows whatever the limit, the index
  dropped). Rows gain `ftsScore`. `POST /type/:type/count` with `fts` answers the match count (it was a 500); with `vector` a
  `400 INVALID_OPTIONS`.
- `query()` with `fts` or `vector` throws `INVALID_OPTIONS` (`details.option`) for `reverse`, `startKey`, `endKey`,
  `transaction`, `near` and the nested `index.startKey` / `index.endKey`, which the hybrid path ignored; the same over HTTP (the
  query and count routes, where `near` used to win over `vector`), the C bridge and `ctx.env.query` in functions.

### Added

- **Trigram FTS indexes** (`fts.register(type, name, { kind: 'trigram', fields })`): a candidate filter for case-insensitive
  substring, partial-word and regex-literal search in any script (Hebrew and CJK included). `fts.contains()` on such an index
  returns a sound superset (Unicode simple case folding, matching within one line of one field value); `{ detail: true }`
  splits it into `{ keys, unvouched, pending }`. Updates are incremental; `search()` on a trigram index throws. See
  docs/fts.md "Trigram indexes".
- **`fts.containsQuery(type, name, query, { limit, detail, stopAt })`**: a boolean tree of literals (`'lit'`,
  `{ lit, index }` on another index of the type, `{ and: [...] }`, `{ or: [...] }`; no NOT) answered as one sound superset in one
  call, with the same result shapes as `contains`; `contains` is now `containsQuery` of one literal. Unknown parts combine soundly
  (an AND ignores them, an OR with one is unknown). Also over HTTP: `POST /api/env/:env/type/:type/fts/:name/contains` with
  `{ query, options }` answers both, and `capabilities().containsQuery` is `true`.
- `fts.list()` rows carry `kind` (`'word'` | `'trigram'`) and `trigramVersion` (the extractor tag a trigram index was built
  with, e.g. `'2/16.0.0'`); `fts.capabilities()` reports the supported kinds and the current tag. Both additive.
- Admin: the Create FTS index dialog offers the kind (tokenizer options are word-only); the Manage tab shows each index's kind;
  trigram indexes are listed but not selectable for ranked search in the Data tab.

### Fixed

- **HTTP query with `fts` ignored `limit`, `offset` and the index constraint** (50 rows, rows outside the asked range), and the
  count route with `fts` answered 500 `env.query is not a function`. Both now go through the hybrid path Node uses.
- `env.query(..., { fts, transaction: tx })` threw `NATIVE_CONVERSION` (the transaction object crossed the boundary) instead of
  the `INVALID_OPTIONS` refusal.
- **Forward index scans skipped records with a null or missing leading indexed field.** A scan without a lower bound began at
  lmdb-js's default beginning key, above the null-led index keys, while the reverse scan included them: the two directions of
  `byIndex` / `getIndex` / `countByIndex` / `query({ index })` returned different sets, against docs/indexes.md ("every
  record"). See Behaviour changes.
- **`query()` with `fts` / `vector` silently ignored `reverse`, `startKey`, `endKey`, `transaction`, `near` and the nested
  `index.startKey` / `index.endKey`** (and over HTTP, `near` with `vector` dropped the vector signal). They are refused now.
- **`getRange` / `getKeys` / `getValues` / `getCount` accepted `prefix` and ignored it**, returning every row. They now throw
  `UNKNOWN_RANGE_OPTION`, as documented for unknown options; so does `prefix` in `getByPrefix`'s options. Use
  `getByPrefix(type, prefix)`, or `start` / `end`. `byIndex` / `getIndex` prefixes are unchanged.
- **`getByPrefix` let `start` / `end` in its options replace the prefix bounds**, so `{ end }` or `{ start }` returned keys
  outside the prefix. Both now throw `UNKNOWN_RANGE_OPTION` (`details.option` names it; use `getRange` for another range); the
  other range options are unchanged. **`getByPrefix(type, prefix, { reverse: true })` returned nothing**; it now returns the
  prefix's keys in descending order. The same holds for the C bridge, the read handle and `ctx.env.getByPrefix` in functions
  (which now also refuses unknown options, as its `getRange` does).
- **The C bridge ignored unknown range options** (a misspelled bound, `prefix` on a key range: every row came back). They are refused
  as in the JavaScript API, with the same option names.
- **Power loss: two ways a recoverable store became unopenable.** An env whose newest commit had not reached the disk was
  called truncated (a tenant env quarantined, `~system` / `~log` / `default` failing the whole open) although LMDB opens the
  last flushed state; such an env is now checked through the state recovery will use, by an open that recovers (read-write,
  overlapping sync); every other open (overlapping sync off, `noSync`, read-only) refuses it as before. The plain tool opens,
  which skipped the check and could crash on a truncated file, now refuse it too. And a power loss during an env's first commit
  no longer leaves a file that can never be opened again (`NOT_AN_OKDB_ENV`).
- **C-bridge flush and ready waits no longer freeze the JS thread.** `fts.flush` / `fts.ready` / an indexer `flush` reached through the C bridge
  (or a host calling them on the owner thread) pumped and slept for up to 120 s while the work it waited for was held on an async
  field resolver or embedder answer — which could only arrive once that same thread got back to its loop. They now return at
  once with a retryable `FTS_FLUSH_PENDING` / `EMBEDDINGS_FLUSH_PENDING` (`details.retry`); bridge requests are retried on the
  owner's next turn (up to the request's own timeout, then the usual timeout error), and the awaitable JS API (`fts.flush()`,
  `fts.ready()`) and the Rust API wait as before. A retried bridge request may complete after requests submitted
  after it: wait for a flush's own answer before relying on it.
- **The HTTP flush routes no longer hold the JS thread.** `POST …/type/:type/fts/flush` and `POST …/pipelines/:pipeline/flush` (socket
  requests and `db.http.handle()`) are answered from later turns of the loop while an async resolver or embedder is pending, with the
  same result and timeouts as before (120 s / 30 s); they used to freeze the process until that timeout. A client that
  disconnects is dropped; a request still waiting when the instance closes gets a 503. MCP calls, the shell and the Rust
  in-process `handle` wait synchronously, as before.
- **`db.close()` with C-bridge requests queued no longer hangs.** Requests submitted to an attached handle could only run on the
  JS thread, which `close` was occupying; they now complete with `CLOSED` before the instance shuts down.

### Changed

- **Fewer commits at open.** A fresh store's `~log` provisioning (14 commits) and its `~system` rows are one commit each, and a
  processor's handler row is written only when it changed (bridge open + close: 60 flushes -> 28 fresh, 4 -> 2 existing). An open
  no longer waits for a peer's compaction copy phase.

### Notes

- A trigram index whose stored `trigramVersion` differs from the running build's (a new extractor version or Unicode table) is
  rebuilt automatically on open; `contains` answers `null` until the rebuild is ready.
- **Upgrade all processes of a store together.** Older versions do not know the kind: one draining the type makes a trigram index
  answer `null` until a current version rebuilds it (with mixed versions running: mostly `null`).
- **Downgrading:** drop every trigram index first. 3.3.1 lists one as `ready`, and its `search()` on it returns wrong results without
  an error. Stop the other processes, open with this version (processors on) until `ready`, drop the trigram indexes, optionally
  `compactStorage()`, close, open the older version. See docs/fts.md "Upgrading and downgrading".
- **Builds with async field resolvers park instead of restarting.** Before, a pending resolver threw the build away and the
  shim restarted it, re-reading rows until the 120 s deadline (1.9M resolver calls for 10k rows, then a failure). The build now
  continues from the same rows, each asked for once; `details.parked` / `details.scanned` on `FIELD_RESOLVER_PENDING`,
  `buildStep(type, name)` resumes, `capabilities().buildParks`.
- **A second process no longer clears a build in progress.** One process builds an index at a time (`fts.list` rows: `building`).
  Every build write is checked against the index's owner, and READY is published only over the build's own claim, so a peer or
  an older version that clears the index mid-build can no longer leave a READY index with missing documents (a reproduced loss).
  A trigram index that an older version touched is rebuilt. A builder that dies is replaced at once by a process in the same pid
  namespace, and after ~20 s (the owner lease) by one in another (another container). A build suspended past its lease right after
  it claimed the index no longer clears the rows of the process that took it over meanwhile, and a `reset` whose build was taken
  over fails with `FTS_BUILD_TAKEN_OVER` unless the index is ready (`register` / `ensure` return as before; `ready()` waits).
- A trigram build whose changelog is pruned by another process (of any version) notices and rescans (after
  5 rescans it ends in status `error`, `contains` answers `null`, and `fts.reset()` or the next open rebuilds it); one killed mid-build does not
  hold back the changelog GC of older versions.

## [3.3.1] - 2026-11-26

### Changed

- **`getCount(type)` is constant-time.** With no `start`, `end`, `offset` or exclusive bounds it answers from LMDB's stored
  entry count instead of walking every data page. Ranged counts still scan. On an 85 MB type this drops the call from reading
  the whole table (~85 MB of page cache) to under a millisecond.
- **`fts.list(type, env)` no longer reads the index.** `sizeBytes` is now `null` unless asked for with
  `fts.list(type, env, { stats: true })`; computing it walks and decodes the whole index. Names, config, status, processor
  state and lag are unchanged and come from metadata. The admin HTTP route (`GET …/type/:type/fts`) still returns sizes.

## [3.3.0] - 2026-11-26

### Changed

- **Compaction is online and in place.** `compact()` and automatic compaction no longer copy the env into a new file and swap
  it in. Data moves from the end of `data.mdb` into free space near the front, in short steps between ordinary writes, and the
  free end of the file is cut off. No freeze, no drain, no `ENV_DRAINING`, no peer reopening the file, and **no extra disk
  space** (the copy needed about 1.2× the live data free). The full-text index files and the embeddings vector envs
  (`~<env>:emb:<type>`) are reclaimed the same way; a loaded `graph` search view lets go of its snapshot during a reclaim.
  Ordinary writes keep LMDB's normal page allocation; only while a reclaim runs do they prefer free pages near the front
  (from the free list already in memory, at no extra cost).
  A reclaim ends when nothing more can be moved or cut right now (space still held by a long-running reader, for example):
  a later run cuts the rest.
  Automatic steps move up to `autoCompact.reclaimBudget` pages (default 500) every `autoCompact.reclaimIntervalMs` (default
  100 ms); an explicit `compact()` runs back to back. One process reclaims an env at a time (the compaction lease).
  On NVMe, 200k documents with 70% deleted: 419 → 172 MB, about 5 ms per automatic step.
- **Automatic compaction starts earlier:** at 20% free space (`autoCompact.wastedRatioThreshold`, was 50%) and from 10 MB
  (`autoCompact.minFileBytes`, was 100 MB), since a reclaim costs little. It shrinks the file to the live data plus 10%,
  room for ordinary writes without growing the file again. The Storage card's "reclaimable" warning uses the same threshold.
- **The copy is still there:** `compact({ rebuild: true })` (a fully re-sorted file, including the full-text index's own
  copy), or `autoCompact.mode: 'copy'` for the old automatic behaviour. `repair()` is unchanged.
- **`compact()` results** carry `reason: 'reclaim'` for an online reclaim. A `compact()` during an automatic reclaim takes it
  over instead of failing with `REBUILD_IN_PROGRESS`; one while another process reclaims returns `skipped`.
- **Admin:** the env Storage card shows "reclaiming online" while any process of the store reclaims the env, the newest
  outcome ("reclaimed online · 130 MB → 45.9 MB"), and a **Compact now** button; it refreshes itself while a reclaim runs.
  System → Data Ops → Compact offers _Compact (online)_, _Rebuild (copy)_ and _Logical rebuild (repair)_.
  `GET /api/system/storage` adds `reclaiming`, `compactMode` and `lastReclaim` per env; `POST /api/env/:env/compact` accepts
  `rebuild: true`.
- **Windows:** a mapped file cannot shrink, so there the last process to close an env cuts the file (data has already moved
  to the front). Other platforms cut while running.

### Fixed

- **"Reclaimable" counted space a compaction cannot give back.** The live size walked each sub-DB's tree pages and missed the
  sub-trees of indexes with many values per key, so "file − live" overstated free space (a real brain store showed 27%
  reclaimable with 9% free) and the automatic compaction could fire again and again for nothing. Live is now the pages in
  use minus the free list: `liveBytes` / `reclaimablePct` (Storage card, `storageStats`) and the automatic trigger agree with
  what a reclaim frees.
- **`autoCompact: false` did not turn automatic compaction off** (since the 3.0 native core): only `{ enabled: false }` was read.
  Both forms work now; the types accept `false`. Found by the mixed-version test, where an automatic reclaim held the
  compaction lease.

## [3.2.1] - 2026-11-25

### Fixed

- **Encrypted envs could crash (SIGSEGV) with write transactions on more than one thread.** LMDB released the writer lock
  before releasing the ending write transaction's page list, which the next write transaction reuses. A writer on another
  thread could start in that window, and pages still in use were unmapped: the next read faulted (in `mdb_rpage_encsum` /
  `chacha8`). Only encrypted envs (they run LMDB's chunked page cache). The lock is now released after the list. Regression
  test: `crates/lmdb-js-sys/tests/enc_writer_race.rs` (stock LMDB API only).
- **A hot backup of an encrypted store never worked.** `db.migrate.backup()` failed with "Bad address": LMDB's page-for-page
  copy wrote straight from the memory map, which for an encrypted env is mapped in chunks, not as one view of the file. The
  copy now reads the pages from the file (they stay encrypted). The backup also left out each env's `keyring` file (the
  env's data key, wrapped by your key), so even a copy could not be opened; it is copied now. Test:
  `parity_gaps::encrypted_store_hot_backup` (backs up, checks the copy is encrypted, opens it, reads every document).

## [3.2.0] - 2026-11-17

Nothing to change in code; what the first start does is under **Migration** below.

### Changed

- **Vector search runs okdb's own index, `graph`, by default.** An HNSW graph stored in the vectors env next to the vectors,
  reading them in place instead of holding a second copy in memory. One process maintains it (a writer lock); every process
  searches the committed graph plus the changes newer than it, so a vector is searchable everywhere as soon as it is written
  (the `usearch` algorithm's snapshot lag is gone). On a 25.6k × 2,560-dim store: native memory with the index loaded
  **586 → 227 MB**; on a brain memory store (4.6k vectors, a third exact duplicates): recall@10 **99.8% → 99.9%**, median
  search **1.10 → 0.70 ms**; restart restores the graph in ~0.1 s.
- **`hnsw` and `usearch` select `graph`.** Their pipelines keep working unchanged; their tuning keys are accepted and ignored,
  and their snapshot files are removed. **A pipeline created without `algorithm` now runs `graph`** (it ran exact `flat`);
  pipelines that chose `flat` explicitly keep it. `listAlgorithms()` lists `graph` and `flat`.
- **Full-text search no longer commits before searching.** A search ranks the committed index plus the documents changed since
  it (exact BM25 statistics, same results and scores as a committed index). Write-then-search: `~fts` commits 1.00 → 0.06 per
  write, search p50 2.6 ms → 0.14 ms, and every process sees every committed write at once.
- **Async views commit in batches** instead of after every write: debounce 100 ms, at most 1 s, 32 changes
  (`OKDB_VIEW_COMMIT_DEBOUNCE_MS` / `OKDB_VIEW_COMMIT_MAX_DELAY_MS` / `OKDB_VIEW_COMMIT_MAX_PENDING`; debounce 0 = the old
  behaviour). 2.00 → 1.03 commits per write; async views are now cheaper per write than sync ones. Their reads can be up to
  the max delay behind under a write stream.
- **Vector rows are stored uncompressed** (lz4 saved nothing on float vectors and stopped in-place reads).

### Added

- **`embeddings.search(name).ready({ timeoutMs })`**, the counterpart of `fts.ready(type)`: resolves `true` once this
  process's view is loaded and its graph build is done; loads a lazy view and runs the build at full speed while waiting;
  rejects with `VECTOR_SEARCH_READY_TIMEOUT` (default 120 s).
- **`stats()` on a running search engine's api** (the types promised it): `loaded`, `count`, `algorithm`, and for `graph`
  `building`, `role` (`writer` / `reader`), `pending`, `recents`, `generation`, `vectorMisses`.
- `graph` `algorithm_config`: `metric`, `M`, `efConstruction`, `efSearch`, `commitDebounceMs`, `commitMaxDelayMs`,
  `commitMaxPending`, `rebuildDeletedRatio`, `heartbeatIntervalMs`, `writerLockMaxAgeMs`, `viewRefreshMs`, `buildSliceMs`,
  `idleEvictMs`.
- Info log lines for the graph's build: `[vector-search] graph <view>: … started`, progress every ~10 s, `… finished in T s:
rows visited, added or updated, removed, rewritten uncompressed; graph has N live entries (M marked deleted)`.
- Admin UI: the vector-search panel shows when the index is building.

### Fixed

- **A vector search writer that stops (or unloads its view) always releases its writer lock.** Its heartbeat thread could
  write `WRITER.LOCK` back just after the release removed it; the process then kept refreshing a lock it no longer used, and no
  other process could take over while it lived. The heartbeat now never recreates a missing lock file and cannot run during a
  release.

### Migration (automatic, once per store)

- On the first start the graph builds from the stored vectors in the background, a slice per owner-loop turn (~20% of a core
  when idle; 25.6k vectors: ~1.5 min of work). Searches answer completely meanwhile (the built part plus a direct scan of
  the rest), at ~100–150 ms each. `ready()` waits for it.
- Vector rows stored lz4-compressed are rewritten uncompressed once, after the build: same values and versions, no changelog
  entries, nothing synced. The vectors env's file grows by ~10% (free pages later writes reuse; a compaction returns them);
  up to ×2.8 if a reader holds a snapshot from before the migration through all of it.
- Rollback to 3.1.x works: it reads the rewritten rows, ignores the graph's sub-databases and rebuilds its own index once.

## [3.1.11] - 2026-11-06

### Fixed

- **Upgrading a large 2.x store no longer takes hours.** The one-time 3.1 storage migration `per-env-blobs` counted each
  stored file's references with a full scan of the env's file records (the field has no index) and committed per file: time
  grew with the square of the file count. A store with 109,570 files was projected at ~7 h, during which the app could not
  start. It now scans each env's file records once and writes the counts in batches: 20,000 files in ~6 s (3.1.10: 608 s).
- **An interrupted migration no longer blocks every retry in a restarted container.** The migration lock recorded only the
  migrator's pid, and a waiter took over only if that pid was not running; in a new container the dead migrator's low pid
  is routinely a live process of the new one, so each open waited out `MIGRATION_LOCK_TIMEOUT` (2 min) and failed. The lock
  is now a `flock` on `<root>/.okdb-migration.lock`, which the kernel releases when its holder dies (any pid namespace;
  containers sharing a volume on one host). A lock row left by 3.1.10 is taken over if its pid is not running, belongs to
  a process that started after the row was written, or the row is older than a day.

## [3.1.10] - 2026-11-06

### Fixed

- **Idle processes sharing an env no longer write ~45 fsynced commits a second per env.** A process that did not hold a
  processor's lease (another process was draining it) kept its own cursor where it last stopped, so every comparison with the
  env head looked like backlog: it retried the lease every hold window (~200 ms) and wrote a want marker, an fsynced commit,
  on every refusal, forever. store-oasis on 3.1.8, two workers, three idle stores: ~45 commits/s on every store regardless of
  its size, ~280 GB/day of disk writes (reproduced: 196 MB/min). A refused lease now first catches the cursor up to the
  holder's durable one; the want marker is written only under real backlog, at most once per half want window, and with no
  backlog the retry takes the slow cadence. Same setup: 11 MB/min, the machine's background.
- **A process's lease heartbeats are one commit.** Every processor lease renewed itself in its own fsynced commit (an env with 6
  processors: 0.6 commits/s per process); when one is due, all of the lock's leases are renewed in one transaction.
- **An idle store makes no disk commits at all.** Lease heartbeats and process-registry keepalives move to shared memory: a
  lease row records ownership only (written on acquire / release / takeover) and its heartbeat is an atomic store in a new
  per-env segment (`<env segment>_lease`); a registry row is written at start / stop / real state change and kept alive in a
  per-root segment (`<root segment>_live`). Two idle processes with an async view and an FTS index: 0 commits and 0 flushes in
  60 s (3.1.9: one heartbeat commit per env per ~10 s per process, plus a registry row per keepalive). The cross-process
  contract is unchanged: a dead holder is replaced at once, a stopped one after its TTL (the holder notices the loss when it
  resumes); `lock.list()` / `inspect()` and the admin views show `updatedAt` / `heartbeatAt` advancing and the real `ttlMs`.
  A shm-heartbeat row carries `live:"shm"`, `shmId`, `bootId` and its real TTL as `leaseTtlMs`; its `ttlMs` is 24 h so a 3.1.9
  reader never sees it stale (it still steals at once from a dead pid). While any live peer is okdb 3.1.9 or does not share
  `/dev/shm` with this process (containers), every process goes back to 3.1.9's disk heartbeats and returns when that peer is
  gone (per store root, OR-ed: a process with one mixed store beats all its stores on disk). A row written before a reboot is
  dead at once; a registry row whose pid was reused (no live slot carries that pid and start time) is dead too. A lease keeps
  beating through a compaction drain (the shm beat is an atomic store; nothing is read or written). `OKDB_SHM_LIVENESS=off`
  keeps the disk heartbeats. A wait for a lease held through shared memory is a slot stamp, not a `~lock:want` row (a holder
  still reads both). `okdb shm-gc` sweeps leftover `_lease` / `_live` segments of crashed stores.
- **A process that lost an FTS index's lease no longer rewinds its cursor.** The FTS drain stages its output and persists the
  cursor when it commits; a process that lost the lease kept its stage and committed it later (`fts.flush()`, a search, close),
  persisting its old cursor over the one the new holder had advanced. The durable cursor then stayed behind the head: the other
  process saw a backlog that never drained and re-contended for the lease on every wait-retry, forever (and the next holder
  re-indexed the range). A stage that a peer has drained past is now dropped whole: its ops are not written either (they could
  overwrite the postings the peer wrote from newer values of the same docs).
- **An encrypted env no longer serves stale pages from its decrypted-page cache.** LMDB keeps decrypted 16-page chunks per
  process and trusted a cached page while any transaction still referenced its chunk. With overlapping transactions (a stepped
  compaction's pinned snapshots, or any chain of overlapping readers), a page that was freed and rewritten by a later commit,
  in this process or another, was returned to newer transactions as its old content. Readers saw an inconsistent tree (a
  compaction aborted on `IS_LEAF(mp)` in `mdb_cursor_next`, a doc read back as missing, `MDB_NOTFOUND`), and a write
  transaction could build on stale pages. An upstream lmdb-js bug in the vendored LMDB; `tests/multiprocess/rekey-interop` hit it in ~15% of
  runs. A cached page is now reused only while its page number and txnid still match the file's, and a page this process
  writes drops its cached copy. Unencrypted envs were not affected.

## [3.1.9] - 2026-11-06

### Fixed

- **A second process no longer takes over a view build that `views.create()` / `rebuild()` is running.** 3.1.7–3.1.8 ran an explicit
  build without the cross-process `view-rebuild:<name>` lease the view boot takes: a peer processing node that booted (at open, on
  a `~views` poke, or reopening the env after a compaction) while the build ran found the view unbuilt, got the lease uncontested
  and resumed the build, and the creator's `create()` rejected `VIEW_BOOTSTRAP_CANCELLED` ("build taken over by another builder").
  store-oasis then dropped its views and retried, and two workers restarted the `commerce` view from zero after every compaction.
  Every builder now holds the lease (taken before the `~views` row is written, so a poked peer defers); `create()` / `rebuild()` /
  `start()` / `resetView()` retry for ~2 s when a peer holds it (`VIEW_REBUILD_IN_PROGRESS`, e.g. a view removed and re-created
  while its build was still stopping), and an index-ready rebuild or a queued reset that meets it is retried, not dropped. A build
  a peer does take over (our lease lapsed in a >10 min loop stall) carries `details.reason: 'taken-over'`: `create()` then waits
  for the peer to finish the view instead of failing, and takes the build back if that peer dies.

## [3.1.8] - 2026-11-05

### Fixed

- **Compaction no longer blocks the event loop or parks writers for the length of the copy.** 3.0–3.1.7 compacted an env inside one
  call on the owner thread with every writer of the env (in every process) parked until the copy finished: a multi-GB env held a
  process's loop for minutes (store-oasis: its loop watchdog killed the worker 60 s into each auto-compaction, the next worker
  started over, and every attempt left a partial copy on disk for an hour). Compaction is now a job the owner loop steps:
    - the env is copied from a pinned snapshot into a fresh file on a worker thread while writers keep writing (a logical, sorted bulk
      copy: as compact as `mdb_env_copy2` or more, and it goes through the env's cipher, so encrypted envs compact the same way);
    - catch-up rounds on a worker thread re-sync, key by key, only the sub-DBs whose root changed since the last snapshot;
    - writers are parked only for the final round (bounded by `OKDB_COMPACT_MAX_PARK_MS`, default 10 s; past it the round is
      abandoned, the writers resume and it retries) and the swap, whose close grace now ends as soon as no peer holds the env.
      `env.compact()` / `repair()` in JS await the job; `Env::compact` (Rust) runs it to completion. Also:
    - the compaction lease is renewed every step (its 60 s TTL used to lapse mid-copy, letting a second process compact the same env);
    - a synchronous write that meets a drain parks at most `OKDB_SYNC_WRITE_PARK_MS` (default 15 s; 250 ms inside a processor
      quantum) and then fails with the retryable `ENV_DRAINING` (it parked up to 120 s); a write of the compacting process itself
      drives its own compaction to the end instead of waiting on it; the pump skips an env's processors and views while a drain is
      live;
    - automatic compaction records each attempt in `~system` (`~compact_attempts`): one that died with its process, or failed, backs
      the next automatic one off (cooldown x 2^failures, at most 24 h) instead of restarting it at every boot;
    - leftovers are reaped at open and before each compaction: a temp dir whose owner process is gone at once (temp dirs carry an
      owner file), an ownerless one after 10 quiet minutes (was 1 h), a stale `data.mdb.pre-compact`; logical-rebuild temp dirs now
      live beside the env (no cross-filesystem copy inside the drain); the free-space check needs 1.2 x the live data, not 1.1 x the
      file;
    - `open()` no longer waits out another process's copy-phase drain (only a swap); its "blocked" warning names compaction.
      Automatic compaction leaves the FTS storage pass to an explicit `compact()`, which still runs it inside the swap: peers'
      reads of the env wait for that pass. `OKDB_COMPACT_TRACE=1` logs each phase transition of a compaction to stderr.
- **A live-map `$ref` change re-files the view doc everywhere.** When the doc a `map: { f: { $ref: [...], live: true } }` reads
  changed, the view moved only its global scalar reducers and wrote grouped rows under a `_` bucket: per-bucket scalar, grouped,
  items and `$min` / `$max` state kept the old mapped value (flat views: items and sorted state), and a bucketed view grew a
  phantom `_` bucket. It now runs the same effects as a write of the doc itself. **Storage version 9**: views with a live map ref
  rebuild once on open (non-blocking, resumable); every other view is restamped.
- **A parent entering / leaving a `$ref` view no longer scans every child.** The enter cascade read the whole ref type to find
  the parent's children; leave and bucket moves scanned the whole ref tracking DB. Enter now reads the ref type's index on the
  ref key when it is registered and ready (in the writing transaction); leave and bucket moves read a parent -> children inverse
  of the tracking DB that every build since this release populates (views built before it keep the scan until their next
  rebuild; the processing node fills theirs in the background on open). 300 000 line items: ~177 ms -> ~1 ms per order
  cancelled / re-opened. **Upgrade every process to 3.1.8**: an older process writes `$ref` tracking without the inverse; the
  cascades cross-check tracking and the next open refills an inverse that disagrees with it, but only 3.1.8 keeps it current.
- **Live-map refs are exact under concurrency and during builds.** A live-map update read the doc's current primary value and the
  other live fields' current values, not what the view had applied: two live fields mapped from one doc and changed in one write
  (bucket on one of them), or an async view's undrained primary write, filed rows the view never had. A build registered the
  live-map handlers only at its end, so a mapped-from doc changed mid-build was never applied. Updates now start from the doc as
  applied (prevDb / the build's bprev / the stored live values), and a build replays live-map ref changes since its start.

## [3.1.7] - 2026-11-05

### Fixed

- **A view bootstrap no longer holds the event loop for its whole duration.** 3.0 ran a view's build (`views.create()`, `rebuild()`,
  `start()`, `resetView()` and the background rebuild of a view found unfinished at `open()` or on a views poke) inside one
  native call: the 2.x worker thread and its awaits between batches were folded into one blocking scan. A `$ref` view over
  ~10^5 parents pinned the process for minutes (store-oasis: a worker's loop watchdog killed it every time, and the rebuild
  started over on the next boot). The build is now a step machine the env pump advances in ~20 ms slices
  (`OKDB_VIEWS_BUILD_STEP_MS`). `views.create()` & co. still resolve once the view is ready, and `db._viewRebuildChain` (2.x)
  settles when the background rebuilds are done. A background rebuild heartbeats its `view-rebuild:` lease every step and stops
  if the lease was lost, instead of letting a peer take over and wipe the view under it after the 600 s TTL. Rust callers of
  `Views::create` / `rebuild` keep the blocking form; `create_begin` / `rebuild_begin` queue the build.
- **A parent that leaves a `$ref` view, is deleted or changes bucket moves its children's grouped and sorted state too.**
  The cascade that follows a parent's membership / bucket change moved only the children's scalar and item state: `$countBy` /
  `$group` (per bucket and in total) and `$min` / `$max` ref state kept them where they were (store-oasis: a cancelled order's line
  items kept counting in `byProduct` until a rebuild). A deleted parent of a sync bucketed view lost its children's bucket rows
  while their totals stayed. The cascades now run the same per-child code as a child write. During a build they used to do
  nothing (gated on `ready`) and the `$ref` section read parents as they are rather than as the view had applied them; both
  are fixed, so parents moving mid-build are exact too. **Storage version 8**: views whose `$ref` has a grouped or `$min` /
  `$max` reducer rebuild once on open (non-blocking, resumable); every other view is restamped.
- **An interrupted view build resumes instead of starting over.** Each build step commits a checkpoint (section and last applied
  key) in the same transaction as the rows it covers, and the build pins the changelog at its start clock in `~proc:state`
  (`view:<name>:build`) so GC keeps what the resumed replay reads. The next lease holder (the next `open()`, or a peer)
  continues where the dead builder stopped; a builder generation fences a stale one that is still running. A build without a
  checkpoint (a 2.x view, or no pin) still rebuilds from scratch, and a fresh build now wipes every derived sub-DB (prevDb,
  `$ref` tracking and items included) instead of leaving them from the failed attempt.
- **A view no longer stays `partially-ready` forever after a crash in its tail replay or finalize.** Every section read ready, so
  open treated it as built, while its live handlers were never registered and it skipped every write. Such a view (its
  `bootstrapStartClock` still set) is now treated as an unfinished build. A peer no longer rewrites the meta of a view another
  process is building (it used to flip it to `creating` before taking the lease).
- **A `$ref` child no longer rewrites a whole-map row per grouped reducer.** Every child doc decoded, rewrote and re-encoded a
  map of all groups for each `$countBy` / `$group` ref reducer: a row nothing reads (grouped state lives in per-group rows), but
  it made a `$ref` build O(children x groups). store-oasis `commerce` view, 6 000 line items: 48.8 s -> 0.7 s at 2 000
  products, now independent of the product count. Output unchanged.
- **Writes during a `$ref` view bootstrap are counted exactly once.** The tail replay applied an update of an already-scanned
  child with no old value (counted twice) and never updated the ref's per-group rows (`$countBy` / `$group` previews stayed
  wrong until the next rebuild). The replay now runs the live ref handler with the value the build applied for that child, kept
  in a per-section `bprev` sub-DB while the view builds. The same covers the primary section of sync views (an update of an
  already-scanned doc was counted twice). Async primaries already had this through `prevDb`.

## [3.1.6] - 2026-11-03

### Fixed

- **A JS embedder's `Float32Array` vectors reach the core in one copy.** Every vector an embedder returned was turned into a
  plain array and read back one number at a time (~0.2 ms for a 2560-dimension vector). A `Float32Array` is now handed over
  as its bytes. Plain number arrays, a `Float64Array` or any other array-like are converted as before. Stored vectors, search
  results and what happens to a wrong-length vector are unchanged. (As before, a vector holding `NaN` or a non-number is
  stored, with `NaN` in it.)

## [3.1.5] - 2026-11-03

### Fixed

- **Writing an embedding vector no longer re-checks every byte of it against the type's field list.** A document stored as a
  Buffer (an embeddings `vec:` row) records one `number` field per byte index, as JS `Object.keys(buffer)` does: ~10,000 for a
  2560-dimension vector. Every such write walked that whole list again even when it could add nothing. A Buffer no longer than
  the byte indexes already recorded now skips the check; the field schema is unchanged. Re-embedding at 2560 dimensions with a
  zero-cost embedder: ~0.92 -> ~0.48 ms CPU per document (256 dimensions: ~0.23 -> ~0.19).

## [3.1.4] - 2026-11-03

### Fixed

- **A put on a type with many indexes no longer pays for the indexes it cannot change.** Every write evaluated every index of its
  type, copying the whole document once per indexed field, and every transaction copied all of the type's index definitions to
  check them. A write now skips an index whose fields are absent from both the old and the new document (when the result is
  provably unchanged: a sparse index, or a plain one when both documents exist), field paths are read without copying the
  document, and the per-transaction check compares the definitions in place. Index contents, unique checks and errors are
  unchanged. 138 indexes on a type (mostly sparse, per-facet): ~600 -> ~130 µs per small commit, about the cost with 5 indexes.
- **`[...env.getKeys(type)]` works in the published package.** The release obfuscator renamed variables that ordered-binary's
  string decoder reads by name, so every JS key decode threw `ReferenceError: position is not defined` (3.0.0-3.1.3; the
  unobfuscated build was fine). The names are kept, and the release smoke test now reads keys with `getKeys`.

## [3.1.3] - 2026-10-28

### Fixed

- **A full indexed `db.query` scan is no longer ~45% slower than an unindexed one.** An indexed query is a lazy pinned scan that
  resumes each chunk by result offset, and every skipped row was read, decompressed and key-decoded before being discarded, so
  a scan did quadratic work in chunks. The offset rows are now dropped before hydration when the query has no filter and no
  start/end-key bound (filtered queries are unchanged). On 3,709 ~11 KB documents: ~440 ms -> ~300 ms CPU, equal to the
  unindexed scan.

## [3.1.2] - 2026-10-26

### Fixed

- **`env.compact()` / `repair()` no longer refuse a store that has file-backed bodies.** The logical rebuild did not know the
  `~file:*` sub-DBs (`~file:blob_status`, the blob reference counts) and refused with "unclassified sub-DB(s)"; they are now
  copied as durable state. Unknown sub-DBs still refuse before a byte is written.
- **The compaction swap never leaves `data.mdb` absent.** The old file is hard-linked to `data.mdb.pre-compact`, then the compacted
  file replaces `data.mdb` in one atomic rename (falls back to the two-rename form if the link fails).

## [3.1.1] - 2026-10-22

### Added

- **Sparse indexes.** `registerIndex(type, fields, { sparse: true })` (also in `ensureType` index specs, the HTTP `POST .../index/:idx`
  body, the MCP `okdb_index` tool and the admin _Create Index_ dialog) indexes only records that have a non-null value for every
  indexed field. By default a record missing a field still gets an entry with `null` in that position; on a type with many
  indexes that is most of the cost of a put (110 indexes: ~0.6 ms -> ~0.2 ms CPU per put). A sparse index cannot be queried for
  missing values, is fixed at registration, and is refused on geo indexes. Existing indexes are unchanged. See
  [docs/indexes.md](docs/indexes.md#sparse-indexes).

## [3.1.0] - 2026-10-19

Planned as 3.1.0. **The on-disk layout changes** (see the upgrade notes below).

### Changed (read before upgrading)

- **Blobs are per environment.** File blobs move from the shared `<root>/~blobs/` to `<env-path>/~blobs/`, with their
  reference counts (`~file:blob_status`) in the same env. Reference counting, garbage collection and integrity checks
  look only within the env, and `removeEnvironment()` deletes the env's blobs. Identical bytes are still stored once
  within an env but no longer shared between envs. The `/api/files/blobs/*` routes take `?env=<name>` (default
  `default`), as do the peer-sync pulls and announcements.
- **An encrypted environment keeps no user data in clear.** Every store of an env uses that env's effective key: its own
  `encryptionKey` (`createEnvironment(name, { encryptionKey })`), else the instance key, else none.
    - The full-text index (`~fts/<env>`), the time-machine history and the env's embeddings sub-envs are LMDB stores
      encrypted with that key.
    - Blobs and vector-search snapshots (now under `<env-path>/~vectors/`) use a chunked AES-256-GCM file format
      (streamed; range downloads still work).
    - An encrypted env's blob files are named by `HMAC-SHA256(file key, content hash)`, so a listing reveals no hashes.
      Records and the API keep the real SHA-256, so file ids and hashes do not change.
    - Without a key, files keep exactly the previous bytes and names.
- `migrate.exportBlobs()` writes every env's blobs decrypted, named by their hash, so an export imports into any store.
  `importBlobs()` writes each blob into every env whose records reference it (the default env when none does),
  encrypted with that env's key.

### Added

- **Two layers of keys.** Every encrypted env (`~system` included) has a random 32-byte data key. All of the env's keys
  (LMDB, files, blob names) are derived from it, and it is stored only wrapped (AES-256-GCM) by your key in
  `<env-path>/keyring`. Your key no longer encrypts data directly. Keyless envs have no keyring.
- **`db.changeEncryptionKey({ env?, to })`** (CLI: `okdb rekey --key <current> --to <new> [--env <name>]`) changes the key
  without rewriting data. It rewraps the data keys and signals the other processes (no key on the wire). Nothing closes.
  Peers with a function key fetch the new key; peers with a static key log that their next open needs it. The old key
  no longer opens the store.
- **`db.reencrypt({ env, to? })`** (CLI: `okdb rekey --reencrypt --env <name> [--to <key> | --plain]`) re-encrypts an env
  under a new data key, under a new key, or without encryption (`to: null`). This also adds encryption to a plain env.
    - It is automatic across processes: every process closes the env, and its calls wait and then continue. Once no
      process holds the files, the owner rewrites the env, its FTS, time-machine and blob files, then switches the keyring,
      and every process reopens by itself.
    - It is resumable after a crash: the next process that needs the env finishes the run.
    - Its sub-envs follow it. `~system` cannot be re-encrypted (`REKEY_SYSTEM_UNSUPPORTED`).
- **Function keys:** `encryptionKey` (instance, and per env in `createEnvironment`) may be a function, sync or async,
  returning the key. It is called at open and again when another process changes the key. A function per-env key is never
  stored: pass it again with the new `encryptionKeys: { [env]: key | fn }` option.
- New error codes: `ENCRYPTION_KEY_INVALID`, `ENCRYPTION_KEY_REQUIRED`, and the retryable `REKEY_IN_PROGRESS`,
  `REKEY_BUSY` and `REKEY_PEERS_BUSY`. See the new docs page `docs/encryption.md`.
- A second instance in the same process opened with another (or no) key now fails with `ENCRYPTION_KEY_INVALID` /
  `ENCRYPTION_KEY_REQUIRED` from the keyring (it was `ENV_OPEN_CONFLICT`).

### Upgrading

- **Every store moves to the 3.1 layout** with the storage migration `per-env-blobs` (3.1.0) on its first open. Close
  every process on the store first.
    - The migration opens every registered env. If one cannot be opened, the migration fails with
      `MIGRATION_ENV_UNAVAILABLE`, nothing is moved, and the next open retries.
    - Each shared blob goes into every env whose records reference it: hard-linked into a keyless env (copied when the
      link would cross file systems), or copied and encrypted under the env's key and opaque name. Its ref count moves
      with it, then the shared `~blobs/` is deleted. Blobs no record references are dropped. Every step is safe to
      repeat after a crash, and blobs keep their mtimes.
    - Before the envs open, an encrypted env's `~fts` and time-machine files written without the key are re-encrypted in
      place (history is kept). The migration does the same for the embeddings sub-envs of an env that has only its own key.
    - The root `~vectors/` is removed; snapshots rebuild under each env.
    - An env that 3.0 encrypted keeps its key as its data key: the migration writes its keyring and rewrites none of its
      encrypted data (`reencrypt` it afterwards for a random data key).
- **After the migration, a plain file in an encrypted env is an error:** `ENV_ENCRYPTION_MISMATCH` for an LMDB store,
  `FILE_NOT_ENCRYPTED` for a blob. The migration is the only converter.
- **Downgrade:** the store's layout version becomes 3.1.0, so 3.0.x refuses to open it (`STORE_VERSION_NEWER`) unless
  `OKDB_ALLOW_NEWER_STORE=1` is set. That forced open is not supported: 3.0.x does not see the per-env blobs.
- All keys of an env (its LMDB key, its file key and the key of its blob names) come from one derivation
  (`derive_env_keys`), the base for key rotation.

### Fixed

- A backup (`migrate.backup`) of an encrypted store with time machine enabled reads the history with the store's key,
  and copies each env's blobs into that env's backup dir. A compacting copy of an encrypted environment falls back to a
  page copy instead of aborting inside LMDB.

## [3.0.1] - 2026-10-18

A bug-fix release for 3.0.0. Nothing changes on disk.

### Changed (read before upgrading)

- **`runtime.memoryMb` is enforced per function run.** A run that grows its heap past the function's limit (default 32
  MB, or the `functions.memoryMb` constructor option) fails with `FUNCTION_OOM`; the process and other functions are
  unaffected. Earlier versions documented the limit but did not apply it. Raise `runtime.memoryMb` for functions that
  need more.

### Fixed

- **`functions.run()` no longer blocks the event loop.** The function runs on the sandbox thread while the loop keeps
  serving; timeouts, cancellation, `OKDB_FN_SANDBOX_CONCURRENCY` and the run ledger behave as before.
- **Full-text indexes after `removeEnvironment()`.** Recreating an environment with the same name in the same process
  no longer fails `fts.ensure` with `ALREADY_EXISTS` for an index of the removed environment.
- **`query()` refuses unknown options again** with the same messages as 2.x (3.0.0 silently ignored them, including on
  the full-text and vector paths).
- **`byIndex` / `getIndex` / `countByIndex` accept a scalar `prefix`** (`{ prefix: 'x' }` = `['x']`, as in 2.x);
  3.0.0 ignored it and scanned the whole index.
- **The queue's `cron_next` option is honoured again** (a function `(expr, fromTs) => ms` that replaces the built-in
  cron scheduler); 3.0.0 accepted and ignored it.
- **Engine drivers registered on the database** (stored in `~system`) get a working `ctx` (`okdb`, `storeEnv`, `emit`,
  `updateStatus`); 3.0.0 threw from `ctx.emit`.
- **Embeddings:** `listAlgorithms()` describes the algorithms as built into the core, and the `flat` / `hnsw` /
  `usearch` config schemas list every option the core reads (`idleEvictMs`, `snapshotMaxLagMs`, `tmpMaxAgeMs`, …)
  instead of rejecting them.
- **Error and log messages** no longer describe 2.x internals (error codes are unchanged).

### Documentation

- Every page reviewed for 3.0; new [Upgrading to 3.0](docs/upgrade-3.0.md) and [C bridge](docs/c-bridge.md) pages; the
  code examples in the docs are now run as tests.

## [3.0.0] - 2026-10-18

okdb 3 is a Rust core with the same JavaScript API. The storage format is unchanged: a store written by 2.x opens
as-is, with no migration and no index rebuild. Read [Upgrading to 3.0](docs/upgrade-3.0.md) before upgrading: stop
every 2.x process before okdb 3 opens a store, and never run 2.x and 3.x writers on one store at the same time.

### Changed (read before upgrading)

- **Native only, bundled, Linux x64 glibc only.** `@kedem/okdb` ships the Rust core inside the package
  (`native/linux-x64-gnu/okdb-node.linux-x64-gnu.node`, no separate platform package); the 2.x JavaScript implementation
  is no longer included and there is no JS fallback. npm refuses other platforms (`"os": ["linux"], "cpu": ["x64"]`,
  `EBADPLATFORM`); on any other host, or when the addon fails to load, `require` throws `NATIVE_UNAVAILABLE` naming the
  platform. `OKDB_NATIVE_BINARY` overrides the bundled addon. Runtime dependencies are only `msgpackr` and `sift`.
- **The `okdb` command is native** (a small launcher that runs the CLI inside the addon; no Node needed).
- **Coded errors** replace several free-text errors (`INVALID_KEY`, `INVALID_TYPE_NAME`, `INVALID_ARGUMENT`,
  `INVALID_OPTIONS`, …): see [Upgrading to 3.0](docs/upgrade-3.0.md#errors-invalid-arguments-have-codes).
- **Opening retries transient storage errors** for about 2.4 s and never quarantines an environment for them;
  if one outlasts the retries, `open()` fails (restart the process). Corruption still quarantines the tenant env.
- **Plugins:** 2.x JS plugins work through the Node binding; `start()` runs after the whole open, and `okdb.api`
  / `okdb.admin` are not available. See [Upgrading to 3.0](docs/upgrade-3.0.md#plugins).

### Added

- **A stable C bridge** (`okdb_bridge.h`, ABI 1.2) exported by the addon: open or attach to a live instance,
  dispatch / batch / submit from any thread, read-only `read` from any thread, host callbacks (events, embedders,
  chunk strategies), log routing. Lets native programs use okdb without compiling it in.
- **Thread-safe reads** in the core (a read-only handle used by the bridge's `read`).

### Measured against 2.x (same machine; recorded once at release)

- Real applications: the brain test suite runs in 655 s (2.x 788 s); okcode cold indexing uses 4.5 s CPU
  (2.x 8.6 s), 3.2 s wall (2.x 14.4 s), 311 MB peak memory (2.x 490 MB); its test suite runs in 110 s (238 s).
  A 346 MB production store opened and checked with 0 mismatches across 548 checks; full-text search was ~10×
  faster.
- Reads (200k docs): `get` 3.4 µs (2.x 3.3), `getRange` 382 ms (370), `byIndex` 590 ms (559), `getChanges`
  322 ms (449), filtered query 355 ms (396), `getKeys` 32 ms (51), `getMany` of 100 keys 317 µs (380).
- Index builds: adding 6 indexes to a live production store took 6 s and wrote 1 GB (2.x: 909 s and 38.8 GB,
  unfinished).
- Responsiveness: the longest event-loop stall while full-text indexing is ~150 ms (2.x 3.1 s); an idle process
  wakes about once every 5 s for okdb's bus listener.
- Install size: about 29 MB (2.x about 110 MB with its native dependencies).
- Known gaps: a cold-built full-text index file is 1.3–2.5× the 2.x size; very long scans keep ~30 MB more
  JavaScript heap.

### Fixed (also known issues in 2.7.0)

- Opening a store no longer drops a concurrent commit from another process, and a peer closing a store no
  longer breaks its locks for other processes (`EINVAL` on every write).
- `queue.samplePayloads()` returns data; views recover from a crash during a `$ref` section and from a halted
  restart.
- Writes with `origin: ""` are checked like local writes; `VIEW_TYPE_NOT_REGISTERED` over HTTP is a 404.

## [2.7.0] - unreleased

The last Node.js release line: okdb 3 is a Rust core that forks from this version. 2.7.0 fixes every bug
found while porting, so a store written by 2.7 opens in okdb 3 and behaves the same. The storage format is
unchanged: no migrations, stores open as-is. Upgrade by stopping every 2.x process, then opening the store
with okdb 3; do not run 2.x and 3.x writers on one store at the same time (see Known issue below).

### Changed (read before upgrading)

- **Sandboxed `fetch` refuses private addresses, and checks every redirect.** Before, only the first URL
  was checked: an allowed host could redirect a function anywhere, and `allowedFetchDomains: '*'` reached
  localhost and the LAN. Now every hop must be http(s), on the allow-list, and (unless its hostname is
  listed explicitly) not resolve to loopback, RFC 1918, link-local (including the cloud metadata service),
  CGNAT, ULA, multicast or reserved space (`FETCH_PRIVATE_ADDRESS`). Credentials are dropped when a
  redirect leaves the origin. **A function that called a local service through `'*'` must list that host**,
  or set `OKDB_FN_FETCH_ALLOW_PRIVATE=1`. Stored functions also keep `allowedFetchDomains` (it was dropped
  when a function was saved). See [Functions → Network access](docs/functions.md#network-access-fetch).
- **Compaction can now be refused with `COMPACT_PEER_HOLDS_ENV`.** The `data.mdb` swap no longer runs
  while another process still holds the env's `lock.mdb`; it re-signals the drain, then gives up with the
  store untouched (auto-compaction retries later). Before, a peer that had not released could read the
  compacted file through stale lock-file state and see the env **empty** (all types gone) or fail writes
  with `MDB_PROBLEM`. Both meta pages of the compacted file are now sealed as a second safeguard.
- **A process that missed a compaction refuses writes with `ENV_SWAPPED_UNDER`** instead of writing into
  the swapped-out file, where acknowledged writes were lost. Every env now also polls the shared drain
  stamp (200 ms), so a process that opened while a peer was compacting is no longer deaf to the swap.
  Restart a process that reports `ENV_SWAPPED_UNDER`.
- **Exports carry document versions** (`ver` on data lines). The importer already reads it.

### Known issue

- **Opening a store can drop one concurrent write from another process.** The LMDB binding 2.x uses
  (lmdb-js) resets a shared transaction counter whenever a process opens an environment. If another process
  commits at that moment, that commit can be silently lost, even though it was acknowledged. The window is
  narrow (we could not reproduce it in 140 loaded test runs, but it was observed once), and it applies to
  stores shared by several 2.x processes, and to stores shared by 2.x and okdb 3 processes. 2.7.0 does not
  change this. **To avoid it:** open every process's environments before write traffic starts, and upgrade
  to okdb 3, whose storage layer does not have this bug. When upgrading, stop every 2.x process before an
  okdb 3 process opens the store, and never run 2.x and 3.x writers on one store at the same time.

- **An environment can fail with `EINVAL` (Invalid argument) on every write after a peer closes it.** When a
  process closes an environment while another process is opening it, lmdb-js can destroy the shared locks
  the opener then uses; every write transaction in that process fails until all processes close the
  environment. Restarting the affected processes recovers. Rare (it needs an open and a close to overlap).
  Fixed in okdb 3.0, whose storage layer keeps those locks intact.
- **`queue.samplePayloads(type)` always returns `[]`.** Fixed in okdb 3.0.
- **A view whose `$ref` section crashed mid-scan stays `partially-ready`.** Restarting a halted view after a
  reopen can also count an update to an existing key as a new key and miss grouped and `$ref` rows. Rebuild
  the view (`views.rebuild(name)`) to recover. Fixed in okdb 3.0, which rebuilds such views on open.

### Fixed

- **Full-text search lost postings** when a document lost a term and regained it before the next
  compaction of the index (the term sat in both live tiers and searched as removed). Postings are now
  committed before the document row, so a failed commit is redone by the retry, and an index build replays
  writes that a peer process skipped while the build ran.
- **Sync:** a replica that was sent a remove for a key it never had wedged for good (`… does not exist`);
  it is now recorded as a no-op. A control pull no longer rewinds a newer data cursor, and an
  acknowledgement that lands during a GC sweep queues another sweep instead of being dropped. A poke
  that arrives while a pull from that peer is already running now triggers one more pull instead of
  being dropped, so the last write of a burst no longer waits for the next unrelated event. Closing an
  instance while a sync pull was running could crash the process; `close()` now waits for the pull
  (up to a few seconds) before closing the environments.
- **Queue `max_concurrency` never limited anything** (the running-job count scanned an empty range).
- **The queue worker could crash** when a peer's compaction closed its env while it was waiting for work.
- **An index registered by one process was not maintained by processes already running** on the same
  store; writes now pick up the new index (they retry with `INDEX_SET_CHANGED` internally), and the build
  no longer overwrites a document written during its scan.
- **Time machine:** the first enable's seed no longer misses writes that land while it runs.
- **Logical rebuild (compaction fallback)** silently dropped index rows whose key starts with a null part
  (both the raw and the typed copy), and its verification count could not notice.

## [2.6.4] - 2026-10-08

### Fixed

- **Closed instances are no longer kept alive (~1.3 MB leaked per open/close cycle).** `close()` left the
  env's auto-compact interval running; its closure pinned the `OKDBEnv`, the `OKDB` and the lmdb handles
  for the life of the process (only `removeEnvironment` stopped it). Harmless for a process that opens one
  store, but suites that open hundreds of stores per process exhausted the V8 heap. Heap now plateaus
  across open/close cycles.
- The embeddings indexer and pipeline materializer handlers are registered at module scope, so the
  process-global handler registry no longer pins the most recent driver (and its OKDB instance) after
  close; each driver also drops its runtime table once its last engine stops.

## [2.6.3] - 2026-10-05

### Fixed

- **TTL sweep timer no longer spins when the next expiry is more than ~24.8 days away** (regression in
  2.4.0, present through 2.6.2; 2.3.x and earlier are unaffected). Node's `setTimeout` can't take a
  delay over 2³¹−1 ms: it printed a `TimeoutOverflowWarning` and fired after 1 ms, and since 2.4.0 the
  no-op sweep re-armed with the same delay. The result was a 1 ms loop: on an idle store, ~15% of a core
  and hundreds of warning lines per second. The timer now waits in capped steps and sweeps only once
  the expiry is reached. **Users on 2.2.x/2.3.x with TTLs over ~25 days should skip 2.4.0–2.6.2.**
- **`Infinity` on a millisecond interval or timeout option now means "never".** Before, Node turned it
  into a 1 ms timer: some timers ran every 1 ms and others fired at once. Now no timer is set for
  processor `flushInterval` and `drainDeadlineMs`, `readerCheckIntervalMs`, queue `reconcile_interval`
  and worker `pollInterval`, `queueWorker.stop(timeout)`, sync `gcIntervalMs`, auto-compact
  `checkEveryMs`, embeddings `snapshotMaxLagMs` or HTTP `forceAfterMs`. HTTP `forceAfterMs: Infinity`
  used to fall back to 1 s; it now waits for a graceful close. Finite values over 2³¹−1 ms are capped
  at that limit (~24.8 days) instead of firing after 1 ms.
- Timers that guard against failure keep running when given huge values and are capped instead of
  dropped: lock and claim heartbeats derived from a TTL, the lease wait-retry, the function watchdog,
  `flushDebounce` and `idleEvictMs`.
- TTL was the only okdb timer set from a stored timestamp.

## [2.6.2] - 2026-10-04

### Fixed

- **Transactional `queue.enqueue(type, payload, { txn })`** now behaves like the non-txn path: `queue:enqueued` fires
  after the caller's commit (never on rollback or a failed commit), a live `idempotency_key` returns the
  existing job's id instead of failing with `UNIQUE_CONSTRAINT` at commit, and a closed or other-env
  transaction is rejected (`TXN_CLOSED` / `TXN_ENV_MISMATCH`). `{ txn }` is now documented in
  `docs/queue.md` and the typings.

## [2.6.1] - 2026-09-28

### Changed

- Depends on `@kedem/okjs` `^1.4.0` (was `~1.3.3`, which kept okdb on okjs 1.3.x). okjs 1.4.0 calls a
  function-valued attr `default` once per instance; the admin has no callback defaults, so nothing
  else changes. The `^` range follows future okjs 1.x minors.

## [2.6.0] - 2026-09-28

### Changed

- **Admin UI rebuilt as a shell with feature-contributed sections** (`design/admin-shell.md`). The
  chrome (env picker, nav, notices, live/security pills) mounts once and sections swap inside it —
  switching sections no longer tears the page down or flashes a full-page "Loading…". Each feature
  ships its own UI under `src/features/<f>/admin/` (a manifest contributing nav sections, DB
  type-viewer tabs and System pages); the server lists them, UI-agnostically, at
  `GET /admin/api/features` (licence + permissions per feature). Nav items, DB tabs and System pages
  go through one gate: a feature without a licence shows **locked** with "Requires a license with …",
  one the token may not see shows locked with the permission it needs, and opening it by URL shows the
  reason instead of loading it. Views is now gated on `views:read` like every other section.
- `#/api`, `#/auth`, `#/sync`, `#/license`, `#/docs` (and `/docs`) open the matching System page;
  `#/processes`, `#/processing` open the Runtime page's Processes / Processors tab.
- Admin: the License page hides/disables Add, Activate and Remove for tokens without
  `system:write`, matching the server-side gate.
- Admin: the DB overview's Time Machine card now needs `schema:read` to load at all (no 403 in
  the console without it) and disables Enable/Disable All and per-type Enable/Disable without
  `schema:write`, matching the server-side gate.

### Security

- **Time-machine routes checked no permission.** The `/api/env/:env/time-machine…` routes declared
  no access, so any authenticated token — one holding only `env:read`, or a grant for another env —
  could read every document's field-level history (`…/:type/:key/history`, `…/at/:clock`,
  `…/changes`) and enable, disable or drop tracking. They now need `data:read` for history, state
  and diffs, `schema:read` for status (`/time-machine`, `/types`, `/types/:type`, `/status`) and
  `schema:write` to enable/disable/drop/flush (incl. the deprecated `POST`/`DELETE …/enable`); all
  are env-scoped, so per-env grants and the protected `~` env gate apply.
- **Any authenticated token could manage licences or join the node to a cluster.**
  `GET /admin/license/status` now needs `system:read`; `POST /admin/license`,
  `POST /admin/license/:id/activate` and `DELETE /admin/license/:id` need `system:write`;
  `POST /admin/setup/join` (joining starts replicating this node's data) needs `sync:write`.
  First-run setup in open/bootstrap mode is unaffected.
- A route-table test (`tests/auth-routes-have-permissions.test.js`) now fails for any route that
  declares no permission unless it is allow-listed as public / authenticated-only with a reason,
  and for any `:env` route with an env-scoped permission that lacks `scope: 'env'`.
- **`/api/env/:env/engines…` (12 routes) skipped the protected `~` env gate.** They declared
  `system:*` without `scope: 'env'`, so a token holding `system:write` alone — no
  `protected:write` — could create, patch, delete, restart, pause/resume/retry/reset-cursor or
  rebuild an engine directly in `~system` (or any other `~` env), unlike every other route that
  touches a `~` env. They now declare `scope: 'env'`, like the `ttl` routes already did.
- `tests/auth-routes-have-permissions.test.js`'s `:env`-scope check no longer exempts
  `system:*`/`auth:*`/`sync:*` permissions from needing `scope: 'env'` — that blanket exemption
  is what let the engines routes above go unnoticed. The rule is now uniform (every `:env` route
  with a permission declares the scope), with `ENV_SCOPE_EXCEPTIONS` reserved for genuine
  one-offs, and a new test locks in `~system` engines needing `protected:*`.

### Fixed

- **Per-env grants were refused on the embeddings type-pipeline routes.** The 19
  `/api/env/:env/type/:type/pipelines…` routes (list/create, stop/start/restart/delete, stats,
  flush, query/nearest, snapshot/rebuild, docs and their markDone/markFail/markDelete/retry,
  retry-failed) did not declare their env scope, so a per-env grant got 403 there. They now honour
  per-env grants and the protected `~` env gate, like their `/api/env/:env/pipelines…` siblings.
- **Per-env grants were refused on the schema, violation and pipeline routes.**
  `/api/env/:env/type/:type/schema`, `/api/env/:env/violations[/:type]`,
  `/api/env/:env/type/:type/violations/:key`, `/api/env/:env/ref-violations[/:type]` and
  `/api/env/:env/pipelines…` did not declare their env scope, so a token whose `schema:read` (or
  `schema:write`) was granted for one env got 403 there (the admin DB section's Schema tab and
  violation badges failed for such tokens). They now honour per-env grants — and, like the other env
  routes, the protected `~` env gate.
- Admin: links inside the admin (`#/…`) reloaded the whole page (`<base href>` made them point at
  another document); they now navigate in place. After login the admin returns to the page you
  opened.
- Admin: a deep link with `?env=` loaded the default env first; the URL's env is now selected before
  anything loads. DB keeps `?type=` across env switches when the new env has that type.
- Admin: duplicate requests removed — Views loaded its list and every view's meta/definition twice,
  `/api/system/storage` was fetched by the version badge and again by each overview (now once,
  shared), `/admin/login/config` twice at boot, a function was loaded two or three times when opened
  and the function list twice after create; DB entry and deep links make each call once.
- Admin: tokens without `system:read` no longer get 403s from the storage badge, the event stream or
  DB's system-wide cards; the TTL and schema buttons check the permissions their routes require.
- Admin: a newly created view now opens; the Pipelines "↗ Type" button opens the type in DB; Files
  honours `?collection=`; Auth's `?token=` deep link works again; queue job types show before their
  first job; the queue job-type schema editor no longer requests `/admin/undefined/types`; System
  works with no env selected; System → Overview's 10 s refresh stops when you leave it and its
  styles no longer leak into DB and Pipelines.
- Admin static files: path containment is separator-aware (a sibling directory whose name starts
  with the served directory's name could be read).

## [2.5.0] - 2026-09-28

### Added

- **`OKDB.clone(src, dst)` and `OKDB.reidentify(path)` — a copied store gets its own identity.**
  A file-copied store (a test template, a restored backup) used to keep the original's `~system`
  identity, so copies shared its UDP bus group (receiving each other's POKE/DRAIN/TYPE_DROP), sync
  node id, node keypair, token secret and licence node binding. `clone()` copies a **closed** store
  (refuses `STORE_IN_USE` while any env is open; `CLONE_DEST_NOT_EMPTY`, `CLONE_DEST_OVERLAPS_SOURCE`)
  and marks the copy; `reidentify()` marks a copy you made yourself (e.g. a hot backup from
  `db.migrate.backup()`); `okdb restore <backup> --path <dst> --new-identity` does both. The copy's
  first `open()` mints a fresh id exactly once. Its copied history still counts as its own
  (`originMode` filters treat former ids as self up to each env's fork clock, `db.formerIds`), so
  FTS/views/indexes/time-machine are consistent without a rebuild; sync links and peer cursors are
  dropped (it joins as a new node), secrets and keypair are regenerated, locks and leases dropped.
  Node-bound licence activations report `wrong_node` on the copy. See
  [Migration → Cloning a store](docs/migration.md).
- **`okdb shm-gc`** — deletes okdb shared-memory segments in `/dev/shm` that no process maps or
  holds open (leaked by okdb ≤ 2.4.0, see Fixed). `--dry-run`; `--prefix` (default `-tmp-`: only
  stores under `/tmp`); `--force` when some same-user processes' maps are unreadable. Linux only.

### Fixed

- **Four OKDB instances indexing FTS in one process deadlocked every write in that process.**
  lmdb-js runs each async commit on a libuv thread-pool thread (`UV_THREADPOOL_SIZE`, default 4)
  and keeps it while the commit callback is pending; the FTS commit held its post txn while its docs
  txn needed a second thread, so four concurrent FTS commits took the whole pool and every later
  commit in the process hung (logged as `writer STALL` on unrelated envs). Such nested holds are now
  capped process-wide below the pool size. Workaround for older versions: `UV_THREADPOOL_SIZE=16`.
- **Shared-memory segments leaked forever.** Every env path ever opened left a `/dev/shm` entry
  (one per env plus one boot-lock segment per store; millions on test machines), and a new store at
  a reused path inherited the old one's clock, drain and writer-cell state. The last process to
  close an env path now unlinks its segment; an opener racing that unlink keeps the segment alive or
  moves to its successor, so cross-process clock/HLC state never splits. Run `okdb shm-gc` once to
  clear leaks from older versions.
- **Cluster worker disconnected during `open()` never exited.** A worker the primary disconnected
  while it was still booting missed the `disconnect` event and kept the store open indefinitely
  (the `ppid === 1` backstop never fires under a subreaper such as systemd --user).
- **Two stores could share shared-memory state.** Segment names replaced every non-alphanumeric
  character with `-`, so e.g. store `/a/b` with env `c-d` and store `/a/b-c` with env `d` shared one
  segment (clock, HLC, compaction drain, writer cells); the boot-lock segment also collided with an
  env named `boot`. Names now carry a hash of the full path.
- **`open()` failed for store paths longer than ~250 characters** (`shm_open failed: File name too
long`; ~30 on macOS). Segment names are now length-bounded.
- **A worker thread killed by `terminate()` mid-write blocked compaction.** Its writer cell stayed
  claimed under the live host pid, pinning the env as shared and its writer count above zero. Cells
  now record the owning thread and are released when the thread exits.
- **Views missed writes synced in from peers.** Sync views and every view's `$ref` / live map `$ref`
  sections skipped remote-origin writes, which a rebuild then counted — live results and a rebuild
  could disagree, and a later local update of such a doc undid a contribution never added. Views now
  count every write. View storage version 6 → 7: on first open, affected views rebuild once — only
  on stores that have (or had) a sync peer or are clones; all other views are restamped.
- **A failed `open()` leaked everything it had opened** (LMDB envs, shared memory, timers, registry
  rows) for the life of the process, and `close()` then threw `INVALID_STATE`. It now tears down
  before rethrowing the original error; the instance is left `STOPPED`.
- **`originMode` was ignored by async processors registered with `handler: '<name>'` or `module`**
  (they received every write). It is now applied on every delivery path, including snapshot
  bootstrap; the cursor still advances past filtered-out changes. **Behaviour change:** without an
  explicit `originMode` these processors now get the documented default `'self'` — pass
  `originMode: 'all'` to keep receiving synced-in writes (see [UPGRADING.md](UPGRADING.md)).
- **A copied store opened the original's `~log`.** Older stores recorded the `~log` env as an
  absolute path; it is now stored relative and healed on open.

### Changed

- **Faster `open()`.** The live-subscriptions store (`~sub`) and its signal router are created on
  first subscription use instead of at every open; licence signature verification is memoized per
  process; a brand-new store records its storage migrations as done instead of running them; the
  sync node keypair is minted on first use. A fresh store opens in about half the time.
- **Shared-memory segment names now end in a hash of the full store path** (a readable prefix is
  kept, so stores under `/tmp` still start with `-tmp-`). **Old and new versions no longer share
  segments: stop every process on a store and restart them together — no rolling upgrade across
  this release** (see [UPGRADING.md](UPGRADING.md)). A live okdb ≤ 2.4.0 writer on the same store is
  detected and logged.
- `close()` on a stopped instance is a no-op (a second `close()` used to throw `INVALID_STATE`);
  plugins are stopped only if their `start()` succeeded, in reverse order.
- `writer STALL` log names a saturated libuv thread pool as a possible cause (it blamed fsync only).

## [2.4.0] - 2026-09-25

### Security

- **Sync link scope was not enforced by the node serving the data.** `/api/sync/delta` served
  whatever envs the caller named, ignoring the link's `envs` list and direction — a peer linked
  for env `a` (or linked receive-only) could pull env `b` just by asking, and a `poke` made the
  poked node pull every env from the poker regardless of the link. The delta server now serves a
  signed peer only `~system` plus the data envs the link lets it send to that peer (others are
  omitted and listed in the response's `denied`); the pulling node applies only envs it asked for
  and the link lets it receive, whatever the remote sends (a pre-fix peer can't push past the
  link); a pull without an explicit env list (join, poke, `reconcilePeer`) asks for the link's
  envs only; and a signed `poke` can only trigger a pull from the signer, never a named third
  node. With no link anywhere the cluster stays in legacy full-mesh mode. Note that `~system`
  (the control plane — `~sync_nodes`, `~sync_links`, `~tokens` hashes, `~licenses`, …) still
  replicates with every registered peer: a link scopes data, not trust (see
  [Auth and Sync → What a peer can do](docs/auth-and-sync.md#what-a-peer-can-do)).
- **`system_backup` (HTTP + MCP) could write a full copy of the store to any server path.** It now
  writes only under the backup root — the new `backup.root` option, default `<store>-backups` next
  to the store — rejecting `..`, other absolute paths and symlinks that resolve outside it
  (`400 BACKUP_PATH_OUTSIDE_ROOT`) and existing non-empty directories (`409`). `destDir` is relative
  to the root and optional; the route is marked destructive, so MCP clients must confirm it.
- **Per-env authorization was skipped on the files, queue, FTS and functions routes.** These
  routes declare `access.scope: 'env'` (a string shorthand), but the permission check only read
  `access.scope.env`, so no env was resolved: the protected `~` env gate did not apply (a token
  with global `queue:read` could read `/api/env/~system/queue/...` without `protected:read`), and
  per-env grants were ignored (a token granted `{ orders: ['files:read'] }` got 403 on
  `/api/env/orders/files`). The shorthand now resolves the `:env` path param like
  `scope: { env: 'params.env' }`.
- **Query filters could execute arbitrary code via `$where`.** Filters are compiled by `sift`,
  whose `$where` operator compiles a string with `new Function` and runs it in-process — so any
  caller able to pass a filter (`data:read` over HTTP `…/type/:type/query` and `…/count`, the MCP
  query tool, FTS/vector post-filters, view definitions, subscription filters) could run code on
  the server. Every call site now compiles through one helper (`src/core/okdb-query-filter.js`)
  that allows only declarative operators; `$where` (string or function, at any nesting depth) is
  rejected with `QUERY_OPERATOR_FORBIDDEN` (HTTP 400) and never evaluated. A view stored with
  `$where` before this fix is not activated on open (logged; remove and re-create it), and a
  stored subscription filter using it never matches.

### Changed

- **FTS results are ranked by relevance (Okapi BM25).** Every token match used to score a flat
  weight and AND-mode results came back in docId order, cut at `limit` — so "top 50" meant the
  oldest 50 matches. Search now scores every matching doc with BM25 (k1 = 1.2, b = 0.75: term
  frequency, inverse document frequency, doc-length normalization) and returns the best `limit`
  across **all** matches (bounded top-k; ties break oldest-first). `score` is the BM25 value on
  `ftsQuery`/`searchDocs` rows and `ftsScore` on `query({ fts })` rows; `maxScore` is now the
  query's BM25 upper bound (was `numTerms × 2`). Prefix mode scores an exact word above a
  prefix-only completion. Storage: tf and doc length ride along as marker terms in the existing
  posting lists (no new sub-DBs), index format 4 → 5. **Existing indexes upgrade in place on
  open** (a re-scan that only adds the markers — no clear), so search keeps answering throughout,
  ranked by idf alone until the upgrade finishes; `fts.ready(type)` resolves when it has.
- **Hybrid `query({ fts, vector })`**: row `score` is now the actual fused RRF value (was a
  rank-derived placeholder), and `fts.weight` / `vector.weight` (default 1) scale each signal's
  contribution to the fusion.
- **Bus POKE is throttled per `(env, type)`**: the first change sends immediately and further
  changes within `OKDB_BUS_POKE_WINDOW_MS` (default 10 ms; `0` = unthrottled) collapse into one
  trailing datagram, so a sustained writer no longer sends one datagram per changed document. A
  process that is the only holder of an env delivers pokes in-process with no datagram.
- **Views over small sources bootstrap in place.** A view whose source has fewer than
  `OKDB_VIEWS_BOOTSTRAP_WORKER_MIN_DOCS` documents (default 5000) is bootstrapped on the calling
  thread instead of spawning a bootstrap worker.
- **Timing knobs are overridable by env var** (defaults unchanged, meant for tests):
  `OKDB_COMPACT_CLOSE_GRACE_MS`, `OKDB_COMPACT_DRAIN_TIMEOUT_MS`,
  `OKDB_CLUSTER_RESPAWN_BACKOFF_MS`, `OKDB_FTS_DROP_COMMITTED_TIMEOUT_MS`,
  `OKDB_READER_CHECK_MIN_INTERVAL_MS`, `OKDB_LOG_FLUSH_MS`, `OKDB_ENV_RELEASE_GRACE_MS`.
  `OKDB_QUEUE_RECONCILE_MS` is now taken as given (it had a 2 s floor).

### Fixed

- **Embeddings on synced peers**: the indexer's `start()` now ensures its `doc_status` type, so
  it exists on peers that received the pipeline by sync.
- **FTS filters starved at the default limit.** `ftsQuery(type, name, text, filter)` applied the
  filter AFTER taking the top `limit` (default 50) hits, so a selective filter returned nothing
  unless `limit` was raised; `query({ fts })` over-fetched a fixed 200 candidates with the same
  failure beyond that. The filter (and a `query` index constraint) is now applied while ranking:
  candidates stream best-first until `limit` rows pass or the matches run out. An explicit
  `fts.limit` in `query()` still caps how many FTS candidates are considered.

- **Cron jobs silently stopped recurring.** A permanently failed run (`markJobFail`) and a claim
  timeout with no tries left (reconcile) left a cron job `failed` forever, and a done run wrote
  `done` and rescheduled in a second commit (a crash between the two ended the series) while
  emitting `queue:done` for a job that went straight back to pending. Every terminal path of a cron
  run now re-queues the same row as `pending` at the next cron time (`tries: 0`, the finished run
  recorded in `job.last_run`) in the one write that ends the run, and emits the new
  `queue:rescheduled` event instead of `queue:done`/`queue:failed`. A run's own retries still go
  first; `cancelJob` is the one path that stops a series.
- **A cancelled or timed-out job kept swallowing its idempotency key.** `cancelJob` and reconcile's
  timeout → `failed` didn't release `idempotency_key`, so a later enqueue with that key returned
  the dead job's id and queued nothing. Keys now dedup against live (pending/running) jobs only and
  every terminal state releases them; a terminal row still holding one (written before this fix)
  is released in the same commit as the new job.
- **Orphan payloads from enqueue.** The payload was committed before the job, so a duplicate
  idempotency key or a lost race left payloads with no job (e.g. 6 jobs, 8 payloads). Payload and
  job are now one transaction, and `removeJob` (incl. `done_ttl`/`failed_ttl: 0` retention) deletes
  both in one commit.
- **`queue.list` paging repeated rows and failed with filters.** The next page started at (and
  repeated) the previous page's last row, rows sharing one `when` were mis-paged, and
  `list({ type or status, cursor })` threw "prefix cannot be combined with startIndex/endIndex".
  Cursors are now opaque exclusive strings that page every type/status/sort/direction combination
  with no repeats or gaps (`list({ type, sort: 'priority' })` also works now — it needed a missing
  index). A cursor reused with a different filter, or an old index-key array cursor, throws
  `BAD_PARAM`. **Breaking for callers that built or inspected cursors** — treat them as opaque.
- **Cancelling a job didn't stop its running handler.** `ctx` had no abort signal and the
  auto-heartbeat's cancel detection was dead (`markJobHeartbeat` resolved quietly on a lost claim).
  Handlers now get `ctx.signal` (an `AbortSignal`), aborted on cancel (`JOB_CANCELLED` — at once in
  the cancelling process, at the next heartbeat elsewhere), on a lost claim (`CLAIM_LOST`), or when
  `stop(timeout)` runs out (`WORKER_STOPPING`). Cancellation is cooperative — handlers are never
  killed. `markJobHeartbeat` now rejects on a lost claim (`NOT_FOUND` / `INVALID_STATE` /
  `CLAIM_MISMATCH`). Queue-worker engines pass the signal to the function sandbox
  (`functions.run(name, payload, { signal })`), which cancels the function and contains it if it
  doesn't unwind.
- **`stop(timeout)` could run a job twice.** On timeout it released the claims of handlers still
  running, so another consumer started the same job concurrently. It now aborts their `ctx.signal`
  and keeps the claim (still heartbeated) until each handler settles: then the job is completed
  (resolved) or released to pending without burning a try (threw). A process that exits first
  leaves the claim to reconcile (at-least-once).
- **Changing a pipeline's embedder model mixed vectors from two models in one index.** A patched
  embedder `model` with the same dims was accepted with only a note to rebuild, vectors did not
  record their model, and chunks re-embed only when their text changes — so new and edited docs
  landed in the new model's space next to old vectors, silently degrading search. The indexer now
  records the embedder fingerprint (`{ type, model, dims }`) next to the pipeline's vectors; when
  the configured embedder no longer matches (patched model, `replaceMember`, an indexer re-pointed
  at another embedder, or a change arriving by sync) the pipeline is **stale**: new embeds are held
  (`stats().waiting.reason: 'EMBEDDER_CHANGED'`, never mixed), `stats().vector_space`,
  `embeddings.vectorSpace(name)` and `pipelines.get()` (`stale`, `vector_space`) report it, the
  admin pipeline card shows **needs re-embed**, and search keeps serving the old vectors with
  `meta.stale` + `meta.warning` on the query/nearest endpoints. `rebuild()` ("Re-embed all")
  re-embeds with the new model and clears it; a patch that keeps the fingerprint (new `api_key`,
  `url`, a no-op) changes nothing. Nothing is re-embedded automatically. Also: the query-embedder
  instance a passive node builds from the durable record is now rebuilt when that record's config
  changes (it kept the old model), and the indexer's hash→vector cache is cleared on a model change.

- **A view with a custom `bucket.project` made the whole store fail to re-open.** The projection
  was a function, which persistence silently dropped, so on the next `open()` the stored bucket had
  neither `preset` nor `project` and compiling it threw `Unknown bucket preset: undefined` — and
  `views.rebuild()` of any other view threw too (its bootstrap worker re-opens the store). A custom
  projection is now referenced by **name**: register it process-wide with
  `OKDB.registerBucketProjection(name, fn)` before `open()` and set `bucket.project: '<name>'`,
  which persists and recompiles on reopen, peers and rebuild (and can be created over HTTP).
  `create()` refuses a function with `BUCKET_PROJECT_NOT_PERSISTABLE` and an unregistered name with
  `BUCKET_PROJECT_UNKNOWN`. **Breaking for callers passing a function** — register it and pass its
  name instead.
- **One bad stored view definition no longer fails `open()`.** Generalizing the `$where` guard: any
  stored view whose definition can't be compiled at boot (unregistered custom reducer or projection,
  a pre-fix function-projection bucket, a forbidden operator) is held back with a logged error —
  `views.get()` returns `null`, `views.getMeta()` reports `state: 'error'` with the error code,
  every other view boots and rebuilds normally, and `views.remove()` still works. `views.rebuild()`
  of a held-back view retries the compile and fully re-derives it on success. Existing stores that
  hold a pre-fix projection view open again; that view is held back (`BUCKET_CONFIG_INVALID`) until
  removed and re-created.
- **Custom reducers ignored documents that already existed when the view was created.** The
  bootstrap-worker eligibility check skipped every `$`-prefixed key while looking for custom
  reducer names — which always start with `$` — so the scan ran on a worker thread that had no such
  reducer and silently dropped it: after `create()` the value was `null` and only later writes
  counted. Custom-reducer (and custom-projection) views now bootstrap on the main thread, so
  bootstrap, live writes and `views.rebuild()` agree, including custom sub-reducers inside
  `$group`/`$ref`.
- **Custom reducers across a reopen.** A reducer name nothing resolves used to be dropped silently
  (a typo, or a stored view opened before `registerReducer` ran — the view then never updated that
  reducer again). `create()` now refuses it with `VIEW_UNKNOWN_REDUCER`; the new process-wide
  `OKDB.registerViewReducer(name, { apply })` (before `open()`) keeps such views live from boot;
  a stored view whose reducer is only registered later via `env.views.registerReducer` is held back
  at `open()` and fully re-derived when it is registered, so no write is lost.
- **`registerReducer('$group')` (or `'$ref'`) was accepted and then silently shadowed** by the
  built-in. Every built-in reducer name and `$ref` are now rejected with `VIEW_REDUCER_CONFLICT`.
- **TTL items could outlive their expiry indefinitely in an idle env.** The sweep timer was armed
  only by `setTTL()`/`clearTTL()` and at open — never re-armed after a timer-driven sweep, and
  never armed by a TTL set through the write option (`put(..., { ttl })`, HTTP PUT `ttl`) or a
  type's `defaultTTL` — so, with no further writes, `put(..., { ttl: 200 })` was still readable
  long after it expired. Every path that sets an expiry now arms the single per-env timer when the
  expiry is earlier than its target (no re-arm otherwise), every sweep re-arms it for the next
  expiry (immediately when a `batchSize`-capped sweep leaves due items), and a sweep error retries
  after 1 s. When only unremovable items are due (FK `restrict`), sweeps back off (1 s → 10 s)
  instead of spinning — also on the write path, which previously re-swept on every write. The
  timer stays `unref()`'d and is cleared on close.
- **`db.range(it)` / `env.range(it)` never ended**: they looped until lmdb's `iterate()` returned
  `null`, but it returns `{ value, done }` results, so the generator yielded `{ done: true }`
  forever. It now yields each item and stops at `done`; plain iterables are accepted too.
- **`POST /api[/env/:env]/transaction` rejected a bare-array body** with 400 `VALIDATION_ERROR`
  ("operations is required"), although the handler and the route's own example use one. The route
  now uses `http.bodyMode: 'array'` (implemented in request validation: a bare-array body binds to
  the route's single array input field), so both `{ "operations": [...] }` and `[...]` validate.
- **Queue: `markJobComplete` / `markJobFail` / `markJobProgress` with a `null` claim id acted on
  another worker's claimed job** — the ownership check was skipped. They (and the
  `completeJob`/`failJob` aliases) now throw `CLAIM_REQUIRED` without a claim id, and
  `CLAIM_MISMATCH` for a claim that is not the job's current one.
- **Queue: `updateBucket` skipped its version check** (it passed a bare version where `update`
  expects `{ ifVersion }`), so a concurrent token claim could be overwritten. It now retries
  against a fresh read on a version conflict.
- **Queue: `list({ bucket, tag })` ignored both filters.** `tag` matches any of a job's `tags`,
  `bucket` any of its `buckets[].id` (or the legacy `bucket`); `limit` counts matching jobs.
- **Auth: `verifyPassword` could crash the process** — on a scrypt error it rejected and then fell
  through to `timingSafeEqual` inside the callback (an uncaught exception), and a stored hash of
  the wrong length threw the same way. It now rejects cleanly on a scrypt error and returns
  `false` for a malformed stored hash. `hashPassword` had the same fall-through.
- **Admin log History was dead: `GET /api/system/logs` returned 500** (`getRange: unrecognized
option "0"` — a stale 3-argument call) and loaded every stored log row into memory before
  filtering. It now walks the ts index newest-first (a `[level|node|feature, ts]` index for a
  single-valued filter), examines at most 5 000 rows per call and pages with an opaque
  `next_cursor` (`"<ts>:<key>"`; same-ts rows are neither skipped nor repeated). A sparse filter
  can return a short page with a non-null cursor — keep paging until it is `null`.
- **Export blocked the event loop and ignored backpressure.** `exportToStream` wrote every row in
  one synchronous loop (200k docs: one ≈0.6 s stall, ≈52 MB buffered in the stream). It now reads
  and writes 1 000-row chunks, awaits `drain` when `write()` returns `false` and yields between
  chunks (200k docs: longest stall ≈10–47 ms, ≈0.3 MB buffered). Consistency is documented as it
  is: per chunk (each key at most once), not point-in-time — use `backup()` for a snapshot.
- **`migrate.backup()` dropped data a restored store needed.** Time-machine history
  (`<env>/time-machine/`) is now copied (LMDB native copy, just before its env); an env whose
  directory name differs from its name (`ws:one` → `ws-one`) was copied where the restored
  registry never looked and came back **empty**; `~fts` is still not copied (derived), but a store
  opened without its `~fts` files now rebuilds every READY index from the documents instead of
  serving silently empty search. Blobs are copied after all metadata, without the `tmp/` staging
  dir; `~processes` is skipped; `envNames` always includes `~system`; the destination must be
  new/empty and outside the store (`BACKUP_DEST_NOT_EMPTY`, `BACKUP_DEST_INSIDE_STORE`); an
  `okdb-backup.json` manifest marks a complete backup. New `okdb restore <dir> --path <target>`.
- **Removed / unknown constructor options were silently accepted.** `workers` now throws
  `WORKERS_REMOVED` and a boolean `sync` throws `SYNC_OPTION_REMOVED` (the `sync` settings object
  is unchanged); any other unknown top-level key logs one warning naming it, with a did-you-mean
  for near-misses (`procesors` → `processors`). The `db.workers` error and the inline-processor
  messages now cite documents that exist.
- **Foreign-key `onDelete` silently did nothing when a key or type contained `@`.** The reverse-ref
  index joined `target@targetKey@source@sourceKey@field` into one string and split it back on
  `@`, so an email/URL key mis-parsed: `cascade` left the child behind, `restrict` let the parent
  be deleted (leaving the child dangling), and `set_null` was never applied. Index rows are now
  structured array keys (every component round-trips exactly), and readers never parse a key
  string. The 2.4.0 storage migration `fk-ref-index-structured-keys` drops each env's index and
  re-derives it from the FK schemas + source docs on first open; a leftover old-format row is
  skipped, never misread. Same fix for numeric source keys (previously stringified, so their
  cascade/set_null was skipped too), for the cascade cycle guard (`'a@b'`+`'c'` collided with
  `'a'`+`'b@c'` and skipped a delete), and for dropping type `A` sweeping index rows of type
  `A@x`. Clearing ref violations for key `a` no longer also clears those of key `a@b`. A store
  opened by 2.4.0 is refused by older builds (`STORE_VERSION_NEWER`).
- **A queue job could stay `running` after its handler finished.** Completing or failing a job was
  a single version-checked write, so a concurrent write to the same row by the claimant itself — an
  un-awaited `ctx.markProgress()`, the auto-heartbeat — made it fail with "Version mismatch". The
  worker only logged a warning; the job then sat `running` until its claim expired and was failed
  or run again. Complete, fail and release now re-read and retry while the claim is still ours,
  and give up only when the claim was actually lost.
- **`ctx.heartbeat()` shrank the claim to ~1 s** when the handler had no explicit `ttl`, so
  another process's reconcile could take over a job that was still running. Manual and automatic
  heartbeats now extend by the ttl the job was claimed with.
- **`max_tries: null` (documented as unlimited) was stored as 1.** An explicit `null` on enqueue,
  on a job-type default or as the queue's `default_max_tries` now means unlimited retries.
- **Queue handler results were dropped.** A local handler's return value, or the `result` passed
  to `markJobComplete`, is now stored on the done job as `job.result` (when JSON-serializable and
  ≤ 16 KB; otherwise `null`). A manual `retryJob` clears it.
- **A synced node could skip a storage migration on its own files.** The `~migrations` log in
  `~system` replicated to peers, and startup trusted any row by id — so a node that pulled a row
  from an already-upgraded peer never ran that migration on its own layout. `~migrations` is now
  node-local: left out of sync deltas and refused when a not-yet-fixed peer sends it. For rows
  already replicated into existing stores, a row counts when this store wrote it, or when this
  store's own (never replicated) layout stamp already covers the migration's version — so a
  lagging node migrates, and a node whose own row was overwritten by a peer's does not re-run it.
- **Vector and hybrid `query()` returned nothing from the vector side for chunked pipelines.**
  `env.query(type, filter, { vector })` looked documents up under the raw chunk keys
  (`docKey\tchunkHash`), so vector-only queries returned `[]` and hybrid `{ fts, vector }` quietly
  degraded to FTS-only. Vector hits are now mapped to their source documents — one row per doc,
  best chunk wins, the matched chunk exposed as `chunkHash` + `chunk: { start, end }` — with chunk
  candidates over-fetched so `limit` counts documents. New
  `okdb.embeddings.searchDocs(name, query, { limit })` / `pipeline.api.searchDocs()` is the
  document-level search; `search()` stays chunk-level.
- **`POST …/pipelines/:pipeline/query` returned chunk hits, so `limit: 10` could yield 5 documents.**
  It now returns one row per document; pass `chunks: true` for the raw chunk-level hits.
  `…/nearest` is unchanged.
- **`POST /api/env/:env/type/:type/query` with `options.vector` failed with 500** (the async hybrid
  result was iterated as an array). Rows now also carry `score`/`vectorScore`/`ftsScore` and chunk
  info when present.
- **Several processes starting on a brand-new store could crash natively.** lmdb-js (3.5.x) has a
  bug affecting concurrent opens: an LMDB open that overlaps another process's commit to the same
  env can move the shared transaction id backwards, and later writes then fail with `SIGSEGV` in
  `mdb_cursor_put`, `MDB_PROBLEM`, an LMDB assertion, or a silently lost commit. On a fresh path
  every booting process opens the same system envs while the others make their first writes to
  them, so ≈1% of 6-process fresh boots crashed. `open()` now takes a cross-process **boot lock**
  while the store is being initialised (an env it opens at boot has no data file yet), so those
  boots run one at a time; `close()` joins it only while a peer is initialising. A dead or stale
  holder is taken over, and a waiter that exceeds `OKDB_BOOT_LOCK_TIMEOUT_MS` (default 60 s) logs
  a warning and proceeds unserialised. An established store is not serialised, so opening a
  process alongside a peer that is actively writing — and runtime `createEnvironment()` /
  `removeEnvironment()` — remain exposed until the issue is fixed upstream; staggered starts keep
  that window small (see [Roles & Deployment](docs/deployment.md)).
- **Concurrent opens of a fresh path could also die with `SIGBUS` or hang.** A process attaching
  to a shared-memory segment in the instant between a peer creating it and sizing it mapped a
  0-byte object and crashed on first access; the segment is now sized by whoever attaches first.
  And `open()` could hang forever in "features + processors" when a peer won the race to build an
  index: `indexReady()` waited on a promise only the building process resolves — it now also
  follows the stored index status.
- **Live subscriptions could come up disabled on one of several concurrently booting processes.**
  The process that lost the race to create the `~sub` types logged "already registered" and ran
  with subscriptions off; setup is now race-safe. Subscription routing is also lazy: a process
  does per-change subscription work only while it holds an open subscription connection, and
  sessions are indexed by `[dataEnv, type]` (20k writes with 200 sessions: 8.2 s → 0.4 s CPU).
- **`fts.ready()` waited forever when another process finished the build.** A pending `ready()`
  was only woken by a build end in its own instance; it now also follows the stored index status.
- **Compaction could crash or stall processes running live FTS.** Lock handles kept across a
  compaction's reopen wrote to the closed pre-swap env ("The environment is already closed.",
  uncatchable); a process opening during a peer's compaction crash-looped on `FTS_DRAINING`; a
  processor drain parked on the compaction held up the env close for its whole grace period; and
  the FTS posting + docs compound write parked on the drain while already holding its writer slot
  — a self-deadlock that made every non-forced `compact()` over a live FTS drain defer. All four
  are fixed (drain-quantum writes are released on close and re-run after the reopen). A lone
  process now skips the close grace period, so its `env.compact()` takes ≈0.1–0.25 s instead of
  3–4 s. A write rejected at the compaction gate no longer leaks a writer admission slot.
- **Views could double-count or miss writes made while they bootstrapped.** A delayed `~views`
  poke could activate a second copy of a view while `create()` was still running (every later
  write applied twice, e.g. 3 500 instead of 3 000); the bootstrap scan and its change replay could
  both count a document written during the scan; a write in flight at a sync view's hand-off to
  live processing could be lost; `rebuild()`/`stop()` could race a running scan (12 000 counted for
  10 000 docs); and the view-rebuild lease was never awaited. Activation is now idempotent, the scan
  leaves every document changed after the create-time clock to the replay, and a sync view's final
  replay and its `ready` flip happen in one write, so counts are exact for inserts. Known limitation: a sync view can
  still double-count an _update or delete_ of an already-scanned document during its bootstrap;
  `views.rebuild()` corrects it. An interrupted bootstrap is not resumed — the next `open()`
  rebuilds the view.
- **`close()` during a view bootstrap could hang process exit.** Terminating the bootstrap worker
  in the middle of an LMDB write left lmdb's native write thread waiting forever. The worker is now
  cancelled cooperatively at a batch boundary and closes its own store (`terminate()` only after
  `OKDB_VIEW_WORKER_CANCEL_TIMEOUT_MS`, default 10 s); `create()` resolves after the worker exits,
  and no worker starts into a closing env. The bootstrap's change replay runs in chunks
  (`OKDB_VIEWS_REPLAY_QUANTUM`, default 1 000) and yields, instead of one long loop stall.
- **The change-feed could announce a same-process write without its previous value.** A poke-driven
  drain could reach a change between its commit and the in-process event, emit it without
  `prevValue`, and the richer in-process event was then dropped as a duplicate. The drain now
  leaves such changes to the in-process event.
- **Functions failed to compile under load.** Evaluating a function's source was bounded by a
  hard-coded 100 ms wall clock, so a busy process got spurious `FUNCTION_SCRIPT_COMPILE_FAILED`.
  The bound is now 1 s (`OKDB_FN_COMPILE_TIMEOUT_MS`).
- **`functions.run(name, payload, { timeoutMs })` ignored `timeoutMs`.** It now overrides the
  stored `runtime.timeoutMs` for that call; it must be a positive finite number
  (`FUNCTION_INVALID_TIMEOUT`) and is capped at `OKDB_FN_MAX_TIMEOUT_MS` (default 600 s).
- **Materializer pipelines committed once per document.** Each op was its own awaited durable
  write; a drained batch now applies in one transaction (chunks of 2 000 ops), with license write
  accounting unchanged — 6 000 docs ≈3.0 s → ≈0.9 s.
- **Embeddings: `createPipeline` dropped the indexer's `flushQuantum` / `drainDeadlineMs`**, so
  they could not be tuned per pipeline; both are now passed through (defaults 32 changes and
  10 min). **`flush()` resolved silently when it timed out**, reporting "indexed" while the
  cursor still trailed; `api.flush({ timeoutMs })` / `indexer.flush()` now reject with
  `INDEXER_FLUSH_TIMEOUT` (default 30 s) — **callers that relied on it always resolving must
  handle the rejection**.
- **Cluster: pause/resume and lease hand-offs took up to 2 s to show in `~processes`.** The
  supervisor now republishes a worker's row (100 ms debounce) when its processing state changes,
  not only on the heartbeat. The CLI's cluster banner no longer calls the supervisor "the
  processor".
- **Docs: `OKDB_BUS_SECRET` was documented but never read.** The bus is namespaced automatically by
  the store's identity (`okdb-<db id>`) — a namespace, not authentication; there is nothing to
  configure. The HTTP-cluster docs also wrongly said the supervisor stays out of the request path:
  on Linux/macOS it accepts every new connection (`NODE_CLUSTER_SCHED_POLICY=none` opts out; see
  [HTTP Clustering → Connection distribution](docs/http-cluster.md#connection-distribution)).

## [2.3.5] - 2026-09-24

### Fixed

- **A blob still referenced by a `~files` record could be deleted.** Two concurrent overwrites of
  one file id (two `upload()`s in one transaction, or in parallel) both released the previous
  blob; when those bytes were shared with another record (dedup), they were unlinked under it and
  its reads returned 404. Releasing a blob — `remove()`, overwrite, `gcOrphanedBlobs()` — now
  re-checks live `~files` references across every registered env before deleting, keeps the bytes
  when any exist (or when an unopened env makes it unknowable), and repairs the ref count.
- **Two uploads of the same id in the same millisecond shared one temp file** (interleaved bytes
  or `ENOENT` on rename).
- **`gcOrphanedBlobs()` could delete a blob an upload was still landing** (a transaction upload's
  blob is on disk before its record commits). It now skips 0-ref blobs modified within `minAgeMs`
  (default 10 minutes; `gcOrphanedBlobs({ minAgeMs })`), and a dedup upload refreshes the reused
  blob's mtime.

## [2.3.4] - 2026-09-24

### Added

- **Searchable file contents: `files.indexContent({ field, maxBytes })`.** Declares `~files.<field>`
  a resolved field backed by a built-in resolver (blob → extractor → text), installed in every
  process automatically, so FTS and embeddings over `~files` need no per-process app code.
  Text-like mimes are extracted out of the box; `files.registerExtractor(match, fn)` adds others
  (mime, wildcard or predicate; no parsers are bundled). A blob missing on the indexing node is
  pulled from sync peers first, else fails retryably with `FILE_BLOB_MISSING`. Also
  `files.get(id)` / `files.read(id)`, and `files.read` / `files.listPath` in functions.
- **Inline file preview: `GET /api/files/:id?inline=1`.** Passive media (non-SVG images, audio,
  video, PDF) keep their type; everything else is served as `text/plain`, always with `nosniff`
  and a sandboxing CSP. Single `Range` requests are honoured (206 / 416).
- **Admin → Files:** a preview pane (text/JSON, images, SVG, PDF, audio/video), a path filter, and
  content search over the `~files` FTS index.
- **The CLI honours the role flags from its config file.** Top-level `processors`, `engines` and
  `compaction` booleans in `.kdbconfig` (or `--config`) are passed to `new OKDB(path, opts)` with
  the constructor's names, defaults and semantics, for the single-process node and every cluster
  worker — so a passive serving node can run from `bin/okdb`. They were silently ignored before.
  A non-boolean value is a startup error.
- **`db.http.listen(port, { host })` binds the API to chosen addresses.** `host` is a string or an
  array (one server per address, sharing one request handler); default unchanged (all
  interfaces). With an array, `listen()` returns the first address's `http.Server`; all of them are
  on `db.http.servers` and `db.http.close()` closes them all. The process registry's `listenAddr`
  shows the bound host(s). The CLI reads `http.host` from its config file (single-process and
  every cluster worker). The documented `listen(port, '0.0.0.0')` form now actually binds that
  host (a string is shorthand for `{ host }`); before, the argument was ignored.

### Fixed

- **Overwriting a file id releases the old blob.** `files.upload()` under an existing id with
  different bytes leaked the previous blob's reference (it was never deleted); same bytes no
  longer double-count.
- **Downloads of files with non-Latin-1 names no longer fail** (`ERR_INVALID_CHAR`):
  `content-disposition` carries an ASCII fallback plus RFC 6266 `filename*`.
- **Blob pulls from sync peers found no peers**: they looked up `~sync_nodes` in the default env
  instead of `~system`. The fetch now has a timeout.
- **Admin → Files: switching folders reloads the file list.**
- **`docs/auth-permissions.md`: the cluster-peer token recipe needs `sync:read` too** — `join()`
  reads `/api/sync/info` first.
- **`docs/auth-and-sync.md` describes the real auth and sync-peer model.** Dropped the `auth.admin`,
  `auth.tokens`, `api.tokens` and `auth.mode` config okdb never reads; tokens live in `~tokens`, and
  peers join once with a token or name + password, then sync with Ed25519-signed requests.
- **A process missing an app registration holds embedding work instead of failing it.** A
  full-role process that lacked the pipeline's custom preparer (`registerPreparer`) or chunk
  strategy (`registerChunkStrategy`), or whose embedder engine was not running (e.g. its
  `registerEmbedderFactory` factory is registered only in another process), marked every doc it
  picked up `failed` for good — measured: with a second such process on the store, 21 of 40 docs
  ended failed and stayed failed after the owner restarted. It now holds them exactly like a
  missing resolved-field resolver: the doc stays `pending`, the inline drain is held (and yields
  its lease to a peer that wants it), a queue job is re-queued without using a try, and
  `indexer.stats().waiting` reports `{ reason: 'REGISTRATION_MISSING', kind, name }` or
  `{ reason: 'EMBEDDER_NOT_RUNNING' }` with a warning in the log. The work completes once the
  registration arrives in that process (registering a preparer/strategy or starting the embedder
  kicks the held drain) or a process that has it picks it up. A misspelled built-in name holds
  too; the message lists the built-ins. Docs already marked `failed` this way by earlier versions
  are not revisited automatically — run `indexer.retryFailed()` once.

## [2.3.3] - 2026-09-24

### Fixed

- **Two processes opening a new store with `OKDB_LICENSE_FILE` are both licensed.** The install
  created the `~licenses` type with a check-then-register, so when two processes (e.g. a
  supervisor and its worker) opened a brand-new store at once, the loser threw "Register Type
  Error: ~licenses already registered", logged `OKDB_LICENSE_FILE not installed` and ran on the
  free tier until restarted. The type is now get-or-created (`ensureType`), a process that finds
  the license already stored by its peer loads it, and a license's record id is derived from the
  license itself, so a concurrent install no longer stores it twice (the id keeps its UUID
  shape). The same get-or-create now covers the other lazily created types that raced the same
  way: `~tokens`, `~files`, embeddings vector types and the indexer's `doc_status` re-creation
  after a rebuild.

## [2.3.2] - 2026-09-24

### Changed

- **An index-maintenance error now aborts the write.** Secondary-index upkeep runs inside the
  writer's transaction; an error there used to be logged and swallowed, so the document committed
  without its index row (a unique index then silently stopped enforcing uniqueness for that key).
  The error now fails the commit and the whole transaction rolls back. Writes that used to
  "succeed" while silently skipping the index will now throw.
- **A non-scalar value in an indexed field is rejected with `INVALID_INDEX_KEY`.** An object,
  array or `Date` in an indexed field could never be indexed; such writes committed without an
  index row and now fail (see above). Index fields take `null`/missing, strings, numbers,
  booleans, bigints or Buffers. A document already stored with such a value (from an earlier
  version) stays updatable and removable: an unindexable old value is treated as having no row.
- **The console log sink honours `OKDB_LOG_LEVEL` (default `info`).** It printed every level, so
  debug lines such as the queue's per-job "job claimed" reached the console. Set
  `OKDB_LOG_LEVEL=debug` to get them back. The `~log` and relay sinks are unchanged.
- **The embeddings `_durable*` accessors are async.** `_durableIndexerStats`,
  `_durableIndexerDocs`, `_durableIndexerDoc` and `_durableWorkerStats` now return promises (see
  Fixed); callers must `await` them. The HTTP routes and pipeline inspect already do.

### Fixed

- **Unique indexes lost their row under a stale lmdb key buffer.** lmdb-js `getValues()` inside a
  write transaction decodes a discarded key from a shared buffer that can still hold the previous
  write's bytes; when those looked like an ordered-binary number the read threw ("The number
  4.7e-66 cannot be converted to a BigInt"). The unique-index check hit it right after its own
  write, and with the error swallowed the job committed without its index row, so the queue's
  idempotency dedup was bypassed (seen while claiming embedding jobs in bulk). Duplicate-value
  reads that can run in a write transaction (index uniqueness, views' live map, time machine,
  FTS live tiers) now use key-bounded range reads that never decode stale bytes. Vacating a
  `null` index key no longer counts the whole `null`-key duplicate set (every claimed queue job
  did this).
- **The embeddings indexer no longer fails a drain on a duplicate job.** Queue-mode indexing
  enqueues a batch in one transaction, so the queue's idempotency fallback didn't apply: a peer
  enqueueing the same doc between the check and the commit failed the batch ("processor drain
  error … Unique constraint violated") and the drain retried. The duplicate now folds into the
  pending job, as a single `enqueue` does.
- **Queue: a job deleted mid-claim is skipped.** A job removed between the claim scan and the
  claim update threw `NOT_FOUND`, which the consumer logged as "worker loop crashed". It is now a
  lost race like a version conflict: the job is skipped and the next one claimed. Both lost-race
  paths return the bucket tokens taken for that job (previously leaked on a version conflict).
- **A drain waiting for a resolver no longer spins.** On reopen of a store with FTS or an
  embeddings indexer over a `resolveField` field, the processor drained before the app registered
  the resolver and retried in a hot loop (~800 "processor drain error" warnings in 1.5 s). It now
  holds quietly (cursor unchanged, `status().waiting` set, one debug line) and resumes when the
  resolver is registered, on the next write, or on the catch-up tick. A holding process yields
  its lease at once to a peer that wants it.
- **Embeddings durable stats see pipelines created by another process.** The durable indexer and
  worker stats looked for the pipeline's sub-env only among envs already open, so a process that
  attached before another process created the pipeline reported `done 0 / pending N`. They now
  open the sub-env on demand.
- **The embeddings restart safety net resets only when vectors are really lost.** It reset the
  cursor whenever the vector store was empty, so a pipeline whose docs legitimately yield no
  vectors re-ran every doc on every restart. It now resets only when `doc_status` is missing or a
  done, non-empty doc expects a vector that isn't there — and that reset now actually re-indexes
  (it drops `doc_status` first, as `rebuild()` does; before, surviving done rows skipped every
  doc).

## [2.3.1] - 2026-09-24

### Fixed

- **`ensureType` is race-safe across processes.** It checked for the type and then registered it
  in a separate step, so two processes creating the same type in a shared env raced and the loser
  threw "Register Type Error: <type> already registered" (seen when two processes opened the same
  fresh env at first boot). The existence check now runs inside the write transaction, and a
  peer's win counts as success. Indexes passed to `ensureType` get the same treatment: an index a
  peer registered is adopted instead of being created or rebuilt a second time. Internal
  check-then-register sites (`~envs`, `~engines`, `~pipelines`, functions, views, process
  registry, `doc_status`, …) now use `ensureType`. An explicit `registerType` of an existing type
  still throws.
- **The embeddings indexer commits as it goes.** An inline drain embedded every text of its batch
  (up to 1 000 docs) before writing any vector or `doc_status` row. A large bootstrap showed zero
  progress for many minutes (about 19 min for 372 source files on a local model), and a restart in
  that window lost all of it. Vectors and `DONE` rows are now written every ~128 texts
  (`batch` × 4), so progress is visible and durable, and a re-run skips committed docs.
- **A slow embeddings backlog no longer freezes the rest of the instance.** The indexer drained in
  5 000-change quanta, so a backlog of network-bound embed calls held the instance's processor
  gate for the whole build (FTS and other pipelines' indexers sat still) and tripped the 60 s
  drain deadline into error/retry cycles. It now drains in 32-change quanta, releasing the gate
  between them, with a 10-minute drain deadline. Both can be overridden per pipeline
  (`config.flushQuantum`, `config.drainDeadlineMs`).
- **`createPipeline` repairs a pipeline whose member engines are missing.** An existing pipeline
  record always refused with "Pipeline already exists", so a record left pointing at engines that
  were gone (removed, or lost to an interrupted create in another process) could never index and
  could not be recovered by re-running an idempotent create. Missing members are now re-created
  (existing ones reused) and a warning names them. A complete pipeline still refuses.
- **Named processor handlers work with two OKDB instances in one process.** The named-handler
  registry is process-global, but the indexer, pipeline-processor and materializer drivers keep
  their runtime per instance. A processor registered on the first instance after a second
  instance opened dispatched to the second instance's handler, found nothing to do, and advanced
  its cursor anyway, so those changes were silently never processed (e.g. a new pipeline or an
  engine restart on a host's own store while an embedded library's store is also open). Handlers
  now resolve their instance through a driver id carried in the processor payload.

## [2.3.0] - 2026-09-24

### Added

- **Resolved fields** (`env.resolveField(type, field, fn)`): index content okdb never stores.
  FTS (live drain and builds), the embeddings indexer and search-result chunk text read the field
  through an app-registered resolver when a row has no stored value — e.g. rows of `{ rel, hash }`
  with file text served from disk. The declaration is durable; a process that runs those indexes
  without the resolver holds them with `FIELD_RESOLVER_MISSING` (the drain waits for the resolver;
  no doc is marked failed) instead of indexing empty text. A resolver error fails that item only. Also `unresolveField`, `resolvedFields`, `readField`.
  **Batch resolvers** (`resolveField(type, field, fn, { batch, batchSize })`) resolve many rows per
  call — FTS drains/builds and the embeddings indexer prefetch a whole batch in one call (for a
  remote source: one round trip per batch instead of per row).
  Measured on okdb's own `src/` (265 files, 5.2 MB): identical FTS and vector results, source
  env 2.6 MB → 0.27 MB. See `docs/resolved-fields.md`.
- Vector search views: `algorithm_config.idleEvictMs` (or `OKDB_VECTOR_VIEW_IDLE_EVICT_MS`) sets
  a view's idle-eviction delay (default 5 min; `0` keeps it resident; `stats()` reports it), and
  usearch `algorithm_config.snapshotMaxLagMs` bounds reader lag (see Fixed).
- `okdb.embeddings.getEmbedderFactory(type)` / `getEmbedderSchema(type)`: the factory (built-in or
  registered) and field schema of an embedder type, e.g. to wrap a built-in provider and supply its
  API key at runtime instead of storing it in the pipeline's durable config.
- **`db.licenses`** — install and inspect licenses from code (after `open()`): `add(input)` takes
  a license blob, an activation token (auto-detected) or `{ blob, activation }`, takes effect
  immediately, and is idempotent (re-adding a stored license returns it with `changed:false`);
  `activate(token)`, `remove(id)`, `list()`, `get(id)`, and `effective()` (the active license or
  the free tier, with `enforced`). Results are summaries (`id`, `type`, `status`,
  `needsActivation`, `pin`, `expiresAt`, `features`, `limits`) — never the blob or token. The
  admin license routes and `okdb license` now go through it. See `docs/licensing.md`.
- **`OKDB_LICENSE_FILE`**: `open()` installs the license in that file (blob, token, or both)
  through the same idempotent path, before license-gated features and engines start. A missing or
  invalid file is a warning (error code only, never the content); `open()` continues.

### Changed

- **Free tier covers embeddings pipelines and 5 environments** (unlicensed prod builds), so an
  embedded code index — a management env plus one env per workspace, each with an embeddings
  pipeline — works out of the box for up to three workspaces. `embeddings` is on: the members of
  an embeddings pipeline (embedder, indexer, vector-search, embed-worker engines) are licensed by
  `embeddings` as well as `engines`, and load at open when either is enabled (previously an
  unlicensed boot skipped every engine). A new free-tier-only limit, `pipelinesPerEnv` (2), bounds
  them — counted as the env's indexer engines, refused before any member is created. `envs`
  (which counts `default`) is 5, was 2. The generic `engines` platform (custom drivers,
  standalone engines of other types) stays licensed. Paid licenses are unaffected: the license
  format has no `pipelinesPerEnv` field, so a license is never bounded by it; a license with
  `embeddings` but not `engines` can now actually run pipelines. Internal (`~`) envs, which the
  `envs` limit never counted, are no longer refused by it either (a pipeline's
  `~<env>:emb:<type>` env failed once the user envs were at the limit). See `docs/licensing.md`.
- Admin license routes (`POST /admin/license`, `POST /admin/license/:id/activate`) return the
  license summary (no raw blob/token), and re-adding a stored license is an idempotent success
  (was a 400 "License already stored"). `okdb license <blob>` likewise reports "already stored"
  instead of failing. Internally a duplicate add is `LICENSE_ALREADY_STORED` (was
  `LICENSE_INVALID`, the same code as a bad signature).
- **Embeddings indexing rebuilt around one idempotent `reconcile`.** For each document the
  indexer compares the chunk content hashes the source doc calls for with the vectors actually
  stored, embeds only the missing ones, deletes the stale ones, and records the outcome. Inline
  drains and queue workers share it. Measured on 100 docs × 768 dims, half of them edited once:
  the embeddings env per doc went from 100 → 34 KB (queue, chunked), 61 → 30 KB (inline,
  chunked), 13 → 9 KB (queue, unchunked).
    - Queue jobs are references: payload `{ key }` only (was the full job context plus a copy of
      the chunk text), one job per doc (was one per chunk), write bursts folded into the pending
      job (`idempotency_scope: 'pending'`, see below). New `debounce` option (ms) holds jobs back so
      an edit burst embeds only the final text.
    - Embed requests are batched (`batch`, default 32), across documents in inline mode.
      `embedBatch(texts)` is a new optional embedder hook; the built-in `openai` and `ollama`
      embedders implement it natively (one HTTP request per batch).
    - Editing a field the pipeline doesn't embed costs no embed call and no write (was a full
      re-embed). Non-chunked docs record a content `hash` for this.
    - The hash→vector cache is a bounded LRU (`cache`, default 1024) instead of every stored vector
      loaded into memory at startup.
- **Vectors are stored as raw float32 bytes** (3 KB per 768-dim vector, was ~6.9 KB as a msgpack
  float64 array). A raw `vec:` row read through the generic data API is now a byte buffer, not a
  number array — use `okdb.embeddings.getVector()`. Pre-2.3 rows still decode (the migration
  keeps them); they convert as they're rewritten.
- **`doc_status` rows are trimmed** to `source_key`, `status`, `version`, `clock`, `updated`,
  `error`, `empty`, and `hash` (unchunked) or `chunks[{hash,start,end}]`. Gone: `engine_key`, `mode`, `created`,
  `chunk_strategy`, `total_chunks`, chunk text. `error`/`empty` are present only when set.
  Rows are ordered by the source doc `version` and never regress.
- **Deleting a source doc deletes its `doc_status` row** (no `deleted` tombstones kept forever).
- **`chunk_status:<storage_key>` is gone** (a second copy of every chunk manifest, rewritten per
  chunk). `listDocStatus` still reports `chunk_done` for chunked docs.
- **`chunk.storeText` is ignored**: chunk text is no longer copied into `doc_status`; search
  results derive it from the current source doc (`okdb.embeddings.describeChunk()`). The admin
  UI's "Store chunk text" checkbox (on by default) is removed.
- **Storage migration `2.3.0` / `embeddings-lean-layout`** (runs once on first open, before
  engines boot, recorded in `~migrations`): drops each pipeline's pre-2.3 `doc_status`,
  `chunk_status` and queued embedding jobs, removes vectors whose source doc no longer exists,
  and resets the indexer to replay from clock 0.
  Vectors are kept — chunked docs rebuild their status from the stored chunk hashes with **no
  embed calls** and search keeps serving throughout; unchunked docs re-embed once (pre-2.3 rows
  carry no content hash). `OKDB_EMBEDDINGS_REEMBED=1` also drops the vectors for a full
  re-embed. The store is stamped `2.3.0`, so okdb 2.2.x refuses to open it (it cannot read
  the new vector encoding).
- `okdb.embeddings.describeChunk()` is now async (it may read a resolved field).
- Indexer API: `reconcile(key, { heartbeat })` added (the embed-worker's entry point);
  `markDone` no longer takes a `chunks` manifest; `markDelete` removes the row.
- Queue: `enqueue(..., { idempotency_scope: 'pending' })` — the idempotency key dedups against
  pending jobs only and is released at claim, so a change arriving while a job runs enqueues a
  follow-up instead of folding into the running job.

### Fixed

- **Queue calls wait out a peer's compaction instead of failing.** When another process
  compacted the env, this process closed its handle for the ~seconds-long swap, and any queue call
  in that window (`enqueue`, `markJobComplete`/`Fail`, `releaseClaim`, `getJob`, …) threw
  `INVALID_STATE` "OKDB not opened" from its first read before reaching the write path's drain
  park. Enqueues were lost, and finished jobs stayed `running` until their claim expired. Queue
  entrypoints now wait for the reopen, as `env.put`/`txn` already did; a genuinely closed env still
  fails immediately.

- **Vector search views now always converge to the stored vectors** (usearch and hnsw; flat
  already did). A view that idle-evicted (5 min without a search) skipped live updates while
  unloaded, and its next load served its own stale snapshot without replaying the stored
  vectors — anything embedded while it was unloaded was missing from the graph for good (load 5,
  evict, add 10, reload → 5 of 15). Every load (and every reader→writer promotion) now diffs the
  snapshot against the `vec:` rows via per-key vector fingerprints stored with the snapshot
  (labels v2) and applies the missing adds, replaced vectors and removes. A pre-2.3 snapshot
  (no fingerprints) is rebuilt from the rows once.
- **usearch: a process holding `WRITER.LOCK` could be a reader, leaving nobody to write the
  graph** (~2 in 10 evictions landing near a change-count publish). Ownership was by pid, so an
  evicted view's replacement worker in the same process didn't recognise — or could release —
  its sibling's lock; and a live update delivered to the not-yet-loaded replacement promoted it
  to writer, after which its own load saw its fresh lock and turned reader while its heartbeat
  kept the lock alive. The lock is now owned by a per-instance token (a writer whose lock was
  taken over demotes itself), writes to an unloaded instance are dropped (the load reconciles
  them), the fanout tail pins the instance for a batch, and a reload waits for the evicted
  instance to publish and release first. A reader whose writer is gone takes over on its next
  search instead of serving the last snapshot forever.
- **usearch/hnsw: change-count snapshot publishes stopped after the first eviction.** Snapshot
  ids mixed two clocks — the changelog counter (change-count publishes) and `Date.now()`
  (stop/eviction/explicit publishes) — so after one wall-clock publish every change-count publish
  was rejected as stale, readers froze at that snapshot, and every later add re-saved the whole
  index into a tmp dir that was then discarded. Internal publishes now use one monotonic id.
- **usearch readers are fresh within `snapshotMaxLagMs` (new, default 10 s)**: the writer
  publishes once the oldest unpublished change is that old, stretched to 10× the last publish's
  duration so a large index spends at most ~10% of its time saving. `snapshotEveryChanges`
  (still 50 000) is now only a burst cap; as the only trigger it meant a reader of a typical
  (< 50k) index never saw a publish until the writer's view was evicted.
- hnsw: growing past capacity rebuilt the graph from the rows captured at load, dropping every
  vector added since; it now resizes in place.
- A usearch reader's cold load no longer reads and ships every stored vector to its worker
  thread (the algorithm pulls rows only when it needs them); vectors cross to the worker as
  Float32Arrays instead of boxed arrays.
- Search view `rebuild()` on an unloaded view marked it loaded without loading it.
- `removeEnvironment` deleted sub-environment directories (e.g. the embeddings env
  `~<env>:emb:<type>`) using their RELATIVE registry path, i.e. relative to `process.cwd()`:
  the real directory was left behind, and a same-named directory in the current working
  directory would have been deleted instead. Paths now resolve under the store root, and a
  non-absolute path is refused.
- Chunked queue-mode pipelines left the previous version's chunk vectors in place on every update
  (a doc edited once held twice its vectors; search could match text the doc no longer has),
  embedded superseded versions from queued jobs, and could report a doc DONE for an older
  version while its current chunks were still pending.
- Deleting a source doc from a chunked queue-mode pipeline never removed its vectors (the delete
  path called a storage `scan()` that the vector store doesn't have), so deleted docs stayed
  searchable. The 2.3.0 migration removes the leftovers.
- `durableRetryDoc`/`durableRetryFailed`/`durableRebuild` now work for chunked queue-mode
  pipelines too.
- Queue-mode embedding pipelines kept every completed job and its payload forever
  (`~queue_jobs` / `~queue_payloads` in `~<env>:emb:<type>`) — one row pair per document, or
  per chunk for chunked pipelines (whose payloads carry a copy of `chunk_text`), re-added on
  every source update and "Re-embed all". Embedding jobs are now enqueued with `done_ttl: 0`
  (deleted on completion; `doc_status` remains the durable record); jobs left by older builds
  are dropped by the 2.3.0 migration. Failed jobs are still kept for inspection/retry. Side effect: the worker's "Queue" metric
  now shows the real backlog instead of every job ever enqueued.
- **Writer: a transaction issued while another was held open ran nested inside it.** lmdb-js keeps
  an async write txn open while its callback's promise is pending (FTS holds its post txn across
  the docs commit); a `childTransaction` issued in that window ran synchronously inside the
  holder's txn — the write silently joined it (lost if the holder aborted) and the writer crashed
  on the non-promise result. New transactions on that writer now wait for the hold to settle; a
  nested result from a caller outside the writer is accounted for and warned instead of crashing.
- **A failed FTS build left the index stuck in `RESETTING`** and `fts.ready()` waiting forever. The
  index now goes to the `error` state (message in `fts.list(type)[i].error`) and `ready()` rejects
  with `FTS_BUILD_FAILED`; `fts.reset()` or the next `open()` retries the build.
- A pending FTS reset racing a type drop crashed on its own "dropped before the reset completed"
  guard.
- `removeEnvironment` (and env close) now deregisters the env's engines in-process — re-creating
  the env and its pipeline in the same process failed with "Engine already exists".
- `pipelines.remove` now drops the pipeline's vectors and resets its indexer cursor (vectors were
  kept forever, and a re-created pipeline skipped docs it had indexed before); `indexer.rebuild()`
  on the lazy vector adapter really drops the vectors now.
- `embeddings.durableRebuild()` from a passive (`processors:false`/`engines:false`) process now
  reaches the live indexer in the owning process (durable command epoch + a processor hint)
  and makes it re-embed (the live indexer never noticed); a restart does not replay the reset.
  Processors no longer re-run their last command at every registration, and a registration
  stopped while acquiring its lease no longer leaks a heartbeating lease.
- `bus.stop()` flushes pending sends — hints sent right before close/exit were lost.
- Admin UI: works with `@kedem/okjs` 1.3 (its import of the removed `ok-crash-info` component
  failed the whole module graph; the crash screen's details now come from
  `ok-crash-explorer-service`), and Enter-to-submit works again in 10 dialogs
  (`@keydown:enter` — `@keydown.enter` never bound a key filter).

## [2.2.1] - 2026-08-25

### Fixed

- **Regression in 2.2.0**: `query()` with an `index` + `reverse: true` + any bound (`prefix`,
  flat `startIndex`/`endIndex`, or the nested `index: {fields, start, end}` form) silently
  returned zero rows instead of the correct descending range. Caused by 2.2.0's own
  `byIndex`/`getIndex`/`countByIndex` reverse-swap fix stacking on top of `query()`'s
  pre-existing internal swap — the two canceled out. Fixed by splitting `byIndex()` into a
  public normalizing wrapper and a private `_byIndexCore` that `query()` calls directly,
  bypassing the double normalization. Direct `byIndex()`/`getIndex()`/`countByIndex()` callers
  are unaffected.

## [2.2.0] - 2026-08-25

### Fixed

- `byIndex`/`getIndex`/`countByIndex({prefix})` silently ignored `prefix` and returned the
  whole unfiltered index instead of a prefix match.
- `byIndex`/`getIndex`/`countByIndex` combined with `reverse: true` and natural-order
  `start`/`end` silently returned zero rows (lmdb's own reverse convention wants `start` as
  the higher bound; these now swap automatically, matching the documented direction-independent
  contract).
- `query()` silently ignored a flat `start`/`end` option (only `startIndex`/`endIndex`, or the
  nested `index: {start, end}` form, were ever wired up) and ran an unfiltered scan instead.
  Passing `start`/`end` now throws immediately, pointing at the correct option names.
- `OKDBTransaction.query()` was not honoring `useReadTransaction` — a `txn.query()` call inside
  a `useReadTransaction: true` transaction silently read live data instead of the transaction's
  pinned consistent snapshot, unlike its `getRange`/`byIndex`/`get` siblings on the same
  transaction. `query()` now threads the transaction through correctly.
- `$countBy` view results: `docs/views.md` and `types/features/views.d.ts` documented/typed a
  plain `{ [groupKey]: { value } }` shape; the actual (correct, unchanged) runtime shape is the
  paginated `{ totalGroups, preview: [...], hasMore, cursor }`. Docs and types corrected to
  match reality — this also affects `$group` and `$ref`-nested grouped reducers, and the
  `range()`/bucketed-view output shape.
- `docs/embeddings.md`: indexer `stats()` documented as `{ total, pending, embedded, failed }`;
  actual shape is `{ doc_counts: { pending, done, failed, deleted, total }, ... }`.

### Changed

- **New strict option validation**: `getRange`, `getKeys`, `getCount`, `getIndex`, `byIndex`,
  `countByIndex`, and `query()` now throw on any option key outside that method's real
  vocabulary, instead of silently ignoring it. This is the root-cause fix behind several of the
  bugs above — an unrecognized option previously produced a plausible wrong answer instead of an
  error. **This can be a breaking change** for callers passing a typo'd, extra, or
  wrong-surface option key that was previously tolerated silently (see `types/options.d.ts`:
  `OKDBQueryOptions` for `query()`'s real vocabulary, `OKDBIndexRangeOptions` for
  `byIndex`/`getIndex`/`countByIndex`'s).
- `types/options.d.ts`: split `OKDBQueryOptions` (query()'s vocabulary — `start`/`end` removed,
  `endIndex`/`startKey`/`endKey` added) from a new `OKDBIndexRangeOptions`
  (`byIndex`/`getIndex`/`countByIndex`'s lmdb-native vocabulary). They previously shared one
  type, which is how `start`/`end` leaked into `query()`'s type despite never being implemented
  there.

### Docs

- `docs/querying.md`: added the previously-undocumented `startIndex`/`endIndex` example for
  non-prefix index ranges in `query()`, and notes on the new throw-on-unknown-key behavior and
  the direction-independent `start`/`end` guarantee.

## [2.1.2] - 2026-08-21

### Fixed

- Admin engines page: `ACTIVATION_FAILED` on load — an inline `.ok.html` `<script type="module">`
  is loaded via a blob URL with no hierarchical base, so a relative import to a plain
  (non-`.ok.js`) file failed. Inlined the helper instead of importing it.
- `release-check.js`'s tag-vs-HEAD comparison broke on annotated tags (`npm version`'s default):
  `refs/tags/<tag>` resolves to the tag _object's_ own SHA for an annotated tag, not the commit
  it points at, so the comparison never matched even when the tag was correctly placed. Now peels
  annotated tags to their target commit before comparing.

## [2.1.1] - 2026-08-21

### Fixed

- Passive-node (`engines: false`) embedding pipeline visibility: a node not running its own
  engines showed members as "missing" with zero progress, and every action
  (retry/rebuild/view vector) either threw `ENGINE_NOT_RUNNING_HERE` or silently no-opped — even
  when the pipeline was running fine on a separate `engines: true` process against the same
  path. Status/progress/actions now distinguish "running elsewhere" (remote) from genuinely
  missing/broken, and read real progress, doc status, vectors, and processor cursors directly
  from durable LMDB state instead of requiring a live in-process engine.
- `doc_counts.total` was undercounting mid-bootstrap/rebuild (only counted rows touched so far).
- Doc listing, mark done/failed/deleted, and single/bulk retry now work durably on a passive
  node; empty content is correctly `DONE`, not `FAILED` (was polluting the failed count and
  looping forever on retry).
- "Re-embed all" actually wipes+resets+re-enqueues now, instead of a silent no-op 200.
- "View vector" reads vectors directly from LMDB (including chunked pipelines) instead of
  requiring a live engine's in-memory cache.
- Fixed a vector-write bug where `markDone`/`markDelete` silently skipped the actual vector
  write in the default (no custom resolver) setup.
- Admin UI: pipeline-list members read the correct response field; progress bar live-updates
  and stays visible at 100% on completion.

## [2.1.0] - 2026-08-08

### Changed — the safe-range contract (env-balloon fix)

LMDB range readers can no longer pin the freelist past a synchronous block: default
`getRange`/`getKeys`/`getValues` are renewable (an iterator held across an `await` neither
balloons the file nor breaks); pinned surfaces (`snapshot: true`, `byIndex`/`getIndex`,
`getChanges`, `useReadTransaction`) throw `READER_HELD_ACROSS_AWAIT` deterministically on
suspension, with an opt-in `'tolerant'` park-and-resume mode for callers who want it. See
`docs/upgrade-2.1.md` for the full contract and migration notes.

### Added

- Storage observability: per-env reclaimable %, reader pins, and compaction outcome surface in
  the admin Environments table and env overview.
- Compaction temp-dir orphans are reaped on `open()`.

## [2.0.x] - 2026-07-07 – 2026-08-08

**okdb 2.0: the operator-managed rewrite.** Envs open lazily; async `OKDBWriter` funnels every
write through one choke point per env; `OKDBProcessor` unifies change-subscription across
views/indexes/FTS/materializer/embeddings/time-machine with a cooperative hold-window lease as
the load balancer; HTTP clustering, the function sandbox, and subscriptions v2 landed. See
`docs/upgrade-2.0.md` and the Architecture section of `CLAUDE.md` for the full model — this file
starts tracking change-by-change detail from 2.1.0 onward.
