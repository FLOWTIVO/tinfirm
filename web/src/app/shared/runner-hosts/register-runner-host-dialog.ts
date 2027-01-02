import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DOCUMENT,
  effect,
  inject,
  input,
  model,
  output,
  signal,
  untracked,
} from '@angular/core';
import { form, FormField, maxLength, pattern, required, submit } from '@angular/forms/signals';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../api/generated/api';
import { registerRunnerHost } from '../../api/generated/functions';
import type { RunnerHost, RunnerHostScope } from '../../api/generated/models';
import { mapSubmissionError } from '../../api/problem';
import { CopyButton } from '../copy-button';
import { ErrorAlert } from '../error-alert';
import { shownError } from '../forms';
import { CopyLine } from '../place/copy-line';
import { FIELDS } from '../place/fields';
import { Notice } from '../place/notice';
import { PANEL } from '../place/panel';

/** As the API takes it (`RunnerHostCreateRequest.name`). */
const HOST_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * The server's base URL for `tinfirm-runner-host login`, from the registration's `connectUrl` (its
 * WebSocket scheme becomes the matching HTTP scheme, and the path is dropped), else the page's
 * origin.
 */
export function serverOrigin(connectUrl: string | null | undefined, fallback: string): string {
  if (!connectUrl) return fallback;
  try {
    const url = new URL(connectUrl);
    const protocol =
      url.protocol === 'wss:' ? 'https:' : url.protocol === 'ws:' ? 'http:' : url.protocol;
    return `${protocol}//${url.host}`;
  } catch {
    return fallback;
  }
}

export interface SetupStep {
  readonly note: string;
  /** What to run; of several, the one that fits. */
  readonly commands: readonly string[];
}

/**
 * What to run on the new host, in order (runner/README.md). A personal host adds its owner's
 * subscription, for Claude or for ChatGPT; a company host holds none (package 2).
 */
export function setupSteps(scope: RunnerHostScope, origin: string, token: string): SetupStep[] {
  return [
    {
      note: 'Connect the host to Tinfirm',
      commands: [`tinfirm-runner-host login --server ${origin} --token ${token}`],
    },
    ...(scope === 'PERSONAL'
      ? [
          {
            note: 'Add your subscription, for Claude or for ChatGPT: it opens its own sign-in',
            commands: [
              'tinfirm-runner-host credential add claude --label claude-max',
              'tinfirm-runner-host credential add codex --label chatgpt',
            ],
          },
        ]
      : []),
    { note: 'Build the runner images', commands: ['tinfirm-runner-host images build'] },
    {
      note: 'Check Docker, the images and the connection',
      commands: ['tinfirm-runner-host doctor'],
    },
    { note: 'Start it', commands: ['tinfirm-runner-host run'] },
  ];
}

interface Registered {
  readonly host: RunnerHost;
  readonly token: string;
  readonly origin: string;
}

/**
 * Registers a runner host in two steps: its name, a member's own (`PERSONAL`, the default) or, for
 * OWNER and ADMIN, the company's; then the commands that set it up, with its token, shown exactly
 * once. The token lives only in this panel's memory and is dropped when the panel closes.
 */
