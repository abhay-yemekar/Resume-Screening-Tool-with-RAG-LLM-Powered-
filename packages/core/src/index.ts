export type { EmbeddingModel } from "ai";
export {
  AuditChain,
  type AuditRecord,
  GENESIS,
  hashLink,
} from "./audit/hashChain.js";
export {
  contentHash,
  type DuplicateMatch,
  findDuplicates,
  jaro,
  NAME_SIMILARITY_THRESHOLD,
  normalizeEmail,
  normalizeName,
  textHash,
} from "./dedupe/index.js";
export {
  type DoctorFinding,
  type DoctorReport,
  type FindingCategory,
  isDoctorInputEnough,
  runResumeDoctor,
  type Severity,
} from "./doctor/index.js";
export { locateEvidenceSpan, locateEvidenceSpans, type TextSpan } from "./evidence/textSpan.js";
export {
  type ExtractedDocument,
  type ExtractedKind,
  ExtractionError,
  extractDocument,
  extractDocx,
  extractPdf,
  extractTextFile,
  isSupportedExtension,
  type LayoutHints,
  MAX_DOCUMENT_BYTES,
  SUPPORTED_EXTENSIONS,
  sniffKind,
} from "./extract/index.js";
export {
  buildInterviewKit,
  type EvidenceSpan,
  type InterviewKit,
  type KitCriterion,
  renderKitHtml,
} from "./interview/kit.js";
export {
  AllProvidersFailedError,
  type ChainEntry,
  createFailoverModel,
  createMockModel,
  DEFAULT_REGISTRY,
  type FailoverMetadata,
  type GenerationRequest,
  generateStructured,
  isTransientProviderError,
  type LanguageModel,
  type LlmProviderId,
  LlmRuntimeError,
  lastFailoverMetadata,
  modelIdOf,
  PROVIDER_LABELS,
  type ProviderConfig,
  pingModel,
  promptHash,
  resolveLanguageModel,
  SchemaViolationError,
  type StructuredResult,
  setTransientRetryDelayForTests,
} from "./llm/index.js";
export { blindView } from "./mask/index.js";
export {
  type AiContentReport,
  type AiContentSignal,
  type AiSuspicion,
  detectAiContent,
} from "./parse/ai-content.js";
export {
  checkFormat,
  type FormatCheck,
  type FormatFinding,
} from "./parse/ats-format.js";
export { ParseError, parseCandidate } from "./parse/candidate.js";
export {
  type Candidate,
  type CandidateEducation,
  type CandidateWork,
  candidateSchema,
} from "./parse/schema.js";
export {
  deriveRubric,
  MAX_JD_CHARS,
  slugifyKey,
} from "./rubric/derive.js";
export type { AnchoredLevel, Criterion, Rubric } from "./rubric/schema.js";
export {
  diffRubrics,
  forkRubric,
  parseRubric,
  serializeRubric,
} from "./rubric/versioning.js";
export {
  type BiasAudit,
  biasAudit,
  type GroupAuditRow,
  type GroupOutcome,
  selectionRate,
} from "./score/bias.js";
export {
  MAX_RESUME_CHARS,
  type ScoredCriterion,
  type ScoreRunOptions,
  type ScoreRunResult,
  scoreResume,
} from "./score/engine.js";
export { percentileRank, poolMean } from "./score/pool.js";
export { type CriterionScore, weightedOverall } from "./score/weighting.js";
export {
  type AskResult,
  CHUNK_OVERLAP_CHARS,
  CHUNK_TARGET_CHARS,
  chunkText,
  createEmbeddingModel,
  EMBEDDING_DIMENSIONS,
  EMBEDDING_MODEL_ID,
  type EmbeddingQueryTask,
  embedChunkTexts,
  embedQuery,
  MEANING_MATCH_MARGIN,
  matchesByMeaning,
  type SearchHit,
  synthesizeAnswer,
  type TextChunk,
} from "./search/index.js";
export {
  countKeyword,
  findKeyword,
  KEYWORD_MATCH_SHARE,
  type KeywordMatch,
  keywordTerms,
  rankByKeywords,
} from "./search/keywords.js";
export { LEGACY_SETTING_PREFIX, readSetting, SETTING_PREFIX } from "./settings.js";
export {
  candidateFamilies,
  knownSkills,
  matchPct,
  type SkillNode,
  skillGraph,
  skillsInText,
} from "./skills/graph.js";
export {
  expandZip,
  MAX_ZIP_ENTRIES,
  MAX_ZIP_TOTAL_BYTES,
  sanitizeEntryName,
  type ZipEntry,
} from "./zip/expand.js";
