// SOURCING: @assistant-ui/react-native ThreadPrimitive (Root, MessagesFlatList with its forwarded FlatList ref and composed onScroll), ComposerPrimitive (Input, Send, Cancel), AuiIf, AssistantRuntimeProvider; react-native KeyboardAvoidingView; react-native-screens SafeAreaView (the bottom inset native tabs documents)
// UPSTREAM-ADAPTED: t3code@f07f6bc789a311ef2c6eb441f0f966399f146c82 apps/mobile/src/components/ComposerSurface.tsx,
//   ComposerToolbar.tsx (surface + action row composition). Departures recorded in
//   docs/plans/theorem-ios-t3-adoption/IMPORT-MANIFEST.md: the resting shape is the
//   approved two-row continuous squircle (../composer/squircle.ts), not upstream's pill;
//   Theorem's runtime keeps the draft, outbox, Queue and Stop (no second send path).
//
// One conversation screen for every recipient: Theorem's agent, Claude Code or
// Codex on a computer. The screen owns a measured, keyboard-aware composer above
// the native tabs, which sit directly under it as the stable destinations. Native
// glass is decoration: accessibility/material changes do not remount the input.
// The current runtime owns drafts, queued sends and Stop; presence and recovery
// stay outside the writing area.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type FlatList,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native'
import { useHeaderHeight } from 'expo-router/react-navigation'
import { SafeAreaView } from 'react-native-screens/experimental'
import {
  AssistantRuntimeProvider,
  AuiIf,
  ComposerPrimitive,
  ThreadPrimitive,
  useAuiState,
  type AssistantRuntime,
} from '@assistant-ui/react-native'
import { fonts, radius, space, touchTarget, type as typeScale } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { ControlMaterial, useControlMaterialKind } from '@/ui/control-material'
import { Text } from '@/ui/text'
import { useTheme } from '@/ui/theme'
import { TheoPresence } from '../theo/theo-presence'
import { theoStateOf, type TheoSignals } from '../theo/presence'
import { MessageView } from './message-view'
import { AppChecks } from '../apps/app-checks'
import { composerGeometry } from '../composer/squircle'

/** Distance from the end, in points, past which the jump-to-latest button shows. */
const JUMP_THRESHOLD = 240
const ROUND = 36

export type Recipient = {
  /** Who the message goes to: "Theorem", "Claude Code", "Codex". */
  name: string
  /** Where: a project, or a computer and folder. */
  detail?: string
  /** Omit repeated context only when a persistent navigation header already shows it. */
  hideDetail?: boolean
  /** Opens the recipient picker or details; without it the chip only names the recipient. */
  onPress?: () => void
}

export type SurfaceNote = {
  tone: 'muted' | 'attention' | 'error' | 'accent'
  text: string
  /** Technical text behind a Details disclosure; the line itself stays readable. */
  details?: string
  action?: { label: string; onPress: () => void }
}

/** A message waiting for the run to end: visible, and the person's to change until it goes. */
export type QueuedItem = { id: string; text: string; uncertain?: boolean }

export type QueueView = {
  items: QueuedItem[]
  /** Stop was pressed: nothing goes until the person sends again. */
  paused: boolean
  onRemove: (id: string) => void
  onEdit: (id: string) => void
}

