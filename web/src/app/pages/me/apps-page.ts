import { ChangeDetectionStrategy, Component } from '@angular/core';
import { THING } from '../../shared/place/thing-page';
import { ActsAsYou } from './acts-as-you';
import { ConnectedApps } from './connected-apps';
import { GmailLinks } from './gmail-links';

/** You › Profile › Connected apps: a screen of its own where the profile has no room beside it. */
@Component({
  selector: 'app-apps-page',
  imports: [ConnectedApps, GmailLinks, THING],
  providers: [ActsAsYou],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-thing-page heading="Connected apps" backLabel="your profile" [back]="['/me']">
      <span thingState class="truncate">They act as you until you disconnect them</span>
      <div class="flex max-w-2xl flex-col md:gap-4 md:p-5">
        <app-connected-apps heading="AI apps" />
        <app-gmail-links class="max-md:border-t" heading="Mail" />
      </div>
    </app-thing-page>
  `,
})
export class AppsPage {}
