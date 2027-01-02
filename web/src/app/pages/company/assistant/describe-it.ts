import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  resource,
  signal,
} from '@angular/core';
import { Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideSparkles } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmTextarea } from '@spartan-ng/helm/textarea';
import { Api } from '../../../api/generated/api';
import { getAssistant } from '../../../api/generated/functions';
import type { AssistantSettings } from '../../../api/generated/models';
import { CurrentCompany } from '../../../core/current-company';

/** What the Setup assistant can draft where something new is made. */
export type Drafts = 'trigger' | 'agent' | 'system';

const EXAMPLES: Record<Drafts, string> = {
  trigger: 'When a bug is created in HELP, set its priority and say why in a comment',
  agent: 'Reads a new bug, finds the code it is about and says what is likely wrong',
  system: 'Our Jira, for reading and commenting on issues',
};

const ASKS: Record<Drafts, string> = {
  trigger: 'Draft a trigger for me:',
  agent: 'Draft an agent for me:',
  system: 'Help me add a system:',
};

/** Whether a conversation with the company's Setup assistant can start now (ADR-0127). */
export function canAsk(settings: AssistantSettings | null | undefined): boolean {
  return (
    !!settings?.agentId &&
    settings.state !== 'OFF' &&
    settings.state !== 'NO_AGENT' &&
    settings.dailyCapUsd !== 0
  );
}

/**
 * The first choice where something new is made (ADR-0146): say it in words, and the Setup assistant
 * drafts it (ADR-0127). It opens a conversation with the assistant whose first message is ready to
 * send. Not shown while the company has no assistant to ask.
 */
@Component({
  selector: 'app-describe-it',
  imports: [NgIcon, HlmButton, HlmTextarea],
  providers: [provideIcons({ lucideSparkles })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block empty:hidden' },
  template: `
    @if (shown()) {
      <form
        class="bg-card border-primary flex flex-col gap-2.5 rounded-[18px] border p-3.5"
        data-testid="describe-it"
        (submit)="ask($event)"
      >
        <label class="flex items-center gap-2 text-sm font-semibold" for="describe-it-text">
          <ng-icon name="lucideSparkles" class="text-primary text-lg" aria-hidden="true" />
          Describe it, the Setup assistant drafts it
        </label>
        <textarea
          hlmTextarea
          id="describe-it-text"
          class="min-h-20 resize-none"
          rows="3"
          maxlength="4000"
          [placeholder]="example()"
          [value]="text()"
          (input)="text.set($any($event.target).value)"
        ></textarea>
        <button
          hlmBtn
          type="submit"
          class="max-md:h-11 md:self-start"
          data-testid="draft-it"
          [disabled]="!text().trim()"
        >
          Draft it
        </button>
      </form>
    }
  `,
})
export class DescribeIt {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly current = inject(CurrentCompany);

  readonly drafts = input.required<Drafts>();

  protected readonly text = signal('');
  protected readonly example = computed(() => EXAMPLES[this.drafts()]);

  private readonly settings = resource({
    params: () => this.current.id(),
    loader: ({ params: companyId }) => this.api.invoke(getAssistant, { companyId }),
  });
  private readonly assistant = computed(() =>
    this.settings.hasValue() ? this.settings.value() : null,
  );
  /** Silent when it cannot be asked: the other ways to make the thing stand under it. */
  readonly shown = computed(() => canAsk(this.assistant()));

  protected ask(event: Event): void {
    event.preventDefault();
    const agentId = this.assistant()?.agentId;
    const text = this.text().trim();
    if (!agentId || !text) return;
    void this.router.navigate(['/c', this.current.id(), 'conversations', 'new'], {
      queryParams: { agentId, prompt: `${ASKS[this.drafts()]} ${text}` },
    });
  }
}