@Component({
  selector: 'app-register-runner-host-dialog',
  imports: [
    FormField,
    HlmButton,
    HlmInput,
    HlmSpinner,
    CopyButton,
    CopyLine,
    ErrorAlert,
    Notice,
    ...FIELDS,
    ...PANEL,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let r = result();
    @let own = scope() === 'PERSONAL';
    <app-panel
      testId="register-host"
      [heading]="r ? 'Set up ' + r.host.name : own ? 'Add your runner host' : 'Add a runner host'"
      [open]="open()"
      [width]="r ? 'normal' : 'narrow'"
      (closed)="close()"
    >
      @if (r) {
        <div class="flex min-w-0 flex-col gap-4">
          <app-notice tone="human" heading="Copy this before you leave" data-testid="token-once">
            The token in the first command is shown only now. If you lose it, remove the host and
            add it again.
          </app-notice>
          <ol class="flex min-w-0 flex-col gap-4">
            @for (step of steps(); track $index) {
              <li class="flex min-w-0 flex-col gap-1.5">
                <p class="text-sm text-pretty">
                  <strong class="font-semibold">{{ $index + 1 }}.</strong> {{ step.note }}
                </p>
                @for (command of step.commands; track command) {
                  <app-copy-line label="the command" [value]="command" />
                }
              </li>
            }
          </ol>
        </div>
      } @else {
        <form
          id="register-runner-host-form"
          class="flex flex-col gap-4"
          novalidate
          (submit)="onSubmit($event)"
        >
          <app-error-alert [message]="formError()" testId="register-error" />
          @if (own) {
            <p class="text-sm text-pretty">
              A machine of yours with Docker. It runs only your conversations, in every company you
              belong to, and your subscription on it can pay for them. The subscription never leaves
              the machine.
            </p>
          }
          <app-field
            name="Name"
            for="runner-host-name"
            hint="Letters, digits, dots, dashes and underscores."
            hintId="runner-host-name-hint"
            [error]="shownError(registerForm.name)"
          >
            <input
              hlmInput
              id="runner-host-name"
              autocomplete="off"
              spellcheck="false"
              aria-describedby="runner-host-name-hint"
              [placeholder]="own ? 'my-laptop' : 'build-01'"
              [formField]="registerForm.name"
            />
          </app-field>
          <p class="text-muted-foreground text-[0.8125rem] text-pretty">
            @if (own) {
              Next you get its token and the commands.
            } @else {
              You need a machine with Docker and the runner host of the Tinfirm release. It runs the
              work that budgets pay for, and holds no subscription. Next you get its token and the
              commands.
            }
          </p>
        </form>
      }
      @if (r) {
        <app-copy-button
          panelFoot
          class="max-md:flex-1"
          ariaLabel="Copy all the commands"
          label="Copy all"
          variant="outline"
          [value]="commandText()"
        />
      } @else {
        <button
          panelFoot
          hlmBtn
          variant="outline"
          type="button"
          class="max-md:flex-1"
          (click)="close()"
        >
          Cancel
        </button>
      }
      @if (r) {
        <button
          panelFoot
          hlmBtn
          type="button"
          class="max-md:flex-1"
          data-testid="runner-host-done"
          (click)="close()"
        >
          Done
        </button>
      } @else {
        <button
          panelFoot
          hlmBtn
          type="submit"
          form="register-runner-host-form"
          class="max-md:flex-1"
          data-testid="register-runner-host"
          [disabled]="registerForm().submitting()"
        >
          @if (registerForm().submitting()) {
            <hlm-spinner aria-hidden="true" />
          }
          Next
        </button>
      }
    </app-panel>
  `,
})
export class RegisterRunnerHostDialog {
  private readonly api = inject(Api);
  private readonly document = inject(DOCUMENT);

  readonly open = model(false);
  readonly companyId = input.required<string>();
  readonly scope = input<RunnerHostScope>('PERSONAL');
  readonly registered = output<RunnerHost>();

  protected readonly shownError = shownError;
  protected readonly model = signal({ name: '' });
  protected readonly registerForm = form(this.model, (path) => {
    required(path.name, { message: 'Enter a name.' });
    maxLength(path.name, 100, { message: 'At most 100 characters.' });
    pattern(path.name, HOST_NAME, {
      message: 'Start with a letter or digit; then letters, digits, dots, dashes, underscores.',
    });
  });
  protected readonly formError = signal<string | null>(null);

  /** Set after a registration; cleared when the dialog closes. */
  protected readonly result = signal<Registered | null>(null);

  protected readonly steps = computed(() => {
    const r = this.result();
    return r ? setupSteps(this.scope(), r.origin, r.token) : [];
  });
  protected readonly commandText = computed(() =>
    this.steps()
      .flatMap((step) => step.commands)
      .join('\n'),
  );

  constructor() {
    effect(() => {
      if (!this.open()) return;
      untracked(() => {
        this.result.set(null);
        this.model.set({ name: '' });
        this.registerForm().reset();
        this.formError.set(null);
      });
    });
  }

  protected close(): void {
    this.open.set(false);
    // Forget the token: it is never shown again.
    this.result.set(null);
  }

  protected onSubmit(event: Event): void {
    event.preventDefault();
    this.formError.set(null);
    void submit(this.registerForm, async () => {
      try {
        const registration = await this.api.invoke(registerRunnerHost, {
          companyId: this.companyId(),
          body: { name: this.model().name.trim(), scope: this.scope() },
        });
        this.result.set({
          host: registration.runnerHost,
          token: registration.token,
          origin: serverOrigin(registration.connectUrl, this.document.location.origin),
        });
        this.registered.emit(registration.runnerHost);
        return undefined;
      } catch (error) {
        const failure = mapSubmissionError(this.registerForm, error, {
          codeFields: { DUPLICATE_RUNNER_HOST_NAME: 'name' },
          overrides: { 'status:403': 'Only owners and admins add a runner host of the company.' },
        });
        this.formError.set(failure.message);
        return failure.fieldErrors;
      }
    });
  }
}
