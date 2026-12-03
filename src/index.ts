export {
  CONFIG_FILES,
  ConfigError,
  loadConfig,
  resolveConfig,
  type BlockGenerator,
  type Config,
  type ConfigInput,
} from "./config.js";
export {
  buildFrontmatterSchema,
  hasFrontmatter,
  parseFrontmatter,
  readFrontmatterFile,
  STATUSES,
  type Frontmatter,
  type ParsedFile,
} from "./lib/frontmatter.js";
export { evaluateRefs, loadLedger, type Ledger, type RefDebt, type RefOccurrence } from "./lib/ledger.js";
export { findSection, normalizeHeading, normalizeProse } from "./lib/markdown-sections.js";
export {
  ensureMarkers,
  expandPlaceholders,
  MarkerError,
  parseMarkers,
  parseMarkersFile,
  readBlock,
  replaceBlock,
  writeBlockFile,
  type MarkerBlock,
} from "./lib/markers.js";
export { renderIndex } from "./lib/rebuild-index.js";
export { collectCodeRefs, collectDocRefs } from "./lib/refs.js";
export { resolveAgainstTree, type TreeVerdict } from "./lib/tree-paths.js";
export { renderError, type VerifyError, type VerifyResult } from "./lib/types.js";
export { walkDocs, type WalkResult } from "./lib/walker.js";
export {
  planRefresh,
  runRefresh,
  type PlannedFile,
  type RefreshMode,
  type RefreshResult,
} from "./refresh.js";
export { filterToStaged, runVerify, seedLedger } from "./verify.js";
