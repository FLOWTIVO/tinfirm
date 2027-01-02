import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { provideIcons } from '@ng-icons/core';
import { lucideAppWindow } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { HlmTextarea } from '@spartan-ng/helm/textarea';
import { Api } from '../../../api/generated/api';
import {
  getSystemGitHubApp,
  listSystemGitHubAppInstallations,
  removeSystemGitHubApp,
  setSystemGitHubApp,
} from '../../../api/generated/functions';
import type {
  ExternalSystem,
  GitHubApp,
  GitHubAppInstallation,
} from '../../../api/generated/models';
import { isStatus, problemMessage } from '../../../api/problem';
import { Confirmation, ConfirmDialog } from '../../../shared/confirm-dialog';
import { ErrorAlert } from '../../../shared/error-alert';
import { FIELDS } from '../../../shared/place/fields';
import { PANEL } from '../../../shared/place/panel';
import { ROWS } from '../../../shared/place/rows';
import { plural } from '../../../shared/words';
import { SetupRow } from './setup-row';

const FORBIDDEN = { 'status:403': 'Only owners and admins can change the company’s systems.' };

/** What the App's page says to give it at GitHub, and never to give (ADR-0116). */
export function permissionLine(app: Pick<GitHubApp, 'permissions'>): string {
  const give = app.permissions
    .filter((p) => p.access !== 'NEVER')
    .map((p) => `${p.name} (${p.access === 'WRITE' ? 'read and write' : 'read'})`);
  const never = app.permissions.filter((p) => p.access === 'NEVER').map((p) => p.name);
  return `Give it ${give.join(', ')}${never.length ? `; never ${never.join(', ')}` : ''}.`;
}

/** How many connected hosts cannot renew the App's tokens, in words; null when all can. */
export function hostsLine(
  app: Pick<GitHubApp, 'hostsConnected' | 'hostsWithoutAppTokens'>,
): string | null {
  if (app.hostsWithoutAppTokens === 0) return null;
  const n = app.hostsWithoutAppTokens;
  return `${n} of the ${app.hostsConnected} connected runner hosts cannot renew the App’s tokens: a run on an installation waits for a host that can. Upgrade them.`;
}

/**
 * A GitHub system's GitHub App (ADR-0116), a line of its Setup: the company's own App, its id and
 * private key (write-only, rotated by setting it again), what to give it at GitHub, its
 * installations, and how many runner hosts cannot renew its tokens yet. An installation becomes an
 * account with Add an account. Works on github.com and on GitHub Enterprise Server.
 */
