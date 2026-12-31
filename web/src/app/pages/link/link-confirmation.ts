import { computed, effect, resource, type Signal, signal } from '@angular/core';
import { problemMessage, toProblem } from '../../api/problem';
import type { LinkToken } from './link-token';

/** What a sign-in link's requests take. */
export interface LinkCall {
  readonly companyId: string;
  readonly body: { readonly token: string };
}

/** Whether the server settled the link by refusing: a lost connection or a 5xx did not. */
function refused(error: unknown): boolean {
  const { status } = toProblem(error);
  return status >= 400 && status < 500;
}

/**
 * How a sign-in link goes, for the chat's page and Gmail's: read what it links, then link on the
 * person's confirmation only, or decline. The token is forgotten once the link is settled: linked,
 * declined, or refused, which uses it up. Made in an injection context.
 */
export class LinkConfirmation<Asked, Linked> {
  /** Read once: the guard kept it from the fragment. */
  readonly token = computed(() => this.tokens.read(this.companyId()));

  /** What the link asks to link. */
  readonly asked = resource({
    params: () => this.call(),
    loader: ({ params }) => this.requests.read(params),
  });

  readonly linked = signal<Linked | null>(null);
  readonly declined = signal(false);
  readonly confirming = signal(false);
  /** Why the confirmation did not reach an answer: it can be sent again. */
  readonly error = signal<string | null>(null);

  /** A refusal of the confirmation, which used the link up. */
  private readonly confirmRefusal = signal<unknown>(null);
  /** The refusal of the read, or of the confirmation. */
  readonly refusal = computed(() => this.confirmRefusal() ?? this.asked.error() ?? null);
  readonly refusalCode = computed(() => toProblem(this.refusal()).code ?? null);

  constructor(
    private readonly companyId: Signal<string>,
    private readonly tokens: LinkToken,
    private readonly requests: {
      readonly read: (call: LinkCall) => Promise<Asked>;
      readonly confirm: (call: LinkCall) => Promise<Linked>;
    },
  ) {
    // A link the server refuses to read (expired, used, not this caller's) is forgotten at once.
    effect(() => {
      if (this.asked.error() && refused(this.asked.error())) this.tokens.forget(this.companyId());
    });
  }

  /** Links; true once it is. */
  async confirm(): Promise<boolean> {
    const call = this.call();
    if (!call || this.confirming()) return false;
    this.confirming.set(true);
    this.error.set(null);
    try {
      const linked = await this.requests.confirm(call);
      this.tokens.forget(call.companyId);
      this.linked.set(linked);
      return true;
    } catch (error) {
      // Every refusal but a lost connection used the link up (the server consumes it whatever).
      if (refused(error)) {
        this.tokens.forget(call.companyId);
        this.confirmRefusal.set(error);
      } else {
        this.error.set(problemMessage(error));
      }
      return false;
    } finally {
      this.confirming.set(false);
    }
  }

  decline(): void {
    this.tokens.forget(this.companyId());
    this.declined.set(true);
  }

  private call(): LinkCall | undefined {
    const token = this.token();
    return token ? { companyId: this.companyId(), body: { token } } : undefined;
  }
}
