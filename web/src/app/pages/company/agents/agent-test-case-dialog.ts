import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleAlert, lucideEye } from '@ng-icons/lucide';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmDialogImports } from '@spartan-ng/helm/dialog';
import { HlmFieldImports } from '@spartan-ng/helm/field';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { HlmTextarea } from '@spartan-ng/helm/textarea';
import { Api } from '../../../api/generated/api';
import { createAgentTestCase, updateAgentTestCase } from '../../../api/generated/functions';
import type { AgentTestCase } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { TEST_CASE_NAME_MAX, TEST_CASE_REQUEST_MAX } from './agent-test-view';

/** What the dialog saves: a request written here, a case that exists, or how a conversation began. */
export type TestCaseEdit =
  | { readonly kind: 'new' }
  | { readonly kind: 'change'; readonly testCase: AgentTestCase }
  | {
      readonly kind: 'conversation';
      readonly conversationId: string;
      /** The name it starts from: the conversation's title. */
      readonly name: string;
      /** The conversation is the reader's own, not a trigger's: they show their words to others. */
      readonly personal: boolean;
    };

/**
 * Saves a test case of an agent (ADR-0138): its name, and for one written here its request. A case
 * saved from a conversation keeps no copy: it reads how the conversation began each time, so its
 * words are not edited here, and the dialog says who reads them from then on.
 */
