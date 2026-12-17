import { ChangeDetectionStrategy, Component } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideEyeOff } from '@ng-icons/lucide';

/**
 * Marks a shadow conversation wherever one is listed (ADR-0126, decision 1): it wrote nothing
 * outside Tinfirm, and what it would have written are its proposals. Neutral and dashed: nothing
 * waits on anyone.
 */
@Component({
  selector: 'app-shadow-badge',
  imports: [NgIcon],
  providers: [provideIcons({ lucideEyeOff })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    <span
      class="bg-card text-muted-foreground inline-flex h-5 shrink-0 items-center gap-1 rounded-full border border-dashed px-2 text-xs font-semibold"
      data-testid="shadow-badge"
      title="A shadow conversation: nothing it would write outside Tinfirm is written; its writes are its proposals"
    >
      <ng-icon name="lucideEyeOff" size="12" aria-hidden="true" />
      Shadow
    </span>
  `,
})
export class ShadowBadge {}
