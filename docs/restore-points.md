# Restore Points

A **restore point** is a verified copy of one environment and everything that belongs to it, taken at one moment and kept
in a repository outside the store. You can return the environment to it later, or build a separate store from it. A
**group** is a set of points, one per included environment plus `~system` and `~log`, taken at the same instant: the whole
store at one moment.

The feature is off unless you set the `restorePoints` option. With it unset, nothing about a store changes, and every
call, route and command below answers `POINT_NOT_CONFIGURED`.

## Restore points, the time machine and backups

|                     | Restore point                                      | [Time machine](./time-machine.md)   | [Backup](./migration.md#hot-backup-and-restore) |
| ------------------- | -------------------------------------------------- | ----------------------------------- | ----------------------------------------------- |
| What it keeps       | one env and its family, as files                   | field-level history of chosen types | every env, as a store directory                 |
| Where               | a repository next to the store (`<store>-points/`) | inside the env                      | a new directory you name                        |
| Going back          | `restore(id)`: in place, or as a new store         | read an old version; write it back  | open the backup directory as a store            |
| Checked after taken | yes (`verify`; `trusted` / `failed`)               | no                                  | no                                              |
| Kept for            | the newest `keep` points per env, plus pinned ones | the time machine's own retention    | until you delete it                             |

Use a point before something you may want to undo: a schema migration of your app, a bulk import, a re-encryption, an
upgrade of okdb. Use a backup to copy a store somewhere else.

## What a point holds

The **family** of an env `E`:

- the records of `E` (`<E>/data.mdb`) and, for an encrypted env, its keyring;
- its time-machine history;
- its vector envs (`~E:emb:<type>`), unless `vectors: false` for the env;
- its file bodies (`<E>/~blobs/`), kept once per env in a pool shared by all its points (hard links when the repository
  is on the same filesystem as the store, copies otherwise).

What is derived is not kept: full-text indexes (`~fts`), the vector search directory and the process registry are
rebuilt after a restore. `~system` and `~log` are members of groups only.

## Turning it on

**Taking** points is a licensed feature (`restorePoints`; not in the free tier; a license that grants `timeMachine` grants it
too — see [Licensing](licensing.md)). Everything else never needs a license: a store that sets the option always opens, and
listing, verifying, restoring (in place, as a new store, a deleted env, a whole group offline), materializing, pinning,
removing and `okdb points recover` keep working on the points it has — also after a license lapsed. Without the license
`take` (API, HTTP, CLI, MCP) answers `LICENSE_FEATURE_DISABLED`, the automatic points before an upgrade or a rebuild are not
taken (the upgrade or rebuild goes on as with `auto` off, and a warning says why), the open logs once that new points are off,
and `status().licensed` / `list().repo.licensed` are `false` (the admin page shows "taking new points needs a license" and
still offers restore). Without the option nothing is checked. Plain backups (`okdb backup`, `migrate.backup`) stay free.

```js
const okdb = new OKDB('./data', {
    restorePoints: {
        dir: './data-points', // default: '<store>-points', next to the store
        envs: {
            '*': { include: true, vectors: true, keep: 3 }, // the default for every env, also ones created later
            scratch: { include: false },
        },
        verify: true, // quick verify after every take
        restoreAsDir: './data-restored', // HTTP `restore { as }` stays inside this folder (default: '<store>-restored')
        acceptStamp: (stamp, manifest) => true, // your app's say on restoring a point (below)
    },
});
await okdb.open();

const { repo, envs, groups } = await okdb.restorePoints.list();
// repo   = { dir, bytes, sameVolume }
// envs   = { default: { included: true, live: true, last: null, points: [] }, ... }  (newest point first;
//           live: false = an env that was removed and only has points left)
// groups = []                                                            (newest first)
const status = await okdb.restorePoints.status(); // { envs: { default: { included, last } }, running: null }
await okdb.close();
```

`restorePoints: true` takes every default. Nothing is written to disk until the first point is taken: the repository
directory does not exist before.

Without the option:

```js
try {
    await okdb.restorePoints.list();
} catch (err) {
    // err.code === 'POINT_NOT_CONFIGURED'
}
```

## Taking a point

<!-- licensed: restorePoints -->

```js
const okdb = new OKDB('./data', { restorePoints: true });
await okdb.open();
await okdb.env('default').registerType('Item');
await okdb.env('default').put('Item', 'k1', { v: 1 });

// one env: the point's manifest plus its check
const point = await okdb.restorePoints.take({
    env: 'default',
    reason: 'before schema 0.11',
    stamp: { schema: '0.10' },
});
// point = { id: '20261126T140210Z-9f3c', env: 'default', takenAt, reason, trigger: 'manual', stamp, layout: { version },
//           members: [{ role, env, bytes, ... }], files: { count, bytes }, check: { state: 'trusted', level: 'quick' }, pin: false }

// no env: a group of every included env, ~system and ~log
const { group, points } = await okdb.restorePoints.take({ reason: 'before upgrade' });
// group = { id, takenAt, reason, trigger, stamp, points: { default: '<point id>', '~system': '<point id>', ... } }
```

- Ids sort by time: `YYYYMMDDTHHMMSSZ-xxxx` (UTC).
- `stamp` is your app's own JSON (its schema version, say). okdb stores it and hands it back; it never reads it.
- `pin: true` keeps the point out of retention. After a take, older unpinned points beyond the env's `keep` are
  removed. A point taken by an okdb upgrade is pinned automatically (`pinnedBy: "upgrade"`) until the next upgrade
  point of the same env passes its check; then it is unpinned and falls under retention like any other point. A pin you
  set yourself (`pin(id)`, `take({ pin: true })`, `pinnedBy: "user"`) is never released by okdb; pinning an
  automatically pinned point makes it yours.
- The env's writers are held only while the copy is pinned to one moment, not during the copy itself.
- `take`, `verify`, `restore` and `remove` must be called outside a write group: from a callback that runs inside one
  they answer `POINT_BUSY` and touch nothing. The HTTP server already runs them between its write groups.

## Checking a point

<!-- continues -->

```js
const check = await okdb.restorePoints.verify(point.id, { deep: false });
// check = { state: 'trusted' | 'failed', level: 'quick' | 'deep', at, detail }
const status = await okdb.restorePoints.status();
// status = { envs: { default: { included: true, last: { id, takenAt, check: 'trusted' } } }, running: null }
await okdb.close();
```

Quick: the hashes of the members and of the file list match the manifest, every file body is in the pool with its size,
and each member passes a read-only check of its pages. Deep: also every file body is hashed again and the point is
built into a scratch directory and opened. A point copied in from elsewhere starts `unchecked`.

## Restoring

Three ways back, by what you restore and where:

| What                       | As a new store (`as: dir`)                                     | In place                                                                                                  |
| -------------------------- | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| a point of one env         | a store at `dir` with that env (fresh `~system`, new identity) | the env returns on the live store; other processes keep the store open                                    |
| a group                    | the whole store at `dir`, re-identified at its first open      | the whole store returns; the store must be **closed**: CLI `okdb points restore <groupId> --path <store>` |
| a `~system` / `~log` point | refused, `INVALID_ARGUMENT` (only with its group)              | refused, `INVALID_ARGUMENT`                                                                               |

<!-- licensed: restorePoints -->

```js
const path = require('node:path');
const okdb = new OKDB('./data', { restorePoints: true });
await okdb.open();
const env = okdb.env('default');
await env.registerType('Item');
await env.put('Item', 'k1', { v: 1 });
const { id } = await okdb.restorePoints.take({ env: 'default', reason: 'before the import' });
await env.put('Item', 'k1', { v: 2 });

// a separate store; the live store is not touched
const r = await okdb.restorePoints.restore(id, { as: path.resolve('./data-yesterday') });
// r = { env: 'default', point: id, aside: null, rebuilding: [...] }

// in place: the env goes back on the live store
const back = await okdb.restorePoints.restore(id);
// back = { env: 'default', point: id, aside: '<abs>/data-before-restore-20261126T150000Z', rebuilding: [...] }
await env.get('Item', 'k1'); // { v: 1 }
await okdb.close();
require('node:fs').rmSync(back.aside, { recursive: true }); // the old files, once you no longer need them

const yesterday = new OKDB('./data-yesterday');
await yesterday.open();
await yesterday.env('default').get('Item', 'k1'); // { v: 1 }
await yesterday.close();
```

- A restore needs a `trusted` point (`POINT_NOT_TRUSTED`: verify it first), a layout this okdb can restore (see the
  version rules), a key that opens the point's keyring (`POINT_KEY_MISMATCH`) and room on the target's disk
  (`POINT_NO_ROOM`). A corrupt point (a wrong hash, a missing file body) is `POINT_INVALID`; nothing is written then.
- `dir` must be absent or empty (`POINT_DEST_NOT_EMPTY`) and outside the store and the repository
  (`POINT_DEST_OVERLAPS`). Over HTTP it must also lie
  inside the restore folder (`restoreAsDir`, default `<store>-restored` next to the store); a relative name is taken
  inside it, and a path that leads out (`..`, another directory, a symbolic link pointing out) is refused with
  `400 POINT_PATH_OUTSIDE_ROOT`. The CLI and the JS API, run by the store's owner, take any path.
- **One env in place** (`restore(id)` of a point, `okdb points restore <id> --path <store>`, the HTTP route without `as`),
  **experimental in 3.5**: prefer a restore `as` a separate store, or a group in place with the store closed, for a
  recovery that matters, and keep the moved-aside folder until the restored env is checked. The store stays open. The point is first built into `<store>/~restore-tmp/<id>/` and checked; then every process that has
  the env open is asked to let go of it for a moment (up to `OKDB_SWAP_PEER_WAIT_MS`, default 60 s), the env's live
  files are moved aside to `<store>-before-restore-<time>/` (or `<store>/~before-restore-<time>/` when the store's parent
  is not writable or is another filesystem; returned as `aside`, kept until you delete it: it is the way back) and the
  point's files are renamed in. Other processes then see the env as it was at the point, without a
  restart; their reads and writes during the swap wait for it (a few hundred milliseconds when they let go at once) and
  then go to the restored env. A synchronous write that waits longer than `OKDB_SYNC_WRITE_PARK_MS` (15 s) fails with the
  retryable `ENV_DRAINING` and is retried by the caller. A write acknowledged before the swap moved the files is in the
  moved-aside files (it is part of the state the restore leaves); no acknowledged write is lost silently. A write that committed just
  before the files moved but whose acknowledgement would come after (its process was busy meanwhile) is not acknowledged:
  it fails with the retryable `ENV_RESTORED` (the write is in the moved-aside files, not in the env) and its retry goes to
  the restored env. The env's clock never goes backwards (the restored records reach
  sync peers, views and processors as new changes), and derived data is rebuilt in the background: full-text indexes
  and vector snapshots (`rebuilding`). The restored env's full-text indexes are `creating` (`fts.list()`) until the first
  process that opens them has rebuilt them from the restored records; `fts.ready(type)` waits for that. Other envs are not touched.
    - `POINT_BUSY` (with `details.retryable`): another operation holds the env, or a process did not let go in time;
      nothing was changed, retry.
    - `SWAP_FINISH_PENDING`: the env IS restored; a vector-env registry update finishes at the next open of the env.
      The HTTP route answers 200 with a `warning`, the CLI exits 0 and prints it.
    - An error with `details.journal`: the machine or the process stopped half way and a swap journal is left. The env
      does not open until its next open settles it (a swap that had not moved every file is rolled back, one that had
      is finished). `SWAP_JOURNAL_CONFLICT` / `SWAP_JOURNAL_CORRUPT` / `SWAP_JOURNAL_FOREIGN` need a person
      (`SWAP_JOURNAL_FOREIGN`: a copy of a store taken during an interrupted restore — settle it on the original, then
      copy again). Do not delete `details.aside` or `details.staging` before then.
