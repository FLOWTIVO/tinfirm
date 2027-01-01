import { ChangeDetectionStrategy, Component, computed, inject, resource } from '@angular/core';
import { Router } from '@angular/router';
import { provideIcons } from '@ng-icons/core';
import { lucideLogOut, lucideSunMoon } from '@ng-icons/lucide';
import { Api } from '../../api/generated/api';
import { getSystemInfo } from '../../api/generated/functions';
import { Notify } from '../../core/notify';
import { Session } from '../../core/session';
import { type Theme, ThemeService } from '../../core/theme';
import { Setting, Sheet } from '../../shared/place/rows';
import { Segmented, type SegmentedOption } from '../../shared/segmented';

const THEMES: readonly SegmentedOption[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'device', label: 'Device' },
];

/** What holds for this browser alone: its theme and its session; and the version that runs. */
@Component({
  selector: 'app-this-device',
  imports: [Segmented, Setting, Sheet],
  providers: [provideIcons({ lucideLogOut, lucideSunMoon })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-2' },
  template: `
    <app-sheet card class="divide-y">
      <div app-setting name="Theme" icon="lucideSunMoon" [opens]="false">
        <app-segmented
          settingEnd
          class="w-auto! shrink-0"
          inputId="theme"
          label="Theme"
          [options]="themes"
          [value]="picked()"
          (valueChange)="pick($event)"
        />
      </div>
      <button
        app-setting
        type="button"
        name="Log out"
        icon="lucideLogOut"
        data-testid="log-out"
        [opens]="false"
        (click)="logOut()"
      ></button>
    </app-sheet>
    @if (system.hasValue()) {
      <p class="text-muted-foreground px-1 text-xs">Tinfirm {{ system.value().version }}</p>
    }
  `,
})
export class ThisDevice {
  private readonly api = inject(Api);
  private readonly router = inject(Router);
  private readonly notify = inject(Notify);
  private readonly session = inject(Session);
  private readonly theme = inject(ThemeService);

  protected readonly themes = THEMES;
  protected readonly picked = computed(() => this.theme.preference() ?? 'device');
  protected readonly system = resource({ loader: () => this.api.invoke(getSystemInfo, {}) });

  protected pick(value: string): void {
    this.theme.set(value === 'device' ? null : (value as Theme));
  }

  protected async logOut(): Promise<void> {
    try {
      await this.session.logout();
    } catch (error) {
      // The local session is gone either way; tell the user the server may still have it.
      this.notify.error('Logged out on this device only', error);
    }
    await this.router.navigate(['/login']);
  }
}
