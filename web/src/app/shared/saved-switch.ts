import { computed, signal } from '@angular/core';
import { problemMessage } from '../api/problem';

/**
 * A switch that saves at once: it shows what was picked while it is asked about and while it saves,
 * and goes back when the change is refused, with why.
 */
export class SavedSwitch {
  private readonly picked = signal<boolean | null>(null);
  readonly on = computed(() => this.picked() ?? this.saved());
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);

  /**
   * @param saved the value the server holds
   * @param save sends a new one, and keeps what the server answers
   * @param refusals the page's own words of a refusal, by code or status
   */
  constructor(
    private readonly saved: () => boolean,
    private readonly save: (value: boolean) => Promise<unknown>,
    private readonly refusals: Readonly<Record<string, string>> = {
      'status:403': 'Only owners and admins change this setting.',
    },
  ) {}

  /** Shows a value that is asked about before it is saved. */
  pick(value: boolean): void {
    this.picked.set(value);
  }

  /** The question was closed without a yes: back to what is saved. */
  putBack(): void {
    if (!this.saving()) this.picked.set(null);
  }

  async turn(value: boolean): Promise<void> {
    if (this.saving()) return;
    this.picked.set(value);
    this.saving.set(true);
    this.error.set(null);
    try {
      await this.save(value);
    } catch (error) {
      this.error.set(problemMessage(error, this.refusals));
    } finally {
      this.picked.set(null);
      this.saving.set(false);
    }
  }
}
