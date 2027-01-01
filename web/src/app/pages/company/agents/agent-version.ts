import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { HlmButton } from '@spartan-ng/helm/button';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import { Api } from '../../../api/generated/api';
import { acceptAgentVersion } from '../../../api/generated/functions';
import type { Agent, AgentWidening } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { mediaQuery, PHONE_SCREEN } from '../../../core/media-query';
import { ErrorAlert } from '../../../shared/error-alert';
import { THING } from '../../../shared/place/thing-page';
import { Tile } from '../../../shared/place/tile';
import { changesOnlyContent, WideningList, wideningSections } from './widening-card';

/**
 * An agent's new version, which may do more than the one the reader accepted (PLATFORM.md §6): what
 * it adds and how its instructions changed, and "Accept version 8", which names the version shown so
 * that nothing is accepted unseen (`acceptAgentVersion`).
 */
@Component({
  selector: 'app-agent-version',
  imports: [RouterLink, HlmButton, HlmSpinner, ErrorAlert, ...THING, Tile, WideningList],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-h-0 flex-1 flex-col' },
  template: `
    @let a = agent();
    @let w = widening();
    <app-thing-page
      [heading]="phone() ? 'New version' : 'New version of ' + a.name"
      [back]="back()"
      [backLabel]="a.name"
      [beside]="beside()"
      data-testid="agent-version"
    >
      <app-tile thingLead [agent]="a.name" />
      <ng-container thingState>{{
        (phone() ? a.name + ', version ' : 'Version ') + w.currentVersion
      }}</ng-container>
      <ng-container thingActions>
        @if (!phone()) {
          <a hlmBtn variant="outline" queryParamsHandling="preserve" [routerLink]="back()">Later</a>
          <button
            hlmBtn
            type="button"
            data-testid="accept-version"
            [disabled]="busy()"
            (click)="accept()"
          >
            @if (busy()) {
              <hlm-spinner aria-hidden="true" />
            }
            Accept version {{ w.currentVersion }}
          </button>
        }
      </ng-container>

      <div class="flex max-w-3xl flex-col gap-4 px-4 py-4 md:px-5">
        <app-error-alert [message]="error()" testId="widening-error" />
        <p class="text-[0.9375rem] leading-6 text-pretty">
          @if (contentOnly()) {
            Version {{ w.currentVersion }} changes what it is told: its instructions or skills. Your
            conversations keep version {{ w.acceptedVersion }} until you accept it.
          } @else {
            Version {{ w.currentVersion }} may do more than version {{ w.acceptedVersion }}. Your
            conversations keep version {{ w.acceptedVersion }} until you accept it.
          }
        </p>
        <app-widening-list [sections]="sections()" [instructions]="w.instructions" />
        <p class="text-muted-foreground text-[0.8125rem] leading-[1.125rem]">
          What it no longer has applies already; only this waits.
        </p>
      </div>

      @if (phone()) {
        <ng-container thingFoot>
          <a
            hlmBtn
            variant="outline"
            class="h-11.5"
            queryParamsHandling="preserve"
            [routerLink]="back()"
            >Later</a
          >
          <button
            hlmBtn
            type="button"
            class="h-11.5 flex-1"
            data-testid="accept-version"
            [disabled]="busy()"
            (click)="accept()"
          >
            @if (busy()) {
              <hlm-spinner aria-hidden="true" />
            }
            Accept version {{ w.currentVersion }}
          </button>
        </ng-container>
      }
    </app-thing-page>
  `,
})
export class AgentVersion {
  private readonly api = inject(Api);

  readonly companyId = input.required<string>();
  readonly agent = input.required<Agent>();
  readonly widening = input.required<AgentWidening>();
  readonly back = input.required<readonly unknown[]>();
  readonly beside = input(false);
  /** The reader accepted it: the page reads the agent again. */
  readonly accepted = output<void>();

  protected readonly phone = mediaQuery(PHONE_SCREEN);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly sections = computed(() => wideningSections(this.widening(), this.agent()));
  protected readonly contentOnly = computed(() => changesOnlyContent(this.widening()));

  protected async accept(): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.api.invoke(acceptAgentVersion, {
        companyId: this.companyId(),
        agentId: this.agent().id,
        body: { version: this.widening().currentVersion },
      });
      this.accepted.emit();
    } catch (error) {
      this.error.set(problemMessage(error));
    } finally {
      this.busy.set(false);
    }
  }
}
