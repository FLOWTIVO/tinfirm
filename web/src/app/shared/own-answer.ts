import { Injectable, signal } from '@angular/core';

/** A question the reader answers in their own words, in the message box. */
export interface OwnAnswerTo {
  readonly decisionId: string;
  readonly question: string;
  /** Sends the answer as the question's card does; whether the server took it. */
  readonly send: (text: string) => Promise<boolean>;
}

/**
 * Hands the message box of a conversation to a question's card (ADR-0145): "My own answer" in the
 * card, then the answer is written where everything else is, so that the page has one box to write
 * in. The conversation page provides it, its composer says when there is a box to hand over; a card
 * elsewhere (the inbox) finds none and keeps a box of its own.
 */
@Injectable()
export class OwnAnswer {
  /** There is a message box to write the answer in. */
  readonly available = signal(false);
  /** The question the box answers now; null while it takes messages. */
  readonly to = signal<OwnAnswerTo | null>(null);

  /** The box takes messages again, if it was this question's. */
  release(decisionId: string): void {
    if (this.to()?.decisionId === decisionId) this.to.set(null);
  }
}
