import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideBuilding2, lucideCheck, lucideChevronsUpDown } from '@ng-icons/lucide';
import { HlmDropdownMenuImports } from '@spartan-ng/helm/dropdown-menu';
import { HlmSidebarImports } from '@spartan-ng/helm/sidebar';
import { Session } from '../core/session';
import { Companies, letterOf } from './companies';

/** At the top of the menu: the company it is of, and a menu with the reader's others. */
@Component({
  selector: 'app-company-switcher',
  imports: [HlmDropdownMenuImports, HlmSidebarImports, NgIcon],
  providers: [provideIcons({ lucideBuilding2, lucideCheck, lucideChevronsUpDown })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ul hlmSidebarMenu>
      <li hlmSidebarMenuItem>
        <button
          hlmSidebarMenuButton
          type="button"
          class="data-open:bg-sidebar-accent h-11 rounded-[10px] group-data-[collapsible=icon]:size-10! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0!"
          data-testid="company-switcher"
          align="start"
          [hlmDropdownMenuTrigger]="menu"
          [tooltip]="companies.name()"
        >
          <span
            class="bg-primary text-primary-foreground hidden size-8 shrink-0 items-center justify-center rounded-[10px] text-[0.8125rem] font-semibold group-data-[collapsible=icon]:flex"
            aria-hidden="true"
            >{{ letter() }}</span
          >
          <span
            class="min-w-0 flex-1 truncate font-semibold group-data-[collapsible=icon]:sr-only"
            >{{ companies.name() }}</span
          >
          <span class="sr-only">&ngsp;Switch company</span>
          <ng-icon
            name="lucideChevronsUpDown"
            class="group-data-[collapsible=icon]:hidden!"
            aria-hidden="true"
          />
        </button>
      </li>
    </ul>

    <ng-template #menu>
      <hlm-dropdown-menu class="w-70">
        <hlm-dropdown-menu-label>Your companies</hlm-dropdown-menu-label>
        @for (company of companies.all(); track company.membership.companyId) {
          <button
            hlmDropdownMenuItem
            type="button"
            class="min-h-11 gap-3 text-start"
            (triggered)="companies.switchTo(company.membership)"
          >
            <span
              class="flex size-7 shrink-0 items-center justify-center rounded-[8px] text-xs font-semibold"
              aria-hidden="true"
              [class]="
                company.current
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-secondary text-muted-foreground'
              "
              >{{ company.letter }}</span
            >
            <span class="min-w-0 flex-1 truncate font-semibold">{{ company.name }}</span>
            <span class="text-muted-foreground text-[0.8125rem]">{{ company.role }}</span>
            @if (company.current) {
              <ng-icon name="lucideCheck" class="text-primary" aria-label="current" />
            }
          </button>
        } @empty {
          <p class="text-muted-foreground px-1.5 py-1 text-sm">
            You're not a member of any company.
          </p>
        }
        @if (session.isInstanceAdmin()) {
          <hlm-dropdown-menu-separator />
          <button
            hlmDropdownMenuItem
            type="button"
            class="min-h-11 gap-3 text-start"
            (triggered)="companies.openAll()"
          >
            <ng-icon name="lucideBuilding2" class="mx-1.5" aria-hidden="true" />
            <span class="font-semibold">All companies</span>
          </button>
        }
      </hlm-dropdown-menu>
    </ng-template>
  `,
})
export class CompanySwitcher {
  protected readonly session = inject(Session);
  protected readonly companies = inject(Companies);
  protected readonly letter = computed(() => letterOf(this.companies.name()));
}