@Component({
  selector: 'app-system-github-app',
  imports: [
    ConfirmDialog,
    ErrorAlert,
    HlmButton,
    HlmInput,
    HlmSpinner,
    HlmTextarea,
    SetupRow,
    ...FIELDS,
    ...PANEL,
    ...ROWS,
  ],
  providers: [provideIcons({ lucideAppWindow })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @let a = app();
    <app-setup-row
      icon="lucideAppWindow"
      name="GitHub App"
      data-testid="system-github-app"
      [tone]="a && hosts(a) ? 'warn' : 'muted'"
      [value]="state()"
      [opens]="canManage() && loaded()"
      (picked)="show()"
    />

    <app-panel
      testId="github-app-dialog"
      heading="GitHub App"
      [open]="open()"
      (closed)="open.set(false)"
    >
      <div class="flex flex-col gap-4">
        <p class="text-sm text-pretty">
          Each run gets a token of its own, for its repositories only and for an hour.
          @if (!a) {
            Without an App, runs use members’ own accounts and the tokens of the company’s.
          }
        </p>
        <app-error-alert testId="github-app-error" [message]="error()" />
        @if (a) {
          <dl class="divide-y rounded-xl border px-3.5 py-1">
            <div app-fact name="App" data-testid="github-app-state">
              {{ a.name ?? a.slug ?? 'The App' }}
              <span class="font-mono text-[0.8125rem]">{{ a.appId }}</span>
            </div>
            <div app-fact name="Installed on" data-testid="github-app-installations">
              @for (i of installations(); track i.id) {
                <span class="block"
                  >{{ i.accountLogin }}, {{ i.repositorySelection }} repositories{{
                    i.credentialName ? ', account ' + i.credentialName : ''
                  }}</span
                >
              } @empty {
                {{ installations() ? 'Nowhere yet: install it on GitHub' : 'Reading…' }}
              }
            </div>
            <div app-fact name="Key">Stored, never shown again</div>
          </dl>
        }
        @if (a) {
          <p
            class="text-muted-foreground text-[0.8125rem] text-pretty"
            data-testid="github-app-permissions"
          >
            {{ permissions(a) }}
          </p>
        }
        @if (a && hosts(a); as line) {
          <p class="text-warning text-sm text-pretty" data-testid="github-app-hosts">{{ line }}</p>
        }
        <form
          id="github-app-form"
          class="flex flex-col gap-4"
          novalidate
          data-testid="github-app-form"
          (submit)="save($event)"
        >
          <app-field
            name="App ID"
            for="github-app-id"
            hint="From the App’s settings page at GitHub."
          >
            <input
              hlmInput
              id="github-app-id"
              inputmode="numeric"
              autocomplete="off"
              data-testid="github-app-id"
              [value]="appId()"
              (input)="appId.set($any($event.target).value)"
            />
          </app-field>
          <app-field
            for="github-app-key"
            hint="Tinfirm asks GitHub for the App with it, then keeps it in the vault; nobody sees it again."
            [name]="a ? 'New private key' : 'Private key'"
          >
            <textarea
              hlmTextarea
              id="github-app-key"
              rows="4"
              class="max-h-48 font-mono text-xs"
              autocomplete="off"
              spellcheck="false"
              placeholder="Paste the .pem file GitHub made"
              data-testid="github-app-key"
              [value]="privateKey()"
              (input)="privateKey.set($any($event.target).value)"
            ></textarea>
          </app-field>
        </form>
      </div>
      <button
        panelFoot
        hlmBtn
        variant="outline"
        type="button"
        class="max-md:flex-1"
        [class.text-destructive]="!!a"
        [attr.data-testid]="a ? 'github-app-remove' : null"
        (click)="a ? askRemove(a) : open.set(false)"
      >
        {{ a ? 'Remove' : 'Cancel' }}
      </button>
      <button
        panelFoot
        hlmBtn
        type="submit"
        form="github-app-form"
        class="max-md:flex-1"
        data-testid="github-app-save"
        [disabled]="busy()"
      >
        @if (busy()) {
          <hlm-spinner aria-hidden="true" />
        }
        {{ a ? 'Replace the key' : 'Save' }}
      </button>
    </app-panel>

    <app-confirm-dialog
      heading="Remove the GitHub App?"
      confirmLabel="Remove the App"
      confirmTestId="confirm-remove-github-app"
      [open]="removing.open()"
      [busy]="removing.busy()"
      [error]="removing.error()"
      (confirm)="confirmRemove()"
      (closed)="removing.close()"
    >
      Its key is deleted from the vault, and runs get no token of it any more. The App stays at
      GitHub.
    </app-confirm-dialog>
  `,
})
export class SystemGitHubApp {
  private readonly api = inject(Api);

  readonly companyId = input.required<string>();
  readonly system = input.required<ExternalSystem>();
  readonly canManage = input(false);

  protected readonly app = signal<GitHubApp | null>(null);
  protected readonly installations = signal<GitHubAppInstallation[] | null>(null);
  protected readonly loaded = signal(false);
  protected readonly open = signal(false);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly appId = signal('');
  protected readonly privateKey = signal('');

  protected readonly permissions = permissionLine;
  protected readonly hosts = hostsLine;
  /** "Acme Tinfirm, on 1 account", or that there is none. */
  protected readonly state = computed(() => {
    const app = this.app();
    if (!app) return this.loaded() ? 'Not set up: runs use the accounts’ own tokens' : '';
    const parts = [app.name ?? app.slug ?? 'Set up'];
    const n = this.installations()?.length;
    if (n !== undefined)
      parts.push(n ? `installed on ${plural(n, 'account')}` : 'installed nowhere yet');
    if (hostsLine(app))
      parts.push(`${plural(app.hostsWithoutAppTokens, 'host')} cannot renew its tokens`);
    return parts.join(', ');
  });

  constructor() {
    queueMicrotask(() => void this.load());
  }

  protected show(): void {
    this.error.set(null);
    this.appId.set(this.app() ? String(this.app()?.appId) : '');
    this.privateKey.set('');
    this.open.set(true);
  }

  private key(): { companyId: string; systemId: string } {
    return { companyId: this.companyId(), systemId: this.system().id };
  }

  protected async load(): Promise<void> {
    // The system's view says whether it holds an App; without one there is nothing to read.
    if (!this.canManage() || !this.system().githubApp) {
      this.app.set(null);
      this.loaded.set(true);
      return;
    }
    try {
      const app = await this.api.invoke(getSystemGitHubApp, this.key());
      this.app.set(app);
      this.loaded.set(true);
      await this.loadInstallations();
    } catch (error) {
      this.app.set(null);
      this.loaded.set(true);
      if (!isStatus(error, 404)) this.error.set(problemMessage(error, FORBIDDEN));
    }
  }

  private async loadInstallations(): Promise<void> {
    try {
      const list = await this.api.invoke(listSystemGitHubAppInstallations, this.key());
      this.installations.set(list.items);
    } catch (error) {
      this.error.set(problemMessage(error, FORBIDDEN));
    }
  }

  protected async save(event: Event): Promise<void> {
    event.preventDefault();
    const appId = Number(this.appId().trim());
    if (!Number.isInteger(appId) || appId <= 0 || !this.privateKey().trim()) {
      this.error.set('Give the App’s id and its private key.');
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    try {
      const app = await this.api.invoke(setSystemGitHubApp, {
        ...this.key(),
        body: { appId, privateKey: this.privateKey() },
      });
      this.privateKey.set('');
      this.app.set(app);
      this.open.set(false);
      await this.loadInstallations();
    } catch (error) {
      this.error.set(problemMessage(error, FORBIDDEN));
    } finally {
      this.busy.set(false);
    }
  }

  // --- Remove -------------------------------------------------------------------------------

  protected readonly removing = new Confirmation<GitHubApp>();

  protected askRemove(app: GitHubApp): void {
    this.open.set(false);
    this.removing.ask(app);
  }

  protected async confirmRemove(): Promise<void> {
    const removed = await this.removing.run(
      () => this.api.invoke(removeSystemGitHubApp, this.key()),
      FORBIDDEN,
    );
    if (!removed) return;
    this.app.set(null);
    this.installations.set(null);
  }
}
