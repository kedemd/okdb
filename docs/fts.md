# Full-Text Search

OKDB includes a built-in full-text search engine. All FTS data for an environment lives in two shared stores under `~fts/` — one inverted/uncompressed (posting lists + dictionaries), one compressed (forward index). Indexes are differentiated by an auto-increment `ftsId` used as a key prefix inside the shared stores, so adding indexes adds no new files and no per-index overhead. FTS is part of the free tier.

---

## Registering an FTS index

```javascript
await okdb.registerType('articles');
await okdb.put('articles', 'a0', {
    title: 'Embedded database for Node.js',
    body: 'Fast and local.',
    status: 'published',
});

await okdb.fts.register('articles', 'content', {
    fields: ['title', 'body'], // fields to index
    tokenizer: {
        minTokenLength: 2,
        maxTokenLength: 64,
        keepNumbers: true,
        toLower: true, // case-insensitive search
        stopwords: ['the', 'a'], // optional — tokens never indexed
    },
});
```

The index builds from existing data on registration. Wait for it:

<!-- continues -->

```javascript
await okdb.fts.ready('articles');
```

`okdb.fts.ensure(type, name, config)` is the idempotent form: it registers the index if it does not exist and otherwise leaves it as is.

### Multiple FTS indexes on one type

You can have several FTS indexes on the same type, each covering different fields or using different tokenizer settings. All of them share the env-level storage — adding a second index does not double your disk usage.

<!-- continues -->

```javascript
await okdb.registerType('products');
await okdb.fts.register('products', 'name', { fields: ['name'] });
await okdb.fts.register('products', 'description', {
    fields: ['description'],
    tokenizer: { minTokenLength: 3 },
});
```

---

## Querying

<!-- continues -->

```javascript
const results = okdb.ftsQuery('articles', 'content', 'embedded database Node.js');
for (const { key, value } of results) {
    console.log(key, value.title);
}
```

`ftsQuery` returns records that contain all of the query tokens by default (AND), as `{ key, value, version, score, numTerms, maxScore }` ordered by relevance, **at most 50 by default** (`options.limit`). Use `options.mode: 'or'` for OR semantics, and `options.prefix: true` for prefix matching. `okdb.fts.search(type, name, text, options?)` is the keys-only form (a `string[]`, same default limit). Both work on any env: `env.ftsQuery(...)`, or pass the env (object or name) as the last argument of `okdb.fts.search(type, name, text, options, env)`.

### Substring candidates: `contains`

`okdb.fts.contains(type, name, literal, options?, env?)` answers "which documents MIGHT contain this exact substring?" from the
existing index — no extra index, no reindex. It returns the keys (docId order) of a **superset** of the documents whose indexed
text contains `literal` case-insensitively (ASCII folding at least), or `null` = unknown (scan instead). Read the candidates and
do the exact match yourself.

<!-- not-runnable: scanEverything / exactMatch stand for your own code -->

```js
const keys = okdb.fts.contains('files', 'text', 'getUserById(');
if (keys === null) scanEverything();
else for (const k of keys) exactMatch(k);
```

How it works: the literal is split like the tokenizer splits text. Each token-char run must sit inside one indexed token — as an
infix (no separator next to it in the literal), a prefix (separator before it), a suffix (separator after it) or the whole token
(separators on both sides). Each run selects the dictionary terms that could hold it; the result is the intersection over runs of
the union of those terms' postings. A run that could belong to a token the tokenizer drops (shorter than `minTokenLength`, a
number with `keepNumbers: false`, a stopword) constrains nothing; a term of `maxTokenLength` may be truncated and is kept as a
candidate whenever the run could lie in its cut tail. `null` when no run constrains anything, the index is not `ready`, it lags and
no in-process overlay covers the backlog, or there are more than `options.limit` candidates (`limit` never truncates). The
dictionary is cached in memory per index and invalidated by any commit to the FTS store.

### Trigram indexes

