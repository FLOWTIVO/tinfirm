import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideKeyRound } from '@ng-icons/lucide';
import { HlmAlertImports } from '@spartan-ng/helm/alert';
import type {
  WebhookSignatureSettings,
  WebhookSystemDetails,
} from '../../../../api/generated/models';
import { CopyButton } from '../../../../shared/copy-button';

export type WebhookScheme = WebhookSystemDetails['scheme'];

/** How a webhook's deliveries are proved, as the system says it. */
export type Proof = Pick<WebhookSystemDetails, 'scheme' | 'secretHeader' | 'signature'>;

/** How the sender proves a delivery is theirs, in a sentence for whoever sets the sender up. */
export function senderInstructions(proof: Proof): string {
  switch (proof.scheme) {
    case 'SECRET_HEADER':
      return `The sender puts the secret itself in the ${proof.secretHeader || 'X-Tinfirm-Secret'} header of each delivery.`;
    case 'BODY_SIGNATURE':
      return `The sender signs each delivery's body with it (HMAC-SHA256) and puts the signature, ${signatureForm(proof.signature)}, in the ${proof.signature?.header ?? ''} header.`;
    default:
      return 'The sender signs each delivery with it as Standard Webhooks do: the webhook-id, webhook-timestamp and webhook-signature headers. Its libraries take the secret as it is.';
  }
}

/** A sender's own signature as written: "in hexadecimal after sha256=". */
export function signatureForm(signature: WebhookSignatureSettings | null | undefined): string {
  const encoding = signature?.encoding === 'BASE64' ? 'in base64' : 'in hexadecimal';
  return signature?.prefix ? `${encoding} after ${signature.prefix}` : encoding;
}

/** The scheme in a few words, for the system's header and its card. */
export function proofLabel(proof: Proof): string {
  switch (proof.scheme) {
    case 'SECRET_HEADER':
      return `Secret in the ${proof.secretHeader || 'X-Tinfirm-Secret'} header`;
    case 'BODY_SIGNATURE':
      return `Signed body, in the ${proof.signature?.header ?? ''} header`;
    default:
      return 'Signed (Standard Webhooks)';
  }
}

/**
 * A webhook system's secret, shown once (package 5, §5.12): on its registration and after a
 * rotation. Tinfirm keeps it in its vault and never answers it again, so the person copies it now.
 */
@Component({
  selector: 'app-webhook-secret',
  imports: [NgIcon, HlmAlertImports, CopyButton],
  providers: [provideIcons({ lucideKeyRound })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-4' },
  template: `
    <div hlmAlert class="border-human" data-testid="webhook-secret-once">
      <ng-icon name="lucideKeyRound" class="text-human" aria-hidden="true" />
      <h3 hlmAlertTitle>Copy the secret now</h3>
      <p hlmAlertDescription>
        Tinfirm shows it only this once. Give it to the sender with the URL below.
        @if (previousUntil(); as until) {
          The previous secret still works until {{ until }}, while you update the sender.
        }
      </p>
    </div>
    <div class="flex flex-col gap-1">
      <span class="text-muted-foreground text-xs font-semibold" id="webhook-secret-label"
        >Secret</span
      >
      <div class="bg-muted/50 flex items-center gap-2 rounded-lg border px-3 py-1.5">
        <code
          class="min-w-0 flex-1 font-mono text-xs break-all select-all"
          aria-labelledby="webhook-secret-label"
          data-testid="webhook-secret"
          >{{ secret() }}</code
        >
        <app-copy-button [value]="secret()" ariaLabel="Copy the secret" />
      </div>
    </div>
    @if (url(); as u) {
      <div class="flex flex-col gap-1">
        <span class="text-muted-foreground text-xs font-semibold" id="webhook-secret-url-label"
          >Delivery URL</span
        >
        <div class="bg-muted/50 flex items-center gap-2 rounded-lg border px-3 py-1.5">
          <code
            class="min-w-0 flex-1 font-mono text-xs break-all select-all"
            aria-labelledby="webhook-secret-url-label"
            >{{ u }}</code
          >
          <app-copy-button [value]="u" ariaLabel="Copy the delivery URL" />
        </div>
      </div>
    }
    <p class="text-muted-foreground text-xs text-pretty">{{ instructions() }}</p>
    @if (created() && proof().scheme === 'BODY_SIGNATURE') {
      <p class="text-xs text-pretty" data-testid="webhook-own-secret-hint">
        <strong class="font-semibold">Does the sender make its own secret?</strong>
        Then you need not copy this one: give the sender the URL, and enter its secret on the
        system’s page, under <strong class="font-semibold">Rotate the secret</strong>.
      </p>
    }
  `,
})
export class WebhookSecret {
  readonly secret = input.required<string>();
  readonly url = input<string | null>(null);
  /** How the sender proves its deliveries: what it does with the secret. */
  readonly proof = input<Proof>({ scheme: 'STANDARD' });
  /** The system was just registered, so its sender may not have a secret of its own yet. */
  readonly created = input(false);
  /** After a rotation: until when the previous secret works, already in words. */
  readonly previousUntil = input<string | null>(null);

  protected readonly instructions = computed(() => senderInstructions(this.proof()));
}
