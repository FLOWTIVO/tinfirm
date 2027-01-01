import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { ConversationSummary } from '../../../api/generated/models';
import { aConversationSummary, IDS } from '../../../testing/fixtures';
import { words } from '../../../testing/words';
import { ConversationRow } from './conversation-row';

describe('ConversationRow', () => {
  let fixture: ComponentFixture<ConversationRow>;
  let el: HTMLElement;

  async function render(
    conversation: Partial<ConversationSummary>,
    inputs: Record<string, unknown> = {},
  ): Promise<void> {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    fixture = TestBed.createComponent(ConversationRow);
    fixture.componentRef.setInput('conversation', aConversationSummary(conversation));
    fixture.componentRef.setInput('companyId', 'c1');
    for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);
    el = fixture.nativeElement;
    await fixture.whenStable();
  }

  const by = (testId: string) => el.querySelector(`[data-testid=${testId}]`);

  it.each<[string, Partial<ConversationSummary>, boolean, string | undefined]>([
    [
      'the agent’s answer',
      { lastLine: { kind: 'ANSWER', text: 'The brief is ready.' } },
      true,
      'The brief is ready.',
    ],
    [
      'the reader’s message',
      { lastLine: { kind: 'MESSAGE', text: 'Add the mobile app.' } },
      true,
      'You: Add the mobile app.',
    ],
    [
      'its person’s message, to the Owner',
      { lastLine: { kind: 'MESSAGE', text: 'Add the mobile app.' } },
      false,
      'Add the mobile app.',
    ],
    [
      'a comment on a trigger’s issue, which its author did not write',
      { personPrincipalId: null, lastLine: { kind: 'MESSAGE', text: 'Please look.' } },
      true,
      'Please look.',
    ],
    [
      'the question it waits for',
      {
        waitingOn: 'PERSON',
        waitingReason: 'QUESTION',
        lastLine: { kind: 'QUESTION', text: 'Which coupons apply?' },
      },
      true,
      'Which coupons apply?',
    ],
    [
      'why its last turn failed',
      {
        waitingOn: 'PERSON',
        waitingReason: 'FAILED',
        failureClass: 'INFRA',
        lastLine: { kind: 'MESSAGE', text: 'Go on.' },
      },
      true,
      'Infrastructure error',
    ],
    ['nothing, of a conversation that retention cleared', { lastLine: null }, true, undefined],
  ])('says last: %s', async (_case, conversation, mine, says) => {
    await render(conversation, { mine });
    expect(words(by('conversation-last'))).toBe(says);
  });

  it('opens from anywhere on it, and is marked while it is open beside the list', async () => {
    await render({}, { selectable: true });
    const link = by('conversation-link')!;
    expect(link.getAttribute('href')).toBe(`/c/c1/conversations/${IDS.conversation}`);
    expect(link.className).toContain('after:inset-0');
    expect(link.getAttribute('aria-current')).toBeNull();
    fixture.componentRef.setInput('selected', true);
    await fixture.whenStable();
    expect(link.getAttribute('aria-current')).toBe('page');
  });

  it('says what it cost, or the tokens of a subscription’s, with the turns', async () => {
    const tokens = {
      inputTokens: 1150,
      cacheWriteTokens: 210,
      cachedInputTokens: 5400,
      outputTokens: 325,
    };
    await render({ turnCount: 3, costUsd: 1.24, tokens });
    expect(words(by('conversation-cost'))).toBe('$1.24');
    expect(by('conversation-cost')?.getAttribute('title')).toBe(
      '3 turns · In 1,150 · Cache write 210 · Cache read 5,400 · Out 325',
    );
    fixture.componentRef.setInput(
      'conversation',
      aConversationSummary({ turnCount: 1, costUsd: 0, tokens }),
    );
    await fixture.whenStable();
    expect(by('conversation-cost')).toBeNull();
    expect(words(by('conversation-tokens'))).toBe('7,085 tokens');
    fixture.componentRef.setInput('conversation', aConversationSummary());
    await fixture.whenStable();
    expect(by('conversation-tokens')).toBeNull();
  });
});
