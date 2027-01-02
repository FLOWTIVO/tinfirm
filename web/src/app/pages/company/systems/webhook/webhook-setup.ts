import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { provideIcons } from '@ng-icons/core';
import { lucideBadgeCheck, lucideGauge, lucideKeyRound } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmInput } from '@spartan-ng/helm/input';
import { Api } from '../../../../api/generated/api';
import { rotateWebhookSecret } from '../../../../api/generated/functions';
import type { ExternalSystem, WebhookRotateRequest } from '../../../../api/generated/models';
import { problemMessage } from '../../../../api/problem';
import { Notify } from '../../../../core/notify';
import { ConfirmDialog } from '../../../../shared/confirm-dialog';
import { CopyLine } from '../../../../shared/place/copy-line';
import { FIELDS } from '../../../../shared/place/fields';
import { PANEL } from '../../../../shared/place/panel';
import { formatAbsolute, formatDay } from '../../../../shared/time';
import { withPeriod } from '../../../../shared/words';
import { SetupRow } from '../setup-row';
import { proofLabel, senderInstructions, signatureForm, WebhookSecret } from './webhook-secret';

/** A secret older than this is due for a rotation (the contract's 90 days). */
const ROTATE_AFTER_DAYS = 90;

/** Whether a webhook's secret is due for a rotation: set more than 90 days ago. */
export function secretDue(secretSetAt: string | null | undefined, now: Date = new Date()): boolean {
  if (!secretSetAt) return false;
  return now.getTime() - new Date(secretSetAt).getTime() > ROTATE_AFTER_DAYS * 86_400_000;
}

/**
 * A webhook's own lines of its Setup (package 5, §5.12): the URL its sender posts to, its secret's
 * age, how the sender proves a delivery is theirs (the secret header is the weaker way), and its
 * deliveries a minute. Rotating shows the new secret once while the previous one works for 24 hours,
 * or takes the one the sender made in its place (ADR-0136).
 */
@Component({
  selector: 'app-webhook-setup',
  imports: [
    ConfirmDialog,
    CopyLine,
    HlmButton,
    HlmInput,
    SetupRow,
    WebhookSecret,
    ...FIELDS,
    ...PANEL,
  ],
  providers: [provideIcons({ lucideBadgeCheck, lucideGauge, lucideKeyRound })], // gitleaks:allow (icon names)
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block divide-y', 'data-testid': 'webhook-setup' },
  template: `
    @let w = system().webhook!;
    <app-field
      class="px-4 py-3.5 @2xl:px-4.5"
      name="Delivery URL"
      labelId="webhook-url-label"
      [hint]="'POST, JSON, at most 1 MB. ' + instructions()"
    >
      <app-copy-line
        label="the delivery URL"
        labelledBy="webhook-url-label"
        testId="webhook-url"
        [value]="w.url"
      />
    </app-field>
    <app-setup-row
      wrap
      icon="lucideKeyRound"
      name="Secret"
      data-testid="rotate-secret"
      [tone]="due() && canManage() ? 'human' : 'muted'"
      [value]="age()"
      [opens]="canManage()"
      (picked)="openRotate()"
    />
    <app-setup-row
      wrap
      icon="lucideBadgeCheck"
      name="Proof"
      data-testid="webhook-scheme-shown"
      [attr.data-scheme]="w.scheme"
      [tone]="w.scheme === 'SECRET_HEADER' ? 'warn' : 'muted'"
      [value]="proof()"
      [opens]="canManage()"
      (picked)="changeSettings.emit()"
    />
    <app-setup-row
      icon="lucideGauge"
      name="Deliveries a minute"
      data-testid="webhook-rate"
      [value]="w.perMinute + ((w.maxPerMinute ?? null) === null ? ', as the company' : ' at most')"
      [opens]="canManage()"
      (picked)="changeSettings.emit()"
    />

    <app-confirm-dialog
      confirmTestId="confirm-rotate-secret"
      [open]="rotateOpen()"
      [heading]="'Rotate the secret of ' + system().name + '?'"
      [confirmLabel]="own() ? 'Use this secret' : 'Rotate it'"
      [destructive]="false"
      [busy]="rotating()"
      [blocked]="own() && !ownSecretFits()"
      [error]="rotateError()"
      (confirm)="rotate()"
      (closed)="rotateOpen.set(false)"
    >
      @if (own() && revokePrevious()) {
        Tinfirm checks deliveries with the secret you enter. The current one stops now.
      } @else if (own()) {
        Tinfirm checks deliveries with the secret you enter. The old one works for 24 more hours;
        the one before it stops now.
      } @else if (revokePrevious()) {
        You get a new secret once. The old one stops now: deliveries signed with it are refused
        until the sender has the new one.
      } @else {
        You get a new secret once. The old one works for 24 more hours, so that you can change it at
        the sender first; the one before it stops now.
      }

      <div confirmDetails class="flex flex-col gap-3">
        <app-option
          many
          note="You enter it here instead"
          testId="own-secret"
          [heading]="system().name + ' made its own secret'"
          [checked]="own()"
          [disabled]="rotating()"
          (picked)="own.set($event)"
        />
        @if (own()) {
          <app-field
            name="The sender’s secret"
            for="own-secret-value"
            hint="As the sender shows it, at least 16 characters. Tinfirm keeps it in its vault and never shows it."
          >
            <input
              hlmInput
              id="own-secret-value"
              type="password"
              class="font-mono"
              autocomplete="off"
              spellcheck="false"
              data-testid="own-secret-value"
              [value]="ownSecret()"
              [disabled]="rotating()"
              (input)="ownSecret.set($any($event.target).value)"
            />
          </app-field>
        }
        <app-option
          many
          heading="Stop the old one now"
          note="When it leaked"
          testId="revoke-previous"
          [checked]="revokePrevious()"
          [disabled]="rotating()"
          (picked)="revokePrevious.set($event)"
        />
      </div>
    </app-confirm-dialog>

    <app-panel
      testId="rotated-dialog"
      [heading]="'The new secret of ' + system().name"
      [open]="!!rotated()"
      (closed)="closeRotated()"
    >
      @if (rotated(); as r) {
        <app-webhook-secret
          [(copied)]="copied"
          [secret]="r.secret"
          [proof]="w"
          [previousUntil]="r.previousUntil ? absolute(r.previousUntil) : null"
        />
      }
      <button
        panelFoot
        hlmBtn
        type="button"
        class="max-md:flex-1"
        data-testid="rotated-done"
        [disabled]="!copied()"
        (click)="closeRotated()"
      >
        Done
      </button>
    </app-panel>
  `,
})
export class WebhookSetup {
  private readonly api = inject(Api);
  private readonly notify = inject(Notify);