@Component({
  selector: 'app-agent-test-case-dialog',
  imports: [
    NgIcon,
    HlmAlertImports,
    HlmButton,
    HlmDialogImports,
    HlmFieldImports,
    HlmInput,
    HlmSpinner,
    HlmTextarea,
  ],
  providers: [provideIcons({ lucideCircleAlert, lucideEye })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <hlm-dialog [state]="edit() ? 'open' : 'closed'" (closed)="closed.emit()">
      <hlm-dialog-content
        *hlmDialogPortal="let ctx"
        class="max-h-[92svh] overflow-y-auto sm:max-w-lg"
        data-testid="test-case-dialog"
      >
        <hlm-dialog-header>
          <h2 hlmDialogTitle>{{ heading() }}</h2>
          <p hlmDialogDescription>{{ description() }}</p>
        </hlm-dialog-header>
        <form id="test-case-form" class="flex flex-col gap-4" novalidate (submit)="save($event)">
          @if (error(); as message) {
            <div hlmAlert variant="destructive" role="alert" data-testid="test-case-error">
              <ng-icon name="lucideCircleAlert" aria-hidden="true" />
              <p hlmAlertDescription>{{ message }}</p>
            </div>
          }
          <div hlmField>
            <label hlmFieldLabel for="test-case-name">Name</label>
            <input
              hlmInput
              id="test-case-name"
              autocomplete="off"
              placeholder="A bug without steps to reproduce"
              [attr.maxlength]="nameMax"
              [value]="name()"
              (input)="name.set($any($event.target).value)"
            />
            <p hlmFieldDescription>
              So you recognise it in the list. Unique among the agent’s cases.
            </p>
          </div>
          @if (writesRequest()) {
            <div hlmField>
              <label hlmFieldLabel for="test-case-request">What starts it</label>
              <textarea
                hlmTextarea
                id="test-case-request"
                rows="6"
                class="min-h-32"
                placeholder="What a person would write to the agent"
                [attr.maxlength]="requestMax"
                [value]="request()"
                (input)="request.set($any($event.target).value)"
              ></textarea>
              <p hlmFieldDescription>
                Everyone who edits the agent reads it. Do not write a password, a token or a key
                here.
              </p>
            </div>
          }
          @if (shares(); as text) {
            <p
              class="text-muted-foreground flex items-start gap-2 text-xs text-pretty"
              data-testid="test-case-shares"
            >
              <ng-icon name="lucideEye" class="mt-0.5 shrink-0" aria-hidden="true" />
              <span>{{ text }}</span>
            </p>
          }
        </form>
        <hlm-dialog-footer>
          <button hlmBtn variant="outline" type="button" hlmDialogClose>Cancel</button>
          <button
            hlmBtn
            type="submit"
            form="test-case-form"
            data-testid="test-case-save"
            [disabled]="busy() || !valid()"
          >
            @if (busy()) {
              <hlm-spinner aria-hidden="true" />
            }
            Save
          </button>
        </hlm-dialog-footer>
      </hlm-dialog-content>
    </hlm-dialog>
  `,
})
export class AgentTestCaseDialog {
  private readonly api = inject(Api);

  readonly companyId = input.required<string>();
  readonly agentId = input.required<string>();
  readonly agentName = input.required<string>();
  /** What to save; null closes the dialog. */
  readonly edit = input<TestCaseEdit | null>(null);

  readonly saved = output<AgentTestCase>();
  readonly closed = output<void>();

  protected readonly nameMax = TEST_CASE_NAME_MAX;
  protected readonly requestMax = TEST_CASE_REQUEST_MAX;
  protected readonly busy = signal(false);

  /** Each opening starts from what it edits. */
  protected readonly name = linkedSignal(() => {
    const edit = this.edit();
    if (edit?.kind === 'change') return edit.testCase.name;
    return edit?.kind === 'conversation' ? edit.name.trim().slice(0, TEST_CASE_NAME_MAX) : '';
  });
  protected readonly request = linkedSignal(() => {
    const edit = this.edit();
    return edit?.kind === 'change' ? edit.testCase.request : '';
  });
  protected readonly error = linkedSignal<TestCaseEdit | null, string | null>({
    source: this.edit,
    computation: () => null,
  });

  protected readonly writesRequest = computed(() => {
    const edit = this.edit();
    return edit?.kind === 'new' || (edit?.kind === 'change' && edit.testCase.source === 'WRITTEN');
  });
  protected readonly valid = computed(
    () => !!this.name().trim() && (!this.writesRequest() || !!this.request().trim()),
  );
  protected readonly heading = computed(() => {
    switch (this.edit()?.kind) {
      case 'conversation':
        return 'Save as a test case';
      case 'change':
        return 'Change the test case';
      default:
        return 'Write a test case';
    }
  });
  protected readonly description = computed(() => {
    const edit = this.edit();
    if (edit?.kind === 'conversation') {
      return `How this conversation began becomes a test case of ${this.agentName()}: whoever edits it can run it again on a changed agent and compare the results.`;
    }
    if (edit?.kind === 'change' && edit.testCase.source === 'CONVERSATION') {
      return 'Its words are those of the conversation it was saved from, so only its name changes here.';
    }
    return `A request that ${this.agentName()} should handle well, to run again on a changed agent.`;
  });
  /** Who reads a conversation's words from now on, before they are shown to them. */
  protected readonly shares = computed(() => {
    const edit = this.edit();
    if (edit?.kind !== 'conversation') return null;
    return `Everyone who edits ${this.agentName()} will read what started ${
      edit.personal ? 'your conversation' : 'this conversation'
    } and what its first turn answered and wrote. Nothing after the first turn is shown, and its files are not part of the test. The case goes when the conversation’s content is removed, or when you delete the case.`;
  });

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const edit = this.edit();
    if (!edit || this.busy() || !this.valid()) return;
    this.busy.set(true);
    this.error.set(null);
    const at = { companyId: this.companyId(), agentId: this.agentId() };
    const name = this.name().trim();
    try {
      let saved: AgentTestCase;
      if (edit.kind === 'change') {
        const { testCase } = edit;
        saved = await this.api.invoke(updateAgentTestCase, {
          ...at,
          testCaseId: testCase.id,
          body: {
            ...(name === testCase.name ? {} : { name }),
            ...(this.writesRequest() && this.request() !== testCase.request
              ? { request: this.request() }
              : {}),
          },
        });
      } else {
        saved = await this.api.invoke(createAgentTestCase, {
          ...at,
          body:
            edit.kind === 'conversation'
              ? { name, conversationId: edit.conversationId }
              : { name, request: this.request() },
        });
      }
      this.saved.emit(saved);
      this.closed.emit();
    } catch (error) {
      this.error.set(
        problemMessage(error, {
          TURN_ACTIVE: 'The conversation’s first turn still runs. Save it once the turn has ended.',
        }),
      );
    } finally {
      this.busy.set(false);
    }
  }
}
