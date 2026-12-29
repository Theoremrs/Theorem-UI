// SOURCING: Local nonpersonal reading reference fixtures for ChatShell stories.
// Provenance is documented ONLY in source comments below (never rendered on screen):
//   - [VERBATIM EXCERPT]: exact supplied wording from the reading review brief
//   - [RECONSTRUCTED DIAGRAM]: real Mermaid flowchart reconstructed from the described topology
//   - [SYNTHETIC CONTINUATION]: local nonpersonal prompt/continuation for streaming, narration (>4,000 chars), math/code, long draft, and casual scenes
import type { Theorem } from '@/lib/theorem/client'
import type { Organization, ThreadEntry } from '@/lib/theorem/organization'
import { organizationFixture } from './organization'
import { codingMessages, evidenceMessages } from './responses'
import { message } from './thread'

const MINUTE = 60_000

// [VERBATIM EXCERPT] Follow-up draft placed in the composer beneath the primary assistant reply.
export const REPO_INTEGRATION_FOLLOWUP_DRAFT =
  "I really like the programming by demonstration idea. Let's turn all of this into a spec with acceptance tests, including all five repos and how they integrate with what we've already built."

// [RECONSTRUCTED DIAGRAM] Visible portion of the inline flowchart reconstructed as Mermaid:
// Observed agent executions and Receipts and outcomes -> Trace mining -> Candidate procedure -> Replay and counterexample testing.
// Human-authored logic, Model-generated programs, and Replay and counterexample testing -> Compute Offload logical IR.
export const REPO_INTEGRATION_MERMAID = `\`\`\`mermaid
flowchart TD
  obs("Observed agent executions") --> mine("Trace mining")
  rec("Receipts and outcomes") --> mine
  mine --> cand("Candidate procedure")
  cand --> replay("Replay and counterexample testing")
  human("Human-authored logic") --> ir("Compute Offload logical IR")
  model("Model-generated programs") --> ir
  replay --> ir
\`\`\``

// [VERBATIM EXCERPT] Original reply excerpt directly following the inline flowchart.
export const REPO_INTEGRATION_PROSE_EXCERPT = `This is where our recent conversation about making Compute Offload a genuine logical compiler becomes especially relevant.

It would have three different ways of acquiring programs.

1. Someone writes a program.
2. A model generates a program.
3. The environment discovers a program through observation.

All three could produce the same intermediate representation.

### Where I would go further than skillc

skillc has a fairly fundamental limitation. Its miner can tell that two values are related because they happen to be identical.

Imagine every repository examined during training belongs to an organization whose name also matches its owner's name.

The miner could learn an incorrect relationship between those fields and still pass every historical replay.

Theorem should preserve actual producer-consumer relationships where possible, retain unsuccessful executions, and actively search for examples that distinguish competing explanations.`

export const REPO_INTEGRATION_REPLY = `${REPO_INTEGRATION_MERMAID}\n\n${REPO_INTEGRATION_PROSE_EXCERPT}`

// [SYNTHETIC CONTINUATION] Neutral opening prompt preceding the supplied reply.
const REPO_INTEGRATION_OPENING_PROMPT =
  'How should program discovery fit alongside hand-written and model-generated procedures in Compute Offload?'

// [VERBATIM EXCERPT] Second exchange user message.
export const EXPLANATORY_UI_USER_MESSAGE =
  "I am genuinely curious why that explanatory UI happens. I've actually never seen anybody else talk about this particular issue, and I've looked for it. It happens so much that I'm kind of curious if maybe there's something in my setup that's asking agents to make these things literal?"

