import { NativeTool } from './native-tool.ts'
import type { NativeToolRegistration } from '../bridge.ts'

/**
 * Minimal reference native tool. It proves the base works end to end: plain
 * text editing through session operations, model subscription, and its own
 * presentation projection.
 */
export class ParagraphTool extends NativeTool<{ text: string }> {
  static readonly kind = 'paragraph'

  static get toolbox(): { title: string } {
    return { title: 'Paragraph' }
  }
}

export function paragraphTool(): NativeToolRegistration {
  return { kind: ParagraphTool.kind, tool: ParagraphTool }
}
