import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { HlmButton } from '@spartan-ng/helm/button';
import type { AgentWidening, Trigger } from '../../../api/generated/models';
import { Notice } from '../../../shared/place/notice';
import { PANEL } from '../../../shared/place/panel';
import { InstructionsDiff } from '../agents/instructions-diff';
import {
  changesOnlyContent,
  skillsSection,
  type WideningAgent,
  wideningSections,
} from '../agents/widening-card';

/** How many changes the notice names before "See every change". */
const NAMED = 3;

/**
 * A new version of a trigger's agent to accept (the package 4 contract, §3.3 and §5.11), above its
 * firings: what it adds over the version the author accepted for the trigger, and every change in a
 * panel. Only the author accepts (the security review of 2026-10-27, H2), with the page's main
 * button: orange for them (`canAccept`), neutral for an admin and the team. A version that changes
 * only what the agent is told (its instructions or skills, D1) says so.
 */
@Component({
  selector: 'app-trigger-widening-card',
  imports: [HlmButton, InstructionsDiff, Notice, ...PANEL],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @let t = trigger();
    <app-notice
      data-testid="trigger-widening"
      [tone]="canAccept() ? 'human' : 'muted'"
      [heading]="
        contentOnly()
          ? 'Version ' + t.currentVersion + ' is told something else'
          : 'Version ' + t.currentVersion + ' may do more'
      "
    >
      <p>
        @if (contentOnly()) {
          Its instructions or skills changed.
        }
        It runs version {{ t.acceptedVersion }} until
        {{
          canAccept() ? 'you accept the new one' : (t.authorName ?? 'its author') + ' accepts it'
        }}.
      </p>
      @if (named().length) {
        <ul class="pt-1.5">
          @for (item of named(); track $index) {
            <li class="flex gap-2 py-0.5">
              <span class="font-mono" aria-hidden="true">+</span>
              <span class="min-w-0 wrap-anywhere" [class.font-mono]="item.mono">{{
                item.text
              }}</span>
            </li>
          }
        </ul>
      }
      @if (sections().length || instructions()) {
        <button
          noticeAction
          hlmBtn
          variant="outline"
          size="sm"
          type="button"
          data-testid="see-every-change"
          (click)="open.set(true)"
        >
          See every change
        </button>
      }
    </app-notice>

    <app-panel
      width="wide"
      testId="trigger-widening-changes"
      [heading]="'What version ' + t.currentVersion + ' changes'"
      [open]="open()"
      (closed)="open.set(false)"
    >
      <dl class="flex flex-col gap-3.5 text-sm">
        @for (section of sections(); track section.key) {
          <div [attr.data-section]="section.key">
            <dt class="text-muted-foreground pb-1 text-xs font-semibold">{{ section.title }}</dt>
            @for (item of section.items; track $index) {
              <dd class="py-0.5 wrap-anywhere" [class.font-mono]="item.mono">{{ item.text }}</dd>
            }
          </div>
        }
        @if (instructions(); as both) {
          <div data-section="instructions">
            <dt class="text-muted-foreground pb-1 text-xs font-semibold">Instructions</dt>
            <dd>
              <app-instructions-diff [accepted]="both.accepted" [current]="both.current" />
            </dd>
          </div>
        }
      </dl>
    </app-panel>
  `,
})
export class TriggerWideningCard {
  readonly trigger = input.required<Trigger>();
  /** What the current version adds (`getTriggerSettings().widening`), when known. */
  readonly widening = input<AgentWidening | null>(null);
  /** The agent, to name its systems and tools; the reader may not see it. */
  readonly agent = input<WideningAgent | null>(null);
  /** The reader is its author, who alone accepts it. */
  readonly canAccept = input(false);

  protected readonly open = signal(false);

  /** The version adds none of what it may reach, only its instructions or skills (D1). */
  protected readonly contentOnly = computed(() => {
    const w = this.widening();
    return !!w && changesOnlyContent(w);
  });

  /**
   * What widened, by kind; without the agent (the reader may not see it), only the skills, which
   * name themselves.
   */
  protected readonly sections = computed(() => {
    const widening = this.widening();
    const agent = this.agent();
    if (!widening) return [];
    if (agent) return wideningSections(widening, agent);
    const skills = skillsSection(widening);
    return skills ? [skills] : [];
  });
  protected readonly named = computed(() =>
    this.sections()
      .flatMap((section) => section.items)
      .slice(0, NAMED),
  );
  /** The instructions of both versions when they differ (D1), as a diff. */
  protected readonly instructions = computed(() => this.widening()?.instructions ?? null);
}