// [VERBATIM EXCERPTS + HISTORICAL TABLE + JSX EXAMPLE + INLINE REFERENCE]
// Verbatim sentences:
//   1. "Every single settings row in the existing frontend had a description."
//   2. "Both components make descriptions optional."
//   3. "The component structure supplies the sentence's purpose. The specification supplies its vocabulary."
// Surrounding connective sentences are minimal [SYNTHETIC CONTINUATION] prose to form a coherent reading passage.
export const EXPLANATORY_UI_ASSISTANT_REPLY = `Your local components and specifications are teaching the model that an ordinary control is unfinished until a sentence underneath explains it.

Every single settings row in the existing frontend had a description.

| Component | Rows with descriptions |
| --- | --- |
| \`SettingsRow\` | 44 of 44 |
| \`SettingsSection\` | 34 of 47 |

Both components make descriptions optional. When an agent inspects existing pages before adding a setting, however, it sees forty-four consecutive examples that restate the control right beside it:

\`\`\`tsx
<SettingsRow title="Theme" description="Light, dark, or whatever the system uses." />
\`\`\`

The component structure supplies the sentence's purpose. The specification supplies its vocabulary. Once an optional \`description\` prop is paired with dense architectural terms in a handoff, the model dutifully translates internal specification nouns into subtitle copy — the exact failure mode examined in [https://github.com/artouc/stop-describing-ui](https://github.com/artouc/stop-describing-ui).

Defaulting ordinary settings to label and control breaks that habit at the source, leaving secondary text for non-obvious consequences, warnings, and irreversible actions.`

// [SYNTHETIC CONTINUATION] Long formatted draft in composer for testing continuous workspace growth without a nested scroller.
export const LONG_FORMATTED_COMPOSER_DRAFT = `## Repository integration specification

Let's structure the specification around deterministic intermediate representation equivalence and counterexample-guided mining across all five repositories.

1. **Trace capture & provenance** — record explicit producer-consumer edges on every tool boundary rather than inferring dataflow from string equality.
2. **Negative execution retention** — keep failed and cancelled runs in the mining corpus so candidate procedures learn guards from real boundary failures.
3. **Discriminating replay** — synthesize inputs where coincidental equalities diverge (for example, \`org.login !== owner.login\` and \`branch.base !== branch.default\`).
4. **Logical IR lowering** — verify that hand-authored rules, model-emitted plans, and mined traces normalize to identical typed IR graphs.
5. **Cross-repository acceptance suite** — run end-to-end replay checks across runtime, compiler, storage, harness, and workspace packages before promoting any mined procedure.

\`\`\`ts
interface ProducerEdge {
  readonly sourceStepId: string
  readonly outputPath: readonly string[]
  readonly targetStepId: string
  readonly inputParam: string
}
\`\`\`

Please draft the concrete acceptance matrix for each repository next, starting with the IR schema invariants and replay counterexample generator.`

// [SYNTHETIC CONTINUATION] Code, diff, and mathematical reading passage.
const CODE_AND_MATH_USER_PROMPT =
  'Show the continuous-curvature corner inset relation alongside the two-dimensional contrast repair clamp.'

const CODE_AND_MATH_REPLY = `For a superellipse surface of exponent $n \\ge 2$ and outer radius $R$, offsetting inward by padding $d$ changes curvature continuously along the diagonal rather than concentrically as a circular arc does.

$$
R_{\\text{inner}} = \\max\\!\\left(0,\\; R - d \\cdot 2^{1/n - 1/2}\\right), \\qquad \\alpha(x, y) = \\min\\left\\{a \\in [0, 1] \\;\\middle|\\; \\frac{L_{\\max}(F, B_a(x, y)) + 0.05}{L_{\\min}(F, B_a(x, y)) + 0.05} \\ge C_{\\text{target}}\\right\\}
$$

After smoothing $\\alpha_{\\text{req}}(x, y)$ spatially with a separable Gaussian kernel $G_\\sigma$, clamping pointwise from below guarantees that softening the optical veil never drops local contrast beneath $C_{\\text{target}}$:

\`\`\`diff
- const smoothed = convolveHorizontal1D(worstColumnAlpha, sigma)
+ const dilated = chebyshevMaxDilate2D(requiredAlphaGrid, dilationRadius)
+ const blurred = gaussianBlurSeparable2D(dilated, sigma)
+ for (let i = 0; i < cellCount; i += 1) {
+   appliedAlpha[i] = Math.max(requiredAlphaGrid[i]!, blurred[i]!)
+ }
\`\`\`

Where the backdrop carries an asymmetric highlight in one corner, $(x, y)$ cells outside the bright lobe stay near $\\alpha_{\\min}$ while cells beneath the highlight rise smoothly to meet $C_{\\text{target}} \\ge 4.5$.`

