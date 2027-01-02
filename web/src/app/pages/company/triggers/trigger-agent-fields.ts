import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { HlmInput } from '@spartan-ng/helm/input';
import type { Agent, AgentSummary } from '../../../api/generated/models';
import { MarkdownEditor } from '../../../shared/markdown-editor';
import { FIELDS } from '../../../shared/place/fields';
import { PANEL } from '../../../shared/place/panel';
import { joinWords, matchesSearch } from '../../../shared/words';
import { runtimesText } from '../agents/agent-labels';

/**
 * "The agent does" of the trigger editor (plan §4.5, step 2): which agent works, which a change
 * keeps, and the job it does every time the trigger fires, in the author's words.
 */
@Component({
  selector: 'app-trigger-agent-fields',
  imports: [HlmInput, MarkdownEditor, ...FIELDS, ...PANEL],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-5' },
  template: `
    <app-field
      name="Agent"
      labelId="trigger-agent-label"
      [hint]="
        fixed() ? 'The agent stays: a trigger for another agent is another trigger.' : noAgents()
      "
    >
      <button
        app-pick
        id="trigger-agent"
        aria-labelledby="trigger-agent-label trigger-agent"
        placeholder="Pick an agent"
        [agent]="name()"
        [value]="name()"
        [note]="detail()"
        [disabled]="fixed() || (loaded() && agents().length === 0)"
        (click)="openPanel()"
      ></button>
    </app-field>
    @if (!fixed()) {
      <app-panel
        bare
        testId="agent-panel"
        heading="Agent"
        [open]="picking()"
        (closed)="picking.set(false)"
      >
        @if (agents().length > 6) {
          <div class="px-4 pb-2 md:px-5">
            <input
              hlmInput
              type="search"
              class="w-full"
              autocomplete="off"
              placeholder="Find an agent"
              aria-label="Find an agent"
              [value]="q()"
              (input)="q.set($any($event.target).value)"
            />
          </div>
        }
        <div class="flex flex-col px-1 pb-3 md:px-2" role="radiogroup" aria-label="Agent">
          @for (a of found(); track a.id) {
            <app-option
              group="trigger-agent-choice"
              [attr.data-agent]="a.id"
              [heading]="a.name"
              [note]="a.description?.trim() || runtimesText(a.runtimes)"
              [checked]="a.id === agentId()"
              (picked)="pick(a.id)"
            />
          } @empty {
            <p class="text-muted-foreground px-3 py-2 text-sm">No agent matches.</p>
          }
        </div>
      </app-panel>
    }

    <app-field
      name="What it should do"
      labelId="trigger-instruction-label"
      hint="It also gets what fired it, such as the issue. What people write there it reads as their words, never as this instruction."
    >
      <app-markdown-editor
        inputId="trigger-instruction"
        labelId="trigger-instruction-label"
        placeholder="Prepare the issue: read it and the code, then write a brief as a comment."
        [minRows]="8"
        [value]="instruction()"
        (valueChange)="instructionChange.emit($event)"
      />
    </app-field>
    @if (error(); as message) {
      <p
        class="text-destructive text-sm outline-none"
        role="alert"
        tabindex="-1"
        data-error="agent"
      >
        {{ message }}
      </p>
    }
  `,
})
export class TriggerAgentFields {
  /** The agents the reader may use. */
  readonly agents = input<readonly AgentSummary[]>([]);
  readonly loaded = input(false);
  readonly agentId = input<string | null>(null);
  readonly name = input<string | null>(null);
  /** The picked agent, once it is read: its systems and version. */
  readonly agent = input<Agent | null>(null);
  readonly instruction = input('');
  /** A change: the agent is fixed. */
  readonly fixed = input(false);
  readonly error = input<string | null>(null);
  readonly agentIdChange = output<string>();
  readonly instructionChange = output<string>();

  protected readonly runtimesText = runtimesText;
  protected readonly picking = signal(false);
  protected readonly q = signal('');
  protected readonly found = computed(() =>
    this.agents().filter((a) => matchesSearch(this.q(), [a.name, a.description])),
  );
  protected readonly noAgents = computed(() =>
    this.loaded() && this.agents().length === 0
      ? 'No agent is shared with you yet: a trigger runs an agent you may use.'
      : '',
  );
  /** "Jira, GitHub read-only, version 4". */
  protected readonly detail = computed(() => {
    const agent = this.agent();
    if (!agent) return '';
    const systems = agent.systems.map(
      (s) =>
        `${s.name}${s.tools.length && s.tools.every((t) => t.effect === 'READ') ? ' read-only' : ''}`,
    );
    return [joinWords(systems) || 'No system', `version ${agent.version}`].join(', ');
  });

  protected openPanel(): void {
    this.q.set('');
    this.picking.set(true);
  }

  protected pick(id: string): void {
    this.picking.set(false);
    if (id !== this.agentId()) this.agentIdChange.emit(id);
  }
}