A trigram index (`kind: 'trigram'`) is a **candidate filter** for substring search: "which documents could contain this literal,
case-insensitively?" Use it for partial-word and infix search (`ractBaseUs`), code search, the literal parts of a regex, and
scripts the word tokenizer handles poorly (Hebrew prefixes glued to words, CJK text without spaces). It returns a superset of the
matching documents — never misses one, may include extras — so you read the candidates and match them yourself. It has no
ranking and does not answer `search()` (that throws `INVALID_FTS`); a type can have word and trigram indexes side by side.

<!-- continues -->

```js
await okdb.registerType('files');
await okdb.put('files', 'a.py', { text: 'class AbstractBaseUser:\n    pass' });
await okdb.put('files', 'b.py', { text: 'import os' });
await okdb.fts.register('files', 'grep', { kind: 'trigram', fields: ['text'] });
await okdb.fts.ready('files');

const cands = okdb.fts.contains('files', 'grep', 'basEUSer'); // → ['a.py'] (a superset: verify each)
const split = okdb.fts.contains('files', 'grep', 'BaseUser', { detail: true }); // → { keys, unvouched, pending }
```

**Fields.** Exactly the configured fields (dotted paths, or `'*'` for every scalar leaf); no tokenizer options. Strings, numbers,
booleans and bigints are indexed as their string form, an array of scalars as one value per element; `null` / missing adds nothing.
Each value is indexed on its own: a match never spans two values or two fields. Any other value (object, binary, Date, nested array)
makes the document **unvouched** (see below), as does more than 16 MiB of text or more than 262,144 distinct trigrams. Documents
with non-string keys are not indexed and never returned.

**Matching rule.** Sound for a matcher that works within **one line** of one value — `\n` and `\r` both end a line, so a literal
never matches across a line break (a literal that contains one is split at it) — case-sensitively or under any folding contained in
Unicode **simple** case folding: ASCII case-insensitive, Unicode case-insensitive, and `(?i)` in Rust's `regex` / `fancy-regex`.
Each character is mapped to the smallest member of its simple-case-fold orbit (`k` = `K` = `K` (Kelvin), `σ` = `ς` = `Σ`); Turkish
dotted/dotless `i` and Hebrew final forms are not folded. The table is Unicode 16.0.0; the version is part of the index's
`trigramVersion` and a change rebuilds the index on open.

**`contains(type, name, literal, { limit, detail })`.** The answer is `keys ∪ unvouched ∪ pending`:

- `keys` — documents whose indexed trigrams cover the literal;
- `unvouched` — documents the index cannot vouch for (non-text values, too large); always included;
- `pending` — keys written after the index's last applied change, not yet evaluated; always included.

`detail: true` returns the three lists separately; without it you get their union. `null` means **unknown** — scan instead:

- a literal with nothing to look up: a single character, or pieces of 1–2 characters between line breaks where no
  2-character piece is followed by a break (`a\nbc`). A 2-character piece followed by a break (`ab\n…`) is answered (the
  line must end there), and a lone 2-character literal is answered as a pair (below);
- the index is not `ready`, is being rebuilt, or was built by a different `trigramVersion`;
- more than 4,096 changes are pending (a bulk load in progress) or the changelog behind the index was consumed by another process
  that did not update it (it is rebuilt automatically);
- a 2-character literal whose pair is too common to scan (it is answered from every trigram starting with that pair);
- more than `limit` candidates (`limit` never truncates).

**Size and speed.** Measured on source trees (release build): django, 5.7k files / 38 MB of text — build 1 s, 35 MB on disk,
first query after a cold open 20 ms, queries 0.03–2 ms; vscode, 21k files / 284 MB — build 6 s, 139 MB on disk, queries up to 10 ms
for literals in most files. Expect the index to be roughly the size of the indexed text; a sustained edit
load drains at ~2,000 docs/s. Selective literals (rare identifiers) give a handful of candidates; very common short literals
(`if`, `=>`) give most of the type, which is still correct but saves little.

**Over HTTP.** `POST /api/env/:env/type/:type/fts/:name` with body `{ "kind": "trigram", "fields": ["text"] }` registers one;
`GET /api/env/:env/type/:type/fts` lists them with `kind` / `trigramVersion`; `POST /api/env/:env/type/:type/fts/:name/contains`
with body `{ "query": "literal or tree", "options": { "limit", "detail", "stopAt" } }` answers `contains` (a string `query`) and
`containsQuery` (a tree) with the same result shapes. Dispatch: `fts.contains` / `fts.containsQuery`, same arguments as in JS.

