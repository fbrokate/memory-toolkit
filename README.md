> i built this for mambo a personal passion project that went a lot further than planned. the project is complete and these pieces deserve to live on. take it use it make it yours.
>
> federico

# memory-toolkit

Documentation that regenerates itself. Every document in a tree declares what it is in a YAML header; a `refresh` command rebuilds the indexes from those headers into marked blocks that hand-written prose can sit around; a `verify` command fails when a document is undeclared, a link is dead, an index has crept back into the wrong file or a page has outgrown its budget; and a `check` command proves in CI that the committed tree is exactly what `refresh` would produce. It was built for a project whose documents were read at the start of every working session, by people and by coding agents, where a stale index or a dead path sends the reader somewhere wrong. Plain TypeScript, two runtime dependencies, no service and no database.

## Install

Needs Node 20 or later. The package is not on npm; install it from this repository:

```bash
npm install --save-dev git+https://github.com/<owner>/memory-toolkit.git
```

It provides three commands, `refresh`, `verify` and `check`. Run them through your own package scripts, so that a machine without the package installed cannot fetch something else under the same short name:

```json
{
  "scripts": {
    "docs:refresh": "refresh",
    "docs:verify": "verify",
    "docs:check": "check"
  }
}
```

| Command | What it does | Writes |
| --- | --- | --- |
| `refresh` | verify, rebuild every managed block, verify again | yes |
| `refresh --dry-run` | the same, into `.memory-preview/` | previews only |
| `verify` | run every check | no |
| `verify --staged` | run every check, report only errors in staged files | no |
| `verify --print-ledger` | print the debt ledger an existing tree would need | no |
| `check` | verify, and fail if `refresh` would change anything | no |

All three take `--root <dir>` and `--config <file>`. Exit codes: `0` clean, `1` findings, `2` the tool could not run (an unknown flag, a bad config).

## The frontmatter contract

Every `.md` file under the documentation directory opens with a YAML header:

```yaml
---
title: "Watering Schedule"
category: "spec"
status: "active"
summary: "When a bed is watered, given soil moisture and the next six hours of forecast."
schemaVersion: 1
---
```

| Field | Required | Rule |
| --- | --- | --- |
| `title` | yes | non-empty |
| `category` | yes | one of the configured categories; decides the index section |
| `status` | yes | `active`, `complete` or `archived`; anything not `active` leaves the live index |
| `summary` | yes | one line, at most 120 characters: it is a table cell |
| `schemaVersion` | no | defaults to `1` |
| `indexed` | no | `false` keeps a file validated but out of the index |
| `phase` | no | any stage label, and always a **quoted** string: YAML reads an unquoted `8.0` as the number 8 |
| `parent`, `owner`, `completed` | no | strings; an unquoted date in `completed` is accepted |

Keys of your own are kept and handed to custom generators. The first line must be exactly `---`.

## Managed blocks

A region between two marker lines belongs to the tool. Everything outside it is yours and is preserved byte for byte.

```markdown
<!-- managed:begin:file-index -->
regenerated content
<!-- managed:end:file-index -->
```

- Each marker stands alone on its line. Names are lowercase letters, digits and hyphens, and are unique within a file.
- A hand edit inside a block is overwritten by the next refresh. Edit the source it came from.
- A nested, orphaned, mismatched, duplicated or unclosed marker is an error. Nothing is written to a file whose ownership is ambiguous.
- The tool never inserts a marker. Where a block lives is a decision, so a missing marker is an error.
- Content is a pure function of the tree: no dates, and **no counts**. A committed count changes with every document, so any two branches that each add one conflict on the same line.
- Files use LF line endings.

Three blocks are built in:

| Block | File | Content |
| --- | --- | --- |
| `file-index` | the entry file, `MEMORY.md` | one line pointing at the two indexes |
| `live-file-index` | `memory/file-index.md` | one row per active document |
| `archive-file-index` | `memory/archive/file-index-archive.md` | one row per completed or archived document |

