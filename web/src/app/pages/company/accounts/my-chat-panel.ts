import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  output,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideLogIn, lucideUnlink } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmNativeSelectImports } from '@spartan-ng/helm/native-select';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import type { MyAccount } from '../../../api/generated/models';
import { FIELDS } from '../../../shared/place/fields';
import { Notice } from '../../../shared/place/notice';
import { PANEL, PANEL_ACTION } from '../../../shared/place/panel';
import { ROWS } from '../../../shared/place/rows';
import { Time } from '../../../shared/time';
import { chatLinkView, chatPlatform } from './chat-link-view';
import { ASK_EACH_TIME, MyChatPreference } from './my-chat-preference';

/**
 * One of the company's chats (package 5a), in a panel over You, Accounts: who the reader is there
 * and since when, the agent their direct messages go to, and Unlink. A chat that is not linked says
 * how to link it: from the chat, by the link the bot sends, or, on Slack with its app, by signing in
 * here (`signIn`, which the page starts), which also lets agents read channels as them (open point
 * 13).
 */
@Component({
  selector: 'app-my-chat-panel',
  imports: [
    HlmButton,
    HlmNativeSelectImports,
    HlmSpinner,
    NgIcon,
    Notice,
    Time,
    ...FIELDS,
    ...PANEL,
    ...ROWS,
  ],
  providers: [provideIcons({ lucideLogIn, lucideUnlink })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'hidden' },
  template: `
    @let i = shown();
    @let v = view();
    <app-panel
      testId="chat-panel"
      width="narrow"
      [heading]="i?.system?.name ?? 'Chat'"
      [open]="!!item()"
      (closed)="closed.emit()"
    >
      @if (i && v) {
        <div class="flex flex-col gap-4" [attr.data-linked]="v.linked">
          @if (i.account; as a) {
            <dl class="-my-1.5" data-testid="chat-facts">
              <div app-fact name="You are">{{ a.login ?? 'A user there' }}</div>
              @if (v.tone !== 'good') {
                <div app-fact name="State">
                  <app-state data-testid="chat-state" [tone]="v.tone">{{ v.word }}</app-state>
                </div>
              }
              <div app-fact [name]="a.kind === 'OAUTH' ? 'Signed in' : 'Linked'">
                <app-time mode="day" [value]="a.connectedAt" />
              </div>
              <div app-fact name="Last message">
                @if (a.lastUsedAt; as used) {
                  <app-time [value]="used" />
                } @else {
                  None yet
                }
              </div>
            </dl>

            <app-field
              name="Your direct messages go to"
              for="chat-default-agent"
              hint="Start a message with @ and a name to ask another agent."
              data-testid="chat-agent"
            >
              @if (preference.ready()) {
                <hlm-native-select
                  selectId="chat-default-agent"
                  [value]="preference.selected()"
                  [disabled]="preference.saving()"
                  (valueChange)="preference.choose($event)"
                >
                  <option [value]="askEachTime">Ask me each time</option>
                  @for (agent of preference.agents(); track agent.id) {
                    <option [value]="agent.id">{{ agent.name }} (&#64;{{ agent.handle }})</option>
                  }
                </hlm-native-select>
              } @else {
                <p class="text-muted-foreground flex items-center gap-2 text-sm" role="status">
                  <hlm-spinner aria-hidden="true" /> Loading your agents…
                </p>
              }
            </app-field>
          }

          @if (v.says) {
            <app-notice data-testid="chat-says" [tone]="v.signIn === 'again' ? 'human' : 'muted'">
              {{ v.says }}
              @if (v.signIn) {
                <button
                  noticeAction
                  hlmBtn
                  variant="outline"
                  size="sm"
                  type="button"
                  class="bg-card max-md:h-11"
                  data-testid="chat-sign-in"
                  [disabled]="!!signingIn()"
                  (click)="signIn.emit(i)"
                >
                  @if (signingIn() === i.system.id) {
                    <hlm-spinner aria-hidden="true" />
                  } @else {
                    <ng-icon name="lucideLogIn" aria-hidden="true" />
                  }
                  {{ v.signIn === 'again' ? 'Sign in again' : 'Sign in to Slack' }}
                </button>
              }
            </app-notice>
          }
          <p class="text-muted-foreground text-[0.8125rem] text-pretty">
            What you write to the bot in {{ platform() }} are conversations of your own, with your
            own accounts and budget.
          </p>

          @if (i.account) {
            <div class="border-t pt-2">
              <button
                type="button"
                data-testid="chat-unlink"
                [class]="action + ' text-destructive w-full'"
                (click)="unlink.emit(i)"
              >
                <ng-icon class="text-lg" name="lucideUnlink" aria-hidden="true" />
                Unlink {{ i.system.name }}
              </button>
            </div>
          }
        </div>
      }
    </app-panel>
  `,
})
export class MyChatPanel {
  protected readonly preference = inject(MyChatPreference);

  /** The reader's standing on the chat that is open; null while none is. */
  readonly item = input.required<MyAccount | null>();
  /** The system whose sign-in the page is starting, if any. */
  readonly signingIn = input<string | null>(null);

  readonly closed = output<void>();
  readonly signIn = output<MyAccount>();
  readonly unlink = output<MyAccount>();

  protected readonly action = PANEL_ACTION;
  protected readonly askEachTime = ASK_EACH_TIME;

  /** The one that is open, or was: its text stays while the panel closes. */
  protected readonly shown = linkedSignal<MyAccount | null, MyAccount | null>({
    source: this.item,
    computation: (item, before) => item ?? before?.value ?? null,
  });
  protected readonly view = computed(() => {
    const item = this.shown();
    return item ? chatLinkView(item) : null;
  });
  protected readonly platform = computed(() => {
    const item = this.shown();
    return item ? chatPlatform(item) : '';
  });
}