  readonly companyId = input.required<string>();
  readonly system = input.required<ExternalSystem>();
  readonly canManage = input(false);
  /** The system's own form holds the scheme and the rate. */
  readonly changeSettings = output<void>();
  /** A rotation: the page reads the system again for the secret's new age. */
  readonly rotatedSecret = output<void>();

  protected readonly instructions = computed(() => {
    const w = this.system().webhook;
    return w ? senderInstructions(w) : '';
  });
  /** How a delivery proves itself, with what its scheme checks and what it does not. */
  protected readonly proof = computed(() => {
    const w = this.system().webhook;
    if (!w) return '';
    const parts = [proofLabel(w)];
    if (w.scheme === 'SECRET_HEADER') {
      parts.push(
        'The weaker way: whoever captures one delivery can send any until the secret is rotated',
      );
    }
    if (w.signature) {
      const { deliveryIdHeader, timestamp } = w.signature;
      parts.push(
        `HMAC-SHA256 of the body, ${signatureForm(w.signature)}`,
        deliveryIdHeader
          ? `Delivery ID in the ${deliveryIdHeader} header`
          : 'No header with a delivery ID',
        timestamp
          ? `Sent at ${timestamp}: refused more than 5 minutes from now`
          : 'No time in the body: a delivery of more than 7 days ago can be sent again',
      );
    }
    return parts.length > 1 ? parts.map(withPeriod).join(' ') : parts[0];
  });
  /** "Set 12 Sep 2026", and what its age asks for. */
  protected readonly age = computed(() => {
    const w = this.system().webhook;
    const set = w?.secretSetAt ? `Set ${formatDay(w.secretSetAt)}` : 'Set';
    const parts = [set];
    if (this.due()) parts.push('Rotate it, it is older than 90 days');
    if (w?.previousUntil)
      parts.push(`The one before it works until ${formatAbsolute(w.previousUntil)}`);
    return parts.join('. ');
  });
  protected readonly due = computed(() => secretDue(this.system().webhook?.secretSetAt));
  protected readonly absolute = formatAbsolute;

  protected readonly rotateOpen = signal(false);
  protected readonly rotating = signal(false);
  protected readonly rotateError = signal<string | null>(null);
  /** Whether the rotation drops the current secret at once (a leaked one) instead of after 24 hours. */
  protected readonly revokePrevious = signal(false);
  /** Whether the secret is the sender's own, entered here, instead of a new one from Tinfirm (ADR-0136). */
  protected readonly own = signal(false);
  /** The sender's secret as typed, held only while the dialog is open. */
  protected readonly ownSecret = signal('');
  protected readonly ownSecretFits = computed(() =>
    /^[!-~]{16,500}$/.test(this.ownSecret().trim()),
  );
  /** The new secret, held only while its dialog is open. */
  protected readonly rotated = signal<{ secret: string; previousUntil?: string | null } | null>(
    null,
  );

  protected readonly copied = signal(false);

  /** Asks to rotate the secret. */
  protected openRotate(): void {
    this.rotateError.set(null);
    this.revokePrevious.set(false);
    this.own.set(false);
    this.ownSecret.set('');
    this.rotateOpen.set(true);
  }

  protected async rotate(): Promise<void> {
    if (this.rotating()) return;
    this.rotating.set(true);
    this.rotateError.set(null);
    const body: WebhookRotateRequest = {
      ...(this.revokePrevious() ? { revokePrevious: true } : {}),
      ...(this.own() ? { secret: this.ownSecret().trim() } : {}),
    };
    try {
      const { secret, previousUntil } = await this.api.invoke(rotateWebhookSecret, {
        companyId: this.companyId(),
        systemId: this.system().id,
        ...(Object.keys(body).length ? { body } : {}),
      });
      this.rotateOpen.set(false);
      this.ownSecret.set('');
      // The sender's own secret is not answered: there is nothing to copy.
      if (secret) this.rotated.set({ secret, previousUntil });
      else this.notify.success('The sender’s secret is in use');
      this.rotatedSecret.emit();
    } catch (error) {
      this.rotateError.set(problemMessage(error));
    } finally {
      this.rotating.set(false);
    }
  }

  protected closeRotated(): void {
    this.rotated.set(null);
    this.copied.set(false);
  }
}
