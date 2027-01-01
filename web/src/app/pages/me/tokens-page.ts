import { ChangeDetectionStrategy, Component } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucidePlus } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import { THING } from '../../shared/place/thing-page';
import { ActsAsYou } from './acts-as-you';
import { PersonalTokens } from './personal-tokens';

/** You › Profile › Access tokens: a screen of its own where the profile has no room beside it. */
@Component({
  selector: 'app-tokens-page',
  imports: [HlmButton, NgIcon, PersonalTokens, THING],
  providers: [ActsAsYou, provideIcons({ lucidePlus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    <app-thing-page heading="Access tokens" backLabel="your profile" [back]="['/me']">
      <span thingState class="truncate">They act as you, from a script or an app</span>
      <div class="max-w-2xl md:p-5"><app-personal-tokens #tokens /></div>
      <button
        thingFoot
        hlmBtn
        type="button"
        class="max-md:h-11.5 max-md:flex-1"
        aria-haspopup="dialog"
        data-testid="new-token"
        (click)="tokens.create()"
      >
        <ng-icon name="lucidePlus" aria-hidden="true" />
        New token
      </button>
    </app-thing-page>
  `,
})
export class TokensPage {}