export function RecipientChip({ recipient }: { recipient: Recipient }) {
  const { palette } = useTheme()
  // Split panes and remote recipients retain their context unless the caller
  // explicitly confirms it is already visible in a persistent header.
  const detail = recipient.hideDetail ? undefined : recipient.detail
  const name = recipient.name === 'Theorem' ? 'Theo' : recipient.name
  const content = (
    <>
      <Text variant="label" tone="muted" numberOfLines={1} style={styles.chipName}>
        To {name}
      </Text>
      {detail ? (
        <Text variant="label" tone="faint" numberOfLines={1} style={styles.chipDetail}>
          {detail}
        </Text>
      ) : null}
      {recipient.onPress ? (
        <Text variant="label" tone="faint">
          ⌄
        </Text>
      ) : null}
    </>
  )
  const label = [recipient.name, recipient.detail].filter(Boolean).join(', ')
  if (!recipient.onPress)
    return (
      <View
        accessible
        accessibilityLabel={`Recipient: ${label}`}
        style={styles.chip}
      >
        {content}
      </View>
    )
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Recipient: ${label}`}
      accessibilityHint="Choose who receives the message"
      onPress={recipient.onPress}
      hitSlop={{ top: 6, bottom: 6 }}
      style={({ pressed }) => [styles.chip, { backgroundColor: pressed ? palette.hover : 'transparent' }]}
    >
      {content}
    </Pressable>
  )
}

export function NoteStrip({ note, floating }: { note: SurfaceNote; floating?: boolean }) {
  const { palette } = useTheme()
  const [open, setOpen] = useState(false)
  const background = {
    muted: palette.neutral,
    accent: palette.accentContainer,
    attention: palette.attentionContainer,
    error: palette.errorContainer,
  }[note.tone]
  return (
    <View
      style={[
        styles.note,
        { backgroundColor: background },
        floating && { borderWidth: StyleSheet.hairlineWidth, borderColor: palette.lineControl },
      ]}
      accessibilityRole={note.tone === 'error' ? 'alert' : undefined}
    >
      <View style={styles.noteLine}>
        <Text variant="label" tone={note.tone} style={styles.noteText}>
          {note.text}
        </Text>
        {note.details ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={open ? 'Hide details' : 'Show details'}
            accessibilityState={{ expanded: open }}
            onPress={() => setOpen(!open)}
            hitSlop={8}
          >
            <Text variant="label" tone="muted">
              {open ? 'Hide' : 'Details'}
            </Text>
          </Pressable>
        ) : null}
        {note.action ? (
          <Button label={note.action.label} onPress={note.action.onPress} style={styles.noteAction} />
        ) : null}
      </View>
      {open && note.details ? (
        <Text variant="code" tone="muted" selectable>
          {note.details}
        </Text>
      ) : null}
    </View>
  )
}

function QueuedChip({
  item,
  onRemove,
  onEdit,
}: {
  item: QueuedItem
  onRemove: () => void
  onEdit: () => void
}) {
  const { palette } = useTheme()
  return (
    <View style={[styles.queued, { backgroundColor: palette.raised, borderColor: palette.lineControl }]}>
      {/* Only the body is grouped; Edit and Remove stay separate controls, so
        VoiceOver can reach them (an accessible parent hides nested elements). */}
      <View
        style={styles.queuedBody}
        accessible
        accessibilityLabel={`${item.uncertain ? 'Unconfirmed queued message' : 'Queued message'}: ${item.text}`}
      >
        <Text variant="label" tone="faint">
          {item.uncertain ? 'Not confirmed yet' : 'Queued'}
        </Text>
        <Text numberOfLines={2}>{item.text}</Text>
      </View>
      {item.uncertain ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Edit queued message"
          onPress={onEdit}
          hitSlop={8}
        >
          <Text variant="label" tone="accent">
            Edit
          </Text>
        </Pressable>
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Remove queued message"
        onPress={onRemove}
        hitSlop={8}
      >
        <Text variant="label" tone="muted">
          Remove
        </Text>
      </Pressable>
    </View>
  )
}

export function ConversationSurface({
  runtime,
  recipient,
  placeholder,
  notes = [],
  theo,
  queue,
  empty,
  header,
  leadingControls,
  controls,
  stopLabel = 'Stop',
  sendBlocked,
}: {
  runtime: AssistantRuntime
  recipient: Recipient
  placeholder: string
  /** Why sending is off, a failed send, a state to know about. Floats over the transcript above the composer, so a status never resizes the writing area. */
  notes?: SurfaceNote[]
  /** What Theo's presence is read from. The surface adds whether the person is composing. */
  theo?: Omit<TheoSignals, 'composing'>
  /** Messages waiting for the run to end. */
  queue?: QueueView
  /** The transcript before the first message. */
  empty: ReactNode
  /** Above the first message, such as a note that earlier messages are not shown. */
  header?: ReactNode
  /** Primary controls before the recipient, such as the attachment picker. */
  leadingControls?: ReactNode
  /** Extra controls between the recipient and Send, such as the terminal. */
  controls?: ReactNode
  stopLabel?: string
  /** Sending is off for a reason a note explains (the runtime may not know it yet). */
  sendBlocked?: boolean
}) {
  const { palette, scheme, reduceMotion } = useTheme()
  const headerHeight = useHeaderHeight()
  // Geometry follows Dynamic Type and the window; the input instance never changes with it.
  const { fontScale, width: windowWidth } = useWindowDimensions()
  const shape = composerGeometry({ fontScale, windowWidth })
  const material = useControlMaterialKind()
  const list = useRef<FlatList>(null)
  // The transcript mounts once the composer is measured, so its first scroll to
  // the latest message already has the space under it. Growing that space after
  // the scroll can race the scroll's echo and leave the list short of the end.
  const [composerHeight, setComposerHeight] = useState<number>()
  const [farFromEnd, setFarFromEnd] = useState(false)
  const [contentHeight, setContentHeight] = useState(0)
  const inputHeight = Math.max(shape.inputMinHeight, Math.min(shape.inputMaxHeight, contentHeight))
  // The notice stack floats above the composer; the transcript reserves its
  // height too, so the last lines are not hidden behind it (Details included).
  const [notesHeight, setNotesHeight] = useState(0)
  const showNotes = (notes.length > 0 || !!theo) && composerHeight !== undefined
  useEffect(() => {
    if (!showNotes) setNotesHeight(0)
  }, [showNotes])

  const onScroll = ({ nativeEvent }: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = nativeEvent
    const distance = contentSize.height - layoutMeasurement.height - contentOffset.y
    const far = distance > JUMP_THRESHOLD
    if (far !== farFromEnd) setFarFromEnd(far)
  }

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <AppChecks>
        {/* Native tabs float the tab bar over the screen, so the composer would sit under it. The keyboard
          avoider measures itself inside this inset, so with the keyboard up the inset is not added twice. */}
        <SafeAreaView edges={{ bottom: true }} style={[styles.fill, { backgroundColor: palette.neutral }]}>
          <KeyboardAvoidingView
            style={styles.fill}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            keyboardVerticalOffset={headerHeight}
          >
            <ThreadPrimitive.Root style={[styles.fill, { backgroundColor: palette.neutral }]}>
              {composerHeight === undefined ? (
                <View style={styles.fill} />
              ) : (
                <ThreadPrimitive.MessagesFlatList
                  ref={list}
                  style={styles.fill}
                  contentContainerStyle={[styles.list, { paddingBottom: composerHeight + notesHeight + space.sm }]}
                  keyboardDismissMode="interactive"
                  keyboardShouldPersistTaps="handled"
                  onScroll={onScroll}
                  ListEmptyComponent={<View style={styles.empty}>{empty}</View>}
                  ListHeaderComponent={header ? <View style={styles.header}>{header}</View> : undefined}
                >
                  {({ message }) => <MessageView message={message} liveStatusInPresence={Boolean(theo)} />}
                </ThreadPrimitive.MessagesFlatList>
              )}

              {farFromEnd && composerHeight !== undefined ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Jump to the latest message"
                  onPress={() => list.current?.scrollToEnd({ animated: !reduceMotion })}
                  hitSlop={4}
                  style={({ pressed }) => [
                    styles.round,
                    styles.jump,
                    styles.lifted,
                    {
                      bottom: composerHeight + notesHeight + space.xs,
                      backgroundColor: pressed ? palette.hover : palette.raised,
                      borderColor: palette.lineControl,
                      shadowOpacity: scheme === 'dark' ? 0 : 0.08,
                    },
                  ]}
                >
                  <Text variant="strong">↓</Text>
                </Pressable>
              ) : null}

              {/* Status floats above the composer without taking part in its layout: the card and its input never move for it. */}
              {showNotes ? (
                <View
                  pointerEvents="box-none"
                  style={[styles.notes, { bottom: composerHeight + space.xs }]}
                  onLayout={(event) => setNotesHeight(event.nativeEvent.layout.height)}
                >
                  {theo ? <PresenceLine signals={theo} /> : null}
                  {notes.map((note, index) => (
                    <NoteStrip key={`${note.text}-${index}`} note={note} floating />
                  ))}
                </View>
              ) : null}

              {/* The transparent dock preserves the native material's backdrop. Its full measured height still clears the transcript. */}
              <View
                onLayout={(event) => setComposerHeight(event.nativeEvent.layout.height)}
                pointerEvents="box-none"
                style={[styles.dock, { paddingHorizontal: shape.horizontalMargin }]}
              >
                {queue?.items.length ? (
                  <View style={styles.queue}>
                    {queue.items.map((item) => (
                      <QueuedChip
                        key={item.id}
                        item={item}
                        onRemove={() => queue.onRemove(item.id)}
                        onEdit={() => queue.onEdit(item.id)}
                      />
                    ))}
                    {queue.paused ? (
                      <Text variant="label" tone="muted" style={styles.queuePaused}>
                        Paused after Stop. Send a message to carry on.
                      </Text>
                    ) : null}
                  </View>
                ) : null}
                {/* One material surface: the writing area on top, the action row directly
                    under it (reference-resting-squircle.png). The identifiers name what an
                    evidence driver reads; they are not styling hooks. */}
                <ControlMaterial
                  testID={`composer-surface.${material}`}
                  cornerRadius={shape.cornerRadius}
                  cornerCurve={shape.cornerCurve}
                  style={[
                    styles.card,
                    {
                      minHeight: shape.restingHeight,
                      paddingVertical: shape.paddingVertical,
                      paddingHorizontal: shape.paddingHorizontal,
                    },
                  ]}
                >
                  <ComposerPrimitive.Input
                    testID="composer-input"
                    accessibilityLabel={placeholder}
                    placeholder={placeholder}
                    placeholderTextColor={palette.inkFaint}
                    multiline
                    submitMode="none"
                    scrollEnabled={inputHeight >= shape.inputMaxHeight}
                    onContentSizeChange={(event) => setContentHeight(Math.ceil(event.nativeEvent.contentSize.height))}
                    style={[
                      styles.input,
                      { color: palette.ink, height: inputHeight, minHeight: shape.inputMinHeight, maxHeight: shape.inputMaxHeight },
                    ]}
                  />
                  <View testID="composer-controls" style={[styles.controls, { minHeight: shape.controlsMinHeight }]}>
                    {leadingControls}
                    <RecipientChip recipient={recipient} />
                    <View style={styles.spacer} />
                    {controls}
                    <AuiIf condition={(s) => s.thread.isRunning}>
                      {/* Stop is the only control that interrupts; leaving this screen does not. It is never the Send button. */}
                      <ComposerPrimitive.Cancel
                        testID="composer-stop"
                        accessibilityRole="button"
                        accessibilityLabel={stopLabel}
                        accessibilityHint="Stops the current run. Leaving this screen never does."
                        hitSlop={(touchTarget - ROUND) / 2}
                        style={({ pressed }) => [
                          styles.round,
                          {
                            backgroundColor: pressed ? palette.hover : palette.neutral,
                            borderColor: palette.lineControl,
                            borderWidth: StyleSheet.hairlineWidth,
                          },
                        ]}
                      >
                        <View style={[styles.stopGlyph, { backgroundColor: palette.ink }]} />
                      </ComposerPrimitive.Cancel>
                    </AuiIf>
                    <SendButton
                      name={recipient.name}
                      blocked={sendBlocked}
                      onQueue={queue ? () => runtime.thread.composer.send({ startRun: false }) : undefined}
                    />
                  </View>
                </ControlMaterial>
              </View>
            </ThreadPrimitive.Root>
          </KeyboardAvoidingView>
        </SafeAreaView>
      </AppChecks>
    </AssistantRuntimeProvider>
  )
}

/** Theo's presence above the composer, read from the conversation and the composer's draft. Outside the card, so it never moves the input. */
function PresenceLine({ signals }: { signals: Omit<TheoSignals, 'composing'> }) {
  const composing = useAuiState((s) => !!s.composer.text.trim())
  const state = theoStateOf({ ...signals, composing })
  return state ? (
    <View style={styles.presence}>
      <TheoPresence state={state} />
    </View>
  ) : null
}

function SendButton({
  name,
  blocked,
  onQueue,
}: {
  name: string
  blocked?: boolean
  onQueue?: () => void
}) {
  const { palette } = useTheme()
  const running = useAuiState((s) => s.thread.isRunning)
  const queueDisabled = useAuiState((s) => s.thread.isDisabled || !s.composer.canSend)
  // Normal Send mirrors the primitive's actual gating. Theorem's outbox
  // is a separate owner, so it gets an explicit action while a run is live.
  const sendDisabled = useAuiState((s) =>
    s.thread.isDisabled ||
    !s.composer.canSend ||
    (s.thread.isRunning && !s.thread.capabilities.queue && s.thread.voice === undefined),
  )
  const queueing = running && onQueue !== undefined
  const inactive = !!blocked || (queueing ? queueDisabled : sendDisabled)
  const shared = {
    accessibilityRole: 'button' as const,
    accessibilityState: { disabled: inactive },
    hitSlop: (touchTarget - ROUND) / 2,
    style: ({ pressed }: { pressed: boolean }) => [
      styles.round,
      { backgroundColor: inactive ? palette.lineControl : pressed ? palette.accentPressed : palette.accent },
    ],
  }
  const glyph = (
    <Text variant="strong" tone={inactive ? 'muted' : 'onAccent'}>
      ↑
    </Text>
  )
  if (queueing)
    return (
      <Pressable
        {...shared}
        testID="composer-queue"
        accessibilityLabel="Queue"
        accessibilityHint={`Sends to ${name} after the current run, without interrupting it`}
        disabled={inactive}
        onPress={onQueue}
      >
        {glyph}
      </Pressable>
    )
  return (
    <ComposerPrimitive.Send
      {...shared}
      testID="composer-send"
      accessibilityLabel="Send"
      accessibilityHint={`Sends your message to ${name}`}
      disabled={blocked || undefined}
    >
      {glyph}
    </ComposerPrimitive.Send>
  )
}

/** The empty transcript: who this conversation is with. */
export function EmptyConversation({ title, detail }: { title: string; detail?: string }) {
  return (
    <>
      <Text variant="title" style={styles.emptyTitle}>
        {title}
      </Text>
      {detail ? (
        <Text tone="muted" style={styles.emptyDetail}>
          {detail}
        </Text>
      ) : null}
    </>
  )
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  list: { paddingTop: space.md, flexGrow: 1 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: space.xl, gap: space.sm },
  header: { paddingHorizontal: space.lg, paddingBottom: space.sm, alignItems: 'center' },
  emptyTitle: { textAlign: 'center' },
  emptyDetail: { textAlign: 'center' },
  dock: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: space.sm,
    paddingBottom: space.sm,
  },
  card: {},
  lifted: {
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 12,
    elevation: 3,
  },
  input: {
    paddingHorizontal: space.sm,
    paddingTop: 10,
    paddingBottom: 10,
    textAlignVertical: 'top',
    fontFamily: fonts.ui,
    ...typeScale.prose,
  },
  // Wraps instead of hiding an action when large text or a narrow window runs out of room.
  controls: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.xs },
  spacer: { flex: 1 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    minHeight: ROUND,
    maxWidth: 240,
    minWidth: 0,
    flexShrink: 1,
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
  },
  chipName: { flexShrink: 1 },
  chipDetail: { flexShrink: 1 },
  round: {
    width: ROUND,
    height: ROUND,
    borderRadius: ROUND / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  jump: { position: 'absolute', alignSelf: 'center', borderWidth: StyleSheet.hairlineWidth },
  stopGlyph: { width: 12, height: 12, borderRadius: 2 },
  presence: { paddingHorizontal: space.sm },
  notes: { position: 'absolute', left: 0, right: 0, paddingHorizontal: space.sm, gap: space.xs },
  note: {
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.control + 2,
  },
  noteLine: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  noteText: { flex: 1 },
  queue: { gap: space.xs, paddingBottom: space.xs },
  queued: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.control + 2,
    borderWidth: StyleSheet.hairlineWidth,
  },
  queuedBody: { flex: 1 },
  queuePaused: { paddingHorizontal: space.md },
  noteAction: { minHeight: 32, paddingHorizontal: space.md },
})