- **A group in place** replaces the whole store, so no process may have it open: stop every process using the store,
  then run `okdb points restore <groupId> --path <store>` (it never opens the store; `STORE_IN_USE` while any process holds
  it). The entries the group replaces (its envs, `~system`, `~log`) move aside to `<store>-before-restore-<time>/` (same
  fallback as above) and are kept until you delete them: they are the way back. Envs the group does not hold stay as
  they are. A group whose registry names an env outside the store is refused in place (`POINT_ENV_OUTSIDE_STORE`;
  restore it `as` a new store instead). No point of the current state is taken first. The env clocks never go backwards, so sync peers, views and
  processors see the restored records as new changes. Through an open store (`restore(groupId)`, the HTTP route) a
  group in place is always `STORE_IN_USE`: the caller itself holds the store.
- If the machine stops during a group restore in place, its journal (`<store>/.okdb-restore-journal.json`) stays: opening
  the store refuses with `POINT_RESTORE_UNFINISHED` and a new restore with `POINT_BUSY` until `okdb points recover --path <store>`
  ran. It rolls back to the live store (never forward).
- `acceptStamp(stamp, manifest)` is a hook of the **embedding app** (JS): `db.restorePoints.restore` asks it before
  anything is touched, and `false` refuses with `POINT_STAMP_REFUSED`. A request to the HTTP route cannot ask it: when the
  app set `acceptStamp`, the route refuses every restore (`409 POINT_STAMP_REFUSED`, `details.reason: 'acceptStamp'`) and
  the app restores through its own `db.restorePoints.restore`. Without the hook, HTTP restores need `system:restore`.
  MCP has no restore tool. The CLI runs as the store's owner with the app stopped and does not ask the hook.

