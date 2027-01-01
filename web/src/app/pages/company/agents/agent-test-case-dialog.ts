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
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { HlmTextarea } from '@spartan-ng/helm/textarea';
import { Api } from '../../../api/generated/api';
import { createAgentTestCase, updateAgentTestCase } from '../../../api/generated/functions';
import type { AgentTestCase } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { ErrorAlert } from '../../../shared/error-alert';
import { Field } from '../../../shared/place/fields';
import { Notice } from '../../../shared/place/notice';
import { PANEL } from '../../../shared/place/panel';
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
  imports: [HlmButton, HlmInput, HlmSpinner, HlmTextarea, ErrorAlert, Field, Notice, ...PANEL],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      testId="test-case-dialog"
      [heading]="heading()"
      [open]="!!edit()"
      (closed)="closed.emit()"
    >
      <form id="test-case-form" class="flex flex-col gap-4" novalidate (submit)="save($event)">
        <app-error-alert class="empty:hidden" [message]="error()" testId="test-case-error" />
        <app-field
          name="Name"
          for="test-case-name"
          hint="Unique among the agent’s cases."
          hintId="test-case-name-hint"
        >
          <input
            hlmInput
            id="test-case-name"
            class="w-full"
            autocomplete="off"
            placeholder="A bug without steps to reproduce"
            aria-describedby="test-case-name-hint"
            [attr.maxlength]="nameMax"
            [value]="name()"
            (input)="name.set($any($event.target).value)"
          />
        </app-field>
        @if (writesRequest()) {
          <app-field
            name="What starts it"
            for="test-case-request"
            hint="Everyone who edits the agent reads it. No passwords or keys."
            hintId="test-case-request-hint"
          >
            <textarea
              hlmTextarea
              id="test-case-request"
              rows="6"
              class="max-h-80 min-h-32 w-full"
              placeholder="What a person would write to the agent"
              aria-describedby="test-case-request-hint"
              [attr.maxlength]="requestMax"
              [value]="request()"
              (input)="request.set($any($event.target).value)"
            ></textarea>
          </app-field>
        }
        @if (note(); as text) {
          <app-notice
            [attr.data-testid]="
              edit()?.kind === 'conversation' ? 'test-case-shares' : 'test-case-note'
            "
            >{{ text }}</app-notice
          >
        }
      </form>
      <ng-container panelFoot>
        <button hlmBtn variant="outline" type="button" (click)="closed.emit()">Cancel</button>
        <button
          hlmBtn
          type="submit"
          form="test-case-form"
          class="max-md:flex-1"
          data-testid="test-case-save"
          [disabled]="busy() || !valid()"
        >
          @if (busy()) {
            <hlm-spinner aria-hidden="true" />
          }
          Save
        </button>
      </ng-container>
    </app-panel>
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
        return 'New test case';
    }
  });
  /** What is not plain from the fields; of a conversation, who reads its words from now on. */
  protected readonly note = computed(() => {
    const edit = this.edit();
    switch (edit?.kind) {
      case 'new':
        return 'Or open a conversation and pick “Save as a test case” in its menu.';
      case 'change':
        return edit.testCase.source === 'CONVERSATION'
          ? 'Its words are those of the conversation it was saved from, so only its name changes here.'
          : null;
      case 'conversation':
        return `Everyone who edits ${this.agentName()} will read what started ${
          edit.personal ? 'your conversation' : 'this conversation'
        } and what its first turn answered and wrote. Nothing after the first turn is shown, and its files are not part of the test. The case goes when the conversation’s content is removed, or when you delete the case.`;
      default:
        return null;
    }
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
