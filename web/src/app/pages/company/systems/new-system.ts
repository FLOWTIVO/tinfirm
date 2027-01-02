import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { NgIcon } from '@ng-icons/core';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import type { ExternalSystem, SystemKind } from '../../../api/generated/models';
import { CurrentCompany } from '../../../core/current-company';
import { ROWS } from '../../../shared/place/rows';
import { StartPage } from '../../../shared/place/start-page';
import { THING } from '../../../shared/place/thing-page';
import { provideSystemIcons, SYSTEM_KIND_ICONS } from '../../../shared/system-icons';
import { DescribeIt } from '../assistant/describe-it';
import { SystemForm } from './system-form';
import { systemKind } from './system-kinds';
import { WebhookSecret } from './webhook/webhook-secret';

/** A product to connect; one that runs in two places starts with the more common of them. */
interface Choice {
  readonly kind: SystemKind;
  readonly label: string;
}

const GROUPS: readonly { readonly name: string; readonly choices: readonly Choice[] }[] = [
  {
    name: 'Trackers and code',
    choices: [
      { kind: 'JIRA_CLOUD', label: 'Jira' },
      { kind: 'LINEAR', label: 'Linear' },
      { kind: 'GITHUB', label: 'GitHub' },
      { kind: 'GITLAB', label: 'GitLab' },
      { kind: 'BITBUCKET_CLOUD', label: 'Bitbucket' },
      { kind: 'GIT', label: 'Other Git server' },
    ],
  },
  { name: 'Tools', choices: [{ kind: 'MCP', label: 'MCP server' }] },
  {
    name: 'Chats',
    choices: [
      { kind: 'SLACK', label: 'Slack' },
      { kind: 'TEAMS', label: 'Teams' },
    ],
  },
  {
    name: 'They tell Tinfirm',
    choices: [
      { kind: 'WEBHOOK', label: 'Webhook' },
      { kind: 'FEED', label: 'Feed' },
    ],
  },
];

const HEADINGS: Partial<Record<SystemKind, string>> = {
  JIRA_CLOUD: 'Add Jira',
  JIRA_DC: 'Add Jira',
  LINEAR: 'Add Linear',
  GITHUB: 'Add GitHub',
  GITLAB: 'Add GitLab',
  BITBUCKET_CLOUD: 'Add Bitbucket',
  BITBUCKET_DC: 'Add Bitbucket',
  GIT: 'Add a Git server',
  MCP: 'Add an MCP server',
  SLACK: 'Add Slack',
  TEAMS: 'Add Teams',
  WEBHOOK: 'Add a webhook',
  FEED: 'Add a feed',
};

/** The tab where the next step of a new system is: an account, its repositories, its bot. */
function nextTab(system: ExternalSystem): string | null {
  if (system.chat) return 'setup';
  if (system.kind === 'GIT') return 'repositories';
  if (system.kind === 'MCP') return system.accountsRequired ? 'accounts' : 'tools';
  return null;
}

/**
 * `/c/:companyId/systems/new` (ADR-0146): say it to the Setup assistant or pick what to connect,
 * then its form, one screen. The pick goes in the address (`?kind=`). Once added it opens the
 * system where the next step is; a webhook first shows its secret, which Tinfirm says only once.
 */
