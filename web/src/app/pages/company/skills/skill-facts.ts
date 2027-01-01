import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideBot, lucideFiles, lucideUser, lucideUsers } from '@ng-icons/lucide';
import { HlmButton } from '@spartan-ng/helm/button';
import type { Skill, SkillVersion, SkillVersionSummary } from '../../../api/generated/models';
import { CallerPrincipal } from '../../../core/caller-principal';
import { fileSize } from '../../../shared/files/file-labels';
import { Fold } from '../../../shared/place/fold';
import { plural } from '../../../shared/words';
import { sharedWithText } from './skill-labels';
import type { SkillSharing } from './skill-sharing';

/** Whom a skill is shared with: its groups and people, and to who only reads it, who changes it. */
@Component({
  selector: 'app-skill-shared-with',
  imports: [NgIcon],
  providers: [provideIcons({ lucideUser, lucideUsers })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-2 text-sm empty:hidden' },
  template: `
    @let s = skill();
    @if (s.shareGroupIds.length + s.memberShares.length > 0) {
      <ul class="flex flex-col gap-1.5" aria-label="Shared with">
        @for (g of sharing().sharedGroups(); track g.id) {
          <li class="flex min-w-0 items-center gap-2" [attr.data-group]="g.id">
            <ng-icon name="lucideUsers" class="text-muted-foreground shrink-0" aria-hidden="true" />
            <span class="sr-only">Group</span>
            <span class="truncate" [title]="g.name"
              >{{ g.name
              }}{{
                g.memberCount === undefined ? '' : ', ' + plural(g.memberCount, 'member')
              }}</span
            >
          </li>
        }
        @for (m of sharing().sharedPeople(); track m.principalId) {
          <li class="flex min-w-0 items-center gap-2" [attr.data-person]="m.principalId">
            <ng-icon name="lucideUser" class="text-muted-foreground shrink-0" aria-hidden="true" />
            <span class="sr-only">Person</span>
            <span class="truncate" [title]="m.name">{{ m.name }}</span>
          </li>
        }
      </ul>
    }
    @if (!s.editableByMe) {
      <p class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] text-pretty">
        {{ whoText() }}
      </p>
    }
  `,
})
export class SkillSharedWith {
  private readonly caller = inject(CallerPrincipal);
  readonly skill = input.required<Skill>();
  readonly sharing = input.required<SkillSharing>();
  protected readonly plural = plural;

  protected readonly whoText = computed(() =>
    skillSharingNote(this.skill(), this.caller.id(), false),
  );
}

/** What a share gives, and who changes the skill. */
export function skillSharingNote(
  skill: Pick<Skill, 'ownerName' | 'ownerPrincipalId' | 'shareGroupIds' | 'sharePrincipalIds'>,
  me: string | null,
  changing: boolean,
): string {
  const owner = me && me === skill.ownerPrincipalId ? 'you' : (skill.ownerName ?? 'its owner');
  const change = skill.ownerPrincipalId
    ? `Only ${owner} and the company’s admins change it.`
    : 'Only the company’s admins change it.';
  if (!changing && skill.shareGroupIds.length + skill.sharePrincipalIds.length === 0) {
    return `Nobody else reads it or adds it to an agent. ${change}`;
  }
  return `They may read it and add it to the agents they edit. ${change}`;
}

/**
 * The facts of a skill, a line each that unfolds: how many agents use it (to whoever edits it), on
 * a computer whom it is shared with, and the files of the version that shows.
 */
@Component({
  selector: 'app-skill-facts',
  imports: [Fold, HlmButton, RouterLink, SkillSharedWith],
  providers: [provideIcons({ lucideBot, lucideFiles, lucideUsers })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block divide-y border-b' },
  template: `
    @let s = skill();
    @let used = s.agentCount;
    @if (!filesOnly() && used !== null && used !== undefined) {
      <app-fold
        icon="lucideBot"
        data-testid="skill-used-by"
        [name]="used === 0 ? 'Used by no agent yet' : 'Used by ' + plural(used, 'agent')"
        [value]="used === 0 ? 'Add it in an agent’s editor' : 'Each keeps the version it has'"
        [open]="aside()"
      >
        <p class="text-muted-foreground text-[0.8125rem] leading-[1.125rem] text-pretty">
          A newer one reaches an agent when its editors move it, on the agent’s page.
        </p>
      </app-fold>
    }
    @if (aside()) {
      <app-fold
        name="Shared with"
        icon="lucideUsers"
        data-testid="skill-sharing"
        [value]="sharedWith()"
        [open]="true"
      >
        <div class="flex flex-col items-start gap-2.5">
          <app-skill-shared-with [skill]="s" [sharing]="sharing()" />
          @if (s.editableByMe) {
            <a
              hlmBtn
              variant="outline"
              size="sm"
              data-testid="change-sharing"
              queryParamsHandling="preserve"
              [routerLink]="['/c', companyId(), 'skills', s.id, 'sharing']"
              >Change</a
            >
          }
        </div>
      </app-fold>
    }
    @if (summary(); as v) {
      <app-fold
        name="Files"
        icon="lucideFiles"
        data-testid="skill-files"
        [value]="plural(v.fileCount, 'file') + ', ' + size(v.sizeBytes)"
        [open]="aside()"
      >
        @if (version(); as read) {
          <ul class="flex flex-col gap-1.5" aria-label="Files">
            @for (f of read.files; track f.path) {
              <li
                class="flex min-w-0 items-baseline justify-between gap-3 font-mono text-xs leading-5"
                [attr.data-path]="f.path"
              >
                <span class="truncate" [title]="f.path">{{ f.path }}</span>
                <span class="text-muted-foreground shrink-0">{{ size(f.sizeBytes) }}</span>
              </li>
            }
          </ul>
        } @else {
          <p class="text-muted-foreground text-[0.8125rem]">Not read yet.</p>
        }
      </app-fold>
    }
  `,
})
export class SkillFacts {
  readonly companyId = input.required<string>();
  readonly skill = input.required<Skill>();
  readonly sharing = input.required<SkillSharing>();
  /** The version that shows, and what was read of it. */
  readonly summary = input<SkillVersionSummary | undefined>();
  readonly version = input<SkillVersion | undefined>();
  readonly aside = input(false, { transform: booleanAttribute });
  /** An older version on its own screen: nothing of the skill as it is now. */
  readonly filesOnly = input(false);

  protected readonly plural = plural;
  protected readonly size = fileSize;
  protected readonly sharedWith = computed(() => {
    const s = this.skill();
    const sharing = this.sharing();
    const groups = sharing.groupsRes.hasValue() ? sharing.sharedGroups().map((g) => g.name) : [];
    const people = s.memberShares.map((m) => m.name);
    return sharedWithText(groups, s.shareGroupIds.length, people, people.length);
  });
}
