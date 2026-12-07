// SOURCING: none. The Notes media lane's surface, for the integration step.
export {
  MediaObjectView,
  MediaAnalysis,
  MediaBacklinks,
} from './media-object-view'
export { MediaViewer, WeblinkReader } from './media-viewer'
export { RecordAudio, useAudioRecorder } from './audio-recorder'
export { UrlChoice } from './url-choice'
export { mediaPaste, mediaPastePlugin, useMediaPaste } from './media-paste'
export {
  focusHighlightBlock,
  highlightBlockPlugin,
  highlightBlocks,
  useHighlightJump,
} from './highlight-blocks'
export {
  MediaHits,
  OpenedMediaHit,
  snippetRuns,
  targetOf,
} from './media-search'
export type { MediaTarget } from './media-search'
export { highlightMarkdown, parseHighlights, withHighlight } from './highlights'