@Component({
  selector: 'app-new-system',
  imports: [
    DescribeIt,
    HlmButton,
    HlmSpinner,
    NgIcon,
    RouterLink,
    StartPage,
    SystemForm,
    WebhookSecret,
    ...ROWS,
    ...THING,
  ],
  providers: [provideSystemIcons()],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @if (created(); as c) {
      <app-thing-page
        backLabel="systems"
        [heading]="c.name + ' is added'"
        [back]="['/c', current.id(), 'systems', c.id]"
      >
        <app-webhook-secret
          class="mx-auto w-full max-w-[40rem] p-4 md:px-5 md:py-5"
          [(copied)]="copied"
          [secret]="c.webhook?.secret ?? ''"
          [url]="c.webhook?.url ?? null"
          [proof]="c.webhook ?? { scheme: 'STANDARD' }"
          [sender]="c.name"
        />
        <button
          thingFoot
          hlmBtn
          type="button"
          class="max-md:h-[46px] max-md:flex-1"
          data-testid="webhook-secret-done"
          [disabled]="!copied()"
          (click)="open(c)"
        >
          Done
        </button>
      </app-thing-page>
    } @else if (picked(); as kind) {
      <app-thing-page
        backLabel="what to connect"
        data-testid="new-system-form"
        [heading]="heading()"
        [back]="[]"
        [backQuery]="{ kind: null, tab: null }"
      >
        <app-tile thingLead [icon]="icons[kind]" />
        <div class="mx-auto flex w-full max-w-[40rem] flex-col gap-4 p-4 md:px-5 md:py-5">
          @if (note(); as line) {
            <p class="text-muted-foreground text-sm text-pretty">{{ line }}</p>
          }
          <app-system-form [kind]="kind" (kindPicked)="pick($event)" (saved)="onSaved($event)" />
        </div>
        <a
          thingFoot
          hlmBtn
          variant="ghost"
          class="max-md:hidden"
          [routerLink]="['/c', current.id(), 'systems']"
          >Cancel</a
        >
        <button
          thingFoot
          hlmBtn
          type="submit"
          form="system-form"
          class="max-md:h-[46px] max-md:flex-1"
          data-testid="system-save"
          [disabled]="busy()"
        >
          @if (busy()) {
            <hlm-spinner aria-hidden="true" />
          }
          Add
        </button>
      </app-thing-page>
    } @else {
      <app-start-page
        heading="Add a system"
        backLabel="systems"
        data-testid="system-start"
        [back]="['/c', current.id(), 'systems']"
      >
        <app-describe-it drafts="system" />
        @for (group of groups; track group.name) {
          <section class="flex flex-col gap-2 pt-1.5" [attr.aria-label]="group.name">
            <h2 class="text-muted-foreground text-[0.8125rem] font-semibold">{{ group.name }}</h2>
            <ul class="grid grid-cols-2 gap-2 md:grid-cols-3">
              @for (choice of group.choices; track choice.kind) {
                <li>
                  <button
                    type="button"
                    class="bg-card hover:bg-accent focus-visible:ring-ring/50 flex min-h-13 w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-start text-[0.9375rem] font-semibold outline-none focus-visible:ring-3"
                    [attr.data-kind]="choice.kind"
                    (click)="pick(choice.kind)"
                  >
                    <ng-icon
                      class="text-primary shrink-0 text-lg"
                      aria-hidden="true"
                      [name]="icons[choice.kind]"
                    />
                    <span class="min-w-0">{{ choice.label }}</span>
                  </button>
                </li>
              }
            </ul>
          </section>
        }
      </app-start-page>
    }
  `,
})
export class NewSystem {
  protected readonly current = inject(CurrentCompany);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  /** What to connect, from the address. */
  readonly kind = input<string>();

  protected readonly groups = GROUPS;
  protected readonly icons = SYSTEM_KIND_ICONS;
  /** A webhook just added, with its secret, which the server says this once. */
  protected readonly created = signal<ExternalSystem | null>(null);
  protected readonly copied = signal(false);
  private readonly fields = viewChild(SystemForm);
  protected readonly busy = computed(() => this.fields()?.busy() ?? false);

  protected readonly picked = computed<SystemKind | null>(() => {
    const kind = this.kind();
    return (Object.keys(HEADINGS) as SystemKind[]).find((known) => known === kind) ?? null;
  });
  protected readonly heading = computed(() => {
    const kind = this.picked();
    return (kind && HEADINGS[kind]) ?? 'Add a system';
  });
  /** What the kind is, where its name does not say it. */
  protected readonly note = computed(() => {
    const kind = this.picked();
    return kind === 'MCP' || kind === 'WEBHOOK' || kind === 'FEED' || kind === 'GIT'
      ? systemKind(kind).description
      : '';
  });

  protected pick(kind: SystemKind): void {
    void this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { kind },
      queryParamsHandling: 'merge',
      // The other place of the same product is the same step.
      replaceUrl: !!this.picked(),
    });
  }

  protected onSaved(system: ExternalSystem): void {
    if (system.webhook?.secret) {
      this.created.set(system);
    } else {
      this.open(system);
    }
  }

  protected open(system: ExternalSystem): void {
    void this.router.navigate(['/c', this.current.id(), 'systems', system.id], {
      queryParams: { tab: nextTab(system) },
      replaceUrl: true,
    });
  }
}
