import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  Injectable,
  signal,
} from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideCircle, lucideMinus } from '@ng-icons/lucide';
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
import { Notice } from '../../../shared/place/notice';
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

/** Counts as the heading says them; a longer list says its number. */
const COUNTS = ['', 'One thing', 'Two things', 'Three things', 'Four things', 'Five things'];

/** In the editor of a new agent: what its start left to the person, or why it starts empty. */
@Component({
  selector: 'app-agent-start-note',
  imports: [NgIcon, Notice],
  providers: [provideIcons({ lucideCircle, lucideMinus })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block empty:hidden' },
  template: `
    @if (start.started(); as s) {
      @if (s.notes.length > 0) {
        <section
          class="bg-muted rounded-[14px] px-3.5 py-3 text-sm"
          aria-labelledby="start-heading"
          data-testid="agent-start"
        >
          <h2 class="font-semibold" id="start-heading">{{ heading() }}</h2>
          <ul class="mt-1.5 flex flex-col gap-1.5" data-testid="start-notes">
            @for (note of s.notes; track $index) {
              <li class="text-muted-foreground flex items-start gap-2 text-[0.8125rem] leading-5">
                <ng-icon
                  class="mt-1 shrink-0 text-xs"
                  aria-hidden="true"
                  [name]="s.kind === 'copy' ? 'lucideMinus' : 'lucideCircle'"
                />
                <span class="min-w-0 text-pretty wrap-anywhere">{{ note }}</span>
              </li>
            }
          </ul>
        </section>
      }
    } @else if (start.problem(); as message) {
      <app-notice role="status" data-testid="agent-start-problem">
        {{ message }} The form starts empty.
      </app-notice>
    }
  `,
})
export class AgentStartNote {
  protected readonly start = inject(AgentStart);
  protected readonly heading = computed(() => {
    const s = this.start.started();
    if (!s || s.kind === 'copy') return 'Left out of the copy';
    return `${COUNTS[s.notes.length] ?? `${s.notes.length} things`} to do`;
  });
}
