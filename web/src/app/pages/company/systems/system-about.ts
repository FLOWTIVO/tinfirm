import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { SECURITY_LEVEL_LABELS } from '../../../shared/security-levels';
import { capitalised, plural } from '../../../shared/words';
import type { ExternalSystem } from '../../../api/generated/models';
import { pollIntervalPhrase, systemKind } from './system-kinds';

/** A system at a glance, beside its first tab from `lg`: what it is, and what uses it. */
@Component({
  selector: 'app-system-about',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block px-4.5 py-4 text-sm leading-5', 'data-testid': 'system-about' },
  template: `
    @let s = system();
    @let link =
      'text-primary focus-visible:ring-ring/50 rounded-sm font-semibold underline-offset-2 outline-none hover:underline focus-visible:ring-3';
    <div class="flex items-center gap-2 pb-2.5">
      <h2 class="min-w-0 flex-1 font-bold">About</h2>
      @if (canManage()) {
        <button type="button" data-testid="about-change" [class]="link" (click)="edit.emit()">
          Change
        </button>
      }
    </div>
    <dl class="flex flex-col gap-3">
      @for (fact of facts(); track fact.name) {
        <div [attr.data-fact]="fact.name">
          <dt class="text-muted-foreground text-xs">{{ fact.name }}</dt>
          <dd class="wrap-anywhere" [class.font-mono]="fact.mono" [class.text-xs]="fact.mono">
            {{ fact.value }}
          </dd>
        </div>
      }
      @if (canManage() && connection()) {
        <div data-fact="Tested">
          <dt class="text-muted-foreground text-xs">Tested</dt>
          <dd class="wrap-anywhere">
            {{ connection() }}
            @if (!s.paused) {
              <button type="button" [class]="link" data-testid="about-test" (click)="test.emit()">
                Test
              </button>
            }
          </dd>
        </div>
      }
    </dl>
    @if (agents() !== null || triggers() !== null) {
      <h2 class="pt-6 pb-2.5 font-bold">Used by</h2>
      <dl class="flex flex-col gap-3">
        @if (agents() !== null) {
          <div data-fact="Agents">
            <dt class="text-muted-foreground text-xs">Agents</dt>
            <dd>{{ agents() ? plural(agents()!, 'agent') : 'None yet' }}</dd>
          </div>
        }
        @if (triggers(); as n) {
          <div data-fact="Triggers">
            <dt class="text-muted-foreground text-xs">Triggers</dt>
            <dd>
              <button
                type="button"
                data-testid="about-triggers"
                [class]="link"
                (click)="openTriggers.emit()"
              >
                {{ plural(n, 'trigger') }}
              </button>
            </dd>
          </div>
        } @else if (triggers() === 0) {
          <div data-fact="Triggers">
            <dt class="text-muted-foreground text-xs">Triggers</dt>
            <dd>None yet</dd>
          </div>
        }
      </dl>
    }
  `,
})
export class SystemAbout {
  readonly system = input.required<ExternalSystem>();
  readonly canManage = input(false);
  /** How the last test ended, in words; empty for a system with nothing to reach. */
  readonly connection = input('');
  /** How many triggers start on it; null while unknown, or where none can. */
  readonly triggers = input<number | null>(null);
  readonly edit = output<void>();
  readonly test = output<void>();
  readonly openTriggers = output<void>();

  protected readonly plural = plural;
  /** How many agents use it; null where the server does not say. */
  protected readonly agents = computed(() => this.system().agents ?? null);

  protected readonly facts = computed(() => {
    const s = this.system();
    const kind = systemKind(s.kind);
    const network = s.network;
    return [
      ...(s.baseUrl ? [{ name: 'Address', value: s.baseUrl, mono: true }] : []),
      { name: 'Kind', value: kind.label },
      ...(network
        ? [
            {
              name: 'Network',
              value: network.declared ? (network.name ?? network.key) : network.key,
            },
          ]
        : []),
      { name: 'Security level', value: SECURITY_LEVEL_LABELS[s.securityLevel] },
      ...(kind.tools
        ? [{ name: 'In a run its tools are named', value: `${s.handle}_…`, mono: true }]
        : []),
      ...(s.pollIntervalSeconds
        ? [
            {
              name: 'Checked for changes',
              value: capitalised(pollIntervalPhrase(s.pollIntervalSeconds)),
            },
          ]
        : []),
    ] as { name: string; value: string; mono?: boolean }[];
  });
}