### One env in place, with other processes

> **Upgrade all processes on a store together.** A process of okdb 3.4.x or older on the store, without multicast, does not
> take part in an in-place restore: for an env without full-text indexes the restore goes ahead and that process moves onto
> the restored files by itself, without the checks this version makes. It keeps its in-memory state for the env, and a write
> of it that was in flight may be **acknowledged although it landed in the moved-aside files** — a silent loss for its caller.
> (With a full-text index of the env open it blocks the restore instead: see the last item below.)

How the other processes of the store are asked to let go of the env, and what happens when they cannot:

- **The signal.** The restoring process takes the env's `compact:<env>` lease in `~system` (purpose `restore`), then tells
  the others twice: on the bus (multicast, `bus:rekey begin`) and through the store's shared memory (the wake every okdb
  process of the store on the same machine listens to). A process that hears either reads the lease, closes the env and
  its vector envs (with their full-text index files and engines) and keeps them closed until the restore is over: its
  calls on the env wait meanwhile (they do not fail), and it reopens the env on the restored files on its own once the
  lease is released. A compaction or a re-encryption takes the same lease under another purpose and closes nothing.
- **Without multicast** (offline hosts, containers, `OKDB_BUS=0`), the shared-memory signal does the same on one machine:
  an in-place restore under live processes of this version takes well under a second plus the time they need to close
  the env. A process that missed the signal (its event loop was blocked for longer than the 3 s the restore waits before
  it parks writers, it called into the env before its next turn, or it runs where there is no shared-memory waiter — the
  wake is Linux-only) may still close the env when its loop next sees the restore's drain; a call on the env it had in
  progress then may fail with the retryable `ENV_RESTORED`. If it does not let go within `OKDB_SWAP_PEER_WAIT_MS`, the
  restore fails with the retryable `POINT_BUSY`, nothing changed. Processes on other machines are reached only by
  multicast.
