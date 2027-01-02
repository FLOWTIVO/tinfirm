import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  input,
  linkedSignal,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { provideIcons } from '@ng-icons/core';
import {
  lucideActivity,
  lucideBot,
  lucideKeyRound,
  lucideLink2,
  lucideNetwork,
  lucideShieldCheck,
  lucideTimer,
  lucideZap,
} from '@ng-icons/lucide';
import type { ExternalSystem } from '../../../api/generated/models';
import { PANEL } from '../../../shared/place/panel';
import { SECURITY_LEVEL_LABELS } from '../../../shared/security-levels';
import { capitalised, plural } from '../../../shared/words';
import { SystemTriggers } from '../triggers/system-triggers';
import { isTracker } from '../triggers/trigger-labels';
import { ChatBot } from './chat/chat-bot';
import { ChatSetup } from './chat/chat-setup';
import { SetupRow } from './setup-row';
import { SystemApp } from './system-app';
import { SystemGitHubApp } from './system-github-app';
import { isChatKind, pollIntervalPhrase, receivesDataSentence, systemKind } from './system-kinds';
import { startsTriggers } from './system-words';
import { FeedSetup } from './webhook/feed-setup';
import { WebhookSetup } from './webhook/webhook-setup';

/**
 * A system's Setup (ADR-0146): what is set once, a line each with how it stands, which opens what
 * changes it: its name, address and security level, how people sign in to it, how often it is read,
 * a chat's bot and app, a webhook's URL and secret, a feed's token; then the triggers on it and
 * whether it is reached. For a reader who does not manage it the lines only say how it stands.
 */
