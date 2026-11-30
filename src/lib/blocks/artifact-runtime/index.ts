// SOURCING: none: @theorem/runtime, the references a durable artifact's
// surfaces agree on: what is shown and what a question is about (a source, a
// result or a run moment, with a selection the artifact interprets), the
// artifact's discoverable operations, criteria and the evaluations judged
// against them, and, for artifacts that execute over
// time, runs, observations and exact signal values. An App may import it,
// copy it or ignore it.
export * from './types'
export type { BitsValue } from './values'
export {
  bitsOf,
  bitsValue,
  unresolvedBits,
  integerOf,
  integerText,
  isIntegerText,
  signalText,
  signalValue,
} from './values'
export { CANONICAL_JSON, canonicalJson, digestBytes, digestOf, isDigest } from './digest'
export {
  COMMIT_SOURCE_NAMESPACE,
  COMMIT_SOURCE_TYPE,
  DOCUMENT_OBJECT_TYPE,
  PATH_ANCHOR,
  SessionObservations,
  isPinnedLocation,
  locationSource,
  readObservationRef,
  readReferenceLocation,
  readReferenceResource,
  readSourceRef,
  resourceIdentity,
  revisionsAgree,
  sameLocation,
  sameObservation,
  sameSource,
  sourceLocation,
} from './session'
export type { Bridged, Resolved } from './session'
export {
  ContextSession,
  ENTITY_SELECTOR,
  isPlainSuccess,
  locationResult,
  locationSubject,
  readContextBinding,
  readResultRef,
  readResultSemantics,
  readSelectionRef,
  readSubjectRef,
  resultIdHolds,
  resultLocation,
  resultRef,
  sameSubject,
  semanticsProblem,
  subjectLabel,
  subjectLocation,
} from './context'
export type {
  ContextBinding,
  ResultPointer,
  ResultProvenance,
  ResultRef,
  SelectionRef,
  SubjectPointer,
  SubjectRef,
  Versioned,
} from './context'
export { Operations } from './operations'
export type {
  Invocation,
  Operation,
  OperationDescriptor,
  Recovery,
  ReuseChange,
  ReuseVerdict,
} from './operations'
export {
  EVALUATION_REPRESENTATION,
  compareEvaluations,
  criterion,
  criterionIdHolds,
  evaluate,
  evaluationResult,
  matches,
} from './evaluation'
export type {
  CaseOutcome,
  CaseStatus,
  Comparison,
  Criterion,
  CriterionCase,
  EvaluationReceipt,
  Evaluator,
  Tolerance,
} from './evaluation'
