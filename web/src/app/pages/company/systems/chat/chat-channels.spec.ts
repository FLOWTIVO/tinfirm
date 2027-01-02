import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { ChatChannel, ExternalSystem } from '../../../../api/generated/models';
import { aChatChannel, aNewSlackSystem, aSlackSystem, IDS } from '../../../../testing/fixtures';
import { problem, provideTestHttp, settle } from '../../../../testing/test-helpers';
import { words } from '../../../../testing/words';
import { ChatChannels, channelState } from './chat-channels';

const CHANNELS = `/api/companies/c1/systems/${IDS.slack}/chat/channels`;

describe('channelState', () => {
  it.each`
    case                     | channel                                                               | kind         | note
    ${'with its trigger'}    | ${aChatChannel()}                                                     | ${'Public'}  | ${null}
    ${'private, no trigger'} | ${aChatChannel({ kind: 'PRIVATE', triggers: [], hasDefault: false })} | ${'Private'} | ${null}
    ${'archived'}            | ${aChatChannel({ archived: true, available: false })}                 | ${'Public'}  | ${'Archived: no trigger answers here'}
    ${'shared'}              | ${aChatChannel({ kind: 'SHARED', available: false })}                 | ${'Shared'}  | ${'Shared with another organisation: no trigger answers here'}
    ${'unavailable'}         | ${aChatChannel({ available: false })}                                 | ${'Public'}  | ${'The bot may not write here'}
  `('reads a channel $case', ({ channel, kind, note }) => {
    expect(channelState(channel)).toEqual({ kind, note });
  });
});

describe('ChatChannels', () => {
  let fixture: ComponentFixture<ChatChannels>;
  let http: HttpTestingController;
  let counts: number[];

  const el = () => fixture.nativeElement as HTMLElement;
  const by = (testId: string) => el().querySelector<HTMLElement>(`[data-testid=${testId}]`);
  const text = (node: Element | null | undefined) => node?.textContent?.replace(/\s+/g, ' ').trim();

  async function create(system: ExternalSystem, items: ChatChannel[] | 'fail') {
    TestBed.configureTestingModule({ providers: [provideRouter([]), ...provideTestHttp()] });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(ChatChannels);
    fixture.componentRef.setInput('companyId', 'c1');
    fixture.componentRef.setInput('system', system);
    counts = [];
    fixture.componentInstance.count.subscribe((n) => counts.push(n));
    fixture.detectChanges();
    await settle();
    if (!system.chat?.botSet) {
      // Without a bot nothing is asked: the server's minute stays for the bot's first list.
      http.expectNone((r) => r.url === CHANNELS);
      fixture.detectChanges();
      return;
    }
    const req = http.expectOne((r) => r.url === CHANNELS);
    if (items === 'fail') req.flush(problem(500), { status: 500, statusText: 'Error' });
    else req.flush({ items });
    await settle();
    fixture.detectChanges();
  }

  afterEach(() => http.verify());

  it('puts the channels where a trigger answers first, each a link to it', async () => {
    await create(aSlackSystem(), [
      aChatChannel({
        channelId: 'C02OPS',
        name: 'ops',
        kind: 'PRIVATE',
        triggers: [],
        hasDefault: false,
      }),
      aChatChannel(),
      aChatChannel({
        channelId: 'C03OLD',
        name: 'old',
        archived: true,
        triggers: [],
        hasDefault: false,
      }),
    ]);
    expect(counts).toEqual([3]);
    expect([...el().querySelectorAll('app-row-group h2')].map((h) => words(h))).toEqual([
      'A trigger answers here',
      'The bot is here, no trigger',
      'No trigger may answer here',
    ]);
    const trigger = by('channels-answered')!.querySelector<HTMLAnchorElement>(
      '[data-testid=channel-trigger]',
    )!;
    expect(words(trigger)).toContain('Support desk, default');
    expect(trigger.getAttribute('href')).toBe('/c/c1/triggers/t-support');
    expect(words(by('channels-silent'))).toContain('No trigger: a mention gets a hint');
    expect(words(by('channels-closed'))).toContain('Archived: no trigger answers here');
  });

  it('links each of several triggers of one channel', async () => {
    const channel = aChatChannel();
    const second = { ...channel.triggers[0], triggerId: 't-night', name: 'Night', default: false };
    await create(aSlackSystem(), [{ ...channel, triggers: [channel.triggers[0], second] }]);
    const links = [...el().querySelectorAll<HTMLAnchorElement>('[data-testid=channel-trigger]')];
    expect(links.map((link) => [words(link), link.getAttribute('href')])).toEqual([
      ['Support desk', '/c/c1/triggers/t-support'],
      ['Night', '/c/c1/triggers/t-night'],
    ]);
    expect(words(el())).toContain('(default)');
  });

  it('puts a closed channel last, whatever trigger is set on it', async () => {
    await create(aSlackSystem(), [
      aChatChannel({ archived: true, available: false }),
      aChatChannel({ channelId: 'C05', kind: 'SHARED', available: false, triggers: [] }),
    ]);
    expect(by('channels-answered')).toBeNull();
    const closed = [...by('channels-closed')!.querySelectorAll('[data-testid=channel]')];
    expect(words(closed[0])).toContain(
      'Archived: no trigger answers here, though set on Support desk (default)',
    );
    expect(closed[0].querySelector('a')?.getAttribute('href')).toBe('/c/c1/triggers/t-support');
    expect(words(closed[1])).toContain('Shared with another organisation: no trigger answers here');
  });

  it('says a default trigger the reader does not see exists', async () => {
    await create(aSlackSystem(), [aChatChannel({ triggers: [] })]);
    expect(words(by('channels-answered'))).toContain('Has a default trigger you do not see');
  });

  it.each`
    case               | system               | says
    ${'with a bot'}    | ${aSlackSystem()}    | ${'The bot is in no channel yet.'}
    ${'without a bot'} | ${aNewSlackSystem()} | ${'The bot is in no channel: set the bot first.'}
  `('says why there are none, $case', async ({ system, says }) => {
    await create(system, []);
    expect(text(by('channels-empty'))).toContain(says);
  });

  it('asks again with the query once the typing pauses', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      // Few channels need no search.
      const many = Array.from({ length: 8 }, (_, i) => aChatChannel({ channelId: `C${i}` }));
      await create(aSlackSystem(), many);
      const input = by('channel-query') as HTMLInputElement;
      input.value = 'sup';
      input.dispatchEvent(new Event('input'));
      vi.advanceTimersByTime(300);
      await settle();
      const req = http.expectOne((r) => r.url === CHANNELS);
      expect(req.request.params.get('query')).toBe('sup');
      req.flush({ items: [] });
      await settle();
      fixture.detectChanges();
      expect(text(by('channels-empty'))).toContain(`No channel of the bot's matches "sup".`);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says it could not read them, with retry', async () => {
    await create(aSlackSystem(), 'fail');
    expect(text(el())).toContain("Couldn't read the channels");
  });
});
