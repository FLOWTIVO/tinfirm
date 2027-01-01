import type { Provider } from '@angular/core';
import { provideIcons } from '@ng-icons/core';
import {
  lucideGitBranch,
  lucideMessageSquare,
  lucidePlug,
  lucideRss,
  lucideSquareKanban,
  lucideWebhook,
} from '@ng-icons/lucide';
import type { SystemKind } from '../api/generated/models';

/** The icon of each kind of system, for the tile of its rows; its host provides `SYSTEM_ICONS`. */
export const SYSTEM_KIND_ICONS: Record<SystemKind, string> = {
  JIRA_DC: 'lucideSquareKanban',
  JIRA_CLOUD: 'lucideSquareKanban',
  LINEAR: 'lucideSquareKanban',
  GITHUB: 'lucideGitBranch',
  GITLAB: 'lucideGitBranch',
  BITBUCKET_CLOUD: 'lucideGitBranch',
  BITBUCKET_DC: 'lucideGitBranch',
  GIT: 'lucideGitBranch',
  MCP: 'lucidePlug',
  SLACK: 'lucideMessageSquare',
  TEAMS: 'lucideMessageSquare',
  BUZZ: 'lucideMessageSquare',
  WEBHOOK: 'lucideWebhook',
  FEED: 'lucideRss',
};

/** Of a system whose kind is not known. */
export const SYSTEM_ICON = 'lucidePlug';

/** What those names need: with the icons of the host's own, in one `provideIcons`. */
export const SYSTEM_ICON_SET = {
  lucideGitBranch,
  lucideMessageSquare,
  lucidePlug,
  lucideRss,
  lucideSquareKanban,
  lucideWebhook,
};

export function provideSystemIcons(): Provider {
  return provideIcons(SYSTEM_ICON_SET);
}
