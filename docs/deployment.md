# Roles & Deployment

okdb has one runtime model (since 2.0, unchanged in 3.0): **the process is the control unit**. Every process that opens
a data path declares — at construction — which background work it runs, and okdb never forks
or supervises processes for you. Scale-out is always the same move: **run more okdb processes
on the same path**; the per-processor 1-of-N lease distributes the work automatically, with no
coordinator.

If you only ever run one process, you can stop reading: `new OKDB(path)` is a full
do-everything node and the defaults are correct.

---

## The role flags

```js
const node = new OKDB('./data', {
    processors: true, // claim processor leases + drain derived work (default true)
    engines: true, // run queue / pipeline / embeddings engines (default true)
    compaction: true, // eligible to claim the per-env compaction lease (default true)
});
```

| Flag         | `true` (default)                                                                                                             | `false` (passive)                                                                            |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `processors` | Claim every unclaimed `single` processor lease; drain FTS / views / time-machine / materializer / embeddings in this process | Claim nothing. Reads, writes, and **inline** processors (indexes, schema, FK, TTL) still run |
| `engines`    | Run queue worker engines, pipeline workers, embeddings engines                                                               | None of those start here                                                                     |
| `compaction` | Eligible to claim the per-env compaction lease                                                                               | Never auto-compacts (`env.compact()` still works when called explicitly)                     |

Three things to internalize:

- **Roles are policy, not placement.** A passive node is a full read/write citizen — its writes
  land in the changelog and are indexed by whichever participating node holds the lease. Inline
  processors are mandatory on every writer regardless of role.
- **The lease is the load balancer.** With N participating nodes, each `single` processor is
  claimed by exactly one; a dead node's leases lapse and survivors re-claim. Under sustained
  backlog holders rotate work in cooperative hold windows. See [Processors](./processors.md).
- **Ephemeral processes should be passive.** A CLI one-shot or short-lived script that grabs a
  1-of-N lease and exits mid-quantum just thrashes it — pass `processors: false`.

---

## Topologies

### 1. One embedded process (the default)

```js
const db = new OKDB('./data');
await db.open();
```

Serves your app's reads/writes and does all derived work in the same process, in bounded quanta.
This is crash-safe and correct on its own; you add processes when you decide you need them.

### 2. Embedded + HTTP

```js
const server = db.http.listen(0); // an http.Server-compatible handle (0 = any free port)
server.on('listening', () => console.log(server.address().port));
await db.http.close();
```