#### Builds, parking and several processes

A build that reads a field through an **async resolver** (`env.resolveField`) parks while answers are in flight and continues
from the same rows: `register`, `ensure` and `reset` wait for it (they fail only after 120 s without progress), and every row is
asked for once. Called through the dispatch surface, a parked build throws `FIELD_RESOLVER_PENDING` with `details.parked: true`
and `details.scanned`; call `fts.buildStep(type, name)` until it returns. A parked build nobody resumes is abandoned after 10
minutes (the next `buildStep(type, name)` of it throws `FTS_BUILD_ABANDONED`, once; a new `register` / `ensure` / `reset` starts a new build) and rebuilt
later by the process. A build the process started itself (on open) whose resolver makes no progress for 10 minutes is given up the
same way, so another process can take it. When `register` / `ensure` / `reset` give up after 120 s, the parked build goes with them.
The type's live indexing goes on meanwhile. `capabilities().buildParks` is `true` when this is supported.

One process builds an index at a time. `fts.list(type)` rows carry `building: true` while some process (this one or another)
does. A process that opens the store waits for that build instead of starting over, and rebuilds the index if that process dies
(within about 20 s when the builder ran in another container / pid namespace, at once otherwise). A word index being built holds
back the changelog GC at the build's start, as a trigram build does.
An explicit `reset` or `drop` takes the index from it. A `reset` whose build another process (or a `reset` / `drop`) took over
meanwhile resolves only if the index is ready; otherwise it fails with `FTS_BUILD_TAKEN_OVER` (`details.status`, `details.building`)
and `fts.ready(type)` waits for the build that owns it now. `register` and `ensure` do not fail for this: they return, and
`fts.ready(type)` waits the same way.

Upgrade **all processes that open a store together**. Versions before trigram indexes (3.3.1 and older) do not know the kind: they
open the store and their word indexes keep working, but one that drains the type leaves the trigram index behind. Current processes
then answer `null` until one of them has rebuilt it, so a store opened by mixed versions answers mostly `null`.

On 3.3.1 a trigram index is listed as `ready`, and **`search()` on it returns wrong results without an error** (usually none, or a few
documents). Nothing there rejects the call. To go back to an older version, drop the trigram indexes first:

1. Stop every other process that has the store open.
2. Open it with the current version, processors enabled (not `processors: false`), and `await okdb.fts.ready(type)` for each type.
3. `await okdb.fts.drop(type, name)` for every index whose `fts.list(type)` row has `kind: 'trigram'`, in every env.
4. Optional: `await okdb.fts.compactStorage()` to give the space back.
5. `await okdb.close()`, then open with the older version.

If an older version has already opened the store, the same steps apply (open it with the current version first). Coming back to the
current version without dropping them is safe: a trigram index an older version touched is rebuilt.

### Several literals at once: `containsQuery`

`okdb.fts.containsQuery(type, name, query, options?, env?)` answers a boolean tree of literals in one call — a multi-needle search
(`function\s+\w+Provider` needs both `function` and `Provider`), or a trigram filter narrowed by the word index. Same result shapes
as `contains`: keys, `{ keys, unvouched, pending }` with `detail: true`, or `null` = unknown.

<!-- continues -->

```js
const both = okdb.fts.containsQuery('files', 'grep', { and: ['class', 'BaseUser'] }); // → ['a.py'] (verify each)
const either = okdb.fts.containsQuery('files', 'grep', { or: ['AbstractBase', 'import os'] }); // → ['a.py', 'b.py']
```

A query is a literal string (on index `name`), `{ lit, index }` (a literal on ANOTHER FTS index of the same type, e.g. a word
index), `{ and: [...] }` or `{ or: [...] }`; there is no NOT (a superset cannot be negated). At most 64 literals and 8 levels of
nesting; a malformed query, an empty `and` / `or` or an unknown `index` throws `INVALID_FTS`.

