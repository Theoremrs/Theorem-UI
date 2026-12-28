// SOURCING: @theoremharness/sdk chat.runs.command (command "approval"); states follow spec section 7: the person's decision, its acceptance by Theorem and the run's confirmation are separate
import { useEffect, useMemo, useRef, useState } from 'react'
import { AppState, StyleSheet, View } from 'react-native'
import * as Crypto from 'expo-crypto'
import {
  visibleTextBlocks,
  withoutWrapPoints,
  type VisibleTextBlock,
} from '../../../../src/lib/theorem/visible-text'
import { describeError, mutate, theorem } from '@/lib/theorem'
import { radius, space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { StatusLabel } from '@/ui/status'
import { Text } from '@/ui/text'
import { useTheme } from '@/ui/theme'
import {
  ALLOW_SETTLE_MS,
  approvalFingerprint,
  argsPresentation,
  awaitsDecision,
  canGrantChoice,
  choicesOf,
  displayField,
  outcomeOf,
  toneOf,
  type Approval,
  type Choice,
} from './approval'

type Local =
  | { phase: 'idle' }
  | { phase: 'sending'; label: string }
  /** Theorem accepted the decision; the run has not confirmed it yet. */
  | { phase: 'accepted'; label: string }
  | { phase: 'failed'; message: string }

function NativeVisibleBlocks({
  blocks,
  variant,
}: {
  blocks: readonly VisibleTextBlock[]
  variant: 'strong' | 'code'
}) {
  const { palette } = useTheme()
  return (
    <>
      {blocks.map((block, blockIndex) => (
        <Text key={blockIndex} variant={variant} selectable>
          {block.parts.map((part, partIndex) =>
            part.kind === 'code' ? (
              <Text
                key={partIndex}
                variant="code"
                tone="attention"
                style={[styles.codeMark, { backgroundColor: palette.raised }]}
              >
                {part.text}
              </Text>
            ) : (
              part.text
            ),
          )}
          {block.continuesToNext ? (
            <Text variant="code" tone="muted">
              {' '}
              ⟨line continues⟩
            </Text>
          ) : null}
        </Text>
      ))}
    </>
  )
}

/**
 * An approval is never queued offline or replayed on reconnect: it is sent
 * while the person watches, and a failure re-enables the choices. Pressing
 * the same choice again reuses its idempotency key, so a lost response cannot
 * become a second decision.
 */
export function ApprovalCard({
  approval,
  runId,
  argsText,
}: {
  approval: Approval
  runId: string | undefined
  argsText: string
}) {
  const { palette } = useTheme()
  const [local, setLocal] = useState<Local>({ phase: 'idle' })
  const keys = useRef(new Map<string, string>())
  const waiting = awaitsDecision(approval)

  const summaryBlocks = useMemo(
    () => visibleTextBlocks(withoutWrapPoints(approval.summary)),
    [approval.summary],
  )
  const args = useMemo(() => argsPresentation(argsText), [argsText])
  const fingerprint = useMemo(() => approvalFingerprint(approval, argsText), [approval, argsText])

  const [expandedFor, setExpandedFor] = useState<string | null>(null)
  const expanded = !args.truncated || expandedFor === fingerprint
  const [settledFor, setSettledFor] = useState<string | null>(null)
  const settleKey = `${fingerprint}:${expanded ? 'open' : 'closed'}`
  const settled = settledFor === settleKey

  // Allow stays off until the full request has been reachable on an active
  // screen for ALLOW_SETTLE_MS. Refusing always works at once.
  useEffect(() => {
    if (!waiting || !expanded || settled) return
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = () => {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
    }
    const start = () => {
      stop()
      if (AppState.currentState === 'active') {
        timer = setTimeout(() => {
          timer = undefined
          setSettledFor(settleKey)
        }, ALLOW_SETTLE_MS)
      }
    }
    start()
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') start()
      else stop()
    })
    return () => {
      stop()
      sub.remove()
    }
  }, [waiting, expanded, settled, settleKey])

  const allowReady = canGrantChoice({
    waiting,
    truncated: args.truncated,
    expanded,
    settled,
    sending: local.phase === 'sending',
  })

  const decide = async (label: string, choice: Choice, grants: boolean) => {
    if (grants && !allowReady) return
    if (!runId) {
      setLocal({ phase: 'failed', message: 'This approval belongs to a run that is no longer live.' })
      return
    }
    const id = 'optionId' in choice ? choice.optionId : choice.decision
    let key = keys.current.get(id)
    if (!key) keys.current.set(id, (key = Crypto.randomUUID()))
    setLocal({ phase: 'sending', label })
    try {
      await mutate(key, (headers) =>
        theorem().chat.runs.command({
          runId,
          command: 'approval',
          approvalId: approval.approvalId,
          toolCallId: approval.toolCallId,
          ...choice,
          ...headers,
        }),
      )
      setLocal({ phase: 'accepted', label })
    } catch (error) {
      setLocal({ phase: 'failed', message: describeError(error) })
    }
  }

  const status = !waiting ? (
    <StatusLabel tone={toneOf(approval)} label={outcomeOf(approval)} />
  ) : local.phase === 'sending' ? (
    <StatusLabel tone="live" label={`Sending: ${local.label}`} />
  ) : local.phase === 'accepted' ? (
    <StatusLabel tone="live" label={`${local.label} accepted, waiting for the run to confirm`} />
  ) : (
    <StatusLabel tone="attention" label="Needs your decision" />
  )

  return (
    <View
      style={[styles.card, { backgroundColor: palette.raised, borderColor: palette.lineControl }]}
    >
      {status}
      <NativeVisibleBlocks blocks={summaryBlocks} variant="strong" />
      <Text variant="meta" tone="muted" selectable>
        {displayField(approval.toolName)} · risk: {displayField(approval.risk.replace(/_/g, ' '))}
      </Text>
      {argsText ? (
        <View style={[styles.args, { backgroundColor: palette.neutral }]}>
          {expanded ? (
            <NativeVisibleBlocks blocks={args.blocks} variant="code" />
          ) : (
            <Text variant="code" selectable>
              {args.preview}
            </Text>
          )}
          {args.truncated ? (
            <View style={styles.argsFooter}>
              {!expanded && args.hiddenNote ? (
                <Text variant="label" tone="attention">
                  {args.hiddenNote}
                </Text>
              ) : null}
              <Button
                label={
                  expanded
                    ? 'Show fewer lines'
                    : args.totalLines > 1
                      ? `Show full arguments (${args.totalLines} lines)`
                      : 'Show full arguments'
                }
                variant="quiet"
                onPress={() => setExpandedFor(expanded ? null : fingerprint)}
              />
            </View>
          ) : null}
        </View>
      ) : null}
      {waiting && local.phase !== 'accepted' ? (
        <View style={styles.choices}>
          {choicesOf(approval).map(({ id, label, choice, grants }) => (
            <Button
              key={id}
              label={label}
              variant={grants ? 'primary' : 'secondary'}
              busy={local.phase === 'sending' && local.label === label}
              disabled={grants ? !allowReady : local.phase === 'sending'}
              onPress={() => void decide(label, choice, grants)}
            />
          ))}
        </View>
      ) : null}
      {local.phase === 'failed' ? (
        <Text variant="label" tone="error" accessibilityRole="alert">
          {local.message}
        </Text>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  card: {
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    marginVertical: space.sm,
  },
  args: { padding: space.sm, borderRadius: radius.control, gap: space.sm },
  argsFooter: { gap: space.xs, alignItems: 'flex-start' },
  codeMark: { borderRadius: 4 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
})
