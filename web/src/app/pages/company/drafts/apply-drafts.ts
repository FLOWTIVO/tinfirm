import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideBot, lucidePlug, lucideZap } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import type { Draft } from '../../../api/generated/models';
import { Notice } from '../../../shared/place/notice';
import { PANEL } from '../../../shared/place/panel';
import { DRAFT_KIND_ICONS, DRAFT_KIND_LABELS } from './drafts';

/** What applying a draft starts, after what it makes: "New trigger, starts at once". */
function begins({ kind, body }: Draft): string {
  const shared = ['shareGroupIds', 'sharePrincipalIds'].some(
    (key) => Array.isArray(body[key]) && body[key].length > 0,
  );
  if (kind === 'TRIGGER') {
    return body['shadow'] === true ? ', in shadow mode: it writes nothing' : ', starts at once';
  }
  return kind === 'AGENT' && shared ? ', shared with others at once' : '';
}

/**
 * The question before several drafts are applied together: which, in which order, and what starts
 * at once.
 */
@Component({
  selector: 'app-apply-drafts',
  imports: [HlmButton, NgIcon, Notice, PANEL],
  providers: [provideIcons({ lucideBot, lucidePlug, lucideZap })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-panel
      testId="apply-drafts"
      [open]="drafts().length > 0"
      [heading]="'Apply ' + drafts().length + ' drafts?'"
      (closed)="closed.emit()"
    >
      <div class="flex flex-col gap-3.5 text-sm leading-[1.3125rem]">
        <p>
          They are applied as you, in this order{{
            dependent() ? ', because some of them need another one first' : ''
          }}.
        </p>
        <ol class="divide-y rounded-[14px] border">
          @for (d of drafts(); track d.id) {
            <li class="flex min-h-13 items-center gap-3 px-3.5 py-2">
              <ng-icon
                class="text-muted-foreground shrink-0 text-lg"
                aria-hidden="true"
                [name]="icons[d.kind]"
              />
              <span class="flex min-w-0 flex-1 flex-col">
                <span class="leading-5 font-semibold wrap-anywhere">{{ d.title }}</span>
                <span class="text-muted-foreground text-[0.8125rem] leading-[1.125rem]">{{
                  labels[d.kind] + begins(d)
                }}</span>
              </span>
            </li>
          }
        </ol>
        <app-notice>Each one can be paused or deleted later.</app-notice>
      </div>
      <button
        panelFoot
        hlmBtn
        variant="outline"
        type="button"
        class="max-md:flex-1"
        (click)="closed.emit()"
      >
        Cancel
      </button>
      <button
        panelFoot
        hlmBtn
        type="button"
        class="max-md:flex-1"
        data-testid="apply-drafts-apply"
        (click)="apply.emit()"
      >
        Apply {{ drafts().length }}
      </button>
    </app-panel>
  `,
})
export class ApplyDrafts {
  /** The drafts to apply, in their order; none while nothing is asked. */
  readonly drafts = input.required<readonly Draft[]>();
  readonly apply = output<void>();
  readonly closed = output<void>();

  protected readonly icons = DRAFT_KIND_ICONS;
  protected readonly labels = DRAFT_KIND_LABELS;
  protected readonly begins = begins;
  protected readonly dependent = computed(() =>
    this.drafts().some((d) => this.drafts().some((other) => d.dependsOn.includes(other.id))),
  );
}
