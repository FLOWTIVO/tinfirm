import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import type {
  WebhookSignatureSettings,
  WebhookSystemDetails,
} from '../../../../api/generated/models';
import { CopyLine } from '../../../../shared/place/copy-line';
import { FIELDS } from '../../../../shared/place/fields';
import { Notice } from '../../../../shared/place/notice';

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
 * rotation. Tinfirm keeps it in its vault and never answers it again, so the person copies it now,
 * and says so (`copied`) before the host lets them go on.
 */
@Component({
  selector: 'app-webhook-secret',
  imports: [CopyLine, Notice, ...FIELDS],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-4' },
  template: `
    <app-notice tone="human" heading="Copy the secret now" data-testid="webhook-secret-once">
      Tinfirm shows it only this once.
      @if (previousUntil(); as until) {
        The previous one still works until {{ until }}, while you update the sender.
      }
    </app-notice>
    @if (url(); as u) {
      <app-field name="Delivery URL" labelId="webhook-secret-url-label">
        <app-copy-line label="the delivery URL" labelledBy="webhook-secret-url-label" [value]="u" />
      </app-field>
    }
    <app-field name="Secret" labelId="webhook-secret-label">
      <app-copy-line
        label="the secret"
        labelledBy="webhook-secret-label"
        testId="webhook-secret"
        [value]="secret()"
      />
    </app-field>
    <p class="text-muted-foreground text-sm text-pretty">{{ instructions() }}</p>
    @if (sender() && proof().scheme === 'BODY_SIGNATURE') {
      <p class="text-muted-foreground text-sm text-pretty" data-testid="webhook-own-secret-hint">
        Does {{ sender() }} make its own secret? Then give it only the URL, and enter its secret
        under Setup, Secret.
      </p>
    }
    <app-option
      many
      heading="I have copied the secret"
      inputId="webhook-secret-copied"
      [checked]="copied()"
      (picked)="copied.set(!copied())"
    />
  `,
})
export class WebhookSecret {
  readonly secret = input.required<string>();
  readonly url = input<string | null>(null);
  /** How the sender proves its deliveries: what it does with the secret. */
  readonly proof = input<Proof>({ scheme: 'STANDARD' });
  /** The system just added, whose sender may not have a secret of its own yet. */
  readonly sender = input('');
  /** After a rotation: until when the previous secret works, already in words. */
  readonly previousUntil = input<string | null>(null);
  readonly copied = model(false);

  protected readonly instructions = computed(() => senderInstructions(this.proof()));
}