The two index files are created on the first refresh. You add the `file-index` pair to the entry file.

The split is deliberate. An index grows with every document, and a page that is read at the start of every session has a line budget. Keep the index in that page and the two fight until somebody raises the budget. So finished rows rotate out of the live index, and the live index lives in a file of its own.

### Your own blocks

Use a `memory-toolkit.config.mjs` and give it generators:

```js
export default {
  generators: [
    {
      file: "MEMORY.md",
      block: "in-flight",
      render: ({ walk }) =>
        walk.indexed
          .filter((f) => f.frontmatter.status === "active" && f.frontmatter.category === "spec")
          .map((f) => `- ${f.frontmatter.title}`)
          .join("\n"),
    },
  ],
};
```

## The checks

| Category | Fails when |
| --- | --- |
| `entry-file`, `duplicate-entry-file` | the entry file is missing, or a second file of the same name exists |
| `missing-frontmatter`, `frontmatter-schema` | a document does not declare itself, or declares something invalid |
| `dangling-ref` | a document cites a `memory/….md` path, or links to a relative `.md` or `.html` file, that does not exist |
| `code-ref` | an active document cites a source path the repository does not have |
| `marker` | a required managed block is absent or malformed |
| `index-placement` | index rows reappear in the entry file, or a generated index loses its markers or its `indexed: false` |
| `line-budget` | a budgeted file is over its limit, or is not there |
| `required-section` | a named section is missing, emptied, duplicated, or no longer says what it must |
| `archive-invariant` | a file under the archive claims to be active |
| `pinned` | a pinned index row points at a file that does not exist |

Some choices worth knowing:

- **Paths inside backticks are read.** Most house styles write every path that way. A check that strips inline code reports zero errors on a tree full of dead links.
- **Fenced blocks and template paths are not claims.** `memory/notes/*.md`, `memory/<team>/state.md` and `memory/report-YYYY-MM-DD.md` are skipped.
- **Code citations are judged against the git tree, not the disk.** A git-ignored build product is never judged, and a stale or uncommitted file on one machine cannot make a dead citation look sound. A new file counts once it is staged. Outside a repository the disk is used.
- **History is not a claim about today.** Archived documents are not judged for code citations, because rewriting them would destroy the record.
- **Line budgets count the way `wc -l` does**, and the boundary is inclusive.

### Adopting it on an existing tree

A gate that is red on arrival gets switched off. Record today's dead references once, and the gate is live for everything else:

```bash
npm run --silent docs:verify -- --print-ledger > memory-toolkit.ledger.json
```

The ledger only shrinks. A new dead reference is an error, more citations of a listed one is an error, and a row that has been paid off is an error until it is deleted. Fewer citations than the ceiling is a warning that prints the new number.

## Five minutes on the example tree

[`examples/docs-tree`](examples/docs-tree) is a small invented project: an entry file with one managed block, three documents, one source file and a config. Work on a copy:

```bash
npm install
cp -R examples/docs-tree /tmp/docs-tree
```

`npm install` also builds. **1. It has never been refreshed, so `check` fails** and names what is stale:

```bash
node dist/cli/check.js --root /tmp/docs-tree
```

**2. Refresh it.** The pointer appears in `MEMORY.md` and two index files are created. The decision is `complete`, so it is listed in the archive index:

```bash
node dist/cli/refresh.js --root /tmp/docs-tree
node dist/cli/check.js --root /tmp/docs-tree
cat /tmp/docs-tree/memory/file-index.md
```

**3. Finish a piece of work.** In `memory/specs/watering-schedule.md` change `status: "active"` to `status: "complete"`. `check` fails until `refresh` has moved the row to the archive index.

**4. Break a citation.** In the same file change `src/schedule.js` to `src/planner.js`:

```bash
node dist/cli/verify.js --root /tmp/docs-tree
```

```
ERR:  memory/specs/watering-schedule.md:13: [code-ref] references nonexistent code path: src/planner.js — repoint it at the file that replaced it, or drop the citation
```