Same single process, plus the REST API and admin UI (the server runs inside okdb's native core).
The embedded server is always single-process — `http.listen(port, { workers })` throws
`HTTP_CLUSTER_REMOVED`.

### 3. N capable nodes (the CLI's shape)

Run N identical full-role processes on the same path — either via the `okdb` CLI (one listen
port, thin passive supervisor; see [HTTP Clustering](./http-cluster.md)) or as N independent
`new OKDB(path)` + `http.listen()` processes behind your own load balancer. Each node serves
**and** processes; the leases spread the processors across them and fail over when a node dies.

### 4. Dedicated workers + a passive serving node

When you want the serving loop insulated from heavy backfill/indexing work:

<!-- not-runnable: shows two separate processes (a long-running server and a worker) -->

```js
const path = '/srv/okdb';

// serving process — only serves; never claims, never compacts
const front = new OKDB(path, { processors: false, engines: false, compaction: false });
await front.open();
front.http.listen(8080);

// N worker processes — headless, do all the processing
const worker = new OKDB(path, { processors: true }); // engines/compaction default true
await worker.open();
```

With the CLI, the serving node takes the same flags from its config file (they apply to the
single process and to every cluster worker; see [HTTP Clustering](./http-cluster.md#role-flags-in-kdbconfig)):

```json
// front.kdbconfig — okdb --config front.kdbconfig --path /srv/okdb --port 8080
{ "processors": false, "engines": false, "compaction": false }
```

Workers need no ports: coordination is the shared LMDB files + the bus. Placement and respawn
are your launcher's job (systemd, pm2, docker, k8s — anything that can start N processes).

**Starting several processes on a brand-new path** is safe: while a store is being initialised
(an env it opens has no data file yet), `open()` takes a cross-process boot lock, so first-opens
run one at a time. A dead or stale holder is taken over; a waiter that exceeds
`OKDB_BOOT_LOCK_TIMEOUT_MS` (default 60 000) logs a warning and proceeds. On an established store
the lock is not taken and processes open in parallel.

---

## Dynamic participation: `processors.start()` / `processors.stop()`

The `processors` constructor option is only the **initial** state — participation is
controlled at runtime:

```js
db.processors.start(); // begin participating: un-gate claiming, run the deferred view boot
db.processors.stop(); //  cease: finish in-flight quanta, release leases (peers fail over)
```

Both are idempotent and resolve `true` when the state actually changed (`db.processors.participating`
reads the current state). `stop()` never
touches reads, writes, or inline processors — the node stays a full read/write citizen.

**Fast startup** falls out of this: open without participating, start once your service is up.

```js
const http = require('node:http');
const db = new OKDB('./data', { processors: false });
await db.open(); // fast — no view boot, no FTS/TM drains competing with your startup

const app = http.createServer((req, res) => res.end('ok'));
app.listen(0, async () => {
    await db.processors.start(); // now begin claiming + draining
    app.close();
    await db.close();
});
```

**Maintenance windows** too: `stop()` during a heavy backfill to keep this node's loop free,
`start()` after — the leases redistribute to peers and back via normal failover.

---

## Controlling processors at runtime

Static role flags decide _participation_; the running system is controlled per processor
through durable desired-state (applies across every process, no IPC):

- **Node-level participation** — `db.processors.start()` / `stop()` (see above); this-process,
  in-memory.
- **Pause / resume / retry / cursor reset** — per processor, from the admin UI's Processors
  view or `stop.pause()` / `stop.resume()` on the registration handle. A durable pause
  survives restarts and re-claims (cross-process, unlike node-level start/stop).
- **Mode switching** — `setMode(logicalKey, mode)` flips a processor between sync/async at a
  clock boundary. See [Processors](./processors.md).
- **Observability** — `GET /api/processors/status` (per-processor durable lag — the honest
  backlog signal from any node), `GET /api/processes/tree` (the census of OS processes on the
  root), and the per-env Write queue (`depth`, `oldestPendingMs` — the stall tell). These are
  the signals an external autoscaler would watch; the scaling _policy_ lives with your
  launcher, not inside okdb.
- **`db.pressure()`** — the composite of those signals for THIS node (writer stall/depth, max
  durable lag, queue backlog, loop lag, and a normalized `score`), cached 250 ms. Feed it to a
  queue consumer's `admission` option (`() => db.pressure().score < 1`) for load-aware
  consumption, or poll it from your orchestrator. See [Queue](./queue.md).

---

## Liveness guarantees (what you can rely on)

- Cross-process wakes ride the bus; because it is lossy by design, every participating node also
  runs an idle **catch-up tick** (`OKDB_PROCESSOR_CATCHUP_MS`, default 15 s) that drains any
  backlog a lost poke left behind — a write from a short-lived process is picked up within
  one tick, not "whenever the next write happens".
- The **changelog is never pruned past the slowest processor cursor**, so a lagging drain
  finds its entries intact instead of silently skipping writes. A durably paused processor
  therefore pins changelog growth — visible and recoverable, by design.

---

## Backups

`okdb backup <dir>` / `db.migrate.backup(dir)` take a hot backup (LMDB snapshot copy of every
env + time-machine history + file blobs; full-text indexes rebuild on first open) into a new,
empty directory outside the store; `okdb restore <dir> --path <target>` puts it back. Details
and caveats: [migration.md → Hot backup and restore](migration.md#hot-backup-and-restore).
To return one environment to an earlier moment instead (in place, on a live store), use
[restore points](./restore-points.md) (`okdb points …`, `/api/system/restore-points`).

Backups requested **remotely** (`POST /api/system/backup`, MCP `system_backup`) can only write
under the server's backup root — the `backup.root` option (`.kdbconfig`: `"backup": { "root":
"/mnt/backups/okdb" }`), default `<store>-backups` next to the store. Put the root on a volume
with room for a full copy of the store; the caller only chooses a directory name inside it.
