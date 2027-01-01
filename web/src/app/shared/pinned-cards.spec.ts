import { TestBed } from '@angular/core/testing';
import type { ConversationBinding, Decision } from '../api/generated/models';
import {
  aBinding,
  aDecision,
  aFixedBinding,
  anApproval,
  aWaitingBinding,
  IDS,
} from '../testing/fixtures';
import { words } from '../testing/words';
import { bindingTextFor, PinnedCards, type PinnedJump, pinnedItems } from './pinned-cards';

const QUESTION = aDecision({ createdAt: '2026-10-12T08:15:00Z' });
const APPROVAL = anApproval({ createdAt: '2026-10-12T08:18:00Z' });
const CONNECT = aWaitingBinding({ waitingSince: '2026-10-12T08:16:00Z' });
const ADMIN_MUST = aWaitingBinding({
  id: 'b-admin',
  systemId: IDS.github,
  reason: 'RECONNECT_COMPANY',
  holderName: 'svc-reader',
});

describe('pinned cards: what is pinned (plan §4.1)', () => {
  it('pins open decisions the reader decides and bindings they act on, longest waiting first', () => {
    const items = pinnedItems([APPROVAL, QUESTION], [CONNECT, ADMIN_MUST, aBinding()], {
      agentName: 'Business analyst',
      mine: true,
    });
    expect(items.map((i) => `${i.kind}:${i.id}`)).toEqual([
      'decision:d1',
      'binding:b-jira',
      'decision:d2',
    ]);
  });

  it.each<[string, Decision]>([
    ['decided', anApproval({ status: 'DECIDED', outcome: 'APPROVED' })],
    ['cancelled', anApproval({ status: 'CANCELLED' })],
    ['someone else’s to decide', anApproval({ mayDecide: false })],
  ])('leaves out a decision that is %s', (_, decision) => {
    expect(pinnedItems([decision], [], { agentName: 'A', mine: true })).toEqual([]);
  });

  it('names the account a tool call runs as from the bound binding of its system', () => {
    const jira = aBinding({ systemId: IDS.jira, text: 'Jira: via Analysts, read-only' });
    expect(bindingTextFor(anApproval(), [aBinding(), jira])).toBe('Jira: via Analysts, read-only');
    expect(bindingTextFor(anApproval(), [aWaitingBinding()])).toBeNull();
    expect(bindingTextFor(aDecision(), [jira])).toBeNull();
    // A trigger's binding through a credential lent read-only says so too.
    expect(bindingTextFor(anApproval(), [aFixedBinding()])).toBe(
      "Jira: svc-reader's reader-bot, chosen by the trigger, read-only",
    );
  });
});

describe('PinnedCards', () => {
  async function render(
    decisions: Decision[],
    bindings: ConversationBinding[] = [],
    inputs: Record<string, unknown> = {},
  ) {
    const fixture = TestBed.createComponent(PinnedCards);
    const ref = fixture.componentRef;
    ref.setInput('decisions', decisions);
    ref.setInput('bindings', bindings);
    ref.setInput('agentName', 'Business analyst');
    for (const [name, value] of Object.entries(inputs)) ref.setInput(name, value);
    await fixture.whenStable();
    const line = fixture.nativeElement.querySelector('[data-testid=pinned-cards]');
    return { fixture, line: line as HTMLElement | null };
  }

  it('renders nothing while nothing waits on the reader', async () => {
    expect((await render([anApproval({ mayDecide: false })], [aBinding()])).line).toBeNull();
    // The Owner reading someone else's conversation acts on nothing in it.
    expect((await render([QUESTION], [CONNECT], { mine: false })).line).toBeNull();
  });

  it('says the oldest card in one line, and asks the page for it', async () => {
    const { fixture, line } = await render([APPROVAL, QUESTION]);
    expect(words(line)).toBe('2 need you Should the brief cover the mobile app too? Answer');
    const jumps: PinnedJump[] = [];
    fixture.componentInstance.jump.subscribe((j) => jumps.push(j));
    line!.querySelector<HTMLElement>('[data-testid=pinned-act]')!.click();
    expect(jumps).toEqual([{ kind: 'decision', id: 'd1' }]);
  });

  it.each<[string, Decision[], ConversationBinding[], string]>([
    ['a question', [QUESTION], [], 'Answer'],
    ['an approval', [APPROVAL], [], 'Decide'],
    ['an account', [], [CONNECT], 'Connect'],
    [
      'a result',
      [anApproval({ subject: { type: 'RESULT', runId: 'run1', writes: [] } })],
      [],
      'Review',
    ],
  ])('names the action for %s', async (_case, decisions, bindings, action) => {
    const { line } = await render(decisions, bindings);
    expect(words(line)).toMatch(/^Needs you /);
    expect(words(line!.querySelector('[data-testid=pinned-act]'))).toBe(action);
  });
});
