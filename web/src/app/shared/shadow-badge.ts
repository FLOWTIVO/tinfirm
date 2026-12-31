import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideEyeOff, lucideFlaskConical } from '@ng-icons/lucide';

/**
 * Marks a shadow conversation wherever one is listed (ADR-0126, decision 1): it wrote nothing
 * outside Tinfirm, and what it would have written are its proposals. Neutral and dashed: nothing
 * waits on anyone. A test of an agent (ADR-0138) is one too, and says that it is a test.
 */
@Component({
  selector: 'app-shadow-badge',
  imports: [NgIcon],
  providers: [provideIcons({ lucideEyeOff, lucideFlaskConical })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    <span
      class="bg-card text-muted-foreground inline-flex h-5 shrink-0 items-center gap-1 rounded-full border border-dashed px-2 text-xs font-semibold"
      data-testid="shadow-badge"
      [title]="
        (test() ? 'A test of its agent' : 'A shadow conversation') +
        ': nothing it would write outside Tinfirm is written; its writes are its proposals'
      "
    >
      <ng-icon
        [name]="test() ? 'lucideFlaskConical' : 'lucideEyeOff'"
        size="12"
        aria-hidden="true"
      />
      {{ test() ? 'Test' : 'Shadow' }}
    </span>
  `,
})
export class ShadowBadge {
  readonly test = input(false);
}