// [SYNTHETIC CONTINUATION] >4,000-character architectural walkthrough beginning with the reconstructed diagram and verbatim excerpt, extended for queued multi-segment Read Aloud narration, inline diagram tracking, auto-follow, and seek verification.
export const NARRATED_LONG_REPLY = `${REPO_INTEGRATION_REPLY}

### Producer-consumer provenance across five repositories

To turn that observation principle into an executable specification, every value crossing a step boundary needs an explicit origin handle rather than a post-hoc value match. When a repository lookup produces an identifier, a branch ref, and an owner slug, the execution journal records three distinct typed slots. If a downstream step consumes the organization identifier, the trace points directly to slot one even when slot one and slot three carry identical strings throughout an entire project's history.

| Repository role | Emitted artifact | Invariant checked before promotion |
| --- | --- | --- |
| Execution harness | Structured trace journal with slot IDs | Every consumed input cites an upstream slot or explicit literal |
| Trace miner | Candidate procedure with symbolic bindings | Zero unresolved string-coincidence bindings remain |
| Counterexample engine | Mutated replay fixtures | Competing bindings fail on synthesized divergent inputs |
| Logical IR compiler | Canonical SSA-like workflow graph | Hand-written, model, and mined sources hash to equivalent IR |
| Workspace runtime | Sandboxed verification receipts | Deterministic replay passes under restricted capabilities |

### Retaining unsuccessful executions as guard boundaries

Most workflow miners discard failed runs as noise before clustering traces. In practice, unsuccessful executions carry the sharpest specification signal in the system. When an operation fails with a revision conflict, a missing capability grant, or an invalid state transition, the trace records the exact precondition boundary that a valid procedure must test or handle.

1. Failed precondition checks establish required guard clauses before side-effecting calls.
2. Cancelled or timed-out steps identify idempotency boundaries and cleanup obligations.
3. Recovered retries demonstrate which errors permit safe backoff versus immediate abort.

By pairing each successful trace cluster with nearest-neighbor failed runs, the candidate procedure learns explicit guard predicates rather than assuming happy-path inputs forever.

### Active counterexample synthesis

Once trace mining proposes a candidate graph, replay against historical logs is necessary but never sufficient. Historical logs reflect whatever conventions a team happened to follow last week. Counterexample testing deliberately perturbs every unconstrained equivalence class in the input space:

\`\`\`ts
export function synthesizeDiscriminatingFixtures(candidate: CandidateProcedure) {
  return candidate.coincidentalEqualities.map(({ leftPath, rightPath }) => ({
    caseId: \`diverge:\${leftPath.join('.')}!=\${rightPath.join('.')}\`,
    mutate: (seed: ReplayInput) =>
      withDistinctValidValues(seed, leftPath, rightPath),
  }))
}
\`\`\`

Whenever two candidate explanations both satisfy historical replay, the counterexample runner constructs a valid fixture where the two candidate bindings evaluate to different values. Running that probe in an isolated sandbox immediately separates genuine dataflow from accidental correlation.

### Convergence on Compute Offload logical IR

Because hand-authored programs, model-generated procedures, and mined candidates all lower into the same Compute Offload logical IR, verification tooling only needs to be built once. Dead-step elimination, capability-scope inference, deterministic replay hashing, and human review diffs operate uniformly across all three acquisition paths. A person can start from an observed trace, inspect the lowered procedure in readable form, tighten a guard by hand, and run the same acceptance suite without switching representations.`

// [SYNTHETIC CONTINUATION] Short everyday casual exchange.
const CASUAL_USER_PROMPT =
  'Can we keep Friday afternoon clear for reading through the compiler draft end to end?'

