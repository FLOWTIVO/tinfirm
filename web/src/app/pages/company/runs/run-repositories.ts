import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { NgIcon, provideIcons } from '@ng-icons/core';
import { lucideExternalLink, lucideFolderGit2 } from '@ng-icons/lucide';
import type { RunRepository } from '../../../api/generated/models';
import { commitCount, shortSha } from '../../../shared/run-status';

/** What happened in one repository of a run, in a few words. */
export function gitResult(repo: RunRepository, active: boolean): string {
  const commits = repo.commits ?? null;
  if (repo.pushed === true) return commits !== null ? `Pushed ${commitCount(commits)}` : 'Pushed';
  if (repo.pushed === false) {
    if (!commits) return 'No changes';
    if (repo.readOnly) return `${commitCount(commits)}, not pushed (read-only)`;
    return repo.gitRevoked
      ? `${commitCount(commits)}, not pushed (access revoked)`
      : `${commitCount(commits)}, not pushed`;
  }
  return active ? 'Working' : 'No result';
}

/** Why a repository of a run is read-only (the package 3 contract, §3.11). */
export const READ_ONLY_CAUSES: Record<NonNullable<RunRepository['readOnlyCause']>, string> = {
  AGENT: 'The agent may only read this repository',
  GRANT: 'Read-only: the conversation acts through a read-only grant here',
  REQUEST: 'Read access was what the approval gave',
  SHADOW: 'Shadow mode: what the run would have pushed is recorded as a proposal',
};

/**
 * What a revocation of a repository's git token meant for the run (ADR-0116): the host confirmed
 * that it dropped the token; it was sent the revocation and has not confirmed it yet; it was not
 * connected, and is told when it reconnects, before it pushes; or it cannot drop a token, and the
 * run keeps it until it ends.
 */
export function revokedNote(repo: RunRepository): string | null {
  const revoked = repo.gitRevoked;
  if (!revoked) return null;
  switch (revoked.delivery) {
    case 'CONFIRMED':
      return `${revoked.message} The runner host dropped the token.`;
    case 'SENT':
      return `${revoked.message} The runner host was sent this and has not confirmed it yet. It is sent again when the host reconnects.`;
    case 'UNSUPPORTED':
      return `${revoked.message} The runner host cannot drop a token (an older version), so the run keeps its git access until it ends.`;
    default:
      return `${revoked.message} The runner host has not been told yet: it was not connected. It is told when it reconnects, before it pushes this run's work.`;
  }
}

/**
 * The workspace of a run (its conversation's repositories) with what became of each: whether it
 * may only be read and why, its git result once the run has finished, and where Tinfirm revoked
 * the run's git access while it ran, why (ADR-0116). The change requests are the conversation's
 * outputs.
 */
@Component({
  selector: 'app-run-repositories',
  imports: [NgIcon],
  providers: [provideIcons({ lucideExternalLink, lucideFolderGit2 })],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block min-w-0' },
  template: `
    <ul class="divide-y rounded-xl border" aria-label="Repositories of this run">
      @for (repo of repositories(); track repo.dir) {
        <li
          class="flex min-w-0 items-start gap-3 px-3.5 py-2.5 text-[0.8125rem] leading-[1.125rem]"
          data-testid="run-repository"
        >
          <ng-icon
            name="lucideFolderGit2"
            class="text-muted-foreground mt-0.5 shrink-0 text-lg"
            aria-hidden="true"
          />
          <div class="text-muted-foreground flex min-w-0 flex-1 flex-col gap-0.5">
            @if (linkOf(repo); as url) {
              <a
                class="text-foreground focus-visible:ring-ring/50 flex min-w-0 items-center gap-2 rounded-sm text-sm leading-5 font-semibold outline-none hover:underline focus-visible:ring-3"
                target="_blank"
                rel="noopener noreferrer"
                [href]="url"
              >
                <span class="truncate">{{ repo.repositoryName }}</span>
                <ng-icon
                  name="lucideExternalLink"
                  class="text-muted-foreground ms-auto shrink-0"
                  aria-hidden="true"
                />
                <span class="sr-only">(opens in a new tab)</span>
              </a>
            } @else {
              <span class="text-foreground truncate text-sm leading-5 font-semibold">{{
                repo.repositoryName
              }}</span>
            }
            @if (result(repo); as done) {
              <span class="tabular-nums">
                {{ done }}
                @if (repo.headSha) {
                  <code class="font-mono text-xs" [title]="repo.headSha"
                    ><span class="sr-only">at </span>{{ sha(repo.headSha) }}</code
                  >
                }
              </span>
            }
            @if (repo.readOnly) {
              <span data-testid="read-only">{{ readOnlyWhy(repo) }}</span>
            }
            @if (!repo.repositoryName.endsWith(repo.dir)) {
              <span
                >in <code class="font-mono text-xs">/workspace/{{ repo.dir }}</code></span
              >
            }
            @if (revoked(repo); as note) {
              <p>
                <span class="text-destructive font-semibold" data-testid="git-revoked"
                  >Git access revoked.</span
                >
                <span data-testid="git-revoked-note">{{ note }}</span>
              </p>
            }
          </div>
        </li>
      }
    </ul>
  `,
})
export class RunRepositories {
  readonly repositories = input.required<readonly RunRepository[]>();
  /** The run is still queued or running, so there is no git result yet. */
  readonly active = input(false);
  /** Where each repository is on its code host, by its id, as the conversation says. */
  readonly links = input<Readonly<Record<string, string>>>({});

  protected readonly sha = shortSha;

  protected linkOf(repo: RunRepository): string | null {
    return (repo.repositoryId && this.links()[repo.repositoryId]) || null;
  }

  /** Why Tinfirm does not push it. */
  protected readOnlyWhy(repo: RunRepository): string {
    const cause = repo.readOnlyCause ? READ_ONLY_CAUSES[repo.readOnlyCause] : null;
    return cause ?? 'The agent could only read this repository';
  }

  protected revoked(repo: RunRepository): string | null {
    return revokedNote(repo);
  }

  /** One that may only be read has a result only where something was committed. */
  protected result(repo: RunRepository): string | null {
    return repo.readOnly && !repo.commits ? null : gitResult(repo, this.active());
  }
}
