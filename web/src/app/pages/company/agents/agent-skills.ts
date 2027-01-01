import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideDownload } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import type { Agent, AgentSkill } from '../../../api/generated/models';
import { agentSkillUrl, zipName } from '../skills/skill-labels';

/** Whether the library has a newer version than the one the agent pins, which its editors may take. */
export function hasUpdate(
  skill: Pick<AgentSkill, 'version' | 'latestVersion' | 'deleted'>,
): boolean {
  return !skill.deleted && skill.latestVersion > skill.version;
}

/** "3, one has an update": an agent's skills in one line. */
export function skillsText(agent: Pick<Agent, 'skills' | 'editableByMe'>): string {
  const all = agent.skills.length;
  if (all === 0) return 'None';
  const updates = agent.editableByMe ? agent.skills.filter(hasUpdate).length : 0;
  if (updates === 0) return agent.skills.map((s) => s.name).join(', ');
  return `${all}, ${updates === 1 ? 'one has an update' : `${updates} have updates`}`;
}

/**
 * An agent's skills (ADR-0064; the skills contract §5.2, §5.4), on its page: each by name, with
 * its pinned version's description. Whoever sees the agent downloads the version it pins, as they
 * read its instructions. Its editors see the updates the library has ("Update to v5") and a
 * skill deleted from the library, which the agent keeps; they change the pins in the editor.
 */
@Component({
  selector: 'app-agent-skills',
  imports: [RouterLink, NgIcon, HlmButton],
  providers: [provideIcons({ lucideDownload })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex min-w-0 flex-col gap-2', 'data-testid': 'agent-skills' },
  template: `
    @let a = agent();
    @if (a.skills.length > 0) {
      <ul class="flex flex-col gap-2.5" aria-label="Skills">
        @for (s of a.skills; track s.skillId) {
          <li class="flex min-w-0 items-center gap-2" [attr.data-skill]="s.skillId">
            <div class="flex min-w-0 flex-1 flex-col">
              <p class="flex flex-wrap items-baseline gap-x-1.5 text-sm leading-5">
                @if (a.editableByMe && !s.deleted) {
                  <a
                    class="focus-visible:ring-ring/50 rounded-sm font-semibold underline-offset-2 outline-none hover:underline focus-visible:ring-3"
                    data-testid="skill-name"
                    [routerLink]="['/c', companyId(), 'skills', s.skillId]"
                    >{{ s.name }}</a
                  >
                } @else {
                  <span class="font-semibold" data-testid="skill-name">{{ s.name }}</span>
                }
                <span
                  class="text-muted-foreground font-mono text-xs"
                  data-testid="skill-pinned"
                  [attr.title]="'It pins version ' + s.version"
                  >v{{ s.version }}</span
                >
              </p>
              <p class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] text-pretty">
                @if (s.deleted) {
                  <span
                    data-testid="skill-deleted"
                    title="The agent keeps the version it pins, which no one can move"
                    >Deleted from the library ·</span
                  >
                }
                {{ s.description }}
              </p>
            </div>
            @if (a.editableByMe && !s.deleted && update(s)) {
              <a
                hlmBtn
                variant="ghost"
                size="sm"
                class="text-primary shrink-0"
                data-testid="skill-update"
                [routerLink]="['/c', companyId(), 'agents', a.id, 'edit']"
                [queryParams]="{ tab: 'skills' }"
                [attr.aria-label]="'Update ' + s.name + ' to version ' + s.latestVersion"
                >Update to v{{ s.latestVersion }}</a
              >
            }
            <a
              hlmBtn
              variant="ghost"
              size="icon-sm"
              class="text-muted-foreground shrink-0"
              data-testid="skill-download"
              title="Download"
              [href]="url(s)"
              [attr.download]="zip(s)"
              [attr.aria-label]="'Download ' + s.name + ', version ' + s.version"
            >
              <ng-icon name="lucideDownload" aria-hidden="true" />
            </a>
          </li>
        }
      </ul>
    } @else {
      <p class="text-muted-foreground text-sm" data-testid="no-skills">
        None: it works from its instructions alone.
      </p>
    }
    @if (a.editableByMe) {
      <a
        hlmBtn
        variant="link"
        size="sm"
        class="self-start px-0"
        data-testid="edit-skills"
        [routerLink]="['/c', companyId(), 'agents', a.id, 'edit']"
        [queryParams]="{ tab: 'skills' }"
        >{{ a.skills.length > 0 ? 'Change its skills' : 'Add skills from the library' }}</a
      >
    }
  `,
})
export class AgentSkills {
  readonly companyId = input.required<string>();
  readonly agent = input.required<Pick<Agent, 'id' | 'name' | 'skills' | 'editableByMe'>>();

  protected update(skill: AgentSkill): boolean {
    return hasUpdate(skill);
  }

  protected url(skill: AgentSkill): string {
    return agentSkillUrl(this.companyId(), this.agent().id, skill.skillId);
  }

  protected zip(skill: AgentSkill): string {
    return zipName(skill.name, skill.version);
  }
}
