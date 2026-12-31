import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircleAlert } from '@ng-icons/lucide';
import { HlmAlertImports } from '@spartan-ng/helm/alert';

/** Why something failed, in an alert; nothing while there is no message. */
@Component({
  selector: 'app-error-alert',
  imports: [NgIcon, HlmAlertImports],
  providers: [provideIcons({ lucideCircleAlert })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    @if (message(); as text) {
      <div hlmAlert variant="destructive" [attr.data-testid]="testId()">
        <ng-icon name="lucideCircleAlert" aria-hidden="true" />
        <p hlmAlertDescription>{{ text }}</p>
      </div>
    }
  `,
})
export class ErrorAlert {
  readonly message = input.required<string | null | undefined>();
  /** The alert's `data-testid`. */
  readonly testId = input<string | null | undefined>(null);
}
