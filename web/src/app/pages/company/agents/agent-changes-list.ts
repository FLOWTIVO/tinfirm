import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideIdCard,
  lucideLibraryBig,
  lucidePlug,
  lucideScrollText,
  lucideServer,
  lucideShieldPlus,
  lucideUsers,
} from '@ng-icons/lucide';
import type { AgentChangeItem } from './agent-changes';
import { SECTIONS } from './editor-sections';

/** What a save changes, a line each: with a shield what lets the agent do more. */
@Component({
  selector: 'app-agent-changes',
  imports: [NgIcon],
  providers: [
    provideIcons({
      lucideIdCard,
      lucideLibraryBig,
      lucidePlug,
      lucideScrollText,
      lucideServer,
      lucideShieldPlus,
      lucideUsers,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <ul class="flex flex-col gap-2 text-[0.8125rem] leading-[1.125rem]" data-testid="changes">
      @for (change of changes(); track change.key) {
        <li class="flex items-start gap-2.5" [attr.data-change]="change.key">
          <ng-icon
            class="mt-px shrink-0 text-base"
            aria-hidden="true"
            [class]="change.more ? 'text-warning' : 'text-muted-foreground'"
            [name]="change.more ? 'lucideShieldPlus' : iconOf(change)"
          />
          <span class="min-w-0 wrap-anywhere">
            @if (change.more) {
              <b class="font-semibold" data-more>Does more:</b>
            }
            {{ change.text }}
          </span>
        </li>
      }
    </ul>
  `,
})
export class AgentChanges {
  readonly changes = input.required<readonly AgentChangeItem[]>();

  protected iconOf(change: AgentChangeItem): string {
    return SECTIONS.find((s) => s.id === change.section)?.icon ?? 'lucidePlug';
  }
}