@Component({
  selector: 'app-system-setup',
  imports: [
    ChatBot,
    ChatSetup,
    FeedSetup,
    SetupRow,
    SystemApp,
    SystemGitHubApp,
    SystemTriggers,
    WebhookSetup,
    ...PANEL,
  ],
  providers: [
    provideIcons({
      lucideActivity,
      lucideBot,
      lucideKeyRound,
      lucideLink2,
      lucideNetwork,
      lucideShieldCheck,
      lucideTimer,
      lucideZap,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: '@container block pb-4', 'data-testid': 'system-setup' },
  template: `
    @let s = system();
    <div class="divide-y">
      @if (chat()) {
        <app-chat-bot
          [companyId]="companyId()"
          [system]="s"
          [canManage]="canManage()"
          (changed)="reload.emit()"
        />
        <app-chat-setup
          [companyId]="companyId()"
          [system]="s"
          [canManage]="canManage()"
          (saved)="saved.emit($event)"
          (changeTransport)="edit.emit()"
        />
      }
      @if (s.webhook) {
        <app-webhook-setup
          [companyId]="companyId()"
          [system]="s"
          [canManage]="canManage()"
          (changeSettings)="edit.emit()"
          (rotatedSecret)="reload.emit()"
        />
      }
      <app-setup-row
        icon="lucideLink2"
        data-testid="setup-address"
        [wrap]="true"
        [name]="s.baseUrl && !chat() ? 'Name and address' : 'Name'"
        [value]="s.baseUrl && !chat() ? s.baseUrl : s.name"
        [opens]="canManage()"
        (picked)="edit.emit()"
      />
      <app-setup-row
        icon="lucideShieldCheck"
        name="Security level"
        data-testid="setup-level"
        [value]="level()"
        [opens]="canManage()"
        (picked)="edit.emit()"
      />
      @if (s.network; as network) {
        <app-setup-row
          icon="lucideNetwork"
          name="Network"
          data-testid="setup-network"
          [wrap]="true"
          [tone]="network.declared ? 'muted' : 'warn'"
          [value]="
            network.declared
              ? 'Through ' + network.name
              : 'Through ' +
                network.key +
                ', which the deployment no longer declares: nothing is sent'
          "
          [opens]="canManage()"
          (picked)="edit.emit()"
        />
      }
      @if (!s.accountsRequired) {
        <app-setup-row
          icon="lucideKeyRound"
          name="Needs no account"
          value="Agents call it without one, and nobody connects one"
          data-testid="setup-no-account"
          [opens]="canManage()"
          (picked)="edit.emit()"
        />
      }
      @if (signsIn()) {
        <app-system-app
          [companyId]="companyId()"
          [system]="s"
          [canManage]="canManage()"
          (changed)="saved.emit($event)"
        />
      }
      @if (s.kind === 'GITHUB' && !s.personal) {
        <app-system-github-app [companyId]="companyId()" [system]="s" [canManage]="canManage()" />
      }
      @if (s.pollIntervalSeconds; as seconds) {
        <app-setup-row
          icon="lucideTimer"
          data-testid="setup-interval"
          [name]="s.kind === 'FEED' ? 'Read it' : 'Checked for changes'"
          [value]="
            interval(seconds) +
            (s.kind === 'FEED' ? ', while a trigger on it is active' : ', for its triggers')
          "
          [opens]="canManage()"
          (picked)="edit.emit()"
        />
      }
      @if (s.kind === 'FEED') {
        <app-feed-setup
          [companyId]="companyId()"
          [system]="s"
          [canManage]="canManage()"
          (tokenStored)="tokenStored.emit()"
          (tokenRemoved)="reload.emit()"
        />
      }
      @if (withTriggers()) {
        <app-setup-row
          opens
          icon="lucideZap"
          name="Triggers"
          data-testid="setup-triggers"
          [value]="triggersLine()"
          (picked)="triggersOpen.set(true)"
        />
      }
      @if (agents() !== null) {
        <app-setup-row
          class="lg:hidden"
          icon="lucideBot"
          name="Agents"
          data-testid="setup-agents"
          [value]="
            agents() ? plural(agents()!, 'agent uses', 'agents use') + ' it' : 'None uses it yet'
          "
        />
      }
      @if (canManage() && testable()) {
        <app-setup-row
          opens
          icon="lucideActivity"
          data-testid="setup-connection"
          wrap
          [name]="s.kind === 'FEED' ? 'Last read' : 'Connection'"
          [value]="connection()"
          [tone]="connectionFails() ? 'fail' : 'muted'"
          (picked)="test.emit()"
        />
      }
    </div>
    @if (receivesData(); as sentence) {
      <p
        class="text-muted-foreground border-t px-4 pt-3 text-[0.8125rem] leading-[1.125rem] text-pretty @2xl:px-4.5"
        data-testid="system-receives-data"
      >
        {{ sentence }}
      </p>
    }

    @if (withTriggers()) {
      <app-panel
        bare
        [open]="triggersOpen()"
        [heading]="'Triggers on ' + s.name"
        (closed)="triggersOpen.set(false)"
      >
        <app-system-triggers
          [companyId]="companyId()"
          [systemId]="s.id"
          [name]="s.name"
          [source]="source()"
          [showPolls]="canManage() && isTracker(s.kind)"
          (count)="count.set($event)"
        />
      </app-panel>
    }
  `,
})
export class SystemSetup {
  readonly companyId = input.required<string>();
  readonly system = input.required<ExternalSystem>();
  readonly canManage = input(false);
  /** How the last test or read ended, in words, and whether it failed. */
  readonly connection = input('');
  readonly connectionFails = input(false);
  /** The address asked for its triggers (`?tab=triggers`). */
  readonly asksTriggers = input(false);

  /** The form of a change is asked for. */
  readonly edit = output<void>();
  readonly saved = output<ExternalSystem>();
  /** Something of the system changed that only the server says. */
  readonly reload = output<void>();
  readonly test = output<void>();
  /** A feed's token was stored: it is read with it at once. */
  readonly tokenStored = output<void>();

  protected readonly isTracker = isTracker;
  protected readonly plural = plural;
  /** How many agents use it; null where the server does not say. */
  protected readonly agents = computed(() => this.system().agents ?? null);
  private readonly app = viewChild(SystemApp);
  private readonly bot = viewChild(ChatBot);

  protected readonly chat = computed(() => isChatKind(this.system().kind));
  /** People sign in to it with an app; Slack's is for the sign-ins of its `history` tool. */
  protected readonly signsIn = computed(() => systemKind(this.system().kind).app);
  protected readonly withTriggers = computed(() => startsTriggers(this.system()));
  /** There is something to reach: an address, and not a webhook, which is called instead. */
  protected readonly testable = computed(
    () => !!this.system().baseUrl && this.system().kind !== 'WEBHOOK',
  );
  protected readonly level = computed(() => {
    const level = this.system().securityLevel;
    return level === 'STANDARD'
      ? 'Standard: any model may see it'
      : `${SECURITY_LEVEL_LABELS[level]}: only the models allowed for it`;
  });
  protected readonly receivesData = computed(() => receivesDataSentence(this.system()));

  protected readonly source = computed(() => {
    if (this.chat()) return 'chat';
    const kind = this.system().kind;
    return kind === 'WEBHOOK' ? 'webhook' : kind === 'FEED' ? 'feed' : 'tracker';
  });
  protected readonly triggersOpen = signal(false);
  private readonly systemId = computed(() => this.system().id);
  /** How many triggers start on it, once read. */
  readonly count = linkedSignal<string, number | null>({
    source: this.systemId,
    computation: () => null,
  });
  protected readonly triggersLine = computed(() => {
    const n = this.count();
    if (n === null) return '';
    return n ? `${plural(n, 'trigger')} on ${this.system().name}` : 'None yet';
  });

  constructor() {
    effect(() => {
      if (this.asksTriggers()) untracked(() => this.triggersOpen.set(true));
    });
  }

  protected interval(seconds: number): string {
    return capitalised(pollIntervalPhrase(seconds));
  }

  /** Opens the sign-in app's form. */
  openApp(): void {
    this.app()?.openEdit();
  }

  /** Opens the form of the chat's bot. */
  openBot(): void {
    this.bot()?.openSet();
  }
}
