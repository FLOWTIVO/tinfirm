import type { Agent, AgentTool } from '../../../api/generated/models';
import { RUNTIME_LABELS } from '../../../shared/labels';
import { joinWords } from '../../../shared/words';
import { effectiveMode } from './agent-draft';

/** The words of the agent pages (plan §4.3). */

/** "Claude Code, then Codex": the runtimes in order, the first the default. */
export function runtimesText(runtimes: Agent['runtimes']): string {
  return runtimes.map((r) => RUNTIME_LABELS[r]).join(', then ');
}

/** "Claude Code or Codex": what an agent may run on. */
export function runtimesChoiceText(runtimes: Agent['runtimes']): string {
  const names = runtimes.map((r) => RUNTIME_LABELS[r]);
  const last = names.pop() ?? 'no runtime';
  return names.length > 0 ? `${names.join(', ')} or ${last}` : last;
}

/** How a call of a tool goes now, in a pill: "Allowed" for a read asks once it writes (I19). */
export function toolModeWords(tool: AgentTool): string {
  if (!tool.offered) return 'No longer offered';
  const mode = effectiveMode({
    mode: tool.mode,
    effect: tool.effect ?? null,
    chosenForEffect: tool.chosenForEffect,
  });
  if (mode === 'ALLOW') return 'Allowed';
  // ADR-0124: two people other than the person who started the conversation approve each call.
  return tool.mode === 'ASK' && tool.twoApprovers ? 'Two approvers' : 'Asks you';
}

/** The groups, then the people, the agent is shared with, by name. */
export function sharedNames(agent: Pick<Agent, 'shares' | 'memberShares'>): string[] {
  return [...agent.shares.map((g) => g.name), ...agent.memberShares.map((m) => m.name)];
}

/** Why the reader cannot use the agent, and whom to ask (plan §4.3). */
export function notUsableText(agent: Pick<Agent, 'shares' | 'memberShares' | 'ownerName'>): string {
  const owner = agent.ownerName ? `its owner ${agent.ownerName}` : 'an admin';
  const names = sharedNames(agent);
  if (names.length === 0) {
    return `It is not shared with anyone yet; ask ${owner} to share it with you or your group.`;
  }
  return `Shared with ${joinWords(names)}; ask ${owner} to share it with you.`;
}