**5. Delete a rule that must survive.** In `memory/guides/operating.md` remove the sentence that says never to reset a station remotely. The config names it, so `verify` says it has gone.

## Configuration

Everything has a default. Put overrides in `memory-toolkit.config.json`, or in an `.mjs` file when you need generators. Unknown keys are errors, so a typo cannot quietly switch a gate off.

| Key | Default | Meaning |
| --- | --- | --- |
| `entryFile` | `MEMORY.md` | the page read first |
| `docsDir` | `memory` | the tree that carries frontmatter |
| `archiveDir` | `<docsDir>/archive` | historical documents |
| `liveIndex`, `archiveIndex` | see above | the generated indexes |
| `singleEntryFile` | `true` | refuse a second file with the entry file's name; set `false` if it is `README.md` |
| `categories` | 13 general ones | `[{ name, heading }]`, in index order |
| `summaryMaxLength` | `120` | |
| `exclude` | `[]` | regular expressions: never read |
| `indexExclude` | `[]` | regular expressions: validated, not indexed |
| `pinned` | `[]` | `[{ path, title, summary, category }]`, index rows for files that cannot carry frontmatter |
| `extraSources` | `CLAUDE.md`, `AGENTS.md`, `.claude/skills` | other files and folders whose references are checked |
| `relativeLinkScope` | `[".*"]` | which files have relative links resolved |
| `codeRoots` | `src`, `scripts` | source trees for `code-ref`; `[]` turns it off |
| `codeExtensions` | common ones | what counts as a code path |
| `ledgerFile` | `memory-toolkit.ledger.json` | the debt ledger |
| `lineBudgets` | `[]` | `[{ file, max, warnWithin?, hint? }]` |
| `requiredMarkers` | `{}` | `{ "file.md": ["block"] }` |
| `requiredSections` | `[]` | `[{ file, heading, minBodyLines?, mustContain? }]` |
| `generators` | `[]` | `[{ file, block, render }]`, `.mjs` only |

## Wiring it in

Pre-commit, so a commit is blocked by its own errors and not by somebody else's:

```bash
npm run docs:verify -- --staged
```

CI, as the no-op proof:

```bash
npm ci
npm run docs:check
```

Everything the commands do is also exported: see [`src/index.ts`](src/index.ts).

## How it ran at Mambo

The toolkit kept a tree of more than two thousand markdown files, hundreds of them live at any one time, in one private repository over eight months. Every file carried the header; the indexes, the session page and the status tables were regenerated rather than edited; a pre-commit hook ran the staged verify on every change to a document; and CI refused any pull request on which a refresh would have changed a byte. The design choices above are mostly scars. The reference check once reported zero errors over five hundred dead paths because it skipped backticks, which is where the ledger comes from. A count in a committed block made every two documentation branches conflict, so there are no counts. The file index outgrew the page that held it, so it has a page of its own.

### What the full system had, and what this release keeps

Kept, and made configurable: the frontmatter contract, the marker protocol, the live and archive indexes, the document and code reference checks with their ledger, the git-tree resolver, line budgets, required sections, the archive invariant, the staged filter and the no-op proof.

Left out, because each one encoded a single company's process: the register of standing documents and the gates that enforced each one, the registry of document ownership and dependencies, the launch-plan page, the session-state and phase tables, the platform figures, the trigger watcher, the checks on session handover prompts and on the guard behind each working rule, the one-shot migration scripts, and two special-case index rotations. Most of them were managed blocks, and the `generators` hook is where one like it would go.

Changed on the way out: paths and vocabulary come from config instead of constants; `check` renders in memory instead of writing and restoring; a stale index row no longer blocks the refresh that would fix it; index links resolve from the file that holds them; relative links are checked everywhere; and index headings carry no counts.

## Development

```bash
npm install
npm test
npm run build
```

## Licence

MIT. See [LICENSE](LICENSE).
