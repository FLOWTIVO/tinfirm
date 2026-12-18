import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { MockInstance } from 'vitest';
import type { AssistantSettings } from '../../../api/generated/models';
import { fakeCurrentCompany, provideTestHttp, settle } from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { AssistantEntry } from './assistant-entry';

const READY: AssistantSettings = {
  enabled: true,
  dailyCapUsd: 2,
  spentTodayUsd: 0,
  state: 'READY',
  agentId: 'setup1',
};

describe('AssistantEntry', () => {
  let http: HttpTestingController;
  let navigate: MockInstance<Router['navigate']>;

  async function open(settings: AssistantSettings): Promise<HTMLElement> {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), ...provideTestHttp(), fakeCurrentCompany('MEMBER').provider],
    });
    http = TestBed.inject(HttpTestingController);
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(AssistantEntry);
    await settle();
    http.expectOne('/api/companies/c1/assistant').flush(settings);
    await settle();
    await fixture.whenStable();
    return fixture.nativeElement;
  }

  afterEach(() => http.verify());

  it('opens a new conversation with the Setup assistant', async () => {
    await open(READY);
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'conversations', 'new'], {
      queryParams: { agentId: 'setup1' },
      replaceUrl: true,
    });
  });

  it.each([
    [{ ...READY, enabled: false, state: 'OFF' as const }, 'Your company’s admins switched it off.'],
    [{ ...READY, dailyCapUsd: 0 }, 'Your company’s admins set its daily cap to 0.'],
    [
      { ...READY, state: 'NO_AGENT' as const, agentId: null },
      'Tinfirm is still making it for your company. Try again in a few minutes.',
    ],
  ])('says why it is not available', async (settings, why) => {
    const el = await open(settings);
    expect(words(el.querySelector('[data-testid=assistant-unavailable]')!)).toBe(why);
    expect(navigate).not.toHaveBeenCalled();
  });
});
