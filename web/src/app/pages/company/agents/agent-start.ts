import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  Injectable,
  signal,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCopy, lucideInfo, lucideLayoutTemplate } from '@ng-icons/lucide';
import { Api } from '../../../api/generated/api';
import {
  getAgent,
  getAgentTemplate,
  listSkills,
  listSystems,
} from '../../../api/generated/functions';
import type { Agent, Draft } from '../../../api/generated/models';
import { problemMessage } from '../../../api/problem';
import { loadAll } from '../../../core/company-data';
import { agentPrefill } from '../drafts/draft-prefill';
import { factsWanted, NO_FACTS, readFacts } from '../drafts/draft-reads';
import { joinWords } from '../../../shared/words';
import { type AgentDraft, draftOf, effectiveMode } from './agent-draft';

/** What a new agent starts from, when it is not an empty form (ADR-0139). */
export interface AgentStarted {
  readonly kind: 'copy' | 'template';
  /** The agent it copies, or the template. */
  readonly name: string;
  readonly draft: AgentDraft;
  /** What was left out of it here, and what the person still does, a sentence each. */
  readonly notes: readonly string[];
}

/** As long as an agent's name may be. */
const NAME_MAX = 100;

/** What of the company the person who copies an agent sees, by id. */
export interface SeenByCopier {
  readonly systems: ReadonlySet<string>;
  readonly skills: ReadonlySet<string>;
}

/**
 * A copy of an agent, as a new agent's form: private to whoever makes it, whomever the agent is
 * shared with. What a new agent could not be saved with is left out and named: a system or a skill
 * the person does not see, a tool its system serves no more, a skill that was deleted.
 */
export function copyOf(agent: Agent, seen: SeenByCopier): AgentStarted {
  const whole = draftOf(agent);
  const notes: string[] = [];
  const unseen = whole.systems.filter((s) => !seen.systems.has(s.systemId));
  if (unseen.length > 0) {
    notes.push(
      `You do not see ${joinWords(unseen.map((s) => s.name))}, so the copy goes without ${unseen.length === 1 ? 'it' : 'them'}.`,
    );
  }
  const systems = whole.systems.filter((s) => !unseen.includes(s));
  for (const system of systems) {
    const gone = system.tools.filter((t) => !t.offered);
    if (gone.length === 0) continue;
    notes.push(
      `${system.name} no longer serves ${joinWords(gone.map((t) => t.title ?? t.name))}: left out.`,
    );
  }
  const lost = whole.skills.filter((k) => k.deleted || !seen.skills.has(k.skillId));
  if (lost.length > 0) {
    notes.push(
      `${joinWords(lost.map((k) => k.name))} ${lost.length === 1 ? 'is a skill' : 'are skills'} deleted or not shared with you: left out.`,
    );
  }
  return {
    kind: 'copy',
    name: agent.name,
    notes,
    draft: {
      ...whole,
      name: `Copy of ${agent.name}`.slice(0, NAME_MAX).trimEnd(),
      handle: '',
      systems: systems.map((system) => ({
        ...system,
        // Each as it works now: an "Allowed" its tool outgrew asks (I19), and so does the copy's.
        tools: system.tools
          .filter((t) => t.offered)
          .map((t) => ({ ...t, mode: effectiveMode(t), chosenForEffect: null })),
      })),
      repositories: whole.repositories.filter((r) => seen.systems.has(r.systemId)),
      skills: whole.skills.filter((k) => !lost.includes(k)),
      shareGroupIds: [],
      sharePrincipalIds: [],
    },
  };
}

/**
 * What the editor of a new agent is filled from (ADR-0139): a copy of an agent (`?from=`), or a
 * template that ships with Tinfirm (`?template=`). It reads and stores nothing else: the person
 * adjusts the form and saves it as any new agent.
 */
@Injectable()
export class AgentStart {
  private readonly api = inject(Api);

  readonly started = signal<AgentStarted | null>(null);
  readonly loading = signal(false);
  /** Why the form starts empty after all. */
  readonly problem = signal<string | null>(null);

