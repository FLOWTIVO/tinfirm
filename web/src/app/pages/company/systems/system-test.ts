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
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { testSystem } from '../../../api/generated/functions';
import type {
  ExternalSystem,
  SystemCredential,
  SystemTestResult,
} from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { ErrorAlert } from '../../../shared/error-alert';
import { FIELDS } from '../../../shared/place/fields';
import { Notice } from '../../../shared/place/notice';
import { PANEL } from '../../../shared/place/panel';
import { Time } from '../../../shared/time';
import { isChatKind, systemKind } from './system-kinds';
import { lastTestSentence, standingTest, SYSTEM_PAGE_MESSAGES, testSentence } from './system-words';

/**
 * Whether Tinfirm reaches a system, in a panel: the last test, which account the next one uses and
 * what it found. Without a pick the server takes the caller's own account when they hold one, else
 * the only working one of the company, else none. A chat's test checks its bot and secrets; a feed's
 * reads it now. The page reads `result` too, for what it says above everything.
 */
@Component({
  selector: 'app-system-test',
  imports: [
    ErrorAlert,
    HlmButton,
    HlmNativeSelectImports,
    HlmSpinner,
    Notice,
    Time,
    ...FIELDS,
    ...PANEL,
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @let s = system();
    <app-panel
      testId="system-test"
      width="narrow"
      [open]="open()"
      [heading]="(feed() ? 'Read ' : 'Test ') + s.name"
      (closed)="open.set(false)"
    >
      <div class="flex flex-col gap-4">
        @if (choices().length > 1) {
          <app-field
            name="Test with"
            for="test-credential"
            [hint]="credentialId() ? '' : 'Your own account, else the only working one, else none.'"
          >
            <hlm-native-select
              selectId="test-credential"
              data-testid="test-credential"
              [value]="credentialId()"
              (valueChange)="credentialId.set($event ?? '')"
            >
              <option value="">The usual account</option>
              @for (c of choices(); track c.id) {
                <option [value]="c.id">{{ c.name }}</option>
              }
            </hlm-native-select>
          </app-field>
        }
        <app-error-alert [message]="error()" />
        <div role="status" aria-live="polite">
          @if (testing()) {
            <p
              class="text-muted-foreground flex items-center gap-2.5 text-sm"
              data-testid="testing"
            >
              <hlm-spinner aria-hidden="true" />
              {{ chat() ? 'Checking the bot and its secrets' : 'Reaching ' + s.name }}
            </p>
          } @else if (result(); as now) {
            <app-notice
              data-testid="test-result"
              [tone]="now.ok ? 'good' : 'fail'"
              [heading]="now.ok ? 'Passed just now' : 'Failed just now'"
              [attr.data-ok]="now.ok"
            >
              {{ sentence() }}
            </app-notice>
          } @else if (stored(); as last) {
            <app-notice
              data-testid="system-last-test"
              [tone]="last.ok ? 'good' : 'fail'"
              [attr.data-ok]="last.ok"
            >
              <strong class="font-semibold">{{ last.ok ? 'Passed' : 'Failed' }}</strong>&ngsp;
              <app-time mode="clock" [value]="last.at" />{{
                last.byName ? ', by ' + last.byName : ''
              }}. {{ storedSentence() }}
            </app-notice>
          } @else if (s.status === 'ERROR') {
            <app-notice
              tone="fail"
              data-testid="system-last-error"
              [heading]="readFailed() ? 'Its tools could not be read' : 'The last test failed'"
            >
              {{ s.lastError || 'No reason was given.' }}
            </app-notice>
          } @else if (s.status === 'OK') {
            <app-notice tone="good" data-testid="system-reached">
              {{
                systemKind(s.kind).tools === 'catalogue'
                  ? 'It answered at its last test or read of its tools.'
                  : 'It answered at its last test.'
              }}
            </app-notice>
          } @else {
            <p class="text-muted-foreground text-sm text-pretty" data-testid="system-untested">
              {{
                chat()
                  ? 'Not tested yet. A test checks the bot, the stored secrets and, with Socket Mode, the connection to Slack.'
                  : feed()
                    ? 'Tinfirm reads the feed now and says what it found. Nothing fires.'
                    : 'Not tested yet. A test reaches it with an account and says what it answered.'
              }}
            </p>
          }
        </div>
        @if (offersAccount()) {
          <button
            hlmBtn
            variant="outline"
            type="button"
            class="self-start"
            data-testid="test-add-account"
            (click)="open.set(false); addAccount.emit()"
          >
            Add an account
          </button>
        }
      </div>
      <button
        panelFoot
        hlmBtn
        variant="outline"
        type="button"
        class="max-md:flex-1"
        (click)="open.set(false)"
      >
        Close
      </button>
      <button
        panelFoot
        hlmBtn
        type="button"
        class="max-md:flex-1"
        data-testid="test-system"
        [disabled]="testing() || !!s.paused"
        (click)="run()"
      >
        @if (testing()) {
          <hlm-spinner aria-hidden="true" />
        }
        {{
          feed()
            ? 'Read it now'
            : result() || stored() || s.status !== 'NEW'
              ? 'Test again'
              : 'Test'
        }}
      </button>
    </app-panel>
  `,
})
export class SystemTest {
  private readonly api = inject(Api);

  readonly companyId = input.required<string>();
  readonly system = input.required<ExternalSystem>();
  /** The company's accounts on it, as its page read them; null while it reads none. */
  readonly credentials = input<readonly SystemCredential[] | null>(null);
  /** A test ended: the system's status is its outcome now. */
  readonly tested = output<void>();
  /** No account of the company works there yet, and the test asked for one. */
  readonly addAccount = output<void>();

  protected readonly systemKind = systemKind;
  readonly open = signal(false);
  readonly testing = signal(false);
  protected readonly error = signal<string | null>(null);
  private readonly id = computed(() => this.system().id);
  /** What the last test of this visit found. */
  readonly result = linkedSignal<string, SystemTestResult | null>({
    source: this.id,
    computation: () => null,
  });

  protected readonly chat = computed(() => isChatKind(this.system().kind));
  protected readonly feed = computed(() => this.system().kind === 'FEED');
  /** The accounts a test may name, where there is a choice: not a chat's bot. */
  protected readonly choices = computed(() =>
    this.chat() ? [] : (this.credentials() ?? []).filter((c) => !c.bot),
  );
  /** The account the next test names; empty: the server's choice. */
  protected readonly credentialId = linkedSignal<readonly SystemCredential[], string>({
    source: this.choices,
    computation: (choices, previous) => {
      const kept = previous?.value ?? '';
      return choices.some((c) => c.id === kept) ? kept : '';
    },
  });

  /** In one sentence, what the last test of this visit found. */
  readonly sentence = computed(() => {
    const result = this.result();
    // A chat's and a feed's test say what they found in the server's own words.
    return result ? testSentence(result, this.chat() || this.feed()) : '';
  });
  /**
   * The stored last test (V043), while the system's status is still that test's outcome: a read of
   * its tools since, which sets the status too, leaves the word to the status.
   */
  readonly stored = computed(() => standingTest(this.system()));
  protected readonly storedSentence = computed(() => {
    const last = this.stored();
    const text = last ? lastTestSentence(last, this.chat()) : '';
    // "passed" stands before the time already.
    return text.replace(/^passed\b ?(.*)$/, (_, how: string) =>
      how ? `${how.charAt(0).toUpperCase()}${how.slice(1)}.` : '',
    );
  });
  /** The test passed, and the read of the tools after it did not. */
  readonly readFailed = computed(
    () => !!this.system().lastTest?.ok && systemKind(this.system().kind).tools === 'catalogue',
  );
  /**
   * The test reached it without an account and was asked for one, and none of the company's works
   * (ADR-0072, decision 10). With several working ones, the test picks one instead.
   */
  protected readonly offersAccount = computed(() => {
    const result = this.result();
    const credentials = this.credentials();
    if (!result || result.withAccount || !result.credentialRequired || !credentials) return false;
    return !credentials.some((c) => !c.bot && c.enabled && c.status === 'OK');
  });

  show(): void {
    this.error.set(null);
    this.open.set(true);
  }

  async run(): Promise<void> {
    if (this.testing()) return;
    const credentialId = this.credentialId();
    this.testing.set(true);
    this.error.set(null);
    this.result.set(null);
    try {
      const result = await this.api.invoke(testSystem, {
        companyId: this.companyId(),
        systemId: this.id(),
        ...(credentialId ? { credentialId } : {}),
      });
      this.result.set(result);
      this.tested.emit();
    } catch (error) {
      this.error.set(problemMessage(error, SYSTEM_PAGE_MESSAGES));
      this.open.set(true);
    } finally {
      this.testing.set(false);
    }
  }
}
