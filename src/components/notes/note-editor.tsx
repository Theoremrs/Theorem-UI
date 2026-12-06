// SOURCING: @milkdown/crepe (block handles, slash menu, toolbar, tables, CodeMirror code blocks, LaTeX, image blocks with upload) via @milkdown/react, the document screen's margin owner (handlers/markdown: markupPlugin, the markup host and askKeymap, DocumentMarkup's Notes variant) for a page's marginalia, the context-action registry for its Add a note, the block registry (blocks/registry: the slash menu's Theorem blocks and the shelf's drops) and the shared Markdown round trip in crepe-markdown, @prosemirror-adapter/react for theorem-embed blocks as React node views, Crepe code-block renderPreview for Mermaid (beautiful-mermaid) and data fences (react-dom/server static markup), a Vue shallowRef (the reactivity Crepe's slash menu computes its groups with) so an installed block rebuilds them, the Notes lanes' ProseMirror plugins (agent edits with the ui Dialog for a review, media paste and highlight blocks, the task live decorations) and the query block's HostObjectContext; and, for a document that is a block tree this editor would flatten, the Document Engine's editor (engine/: Editor.js over the canonical Loro document, engine-note.ts decides which)
import { Crepe } from '@milkdown/crepe'
import '@milkdown/crepe/theme/common/style.css'
import { commandsCtx, editorViewCtx, parserCtx } from '@milkdown/kit/core'
import type { MilkdownPlugin } from '@milkdown/kit/ctx'
import { clearTextInCurrentBlockCommand } from '@milkdown/kit/preset/commonmark'
import type { Node as ProseNode } from '@milkdown/kit/prose/model'
import { Selection } from '@milkdown/kit/prose/state'
import type { EditorView } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import { Milkdown, MilkdownProvider } from '@milkdown/react'
import {
  ProsemirrorAdapterProvider,
  useNodeViewFactory,
} from '@prosemirror-adapter/react'
import { useQueryClient } from '@tanstack/react-query'
import type { QueryClient } from '@tanstack/react-query'
import {
  createWikiSuggestStore,
  wikiSuggest,
} from '@/components/handlers/markdown/wiki-suggest'
import type { WikiSuggestStore } from '@/components/handlers/markdown/wiki-suggest'
import { MessageSquarePlus, Sparkles } from 'lucide-react'
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { ComponentType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { shallowRef } from 'vue'
import askIcon from '@/assets/icons/rail/noun-chat-52762.svg?raw'
import { renderMermaidSvg } from '@/components/assistant-ui/elements/mermaid-diagram'
import { registerContextAction } from '@/components/context-actions/context-actions'
import { DocumentMarkup } from '@/components/handlers/markdown/document-markup'
import { markupPlugin } from '@/components/handlers/markdown/markup'
import {
  askKeymap,
  createMarkupHost,
  markupHostFor,
  registerMarkupHost,
} from '@/components/handlers/markdown/markup-host'
import type { MarkupHost } from '@/components/handlers/markdown/markup-host'
import { nodeViewFactoryCtx } from '@/components/handlers/markdown/syntax'
import { useActiveProject } from '@/components/shell/projects'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import type { AgentBlockEdit } from '@/lib/theorem/notes-index/ai'
import { editNote, onLeavePage } from '@/lib/theorem/notes'
import type { Note } from '@/lib/theorem/notes'
import {
  isUploadPath,
  readUpload,
  retainUpload,
  uploadContentPath,
} from '@/lib/theorem/uploads'
import { uploadFile } from '@/lib/theorem/imports'
import { cn } from '@/lib/utils'
import { AgentEditReview, useSyncAgentEdits } from './ai/agent-edit-review'
import { navigationPlugins } from './editor-plugins'
import { agentEdits, undoAgentEdit } from './editor-plugins/agent-edits'
import type { AgentEditsOptions } from './editor-plugins/agent-edits'
import { useCrepeMarkdown } from './crepe-markdown'
import { NoteLinksContext, theoremLinkApi } from './editor/link-api'
import { LinkSuggest, NOTE_TRIGGERS } from './editor/note-suggest'
import { noteSyntax } from './editor/note-syntax'
import { noteViews } from './editor/note-views'
import { remarkTheoremBlocks, theoremBlockNode } from './kinds/block-syntax'
import { theoremBlockView } from './kinds/block-view'
import { DataTable } from './kinds/embed-block'
import { useBlockPickers } from './kinds/pickers'
import type { BlockRequest } from './kinds/pickers'
import { highlightBlockPlugin } from './media/highlight-blocks'
import { mediaPastePlugin } from './media/media-paste'
import { EMBED_ATTR } from './note-excerpt'
import { noteItem } from './note-sections'
import { HostObjectContext } from './queries/query-block'
import { taskLivePlugin } from './tasks/task-live-plugin'
import type { TaskLiveHost } from './tasks/task-live-plugin'
import { useTaskLive } from './tasks/use-task-live'
import { blockActions } from './blocks/block-actions'
import { blockDrop } from './blocks/block-drop'
import {
  BlockRefsList,
  blockRefs,
  createBlockRefsStore,
  useBlockRefs,
} from './blocks/block-refs'
import type { BlockRefsStore } from './blocks/block-refs'
import { installDefaultBlocks } from './blocks/defaults'
import { blocksFor, insertBlock, useBlockRegistry } from './blocks/registry'
import { createNoteTools, registerNoteTools } from './note-tools'
import type { NoteTools } from './note-tools'
import { isEngineNote } from './engine/engine-note'
import { NoteEngineEditor } from './engine/note-engine-editor'
import { useNoteView } from './note-view'

installDefaultBlocks()

// Crepe's slash menu keeps its groups in a Vue computed that changes only with
// what is typed. Read inside buildMenu, this ref makes an install or uninstall
// rebuild them, so the menu offers what the shelf offers the moment it is open.
const installed = shallowRef(useBlockRegistry.getState().blocks)
useBlockRegistry.subscribe((state) => {
  installed.value = state.blocks
})

/**
 * What the note editor loads beyond Crepe and its own grammar and views. The
 * integration step adds the other lanes' plugins and block views to this one
 * list; the editor loads each, in order, as it is built.
 */
export const noteEditorPlugins: Array<MilkdownPlugin | MilkdownPlugin[]> = [
  remarkTheoremBlocks,
  theoremBlockNode,
  theoremBlockView,
  // Highlights from a PDF, web page or video jump back to where they were made.
  highlightBlockPlugin,
  // A pasted URL may become a Weblink; pasted and dropped files become objects.
  mediaPastePlugin,
]

type Callbacks = {
  /** "Ask Theorem" from the slash menu. */
  onAsk?: () => void
  /** Something the slash menu needs a picker for. */
  onRequest: (request: BlockRequest) => void
  /** Where an image goes, read when a person picks one. */
  projectId?: string
  /** Review was chosen on a block the agent changed. */
  onReview?: (edit: AgentBlockEdit) => void
}

/** The editor once it is mounted, with the parser an agent edit is undone through. */
type MountedEditor = { view: EditorView; parse: AgentEditsOptions['parse'] }

/** Mermaid and data fences show as what they draw; their source stays a click away. */
function fencePreview(
  language: string,
  content: string,
  applyPreview: (value: string) => void,
) {
  const fence = language.toLowerCase()
  if (fence === 'csv') return renderToStaticMarkup(<DataTable csv={content} />)
  if (fence === 'mermaid') {
    renderMermaidSvg(content).then(applyPreview, () =>
      applyPreview('<p>This diagram has an error in it.</p>'),
    )
    // Undefined marks the preview as asynchronous.
    return undefined
  }
  return null
}

const iconMarkup = (
  Mark: ComponentType<{ 'aria-hidden'?: boolean | 'true' }>,
) => renderToStaticMarkup(<Mark aria-hidden />)
const noteIcon = iconMarkup(MessageSquarePlus)
/** Paper's mark for Theorem's own work, as Explore's Ask Theorem draws it. */
const agentIcon = iconMarkup(Sparkles)

/**
 * Runs `open` once the press that started it ends. Crepe runs toolbar items on
 * pointerdown, so a popover opened there would read the click that follows as
 * a press outside it and close at once.
 */
function afterPress(open: () => void) {
  const done = new AbortController()
  const run = () => {
    done.abort()
    setTimeout(open)
  }
  for (const type of ['pointerup', 'pointercancel'])
    window.addEventListener(type, run, { capture: true, signal: done.signal })
}

/** The marginalia of a page, kept by its document. */
export const pageNotesKey = (documentId: string) => `notes:${documentId}`

// Right-click on a page's selection writes a margin note, through the pane's host.
registerContextAction({
  id: 'edit.note',
  group: 'edit',
  label: 'Add a note',
  icon: MessageSquarePlus,
  order: 35,
  applies: (t) =>
    t.origin === 'page' && !!t.quote && !!markupHostFor(t.toolsKey),
  run: ({ target, anchor }) => {
    const host = markupHostFor(target.toolsKey)
    const view = host?.store.getState().view
    if (host && view) host.ask(view, undefined, anchor, 'note')
  },
})

function CrepeEditor({
  markdown,
  editable,
  autoFocus,
  onChange,
  callbacks,
  onInsertReady,
  onFlushReady,
  onToolsReady,
  onImage,
  host,
  onParserReady,
  suggest,
  refs,
  queryClient,
  tasks,
  onMounted,
}: {
  markdown: string
  editable: boolean
  autoFocus?: boolean
  onChange: (markdown: string) => void
  callbacks: React.RefObject<Callbacks>
  onInsertReady: (insertMarkdown: (markdown: string) => void) => void
  onFlushReady: (flush: () => void) => void
  onToolsReady: (tools: NoteTools) => void
  onImage: (state: { uploading?: string; error?: string }) => void
  /** A page's margin: its highlights, its shortcut and its toolbar items. */
  host?: MarkupHost
  /** Hands over the editor's Markdown parser, which an ask checks its passage with. */
  onParserReady?: (parse: (markdown: string) => ProseNode) => void
  /** The store behind the `[[`, `@` and `#` list. */
  suggest: WikiSuggestStore
  /** The notes that link to this note's blocks. */
  refs: BlockRefsStore
  /** What blocks moved out of the note are saved through. */
  queryClient: QueryClient
  /** The Task records behind the note's to-dos. */
  tasks: TaskLiveHost
  onMounted: (editor: MountedEditor) => void
}) {
  const nodeViewFactory = useNodeViewFactory()
  const crepeRef = useRef<Crepe>(undefined)
  const images = useRef(new Set<string>())

  useEffect(() => {
    const urls = images.current
    return () => {
      for (const url of urls) URL.revokeObjectURL(url)
      urls.clear()
    }
  }, [])

  const upload = async (file: File) => {
    const { projectId } = callbacks.current
    if (!projectId) throw new Error('Pick a project before adding images.')
    const { uploadId } = await uploadFile(projectId, file)
    await retainUpload(uploadId)
    return uploadContentPath(uploadId)
  }

  const { flush } = useCrepeMarkdown({
    markdown,
    onChange,
    keepSource: true,
    build: (root, editor) => {
      // Made once the editor is; the menu and drops reach it when they run.
      const made: { tools?: NoteTools } = {}
      const noteSuggest = wikiSuggest(suggest, NOTE_TRIGGERS)
      const crepe = new Crepe({
        root,
        defaultValue: editor.markdown,
        featureConfigs: {
          [Crepe.Feature.Placeholder]: {
            text: 'Type / for blocks',
            mode: 'block',
          },
          [Crepe.Feature.CodeMirror]: {
            renderPreview: fencePreview,
            previewOnlyByDefault: true,
          },
          [Crepe.Feature.ImageBlock]: {
            onUpload: upload,
            proxyDomURL: async (url) => {
              if (!isUploadPath(url)) return url
              const blob = URL.createObjectURL(await readUpload(url))
              images.current.add(blob)
              return blob
            },
          },
          ...(host && {
            [Crepe.Feature.Toolbar]: {
              buildToolbar: (builder) => {
                const group = builder.addGroup('theorem', 'Theorem')
                group.addItem('ask', {
                  label: 'Ask Theorem',
                  icon: agentIcon,
                  active: () => false,
                  onRun: (ctx) => {
                    editor.flush()
                    const view = ctx.get(editorViewCtx)
                    afterPress(() => host.ask(view))
                  },
                })
                group.addItem('note', {
                  label: 'Add a note',
                  icon: noteIcon,
                  active: () => false,
                  onRun: (ctx) => {
                    const view = ctx.get(editorViewCtx)
                    afterPress(() =>
                      host.ask(view, undefined, undefined, 'note'),
                    )
                  },
                })
              },
            },
          }),
          [Crepe.Feature.BlockEdit]: {
            // Image, code, table and math are installed blocks like any other.
            advancedGroup: null,
            // Rebuilt on each letter typed and whenever a block is installed
            // or removed, so a block installed while the note is open is offered.
            buildMenu: (builder) => {
              const group = builder.addGroup('theorem', 'Insert')
              for (const block of blocksFor(
                installed.value,
                'page',
                made.tools,
              ))
                group.addItem(block.id, {
                  label: block.label,
                  icon: iconMarkup(block.icon),
                  onRun: (ctx) => {
                    ctx
                      .get(commandsCtx)
                      .call(clearTextInCurrentBlockCommand.key)
                    if (made.tools) insertBlock('', block.id, made.tools)
                  },
                })
              if (callbacks.current.onAsk)
                group.addItem('ask-theorem', {
                  label: 'Ask Theorem',
                  icon: askIcon,
                  onRun: (ctx) => {
                    ctx
                      .get(commandsCtx)
                      .call(clearTextInCurrentBlockCommand.key)
                    // Flush the editor's text before the action captures its source.
                    editor.flush()
                    callbacks.current.onAsk?.()
                  },
                })
            },
          },
        },
      })
      crepe.editor
        .config((ctx) => ctx.set(nodeViewFactoryCtx.key, nodeViewFactory))
        .use(nodeViewFactoryCtx)
        // Links, embeds, callouts and tags, then the list that writes them.
        .use(noteSyntax)
        .use(noteViews)
        .config(noteSuggest.config)
        .use(noteSuggest.plugins)
        .use(blockRefs(refs))
        .use(blockActions(queryClient))
        .use(
          blockDrop((id, coords) => {
            if (made.tools?.placeAt(coords)) insertBlock('', id, made.tools)
          }),
        )
      for (const plugin of noteEditorPlugins) crepe.editor.use(plugin)
      crepe.editor
        // Blocks the agent changed carry Review and Undo.
        .use(agentEdits((edit) => callbacks.current.onReview?.(edit)))
        // A to-do made a Task shows the task's state; Mod-Alt-Enter makes one.
        .use($prose(() => taskLivePlugin(tasks)))
        // Every editor, margins or not: anchors, folding and find follow it.
        .use(navigationPlugins)
      crepe.on((listener) =>
        listener.mounted((ctx) =>
          onMounted({
            view: ctx.get(editorViewCtx),
            parse: (text) => ctx.get(parserCtx)(text).content,
          }),
        ),
      )
      if (host)
        crepe.editor
          .use(
            $prose((ctx) => {
              // Read when an edit is made, once the parser is ready.
              const parse = (text: string) => ctx.get(parserCtx)(text)
              onParserReady?.(parse)
              return markupPlugin({
                onUpdate: host.update,
                widget: host.element,
                parse,
              })
            }),
          )
          .use($prose(() => askKeymap(host)))
      crepeRef.current = crepe
      if (autoFocus)
        crepe.on((listener) =>
          listener.mounted((ctx) => {
            // Ready to type where the note ends.
            const view = ctx.get(editorViewCtx)
            view.dispatch(
              view.state.tr.setSelection(Selection.atEnd(view.state.doc)),
            )
            view.focus()
          }),
        )
      const tools = createNoteTools({
        crepe,
        root,
        upload,
        onImage,
        request: (request) => callbacks.current.onRequest(request),
      })
      made.tools = tools
      // What a picker picks lands as blocks at the cursor.
      onInsertReady(tools.insertMarkdown)
      onFlushReady(editor.flush)
      onToolsReady(tools)
      return crepe
    },
  })

  useEffect(() => {
    crepeRef.current?.setReadonly(!editable)
  }, [editable])

  // Leaving the page skips the editor's destroy, so it hands over its last
  // text before the saves are flushed.
  useEffect(() => onLeavePage(flush))

  return <Milkdown />
}

/** A page's marginalia: what it is, and whether its Style shows them. */
export type PageMargin = {
  documentId: string
  title: string
  shown: boolean
}

/**
 * Markdown in Crepe, with everything a note can hold. Locked when not
 * `editable`. `onAsk` adds "Ask Theorem" to the slash menu, and `exclude` leaves
 * a note out of what can be embedded. `toolsFor` names the key this editor
 * answers to — the workspace pane it is in — so that pane's toolbox
 * (note-toolbox.tsx) can act in it. Without one, no toolbox reaches it.
 */
export function MarkdownBlocks({
  markdown,
  editable = true,
  autoFocus,
  onChange,
  onAsk,
  exclude,
  documentId,
  toolsFor,
  className,
  margin,
}: {
  markdown: string
  editable?: boolean
  autoFocus?: boolean
  onChange: (markdown: string) => void
  onAsk?: () => void
  exclude?: string
  /** The note being edited: where its links are resolved from. */
  documentId?: string
  toolsFor?: string
  className?: string
  /** Gives the page its marginalia (Paper reference, artboard 01). */
  margin?: PageMargin
}) {
  const { project } = useActiveProject()
  const [tools, setTools] = useState<NoteTools>()
  // Made with the editor; a page keeps the one it was opened with.
  const [host] = useState(() => (margin ? createMarkupHost() : undefined))
  useEffect(() => {
    if (toolsFor && host) return registerMarkupHost(toolsFor, host)
  }, [toolsFor, host])
  const [image, setImage] = useState<{ uploading?: string; error?: string }>({})
  useEffect(() => {
    if (toolsFor && tools && editable) return registerNoteTools(toolsFor, tools)
  }, [toolsFor, tools, editable])
  const [suggest] = useState(createWikiSuggestStore)
  const [refs] = useState(createBlockRefsStore)
  const queryClient = useQueryClient()
  const tasks = useTaskLive(documentId)
  const [mounted, setMounted] = useState<MountedEditor>()
  const [reviewing, setReviewing] = useState<AgentBlockEdit>()
  const links = useMemo(
    () => ({ documentId, api: theoremLinkApi }),
    [documentId],
  )
  // Blocks other notes link to show how many do.
  useBlockRefs(refs, documentId, links.api)
  const insertRef = useRef<(markdown: string) => void>(undefined)
  const flushRef = useRef<() => void>(() => undefined)
  const parseOf = useRef<(markdown: string) => ProseNode>(undefined)
  const pickers = useBlockPickers({
    excludeNote: exclude,
    onPicked: (picked) => insertRef.current?.(picked.markdown),
  })
  const callbacks = useRef<Callbacks>({
    onAsk,
    onRequest: pickers.request,
    projectId: project?.projectId,
    onReview: setReviewing,
  })
  // The slash menu is built once; it reads the latest callbacks when it runs.
  useLayoutEffect(() => {
    callbacks.current = {
      ...callbacks.current,
      onAsk,
      onRequest: pickers.request,
      projectId: project?.projectId,
    }
  })
  const failure =
    pickers.error ??
    image.error ??
    (tasks.error instanceof Error ? tasks.error.message : undefined)

  const crepe = (
    <CrepeEditor
      markdown={markdown}
      editable={editable}
      autoFocus={autoFocus}
      onChange={onChange}
      callbacks={callbacks}
      onInsertReady={(fn) => (insertRef.current = fn)}
      onFlushReady={(fn) => (flushRef.current = fn)}
      onToolsReady={setTools}
      onImage={setImage}
      host={host}
      onParserReady={(parse) => (parseOf.current = parse)}
      suggest={suggest}
      refs={refs}
      queryClient={queryClient}
      tasks={tasks.host}
      onMounted={setMounted}
    />
  )

  return (
    <div
      className={cn('theorem-note', className)}
      onContextMenu={() => flushRef.current()}
      onKeyDown={(event) => {
        // The context-menu key and Shift+F10 read the note the way a right-click does.
        if (
          event.key === 'ContextMenu' ||
          (event.shiftKey && event.key === 'F10')
        )
          flushRef.current()
      }}
      onBlurCapture={() => flushRef.current()}
      onClick={(event) => {
        const embed = (event.target as Element).closest(`[${EMBED_ATTR}]`)
        const embedded = embed?.getAttribute(EMBED_ATTR)
        if (embedded) useNoteView.getState().open(embedded)
      }}
    >
      <NoteLinksContext value={links}>
        <MilkdownProvider>
          <ProsemirrorAdapterProvider>
            {host && margin ? (
              <DocumentMarkup
                host={host}
                variant="notes"
                hidden={!margin.shown}
                readOnly={!editable}
                file={{
                  key: pageNotesKey(margin.documentId),
                  projectId: project?.projectId,
                  workspaceId: '',
                  path: margin.title,
                  title: margin.title,
                  captureDocument: () => {
                    const view = host.store.getState().view!
                    return {
                      documentId: margin.documentId,
                      doc: view.state.doc,
                      parse: parseOf.current!,
                    }
                  },
                }}
              >
                {crepe}
              </DocumentMarkup>
            ) : (
              crepe
            )}
            <LinkSuggest store={suggest} />
            <BlockRefsList store={refs} />
          </ProsemirrorAdapterProvider>
        </MilkdownProvider>
      </NoteLinksContext>
      {(pickers.uploading ?? image.uploading) && (
        <p className="px-3 py-1 text-xs text-ink-muted">
          Uploading {pickers.uploading ?? image.uploading}…
        </p>
      )}
      {failure && (
        <p role="alert" className="px-3 py-1 text-xs text-error-ink">
          {failure}
        </p>
      )}
      {pickers.element}
      {documentId && mounted && (
        <AgentEditsSync documentId={documentId} view={mounted.view} />
      )}
      <Dialog
        open={!!reviewing}
        onOpenChange={(open) => !open && setReviewing(undefined)}
      >
        <DialogContent className="gap-3 p-3 sm:max-w-xl">
          <DialogTitle className="sr-only">Agent edit</DialogTitle>
          {reviewing && (
            <AgentEditReview
              edit={reviewing}
              onUndo={(edit) => {
                if (!mounted) return
                const tr = undoAgentEdit(
                  mounted.view,
                  edit.blockId,
                  mounted.parse,
                )
                if (tr) mounted.view.dispatch(tr)
              }}
              onClose={() => setReviewing(undefined)}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}

/** Keeps the marks on the blocks the agent changed in step with the note's provenance. */
function AgentEditsSync({
  documentId,
  view,
}: {
  documentId: string
  view: EditorView
}) {
  const getView = useCallback(() => view, [view])
  useSyncAgentEdits(documentId, getView)
  return null
}

/** A note's Markdown in Crepe. Read-only notes still render; their editor is locked. */
export function NoteEditor({
  note,
  autoFocus,
  onAsk,
  className,
  toolsKey,
  margin,
}: {
  note: Note
  autoFocus?: boolean
  onAsk?: () => void
  className?: string
  /** The workspace pane this editor is in; that pane's toolbox acts in it. */
  toolsKey?: string
  /** Whether the page shows its marginalia; without it, it has none. */
  margin?: { shown: boolean }
}) {
  const queryClient = useQueryClient()
  // A query block in the note runs for the object it sits in: the object
  // whose page holds the note, else the note itself.
  const host = useContext(HostObjectContext) ?? noteItem(note.documentId)
  // A document that is a block tree the Markdown editor would flatten opens in
  // the block engine instead (engine-note.ts: the one rule).
  const engine = useMemo(() => isEngineNote(note), [note])
  if (engine)
    return (
      <NoteEngineEditor
        note={note}
        className={className}
        paneKey={toolsKey}
        // A Theorem without the engine's routes cannot open the blocks: the
        // note's Markdown projection is still shown, read-only, as it was
        // before the engine took block trees.
        fallback={
          <HostObjectContext value={host}>
            <MarkdownBlocks
              markdown={note.markdown}
              editable={false}
              onChange={() => undefined}
              exclude={note.documentId}
              documentId={note.documentId}
            />
          </HostObjectContext>
        }
      />
    )
  return (
    <HostObjectContext value={host}>
      <MarkdownBlocks
        markdown={note.markdown}
        editable={note.editable}
        autoFocus={autoFocus}
        onChange={(markdown) =>
          editNote(queryClient, note.documentId, markdown)
        }
        onAsk={onAsk}
        exclude={note.documentId}
        documentId={note.documentId}
        toolsFor={toolsKey}
        className={className}
        margin={
          margin && {
            documentId: note.documentId,
            title: note.title,
            shown: margin.shown,
          }
        }
      />
    </HostObjectContext>
  )
}
