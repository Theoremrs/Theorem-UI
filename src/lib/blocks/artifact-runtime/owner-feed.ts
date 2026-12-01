// SOURCING: none: the host's half of IMP-COR-013 (CON-05). The owner's feed
// numbers its events by position, and positions only grow: they are not
// contiguous, so a missed event cannot be seen by counting. A live stream
// (an SSE channel, a collaboration socket) can drop events without saying so
// and reconnects without saying what it missed. This follower never decides
// "nothing changed" from silence: only the owner's own answer to a read from
// the cursor can. This file is not part of the @theorem/runtime library bundle.
import type { EventCursor, OwnerEvent } from './context'
import { isIntegerText } from './values'
import type { IntegerText } from './types'

/** One page of the owner's feed. `more`: the owner has events past this page. */
export interface FeedPage {
  events: Array<OwnerEvent>
  more: boolean
}

export interface OwnerFeed {
  readonly feed: string
  /** Events after `after`, in order, at most `limit`. */
  read(after: IntegerText, limit: number): Promise<FeedPage>
}

/**
 * Why a follower cannot say it is current. `start`: it has not read yet.
 * `disconnected` / `resynced`: the live stream dropped or reconnected, so
 * events may have been missed. `unsequenced_receipt`: an edit committed
 * without telling its owner position. `expected_event_pending`: an event was
 * announced (live or by a receipt) that the feed has not delivered yet.
 * `expected_event_missing`: a receipt announced an event at a position the
 * feed passed without delivering it: the receipt and the owner disagree.
 */
export type UnverifiedReason =
  | 'start'
  | 'disconnected'
  | 'resynced'
  | 'unsequenced_receipt'
  | 'expected_event_pending'
  | 'expected_event_missing'

export type FollowerStanding =
  | { kind: 'current'; cursor: EventCursor }
  | { kind: 'unverified'; cursor: EventCursor; reasons: Array<UnverifiedReason> }

/** The owner's feed broke its own contract: a page that is out of order, or that says more with nothing in it. */
export class FeedViolation extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FeedViolation'
  }
}

export interface FollowerOptions {
  /** Where this holder had read to, as it kept it. It still has to catch up once before it is current. */
  after?: IntegerText
  pageSize?: number
  /**
   * Takes each page's events before the cursor moves past them. When it
   * throws the cursor stays, and the same events are delivered again.
   */
  apply?: (events: ReadonlyArray<OwnerEvent>) => void | Promise<void>
}

/**
 * A holder's place in one owner feed. Live events and receipts only tell it
 * that something happened (`expect`); the cursor moves only when the owner's
 * feed has been read from it. A follower is `current` only after a read that
 * ended with the owner saying nothing more remains, with nothing announced
 * that the feed has not yet delivered and no disconnect since the read began.
 */
export class OwnerFeedFollower {
  private after: bigint
  private readonly pageSize: number
  private readonly apply?: FollowerOptions['apply']
  private readonly reasons = new Set<UnverifiedReason>(['start'])
  private readonly expected = new Set<bigint>()
  /** Counts the events that may have been missed, so a disconnect during a read is not forgotten by it. */
  private breaks = 0
  private reading?: Promise<FollowerStanding>

  constructor(
    private readonly feed: OwnerFeed,
    options: FollowerOptions = {},
  ) {
    this.after = BigInt(options.after ?? '0')
    this.pageSize = Math.max(1, Math.min(200, options.pageSize ?? 100))
    this.apply = options.apply
  }

  get cursor(): EventCursor {
    return { feed: this.feed.feed, after: String(this.after) }
  }

  get standing(): FollowerStanding {
    const reasons = [...this.reasons]
    if (this.expected.size > 0) reasons.push('expected_event_pending')
    return reasons.length === 0
      ? { kind: 'current', cursor: this.cursor }
      : { kind: 'unverified', cursor: this.cursor, reasons }
  }

  /** The live stream dropped. */
  disconnected(): void {
    this.breaks++
    this.reasons.add('disconnected')
  }

  /** The live stream reconnected: whatever it did not deliver in between is unknown. */
  resynced(): void {
    this.breaks++
    this.reasons.add('resynced')
  }

  /** Something at `sequence` happened, as a live event or a receipt says; the feed has to deliver it. */
  expect(sequence: IntegerText): void {
    const position = BigInt(sequence)
    if (position > this.after) this.expected.add(position)
  }

  /** An edit committed and its owner position is not known: the follower cannot say it has seen it. */
  unsequenced(): void {
    this.breaks++
    this.reasons.add('unsequenced_receipt')
  }

  /**
   * Reads the feed from the cursor to the end the owner reports. Concurrent
   * calls share one read. A read that fails leaves the cursor and the
   * follower's doubts as they were and throws.
   */
  catchUp(): Promise<FollowerStanding> {
    this.reading ??= this.read().finally(() => {
      this.reading = undefined
    })
    return this.reading
  }

  private async read(): Promise<FollowerStanding> {
    const brokenAt = this.breaks
    let after = this.after
    for (;;) {
      const page = await this.feed.read(String(after), this.pageSize)
      let last = after
      for (const event of page.events) {
        if (!isIntegerText(event.sequence) || event.feed !== this.feed.feed)
          throw new FeedViolation('The owner delivered an event that is not on this feed')
        const position = BigInt(event.sequence)
        if (position <= last) throw new FeedViolation('The owner delivered events out of order')
        last = position
      }
      if (page.events.length > 0) await this.apply?.(page.events)
      // Delivered and taken: what was announced at these positions has arrived.
      for (const event of page.events) this.expected.delete(BigInt(event.sequence))
      after = last
      this.after = after
      if (!page.more) break
      if (page.events.length === 0) throw new FeedViolation('The owner said more remains and delivered nothing')
    }
    // The owner answered from the cursor with nothing more. What was announced at or before it and did not arrive was never there.
    for (const position of [...this.expected]) {
      if (position > after) continue
      this.expected.delete(position)
      this.reasons.add('expected_event_missing')
    }
    if (this.breaks === brokenAt) {
      this.reasons.delete('start')
      this.reasons.delete('disconnected')
      this.reasons.delete('resynced')
      this.reasons.delete('unsequenced_receipt')
    } else {
      this.reasons.delete('start')
    }
    return this.standing
  }
}