const CASUAL_ASSISTANT_REPLY = `Friday afternoon works well for a quiet pass. Blocking two uninterrupted hours gives enough room to read the full specification from top to bottom, check the replay examples against the diagram, and note any sections that feel heavier than they need to be before opening implementation tasks.`

// [SYNTHETIC CONTINUATION] Streamed response chunks when sending a follow-up in a reading story:
// streams prose, an inline Mermaid diagram whose fence closes mid-stream, and trailing acceptance criteria.
export const STREAMED_SPEC_REPLY_STEPS: readonly string[] = [
  'Here is the five-repository acceptance architecture built around explicit producer-consumer provenance.\n\n```mermaid\nflowchart LR\n  trace("Trace journal") --> ',
  'Here is the five-repository acceptance architecture built around explicit producer-consumer provenance.\n\n```mermaid\nflowchart LR\n  trace("Trace journal") --> miner("Provenance miner")\n  failures("Failed runs") --> miner\n  miner --> probe("Counterexample probe")\n  probe --> ir("Logical IR")',
  'Here is the five-repository acceptance architecture built around explicit producer-consumer provenance.\n\n```mermaid\nflowchart LR\n  trace("Trace journal") --> miner("Provenance miner")\n  failures("Failed runs") --> miner\n  miner --> probe("Counterexample probe")\n  probe --> ir("Logical IR")\n```\n\n### Acceptance criteria across the five repositories\n\n',
  'Here is the five-repository acceptance architecture built around explicit producer-consumer provenance.\n\n```mermaid\nflowchart LR\n  trace("Trace journal") --> miner("Provenance miner")\n  failures("Failed runs") --> miner\n  miner --> probe("Counterexample probe")\n  probe --> ir("Logical IR")\n```\n\n### Acceptance criteria across the five repositories\n\n1. **Harness journal** — every tool output carries an immutable slot identifier.\n2. **Trace miner** — rejects bindings backed only by value equality when provenance disagrees.\n',
  'Here is the five-repository acceptance architecture built around explicit producer-consumer provenance.\n\n```mermaid\nflowchart LR\n  trace("Trace journal") --> miner("Provenance miner")\n  failures("Failed runs") --> miner\n  miner --> probe("Counterexample probe")\n  probe --> ir("Logical IR")\n```\n\n### Acceptance criteria across the five repositories\n\n1. **Harness journal** — every tool output carries an immutable slot identifier.\n2. **Trace miner** — rejects bindings backed only by value equality when provenance disagrees.\n3. **Counterexample runner** — synthesizes divergent organization/owner fixtures before promotion.\n4. **Logical IR compiler** — proves structural equivalence across authored, generated, and mined programs.\n5. **Runtime verifier** — replays successful and failed boundary cases deterministically.',
]

export type ReadingSceneId =
  | 'strategy'
  | 'explanatory-ui'
  | 'citations'
  | 'code-math'
  | 'long-draft'
  | 'narrated-long'
  | 'casual'

export const READING_THREAD_IDS: Record<ReadingSceneId, string> = {
  strategy: 'thread-repo-integration',
  'explanatory-ui': 'thread-explanatory-ui',
  citations: 'thread-citations',
  'code-math': 'thread-code-math',
  'long-draft': 'thread-repo-integration',
  'narrated-long': 'thread-narrated-long',
  casual: 'thread-casual',
}

function rebindThread(messages: Theorem.Message[], threadId: string): Theorem.Message[] {
  return messages.map((msg) => ({ ...msg, threadId }))
}

