import { NgTemplateOutlet } from '@angular/common';
import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  signal,
} from '@angular/core';
import { Router } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import {
  lucideChevronRight,
  lucideFileInput,
  lucideLayoutTemplate,
  lucidePlus,
  lucideSquarePen,
  lucideWandSparkles,
} from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';
import { mediaQuery, PHONE_SCREEN } from '../../../core/media-query';
import { PANEL } from '../../../shared/place/panel';
import { AgentImportDialog } from './agent-import-dialog';

/** A way to start an agent. */
interface Start {
  readonly id: string;
  readonly label: string;
  readonly note: string;
  readonly icon: string;
  /** Under the company; none opens the import. */
  readonly path?: readonly string[];
}

const STARTS: readonly Start[] = [
  {
    id: 'describe-agent',
    label: 'Describe it',
    note: 'Say what you need. The Setup assistant drafts the agent, you check it.',
    icon: 'lucideWandSparkles',
    path: ['assistant'],
  },
  {
    id: 'agent-templates',
    label: 'Start from a template',
    note: 'Common jobs, filled in',
    icon: 'lucideLayoutTemplate',
    path: ['agents', 'templates'],
  },
  {
    id: 'import-agent',
    label: 'Import a file',
    note: 'An agent someone exported',
    icon: 'lucideFileInput',
  },
  {
    id: 'empty-agent',
    label: 'Start empty',
    note: 'Only a name is required',
    icon: 'lucideSquarePen',
    path: ['agents', 'new'],
  },
];

/**
 * "New agent" and the ways to start one: with the Setup assistant first, from a template, from a
 * file, or empty. A menu under the button, on a phone a sheet from the bottom. With `compact` the
 * button is an icon, beside an open agent.
 */
@Component({
  selector: 'app-new-agent-menu',
  imports: [
    AgentImportDialog,
    HlmButton,
    HlmDropdownMenuImports,
    NgIcon,
    NgTemplateOutlet,
    ...PANEL,
  ],
  providers: [
    provideIcons({
      lucideChevronRight,
      lucideFileInput,
      lucideLayoutTemplate,
      lucidePlus,
      lucideSquarePen,
      lucideWandSparkles,
    }),
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    <ng-template #inside let-start let-first="first">
      <ng-icon
        class="mt-0.5 shrink-0 text-lg"
        aria-hidden="true"
        [class]="first ? 'text-primary' : 'text-muted-foreground'"
        [name]="start.icon"
      />
      <span class="flex min-w-0 flex-1 flex-col">
        <span class="text-foreground text-[0.9375rem] leading-5 font-semibold md:text-sm">{{
          start.label
        }}</span>
        <span class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] text-pretty">{{
          start.note
        }}</span>
      </span>
      @if (first) {
        <ng-icon
          name="lucideChevronRight"
          class="text-muted-foreground mt-0.5 shrink-0"
          aria-hidden="true"
        />
      }
    </ng-template>

    @if (phone()) {
      <button
        hlmBtn
        type="button"
        aria-haspopup="dialog"
        [variant]="main() ? 'default' : 'outline'"
        [attr.data-testid]="testId()"
        (click)="open.set(true)"
      >
        <ng-icon name="lucidePlus" aria-hidden="true" />
        {{ main() ? 'New agent' : 'New' }}
      </button>
      <app-panel
        bare
        heading="New agent"
        testId="new-agent-menu"
        [open]="open()"
        (closed)="open.set(false)"
      >
        <ul class="flex flex-col px-4 pb-4">
          @for (start of starts; track start.id) {
            <li>
              <button
                type="button"
                class="focus-visible:ring-ring/50 flex min-h-12 w-full items-start gap-3.5 rounded-[14px] py-1.5 text-start outline-none focus-visible:ring-3"
                [class]="$first ? 'bg-primary/10 mb-2 px-3.5 py-3.5' : ''"
                [attr.data-testid]="start.id"
                (click)="pick(start)"
              >
                <ng-container
                  [ngTemplateOutlet]="inside"
                  [ngTemplateOutletContext]="{ $implicit: start, first: $first }"
                />
              </button>
            </li>
          }
        </ul>
      </app-panel>
    } @else {
      <button
        hlmBtn
        type="button"
        align="end"
        [size]="compact() ? 'icon' : 'default'"
        [attr.aria-label]="compact() ? 'New agent' : null"
        [attr.data-testid]="testId()"
        [hlmDropdownMenuTrigger]="menu"
      >
        <ng-icon name="lucidePlus" aria-hidden="true" />
        @if (!compact()) {
          New agent
        }
      </button>
      <ng-template #menu>
        <hlm-dropdown-menu class="w-80 p-2" data-testid="new-agent-menu">
          @for (start of starts; track start.id) {
            <button
              hlmDropdownMenuItem
              type="button"
              class="items-start gap-3 rounded-[10px] px-2.5 py-2 text-start"
              [class]="$first ? 'bg-primary/10 focus:bg-primary/15 mb-1.5 py-3' : ''"
              [attr.data-testid]="start.id"
              (triggered)="pick(start)"
            >
              <ng-container
                [ngTemplateOutlet]="inside"
                [ngTemplateOutletContext]="{ $implicit: start, first: $first }"
              />
            </button>
          }
        </hlm-dropdown-menu>
      </ng-template>
    }

    <app-agent-import-dialog
      [companyId]="companyId()"
      [open]="importing()"
      (closed)="importing.set(false)"
    />
  `,
})
export class NewAgentMenu {
  private readonly router = inject(Router);

  readonly companyId = input.required<string>();
  /** An icon alone. */
  readonly compact = input(false, { transform: booleanAttribute });
  /** The one thing to do on the page, on a phone too. */
  readonly main = input(false, { transform: booleanAttribute });
  readonly testId = input('new-agent');

  protected readonly starts = STARTS;
  protected readonly phone = mediaQuery(PHONE_SCREEN);
  protected readonly open = signal(false);
  protected readonly importing = signal(false);

  protected pick(start: Start): void {
    this.open.set(false);
    // Once the menu has closed and given the focus back.
    setTimeout(() => {
      if (!start.path) this.importing.set(true);
      else void this.router.navigate(['/c', this.companyId(), ...start.path]);
    });
  }
}