- **Several `OKDB` instances in one process** share one handle per file: the first that closes the env releases it for all
  of them, and each reopens it at its next use.
- **Other okdb versions on the store.** A process of okdb 3.4.x or older does not know the restore lease. With multicast it
  closes the env on the bus signal, as before. Without multicast:
    - an env without full-text indexes restores (after about 3 s) and the older process moves onto the restored files by
      itself — the silent-loss case above;
    - if it has a full-text index of the env open, it keeps the index files open: the restore waits the whole
      `OKDB_SWAP_PEER_WAIT_MS` (60 s) and fails with `POINT_BUSY`, nothing changed — and that process's reads and writes
      of the env wait for that whole time (they park on the restore's drain).

    Upgrade all processes on a store together; until then, restore while only processes of this version have it open,
    or give the older ones multicast. A shorter `OKDB_SWAP_PEER_WAIT_MS` shortens the wait of a restore that cannot
    succeed.

### Restoring a deleted env

Removing an env (`removeEnvironment`) does not touch its points: they are the way back. `list()` keeps showing the env, with
`live: false`, and retention never removes those points (only `remove` does). Restoring one of them **in place** brings
the env back under its name, with its records, file bodies, vector envs and time-machine history as at the point:

<!-- licensed: restorePoints -->

```js
const okdb = new OKDB('./data', { restorePoints: true });
await okdb.open();
await okdb.createEnvironment('shop');
await okdb.env('shop').registerType('Order');
await okdb.env('shop').put('Order', 'o1', { total: 12 });
const { id } = await okdb.restorePoints.take({ env: 'shop' });
await okdb.removeEnvironment('shop');
(await okdb.restorePoints.list()).envs.shop.live; // false
const r = await okdb.restorePoints.restore(id);
// r = { env: 'shop', point: id, aside: null, rebuilding: [...] }
await okdb.env('shop').get('Order', 'o1'); // { total: 12 }
await okdb.close();
```

- The same rules as any in-place restore: a `trusted` point, a key that opens it, room on the disk, and the same layout
  (`POINT_LAYOUT_OLDER` for a point of an older storage layout: restore it `as` a new store, or a group).
- No other process can have a removed env open, so nothing is swapped: the files are built in `<store>/~restore-tmp/`,
  moved into place, and the env is registered again (its vector envs too). Other processes see it appear (they open it on
  first use). The env's clock starts at least at the highest clock of any of its points, so sync peers, views and
  processors see its records as new changes. Its full-text indexes are `creating` until rebuilt. `aside` is `null`, unless
  the removal had left files behind (a process held them): those go to the aside directory, which `aside` then names.
- If something creates an env of the same name at the same moment, one of them wins cleanly: a create that started first
  makes the restore take the normal in-place path (its empty env goes aside); a create that comes during the restore waits
  and then opens the restored env; `POINT_BUSY` (retryable) if the name stays busy for 30 s.

`materialize(id, dir)` (CLI `okdb points materialize`) writes a point or a group out as a store directory and nothing else:

<!-- licensed: restorePoints -->

```js
const okdb = new OKDB('./data', { restorePoints: true });
await okdb.open();
const { id } = await okdb.restorePoints.take({ env: 'default' });
const { dir, members } = await okdb.restorePoints.materialize(id, require('node:path').resolve('./out'));
// members = [{ env: 'default', role: 'records', dir: 'default', bytes }, ...]
await okdb.close();
```

## Pinning and removing

<!-- licensed: restorePoints -->

```js
const okdb = new OKDB('./data', { restorePoints: true });
await okdb.open();
const { id } = await okdb.restorePoints.take({ env: 'default', reason: 'nightly' });

await okdb.restorePoints.pin(id); // returns { check, pin: true, pinnedBy: 'user' }
await okdb.restorePoints.unpin(id); // returns { check, pin: false }

try {
    await okdb.restorePoints.remove(id); // the newest trusted point of the env
} catch (err) {
    // err.code === 'POINT_PROTECTED'
}
const { removed, freedBytes } = await okdb.restorePoints.remove(id, { force: true });
await okdb.close();
```

`remove` refuses the newest trusted point of an env and pinned points (`POINT_PROTECTED`) unless `force: true`. A
group id removes every point of the group. From the command line: `okdb points pin <id>`, `okdb points unpin <id>` and `okdb points remove <id> [--force]`.

A point's state says who pinned it: `pinnedBy: "user"` (you, through `pin`, `take({ pin: true })`, the CLI or the admin)
or `pinnedBy: "upgrade"` (the automatic point before a storage upgrade; only the newest of each env stays pinned:
it is released once a newer upgrade point of that env passes its check). The admin shows "pinned" and "pinned by upgrade".

## Automatic points

With the option set, okdb takes points by itself before two operations that are hard to undo:

- **Before a storage upgrade**: the first open by a newer okdb than the one that last stamped the store takes a group of
  every included env plus `~system` and `~log` before anything is migrated (trigger `upgrade`, pinned automatically, quick
  verify always; once it passes, the older automatically pinned upgrade points of those envs are unpinned). The upgrade goes on only when every point is `trusted`; otherwise the open fails and the store is not
  changed. While it runs, other processes opening the store wait on `<store>/.okdb-upgrade.lock`, at most
  `OKDB_UPGRADE_LOCK_TIMEOUT_MS` (default 10 minutes); then their open fails with `UPGRADE_LOCK_TIMEOUT`. The lock file
  is created only by an open that upgrades the store (never by reading, `okdb points list` or a normal open), and
  `OKDB.clone` does not copy it.
- **Before a rebuild or a repair** of an env (`compact({ rebuild: true })`, `repair()`): a point of that env (trigger
  `rebuild` / `repair`), which must be `trusted` before the operation starts. Internal envs, vector envs and envs with
  `include: false` get none. Exception: `repair()` exists for a damaged env, whose copy cannot pass the quick verify; then
  the point is kept as an untrusted "before repair" point (`check.state: "failed"`, not pinned, never counted as the env's
  trusted point) and the repair goes on (a warning is logged). A rebuild still needs a trusted point.

```js
new OKDB('./data', {
    restorePoints: {
        auto: {
            onUpgrade: true, // false: no point before an upgrade (and no upgrade lock)
            onRebuild: true, // false: no point before a rebuild / repair
            onNoRoom: 'refuse', // 'continue': a full disk lets the operation go on without a point (logged)
        },
    },
});
```

When an automatic point fails, the operation does not run and its error says why and what to do (free space on the
repository's disk, `onNoRoom: 'continue'`, or turn the switch off). A full disk is `POINT_NO_ROOM`.

## Version rules

A point records the store's layout version (`layout.version`). Restoring compares it with the running okdb:

| Point's layout                    | One env, in place                           | Group in place, or `as: dir`                                                               |
| --------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------------------------ |
| the same                          | restored                                    | restored                                                                                   |
| older, its migration is supported | refused, `POINT_LAYOUT_OLDER` (use a group) | a group: restored, then migrated at open; one env `as: dir`: refused, `POINT_LAYOUT_OLDER` |
| older, no supported migration     | refused, `POINT_LAYOUT_UNSUPPORTED`         | refused, `POINT_LAYOUT_UNSUPPORTED`                                                        |
| newer                             | refused, `POINT_LAYOUT_NEWER`               | refused, `POINT_LAYOUT_NEWER`                                                              |

A repository written by a newer okdb is refused whole (`POINT_FORMAT_NEWER`).

## Encryption

The key is never written to the repository. An encrypted env is copied still encrypted, with its keyring (the data key
wrapped by your key); file bodies stay sealed. A point records which key unwraps it (`userKeyId`), and a restore with
another key is refused before anything changes (`POINT_KEY_MISMATCH`). After a re-encryption the next point starts
afresh; older points keep their own keyring. Changing your key (`changeEncryptionKey`) does not rewrap the keyrings of
the points already taken (not in this release): every restore of the store under the new key refuses them
(`POINT_KEY_MISMATCH`), in place, as a separate store and offline alike, so take a new point after a key change. The
manifests are plain JSON: names, sizes, counts, hashes, the reason and the stamp are readable without the key, records
and file contents are not.

## Admin

**System → Backup & Restore** is the full view: the repository and whether it shares a volume with the store, one row
per environment (its last point, check, number of points, what travels with it), each opening to its points, the group
points, and an operation running in another process. From there you take a point (of one environment or a group),
verify, pin and unpin, restore a point here (in place, after a confirm that names the folder the live files go to) or
as a separate store, and remove points or groups (never forced: a pinned point or the newest trusted one is refused). An
environment that was deleted but still has points is listed as **deleted**, with **Bring back** (it is created again
from its newest trusted point, or from the point you pick). The same page holds **Backups**: a full copy of the store,
written on the server under `backup.root` or downloaded, to keep somewhere else. Restore points take you back on this
machine; a backup is what survives losing it.

**System → Overview** shows one line: coverage, number of points, the age of the newest one, the repository size, and
deleted environments that can be brought back. **DB → an environment's overview** shows that environment's status (last
point and check, "no point yet", "excluded") with **Take point** and **Restore…** (its points, each restored here or as
a separate store).

Permissions decide the buttons: `system:read` sees the status, `system:write` takes, verifies and pins,
`system:restore` restores, brings back and removes; a missing permission leaves the button off with a tooltip. Without a licence that includes `restorePoints` (or `timeMachine`) only the Take buttons are off, with a
notice; existing points are shown and can be checked, pinned, restored, brought back and removed.

## Command line

`okdb points` finds the store like every one-shot command (`--path` / `-d`, `path` in `.kdbconfig`, `OKDB_PATH`, default
`./okdb-data`) and opens it the way `okdb backup` does, except `restore` of a group without `--as` and `recover`, which
work on the closed store and never open it. The repository comes from `restorePoints` in `.kdbconfig` (`true` or the
option object); `--points-dir <dir>` sets its directory and turns the feature on for that command. With neither, the
command answers `POINT_NOT_CONFIGURED` without opening the store.

```bash
okdb points list         [--env default]
okdb points take         [--env default] [--reason "before import"] [--pin]
okdb points verify       20261126T140210Z-9f3c [--deep]
okdb points restore      20261126T140210Z-9f3c --as /tmp/copy   # a point or a group, as a new store
okdb points restore      20261126T140210Z-9f3c                  # one env in place, on the live store
okdb points restore      20261126T140210Z-00aa                  # a group in place: stop the store first
okdb points materialize  20261126T140210Z-9f3c /tmp/copy
okdb points pin          20261126T140210Z-9f3c
okdb points unpin        20261126T140210Z-9f3c
okdb points remove       20261126T140210Z-9f3c [--force]
okdb points recover                                             # after a crash during a restore
```

```
$ okdb points list --path ./okdb-data
repository /srv/okdb-data-points · 1.2 GB · same volume
default · 2 points · last 18 min ago · trusted
  20261126T140210Z-9f3c  base  1.2 GB  layout 3.1.0  trusted  before import  [schema 0.10]  pinned
  20261125T090000Z-0001  base  1.1 GB  layout 3.1.0  trusted
tenants · no point yet
scratch · excluded
```

`layout` is the store's storage layout version when the point was taken (okdb 3.3.0 writes layout 3.1.0), not the okdb
version.

A group restored in place reads the store closed, so it needs the key of every env: `--key` (or `key` in `.kdbconfig`) is
the instance key, used by `~system` and every env without a key of its own. An env with its own key takes its key from
`"encryptionKeys": { "<env>": "<key>" }` in `.kdbconfig` (preferred; the constructor option's pattern), from
`--env-key <env>=<key>` (repeatable; it wins over the file) or from `OKDB_ENV_KEYS=<env>=<key>,<env>=<key>`; a vector env
uses its parent's key. A missing one is refused with `POINT_KEY_MISMATCH` before anything moves.

Output follows the other one-shot commands: progress and results as `[okdb] …` lines, errors as
`[okdb] error: <message> (<CODE>)` on stderr with exit code 1; `verify` also exits 1 when the point fails its check.
`--json` prints the result as JSON and nothing else on stdout (an error as `{ "error": { "code", "message" } }`). An id
is looked up first, so an unknown one answers `POINT_NOT_FOUND` before anything runs. A restore in place prints where the
old files were kept (`[okdb] live files kept at …`); delete them when you no longer need them.

## HTTP and MCP

All routes use the usual `{ data }` / `{ error: { code, message } }` envelope and need a token with `system:read` (list,
status), `system:write` (take, verify, pin, unpin) or `system:restore` (restore, remove). `system:restore` is separate on
purpose: a restore writes a whole store and remove deletes points, so a token that may take points does not get them; a
token needs both to do everything.

| Route                                         | Body / query                          | Result                                                       |
| --------------------------------------------- | ------------------------------------- | ------------------------------------------------------------ |
| `GET /api/system/restore-points`              | `?env=`                               | `{ repo, envs, groups }`                                     |
| `GET /api/system/restore-points/status`       |                                       | `{ envs: { <env>: { included, last } }, running }`           |
| `POST /api/system/restore-points`             | `{ env?, reason?, stamp?, pin? }`     | the point, or `{ group, points }` (trigger `manual`)         |
| `POST /api/system/restore-points/:id/verify`  | `{ deep? }`                           | `{ state, level, at, detail }`                               |
| `POST /api/system/restore-points/:id/pin`     |                                       | `{ check, pin, pinnedBy }`                                   |
| `POST /api/system/restore-points/:id/unpin`   |                                       | `{ check, pin }`                                             |
| `POST /api/system/restore-points/:id/restore` | `{ as? }` (inside the restore folder) | `{ env or group, point, aside, rebuilding, dir?, warning? }` |
| `DELETE /api/system/restore-points/:id`       | `?force=true`                         | `{ removed, freedBytes }`                                    |

Status codes: `400` a bad argument (`POINT_PATH_OUTSIDE_ROOT`: `as` outside the restore folder; `INVALID_ARGUMENT`: a
malformed id or env name, a lone `~system` / `~log` point), `404 POINT_NOT_FOUND`, `409` the feature is off
(`POINT_NOT_CONFIGURED`), a target that is not empty or overlaps (`POINT_DEST_NOT_EMPTY`, `POINT_DEST_OVERLAPS`, as
`BACKUP_DEST_NOT_EMPTY`), or the state refuses (`POINT_BUSY`, `POINT_NOT_TRUSTED`, `POINT_PROTECTED`,
`POINT_KEY_MISMATCH`, `POINT_LAYOUT_*`, `POINT_FORMAT_NEWER`, `STORE_IN_USE`, a swap refused with nothing changed, …;
`POINT_BUSY` carries `details.retryable`), `422 POINT_INVALID` (a damaged point), `500` an in-place restore that left a
swap journal (`details.journal`; the message says what to do), `507 POINT_NO_ROOM`. An in-place restore answered
`SWAP_FINISH_PENDING` is a 200 with `warning: { code, message }`.

Restoring a **group in place** over HTTP is always refused with `409 STORE_IN_USE`: it needs the store closed and the
server holds it open. Stop the server and run `okdb points restore <groupId> --path <store>`, or restore the group `as` a new
directory.

`running` is `{ env, op, pid, since }` while an operation runs on the store in any process, else `null`. Take, verify,
restore and remove are served between the server's write groups (like backup and compaction), never inside one.

MCP exposes two tools, `system_restore_points_list` (read only) and `system_restore_points_take`. Like every MCP tool
over an env-scoped route they need an explicit `env`: over MCP you list one env at a time and take points of one env,
not groups.

## Error codes

Restore points raise codes of one family, `POINT_*`:

| Code                                             | Meaning                                                                                                       |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `POINT_NOT_CONFIGURED`                           | the `restorePoints` option is not set                                                                         |
| `POINT_NOT_FOUND`                                | no point or group with that id                                                                                |
| `POINT_NOT_TRUSTED`                              | restore of a point that is not `trusted`                                                                      |
| `POINT_BUSY`                                     | another operation on the env is running, or a process did not let go of it in time: nothing changed, retry    |
| `POINT_NO_ROOM`                                  | not enough disk space                                                                                         |
| `POINT_KEY_MISMATCH`                             | the open key does not unwrap the point's keyring                                                              |
| `POINT_STAMP_REFUSED`                            | `acceptStamp` returned `false`; over HTTP: the app has an `acceptStamp` hook the request cannot ask           |
| `POINT_LAYOUT_OLDER` / `_UNSUPPORTED` / `_NEWER` | see the version rules                                                                                         |
| `POINT_FORMAT_NEWER`                             | the repository or a point was written by a newer okdb                                                         |
| `POINT_PROTECTED`                                | remove of a pinned or the newest trusted point without `force`                                                |
| `POINT_INVALID`                                  | a damaged point (a hash, a missing body), or a manifest, state, group or `repo.json` file that cannot be read |
| `POINT_DEST_NOT_EMPTY`                           | the target of `restore { as }` / `materialize` exists and is not empty (or is a file)                         |
| `POINT_DEST_OVERLAPS`                            | the target overlaps the live store or the repository (or the repository lies inside the store)                |
| `POINT_RESTORE_UNFINISHED`                       | opening a store whose group restore in place was interrupted: run `okdb points recover --path <store>`        |
| `POINT_ENV_OUTSIDE_STORE`                        | a group in place whose registry names an env outside the store: restore it `as` a new store                   |
| `POINT_RESTORE_FAILED`                           | the renames of a group restore in place failed; the message says where the intact live store is               |
| `POINT_PATH_OUTSIDE_ROOT`                        | HTTP `restore { as }` outside the restore folder (`restoreAsDir`)                                             |

`LICENSE_FEATURE_DISABLED` (HTTP 500, as for the other licensed features, `details.feature: 'restorePoints'`): `take` on a
store whose license does not include restore points (see "Turning it on"); nothing else raises it.

Others are okdb's own codes, shared with other features: `STORE_*` (as `OKDB.reidentify` raises them) and the storage
engine's `SWAP_*` and `UPGRADE_LOCK_TIMEOUT` (as `REKEY_*` for re-encryption):

| Code                            | Meaning                                                                                                        |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `STORE_IN_USE`                  | a group in place while a process (possibly the caller) has the store open                                      |
| `STORE_NOT_FOUND`               | the store directory is not an okdb store                                                                       |
| `SWAP_FINISH_PENDING`           | in place: the env IS restored; a registry update finishes at the next open of the env                          |
| `SWAP_FAILED`, `SWAP_JOURNAL_*` | in place: a swap journal is left; the next open of the env settles it (conflict / corrupt / foreign: a person) |
| `UPGRADE_LOCK_TIMEOUT`          | an open waited too long for another process's automatic upgrade point                                          |

## Platforms

Taking a point holds the family's writers for an instant through LMDB's try-lock, which needs POSIX writer
mutexes (Linux builds); elsewhere (e.g. macOS) a take copies one env at a time and the point says `instant: false`.
Windows is untested.
