import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { HlmSpinner } from '@spartan-ng/helm/spinner';
import type { TriggerPreview } from '../../../api/generated/models';
import { ListSkeleton } from '../../../shared/list-skeleton';
import { Notice } from '../../../shared/place/notice';
import { Time } from '../../../shared/time';
import type { WapLine } from '../../../shared/who-acts-who-pays-view';
import { actsLines, hostsLine, keptWords, payerLine } from './trigger-view';

/**
 * "Before you save" of the trigger editor (plan §4.5; the package 4 contract, §5.2 and §5.8), read
 * again after every change: the trigger as one sentence, the account it acts with on each system,
 * who pays, who sees and decides, whether a runner host can run it, a schedule's next firings, what
 * to mind, and for a change how many open conversations keep their accounts. Beside the open section
 * on a wide screen, in a panel elsewhere. The warning when anyone may drive it is
 * `app-trigger-open-events`.
 */
@Component({
  selector: 'app-trigger-preview-panel',
  imports: [HlmSpinner, ListSkeleton, Notice, Time],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'flex flex-col gap-4 text-sm leading-5',
    role: 'region',
    'aria-label': 'Before you save',
    'data-testid': 'trigger-preview',
  },
  template: `
    @if (titled()) {
      <div class="flex items-center justify-between gap-2">
        <h2 class="font-bold">Before you save</h2>
        @if (loading()) {
          <hlm-spinner class="size-3.5" aria-label="Updating the preview" />
        }
      </div>
    }
    @if (preview(); as p) {
      <p class="text-pretty" data-testid="preview-sentence">{{ p.sentence }}</p>
    } @else if (!problem()) {
      <p class="text-muted-foreground text-pretty" data-testid="preview-waiting">
        {{ hint() ?? 'Fill in the trigger to see who acts and who pays.' }}
      </p>
    }
    @if (problem(); as message) {
      <app-notice tone="fail" role="alert" data-testid="preview-error">{{ message }}</app-notice>
    }

    @if (preview(); as p) {
      <dl class="flex flex-col gap-3" data-testid="who-acts-who-pays">
        @for (fact of facts(); track fact.name) {
          <div [attr.data-fact]="fact.name">
            <dt class="text-muted-foreground text-xs">{{ fact.name }}</dt>
            @for (line of fact.lines; track line.key) {
              <dd class="wrap-anywhere" [attr.data-tone]="line.tone">
                {{ line.text }}
                @if (line.detail; as detail) {
                  <span
                    class="block text-xs text-pretty"
                    [class]="line.tone === 'ok' ? 'text-muted-foreground' : inks[line.tone]"
                    >{{ detail }}</span
                  >
                }
              </dd>
            }
          </div>
        }
        @if (p.nextFirings.length) {
          <div>
            <dt class="text-muted-foreground text-xs">Next firings</dt>
            <dd>
              <ul class="flex flex-col" data-testid="preview-firings">
                @for (f of p.nextFirings; track f) {
                  <li><app-time [value]="f" mode="absolute" /></li>
                }
              </ul>
            </dd>
          </div>
        }
      </dl>
      @if (warnings().length) {
        <app-notice tone="warn" heading="Mind that" data-testid="preview-warnings">
          @for (w of warnings(); track w) {
            <p>{{ w }}</p>
          }
        </app-notice>
      }
    } @else if (loading() && !problem()) {
      <app-list-skeleton [rows]="2" />
    }
  `,
})
export class TriggerPreviewPanel {
  readonly preview = input<TriggerPreview | null>(null);
  readonly loading = input(false);
  /** The preview's refusal, in words. */
  readonly problem = input<string | null>(null);
  /** Why there is no preview yet. */
  readonly hint = input<string | null>(null);
  readonly reader = input<string | null>(null);
  /** Who sees its conversations and decides, in words; left out where the page says it elsewhere. */
  readonly decides = input<string | null>(null);
  /** With its heading; off where a panel's title says "Before you save". */
  readonly titled = input(true);

  protected readonly inks = {
    ok: '',
    later: '',
    you: 'text-human',
    blocked: 'text-warning',
    gone: 'text-muted-foreground',
  };

  /** Without the one that tells an API client which field to send: the editor asks for it itself. */
  protected readonly warnings = computed(() =>
    (this.preview()?.warnings ?? []).filter((w) => !w.includes('acknowledgeOpenEvents')),
  );

  protected readonly facts = computed<readonly { name: string; lines: readonly WapLine[] }[]>(
    () => {
      const p = this.preview();
      if (!p) return [];
      const decides = this.decides();
      const kept = keptWords(p);
      const words = (key: string, text: string): WapLine[] => [{ key, text, tone: 'ok' }];
      return [
        { name: 'Acts as', lines: actsLines(p, this.reader()) },
        { name: 'Pays', lines: [payerLine(p.payer, this.reader())] },
        ...(decides ? [{ name: 'Sees and decides', lines: words('decides', decides) }] : []),
        { name: 'Runs on', lines: [hostsLine(p.hosts)] },
        ...(kept ? [{ name: 'Open conversations', lines: words('kept', kept) }] : []),
      ];
    },
  );
}