  copy(companyId: string, agentId: string): Promise<AgentStarted | null> {
    return this.open('The agent to copy is gone, or not shared with you.', async () => {
      const agent = await this.api.invoke(getAgent, { companyId, agentId });
      const [systems, skills] = await Promise.all([
        loadAll((cursor) => this.api.invoke(listSystems, { companyId, limit: 100, cursor })),
        agent.skills.length > 0
          ? loadAll((cursor) => this.api.invoke(listSkills, { companyId, limit: 100, cursor }))
          : [],
      ]);
      return copyOf(agent, {
        systems: new Set(systems.map((s) => s.id)),
        skills: new Set(skills.map((k) => k.id)),
      });
    });
  }

  template(companyId: string, templateKey: string): Promise<AgentStarted | null> {
    return this.open('Tinfirm has no such template.', async () => {
      const template = await this.api.invoke(getAgentTemplate, { companyId, templateKey });
      const body = template.agent as unknown as Draft['body'];
      const wanted = factsWanted(companyId, { kind: 'AGENT', body });
      const facts = wanted ? await readFacts(this.api, wanted) : NO_FACTS;
      return {
        kind: 'template',
        name: template.agent.name,
        draft: agentPrefill(body, facts),
        notes: template.notes,
      };
    });
  }

  /** The latest start: an earlier one that answers after it fills nothing. */
  private latest = 0;

  private async open(
    notFound: string,
    read: () => Promise<AgentStarted>,
  ): Promise<AgentStarted | null> {
    const start = ++this.latest;
    this.loading.set(true);
    this.problem.set(null);
    this.started.set(null);
    try {
      const started = await read();
      if (start !== this.latest) return null;
      this.started.set(started);
      return started;
    } catch (error) {
      if (start === this.latest) {
        this.problem.set(problemMessage(error, { 'status:404': notFound }));
      }
      return null;
    } finally {
      if (start === this.latest) this.loading.set(false);
    }
  }
}

/** Above the editor of a new agent: what filled it, and what to look at before saving. */
@Component({
  selector: 'app-agent-start-note',
  imports: [NgIcon],
  providers: [provideIcons({ lucideCopy, lucideInfo, lucideLayoutTemplate })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block empty:hidden' },
  template: `
    @if (start.started(); as s) {
      <section
        class="bg-card flex items-start gap-2 rounded-xl border px-4 py-3 text-sm"
        aria-label="What this form starts from"
        data-testid="agent-start"
      >
        <ng-icon
          class="text-primary mt-0.5 shrink-0"
          aria-hidden="true"
          [name]="s.kind === 'copy' ? 'lucideCopy' : 'lucideLayoutTemplate'"
        />
        <div class="flex min-w-0 flex-col gap-1.5">
          <p class="text-pretty">{{ sentence() }}</p>
          @if (s.notes.length > 0) {
            <ul class="text-muted-foreground list-disc space-y-0.5 ps-5" data-testid="start-notes">
              @for (note of s.notes; track $index) {
                <li class="text-pretty break-words">{{ note }}</li>
              }
            </ul>
          }
        </div>
      </section>
    } @else if (start.problem(); as message) {
      <p
        class="bg-card text-muted-foreground flex items-start gap-2 rounded-xl border px-4 py-3 text-sm text-pretty"
        role="status"
        data-testid="agent-start-problem"
      >
        <ng-icon name="lucideInfo" class="mt-0.5 shrink-0" aria-hidden="true" />
        {{ message }} The form below starts empty.
      </p>
    }
  `,
})
export class AgentStartNote {
  protected readonly start = inject(AgentStart);
  protected readonly sentence = computed(() => {
    const s = this.start.started();
    if (!s) return '';
    const from = s.kind === 'copy' ? `This copies ${s.name}` : `From the template ${s.name}`;
    return `${from}. Nothing is saved until you press Create agent, and it is private to you until you share it.`;
  });
}
