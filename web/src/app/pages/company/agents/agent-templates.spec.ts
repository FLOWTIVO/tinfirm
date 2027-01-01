import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { serve } from '../../../testing/serve';
import { fakeCurrentCompany, fakeNotify, provideTestHttp } from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { AgentTemplates } from './agent-templates';

describe('AgentTemplates', () => {
  it('offers each template as a new agent, with what it works with', async () => {
    TestBed.configureTestingModule({
      imports: [AgentTemplates],
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany('MEMBER').provider,
        fakeNotify().provider,
      ],
    });
    const el: HTMLElement = TestBed.createComponent(AgentTemplates).nativeElement;
    await serve(TestBed.inject(HttpTestingController), {
      'GET /api/companies/c1/agent-templates': {
        items: [
          {
            key: 'issue-triager',
            name: 'Issue triager',
            description: 'Reads a new issue.',
            systems: ['LINEAR', 'GITHUB', 'GITLAB'],
          },
          { key: 'weekly-brief', name: 'Weekly brief', description: 'Sums up.', systems: [] },
        ],
      },
    });
    const card = el.querySelector('[data-testid=template-issue-triager]')!;
    expect(card.querySelector('a')?.getAttribute('href')).toBe(
      '/c/c1/agents/new?template=issue-triager',
    );
    expect(words(card.querySelector('[data-testid=template-systems]'))).toBe(
      'Works with Linear, GitHub or GitLab.',
    );
    expect(el.querySelector('[data-testid=template-weekly-brief]')?.textContent).toContain(
      'Needs no system',
    );
  });
});