Each literal answers "unknown" or a superset, and unknowns combine soundly: an AND ignores its unknown parts (all unknown → unknown),
an OR with an unknown part is unknown, and an unknown query is `null`. So `{ and: ['x', 'BaseUser'] }` is answered by `BaseUser`
alone (`x` is 1 character), while `{ or: ['x', 'BaseUser'] }` is `null`. An index that cannot answer at all (not ready, lagging)
makes all of its literals unknown; the rest of the query may still be answered by the other index. The trigram indexes'
`unvouched` and `pending` documents are always part of the answer, whatever a word literal excludes. Word-index literals keep
the word index's contract — ASCII case folding (or a folding that commutes with lowercasing) — so only send a literal to a word
index when your matcher's folding agrees. `limit` applies to the whole answer and never truncates; `stopAt` (default 8) lets an
AND stop narrowing once it has that few candidates (verification is cheaper than another lookup).

### Relevance scoring (BM25)

Results are ranked with [Okapi BM25](https://en.wikipedia.org/wiki/Okapi_BM25) (k1 = 1.2, b = 0.75):

```text
score(doc) = Σ over query tokens  idf · tf·(k1+1) / (tf + k1·(1 − b + b·docLength/avgDocLength))
idf        = ln(1 + (N − df + 0.5) / (df + 0.5))
```

- **Term frequency** — a doc that mentions a word four times outranks one that mentions it once.
- **Rarity** — a rare query word counts for more than a common one (in OR mode, a doc matching only
  the rare word beats one matching only the common word).
- **Length normalization** — a match in a short doc outranks the same match buried in a long one.
- **Prefix mode** — each query token scores its best-matching completion per doc; an exact word
  scores twice a prefix-only completion, and idf is the prefix's as a whole.

Every matching doc is scored — the top `limit` are chosen across **all** matches (a bounded top-k
heap), not the first `limit` found. Ties break by indexing order (oldest first). `score` is the BM25
value; `maxScore` is the query's upper bound (`Σ idf·(k1+1)`), so `score / maxScore` is in (0, 1).

Term frequencies are bucketed (exact up to 8, then coarser — BM25 saturates) and doc lengths are
quantized (exact up to 16 tokens, then ~12% steps); both are ranking inputs only, so the loss is
negligible.

### Combining FTS with field filters

Pass a sift-compatible filter as the fourth argument to narrow results. The filter is applied
**while ranking**: matches stream best-first and are checked against the filter until `limit` rows
pass (or the matches run out), so a selective filter still fills the page — no need to inflate
`limit`:

<!-- continues -->

```javascript
const published = okdb.ftsQuery('articles', 'content', 'database performance', {
    status: 'published',
});
```

The cost is proportional to how many ranked matches must be read before `limit` pass — a filter
that rejects nearly every match reads nearly every match. `query(type, filter, { fts })` applies its
filter and index constraint the same way (see [Hybrid queries](./querying.md#hybrid-queries)).

### Options

<!-- continues -->

```javascript
const firstPage = okdb.ftsQuery('articles', 'content', 'hello world', null, {
    limit: 20,
    mode: 'and', // 'and' (default) | 'or' — OR ranks docs matching more/rarer tokens first
    prefix: false, // enable prefix matching on tokens
});
```

---

## Index management

<!-- continues -->

```javascript
// Check if an index exists
okdb.fts.has('articles', 'content'); // → boolean

// Get status
okdb.fts.status('articles', 'content'); // → 'creating' | 'resetting' | 'ready' | 'error' | … | null (null = no such index)

// List all FTS indexes on a type — includes runtime state
okdb.fts.list('articles');
// → [{
//     name, status, config, created, updated, error,
//     processorState,  // per-type async processor state
//     lag,             // writes not yet indexed (0 = caught up)
//     sizeBytes,       // approximate bytes for this index (excludes shared dicts)
//     kind,            // 'word' | 'trigram'
//     trigramVersion,  // trigram: extractor tag the postings were built with, e.g. '2/16.0.0' (null until stored); word: null
//   }]

// What this build supports (feature detection without probing)
okdb.fts.capabilities(); // → { kinds: ['word', 'trigram'], trigramVersion: '2/16.0.0', containsDetail: true, containsQuery: true }

// Env-level storage summary across all FTS indexes
okdb.fts.envSize();
// → {
//     diskBytes,            // ~fts/<env>/ + ~fts/<env>_docs/ file sizes
//     payloadBytes,         // actual stored bytes (indexes + shared dicts)
//     indexPayloadBytes,    // payload attributable to indexes only
//     sharedDictBytes,      // shared docKey↔docId and token↔tokenId mappings
//     slackBytes,           // free pages (reclaimable via env.compact)
//     indexes: [{ type, name, sizeBytes }],
//   }

// Reclaim FTS slack — usually called via env.compact() which does both data and FTS
await okdb.fts.compactStorage();

// Drop an index
await okdb.fts.drop('articles', 'content');
```

---

## Storage architecture

OKDB's FTS uses a two-tier inverted index with Roaring bitmaps and ID interning. The names below are the actual sub-database names in `~fts/<envName>/data.mdb`:

```text
~fts/<envName>/data.mdb                                (uncompressed env)
  post       dupSort   [ftsId, token] → docId         (live "add" tier)
  postDel    dupSort   [ftsId, token] → docId         (live "delete" tombstones)
  frozen               [ftsId, token] → Roaring blob  (compacted tier)
  dict                 [type, 'k', docKey] → docId    (docKey ↔ docId mapping)
                       [type, 'i', docId] → docKey
                       [type, 'n'] → counter
  tokenDict            ['k', token] → tokenId         (token ↔ tokenId mapping)
                       ['i', tokenId] → token
                       ['n'] → counter

~fts/<envName>_docs/data.mdb                           (LZ4-compressed env)
  docs                 [ftsId, docId] → tokenId[]     (forward index)
```

**BM25 statistics are marker terms.** Besides its unique words, each doc is indexed under
`<word>#<tf>` for every word it contains two or more times (tf bucketed) and one `#L<length>` term
(its token count, bucketed). They live in the same posting tiers and forward index as real words,
so the live tier, compaction, rebuilds and drops maintain them with no extra machinery; `#` can
never appear in a tokenized word, and search skips markers. At query time `df` is a posting-list
size, `tf` comes from the `word#n` lists (default 1), and the `#L*` lists give each candidate's
length plus the corpus size `N` and average length.

**Why these pieces:**

| Sub-DB             | Purpose                                                                                                                          | Notes                                                                   |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `post` / `postDel` | Live tier — every write goes here first. dupSort makes inserts O(1).                                                             | Compactor periodically merges these into `frozen`.                      |
| `frozen`           | Compacted tier — one Roaring bitmap per (ftsId, token) holds all matching docIds.                                                | 10–50× smaller than the equivalent dupSort entries for dense postings.  |
| `dict`             | Per-type docKey ↔ docId interning. uint32 docIds replace string keys in posting lists.                                           | One mapping per type, shared across all that type's indexes.            |
| `tokenDict`        | Env-wide token ↔ tokenId interning. uint32 tokenIds replace token strings in `docs`.                                             | "the" is the same word in every collection — one map for the whole env. |
| `docs`             | Forward index — used by the indexer to diff old vs new tokens on every write. LZ4-compressed because token arrays compress well. | Read on every doc update, not on search.                                |

**Reads** merge all three tiers: `frozen ∪ liveAdds − liveDeletes`. Roaring's set operations make this essentially free.

**Writes** only touch the live tier — never the frozen tier. The hot path is one dupSort put per added token.

### Compaction

The compactor periodically rolls live entries into the frozen tier. It runs in two situations:

1. **Automatically after `fts.flush(type)`** — keeps the live tier small after a known burst of writes.
2. **Explicitly via `fts.compactStorage(env)` or `env.compact()`** — also reclaims `data.mdb` slack by rewriting the file (the storage never shrinks files in place; freed pages are reused but the high-water mark stays). Search keeps answering throughout.

### Storage format versioning

Each registered index carries a `format` integer in its metadata. The schema has evolved (legacy → docId interning → two-tier Roaring → token interning → BM25 markers, format 5); on every open, OKDB checks each index's format and auto-rebuilds any whose format is older than the current code. This is transparent — no manual migration needed. The rebuild reads from the type's primary data, which is the source of truth.

The format 4 → 5 upgrade (BM25) is **in place**: the existing postings are kept and a re-scan adds
only the marker terms, so search keeps answering throughout — ranked by idf alone (no tf / length
data yet) until the upgrade finishes. The index reports `status: 'resetting'` meanwhile and
`fts.ready(type)` resolves when it is done; an upgrade interrupted by a restart resumes on the next
open, still without clearing. Only participating (`processors: true`) instances run it.

---

## Async indexing

The FTS index is updated **asynchronously** by a background processor after each write commits — but **searches see a committed write at once, in every process** (3.2+): a search ranks the committed index plus the documents changed since it, with the same results and scores a committed index would give, and never commits anything itself. Secondary indexes (field indexes, geo indexes) update inside the write's own transaction.

```javascript
await okdb.registerType('articles');
await okdb.fts.register('articles', 'main', { fields: ['title'] });

await okdb.put('articles', 'a1', { title: 'Hello world' });
const results = okdb.fts.search('articles', 'main', 'hello'); // → ['a1'], already

await okdb.fts.flush('articles');
// The background processor has caught up (the index itself holds a1), and the live tier is compacted into the frozen tier.
```

### `ready(type)`

`fts.ready(type)` resolves when all FTS indexes registered on `type` have completed their initial build. The optional second argument is accepted for backward compatibility but ignored — readiness is per-type, not per-index. If a build or rebuild fails, the index's status becomes `'error'` (with the message in `fts.list(type)[i].error`) and `ready(type)` rejects with `FTS_BUILD_FAILED` instead of waiting forever; `fts.reset(type, name)` (or the next `open()`) retries the build.

### `flush(type)`

`fts.flush(type)` awaits the background processor catching up to the current write position, then runs the compactor. Returns immediately if there's nothing to do.

### `catchUp(type)` / `pending(type)`

`fts.catchUp(type)` is the waiting half of `flush()`: it resolves once the type's processor has applied every write made so far (every write is searchable), without running the compactor — cheaper than `flush()` after each batch of writes. `fts.pending(type)` never waits: it returns `{ head, applied, pending }`, the type's write position, how far its processor got (this process or a peer), and the difference (`0`: caught up).

### Processor state in `list()`

`processorState` and `lag` are per-type fields reflecting the single background processor that drives all of a type's indexes. Both have the same value on every entry of the same type.

- `processorState`: `'building' | 'online' | 'error' | 'waiting' | null` — `null` if no writes have happened yet.
- `lag`: count of writes the processor hasn't indexed yet. `0` means caught up.

---

## Tokenizer

Default behaviour:

- Splits on whitespace and punctuation
- Lowercases (when `toLower: true`, default)
- Discards tokens shorter than `minTokenLength` (default 2) and cuts tokens longer than `maxTokenLength` (default 64) to that length
- Keeps pure-number tokens by default (`keepNumbers: true`)
- Drops the tokens listed in `stopwords` (default: none)

There is no stemming and no language-specific rule. You can override these per index in the `register()` config.

---

## Sync behaviour

FTS environments are not replicated. On a new node they rebuild from synced type data automatically — the source of truth is the primary data plus the change log, both of which are sync'd.

---

## Example: articles with FTS

```javascript
await okdb.registerType('articles');
await okdb.fts.register('articles', 'search', {
    fields: ['title', 'body', 'tags'],
});
await okdb.fts.ready('articles');

await okdb.put('articles', 'a1', {
    title: 'Getting started with LMDB',
    body: 'LMDB is a B+ tree key-value store with MVCC.',
    tags: ['database', 'lmdb', 'storage'],
});

await okdb.fts.flush('articles');
const results = okdb.fts.search('articles', 'search', 'LMDB key value');
// → includes 'a1'
```

:::tip
FTS is good for keyword search across free-form text. For semantic similarity ("find documents about the same topic"), use [Embeddings](./embeddings.md) instead.
:::
