import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Agent } from '../../../api/generated/models';
import { anAgent, aTestCase, IDS } from '../../../testing/fixtures';
import {
  fakeCurrentCompany,
  fakeNotify,
  problem,
  provideTestHttp,
  settle,
} from '../../../testing/test-helpers';
import { AgentTests } from './agent-tests';

const AGENT = `/api/companies/c1/agents/${IDS.agent}`;

describe('AgentTests (ADR-0138)', () => {
  let fixture: ComponentFixture<AgentTests>;
  let http: HttpTestingController;
  let el: HTMLElement;

  async function open(agent: Agent | null, testId?: string): Promise<void> {
    TestBed.configureTestingModule({
      imports: [AgentTests],
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany('MEMBER').provider,
        fakeNotify().provider,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AgentTests);
    fixture.componentRef.setInput('agentId', IDS.agent);
    if (testId) fixture.componentRef.setInput('testId', testId);
    el = fixture.nativeElement;
    await settle();
    const req = http.expectOne(AGENT);
    if (agent) req.flush(agent);
    else req.flush(problem(404), { status: 404, statusText: 'Not Found' });
    await settle();
  }

  afterEach(() => http.verify());

  it('lists the cases for whoever edits the agent, to write and delete there', async () => {
    await open(anAgent({ editableByMe: true }));
    http.expectOne(`${AGENT}/test-cases`).flush({ items: [aTestCase()], limit: 50 });
    await settle();
    expect(el.querySelector('h1')?.textContent?.trim()).toBe('Test cases');
    expect(el.querySelector('header p')?.textContent?.trim()).toBe('Business analyst, version 4');
    expect(el.querySelector('[data-testid=add-test-case]')).not.toBeNull();
    expect(el.querySelector('a[aria-label="Back to Business analyst"]')?.getAttribute('href')).toBe(
      `/c/c1/agents/${IDS.agent}`,
    );
  });

  it('asks for nothing when the reader does not edit the agent', async () => {
    await open(anAgent({ editableByMe: false }));
    http.expectNone(`${AGENT}/test-cases`);
    expect(el.querySelector('[data-testid=not-editable]')?.textContent).toContain(
      'Only its owner and the company’s admins',
    );
  });

  it('shows the not-found page for an agent the reader does not see', async () => {
    await open(null);
    expect(el.textContent).toContain('Page not found');
  });

  it('opens the test its address names, over the list it closes to', async () => {
    await open(anAgent({ editableByMe: true }), 'test-1');
    http.expectOne(`${AGENT}/test-cases`).flush({ items: [], limit: 50 });
    http
      .expectOne(`${AGENT}/tests/test-1`)
      .flush(problem(404), { status: 404, statusText: 'Not Found' });
    await settle();
    expect(el.querySelector('[data-testid=comparison-error]')).not.toBeNull();
    // Once closed, it does not open again on a reload.
    expect(el.querySelector('a[aria-label="Back to the test cases"]')?.getAttribute('href')).toBe(
      `/c/c1/agents/${IDS.agent}/tests`,
    );
  });
});
