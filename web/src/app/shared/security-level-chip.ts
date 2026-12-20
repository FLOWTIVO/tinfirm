import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideShieldAlert } from '@ng-icons/lucide';
import type { SecurityLevel } from '../api/generated/models';
import { SECURITY_LEVEL_HINTS, SECURITY_LEVEL_LABELS, securityLevelChip } from './security-levels';

/**
 * A chip for a system's, an agent's or a conversation's security level above Standard (ADR-0131);
 * nothing for Standard, unless `always` says to show it.
 */
@Component({
  selector: 'app-security-level-chip',
  imports: [NgIcon],
  providers: [provideIcons({ lucideShieldAlert })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (shown()) {
      <span
        class="inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-xs font-semibold whitespace-nowrap"
        [class]="classes()"
        [attr.title]="hint()"
        data-testid="security-level"
        [attr.data-level]="level()"
      >
        <ng-icon name="lucideShieldAlert" size="12" aria-hidden="true" />
        {{ label() }}
      </span>
    }
  `,
})
export class SecurityLevelChip {
  readonly level = input.required<SecurityLevel>();
  /** Show Standard too (a system's own page). */
  readonly always = input(false);

  protected readonly shown = computed(() => this.always() || this.level() !== 'STANDARD');
  protected readonly label = computed(() => SECURITY_LEVEL_LABELS[this.level()]);
  protected readonly hint = computed(() => SECURITY_LEVEL_HINTS[this.level()]);
  protected readonly classes = computed(() => securityLevelChip(this.level()));
}
