// SOURCING: react-native Alert and View; host.ts (checkIntentOutcome, resendStoredIntent); the
// checkout scheduler. No upstream file: T3 retries through its own server and has no such state.
//
// The "Not confirmed" list: each journaled write without a definite answer, with "Check outcome"
// (reads the host's receipt, or GitHub's state for a pull request; never sends) and an explicit
// "Send again" under the same operation id and the stored request.
import { Alert, View } from 'react-native'
import { describeError } from '@/lib/theorem'
import { space } from '@/theme/tokens'
import { Button } from '@/ui/button'
import { Row } from '@/ui/row'
import { Section } from '@/ui/screen'
import { type GitHost, checkIntentOutcome, resendStoredIntent } from './host'
import { isPrOperation } from './pr-wire'
import { gitScheduler } from './scheduler'
import { type ScmIntent, describeIntent } from './scm-intents'

export function UnconfirmedIntents({
  intents,
  host,
  schedulerKey,
  busy,
  onSettled,
  onError,
}: {
  intents: readonly ScmIntent[]
  host: GitHost | undefined
  schedulerKey: string
  busy: boolean
  onSettled: (intent: ScmIntent) => void
  onError: (message: string) => void
}) {
  if (!intents.length) return null
  // A pull-request write goes to Theorem, not the workspace host, so it does not wait for one.
  const reachable = (intent: ScmIntent) => isPrOperation(intent.operation) || host !== undefined

  const check = (intent: ScmIntent) => void checkIntentOutcome(intent, host).then(onSettled, (error: unknown) => onError(describeError(error)))

  const sendAgain = (intent: ScmIntent) =>
    Alert.alert(
      'Send the same request again?',
      isPrOperation(intent.operation)
        ? 'It goes with the same key and the same details. Theorem looks GitHub up first and writes only if nothing is there, so it never happens twice.'
        : 'It goes with the same operation id and the same reviewed details, so the host can return the recorded outcome instead of repeating it.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Send again',
          onPress: () =>
            void gitScheduler.run(schedulerKey, 'Send again', () => resendStoredIntent(intent, host)).then(onSettled, (error: unknown) => onError(describeError(error))),
        },
      ],
    )

  return (
    <Section title="Not confirmed">
      {intents.map((intent) => (
        <View key={intent.operationId}>
          <Row wrap title={describeIntent(intent)} detail={`Operation ${intent.operationId.slice(0, 8)}`} detailTone="attention" />
          <View style={{ flexDirection: 'row', gap: space.sm, padding: space.md }}>
            <Button label="Check outcome" onPress={() => check(intent)} disabled={!reachable(intent)} />
            <Button label="Send again" variant="quiet" onPress={() => sendAgain(intent)} disabled={!reachable(intent) || busy} />
          </View>
        </View>
      ))}
    </Section>
  )
}