export function readingThreadMessages(threadId: string, now: number): Theorem.Message[] | undefined {
  switch (threadId) {
    case 'thread-repo-integration':
      return [
        {
          ...message('msg-repo-ask', 'user', REPO_INTEGRATION_OPENING_PROMPT, now - 14 * MINUTE),
          threadId,
        },
        {
          ...message('msg-repo-reply', 'assistant', REPO_INTEGRATION_REPLY, now - 13 * MINUTE),
          threadId,
        },
      ]
    case 'thread-explanatory-ui':
      return [
        {
          ...message('msg-ui-ask', 'user', EXPLANATORY_UI_USER_MESSAGE, now - 9 * MINUTE),
          threadId,
        },
        {
          ...message('msg-ui-reply', 'assistant', EXPLANATORY_UI_ASSISTANT_REPLY, now - 8 * MINUTE),
          threadId,
        },
      ]
    case 'thread-citations':
      return rebindThread(evidenceMessages(), threadId)
    case 'thread-code-math':
      return [
        {
          ...message('msg-math-ask', 'user', CODE_AND_MATH_USER_PROMPT, now - 22 * MINUTE),
          threadId,
        },
        {
          ...message('msg-math-reply', 'assistant', CODE_AND_MATH_REPLY, now - 21 * MINUTE),
          threadId,
        },
      ]
    case 'thread-narrated-long':
      return [
        {
          ...message('msg-narrated-ask', 'user', REPO_INTEGRATION_OPENING_PROMPT, now - 30 * MINUTE),
          threadId,
        },
        {
          ...message('msg-narrated-reply', 'assistant', NARRATED_LONG_REPLY, now - 28 * MINUTE),
          threadId,
        },
      ]
    case 'thread-casual':
      return [
        {
          ...message('msg-casual-ask', 'user', CASUAL_USER_PROMPT, now - 4 * MINUTE),
          threadId,
        },
        {
          ...message('msg-casual-reply', 'assistant', CASUAL_ASSISTANT_REPLY, now - 3 * MINUTE),
          threadId,
        },
      ]
    default:
      return undefined
  }
}

/**
 * Calm everyday workspace organization: adds the reading threads at the top of
 * the Theorem project and clears unrelated running/review/failed attention flags
 * so ordinary reading views open without Compare, error banners, or floating
 * background-agent activity boxes.
 */
export function calmOrganizationFixture(now: number): Organization {
  const base = organizationFixture(now)
  const makeReadingEntry = (
    threadId: string,
    title: string,
    minutesAgo: number,
    glyph: ThreadEntry['glyph'] = 'graph',
  ): ThreadEntry => ({
    threadId,
    title,
    homeProjectId: 'project-theorem',
    revision: 1,
    createdAtMs: now - (minutesAgo + 25) * MINUTE,
    lastMessageAtMs: now - minutesAgo * MINUTE,
    glyph,
    memberships: [
      {
        projectId: 'project-theorem',
        by: 'librarian',
        pinned: false,
        why: `Conversation on ${title.toLowerCase()}.`,
        atMs: now - (minutesAgo + 20) * MINUTE,
      },
    ],
    attention: { reasons: [], running: false },
  })

  const readingEntries: ThreadEntry[] = [
    makeReadingEntry('thread-repo-integration', 'Repository integration strategy', 13, 'graph'),
    makeReadingEntry('thread-explanatory-ui', 'Why explanatory UI happens', 8, 'layout'),
    makeReadingEntry('thread-citations', 'Retrieval latency notes', 18, 'stack'),
    makeReadingEntry('thread-code-math', 'Corner inset & optical veil', 21, 'code'),
    makeReadingEntry('thread-narrated-long', 'Logical IR walkthrough', 28, 'graph'),
    makeReadingEntry('thread-casual', 'Friday reading block', 3),
  ]

  const cleanedThreads = base.threads.map((entry) => ({
    ...entry,
    attention: { reasons: [], running: false },
  }))

  const projects = base.projects.map((proj) =>
    proj.projectId === 'project-theorem'
      ? {
          ...proj,
          threadCount: proj.threadCount + readingEntries.length,
          state: {
            text: '- Logical IR integration notes are ready to review.\n- Settings copy cleanup is next.',
            atMs: now - 8 * MINUTE,
            by: 'librarian' as const,
          },
        }
      : proj,
  )

  return {
    ...base,
    projects,
    threads: [...readingEntries, ...cleanedThreads],
  }
}

export { codingMessages }
