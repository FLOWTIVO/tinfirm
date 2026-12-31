import { HttpTestingController, type TestRequest } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type { MockInstance } from 'vitest';
import { aDraft } from '../../../testing/fixtures';
import { problem, provideTestHttp, settle } from '../../../testing/test-helpers';
import { AgentImportDialog } from './agent-import-dialog';

const API = '/api/companies/c1';
const FILE = '---\ntinfirm: agent/v1\nname: Triager\nruntimes: [CODEX]\n---\n\nYou triage.\n';

describe('AgentImportDialog', () => {
  let fixture: ComponentFixture<AgentImportDialog>;
  let http: HttpTestingController;
  let navigate: MockInstance<Router['navigate']>;

  async function open(target: { id: string; name: string } | null = null): Promise<void> {
    TestBed.configureTestingModule({
      imports: [AgentImportDialog],
      providers: [provideRouter([]), ...provideTestHttp()],
    });
    navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AgentImportDialog);
    fixture.componentRef.setInput('companyId', 'c1');
    fixture.componentRef.setInput('target', target);
    fixture.componentRef.setInput('open', true);
    await settle();
  }
  afterEach(() => http.verify());

  const $ = <T extends Element = HTMLElement>(testid: string) =>
    document.body.querySelector<T>(`[data-testid=${testid}]`)!;
  async function pick(name: string, text: string): Promise<void> {
    const field = $<HTMLInputElement>('agent-import-file');
    Object.defineProperty(field, 'files', { value: [new File([text], name)], configurable: true });
    field.dispatchEvent(new Event('change'));
    await settle();
    await settle();
  }
  async function send(): Promise<TestRequest> {
    $<HTMLButtonElement>('agent-import-send').click();
    await settle();
    return http.expectOne({ method: 'POST', url: `${API}/agents/import` });
  }

  it('sends the file it is given and opens the draft it became', async () => {
    const closed = vi.fn();
    await open();
    fixture.componentInstance.closed.subscribe(closed);
    expect($<HTMLButtonElement>('agent-import-send').disabled).toBe(true);
    await pick('triager.agent.md', FILE);
    expect($('agent-import-chosen').textContent).toContain('triager.agent.md');
    const post = await send();
    expect(post.request.body).toEqual({ text: FILE, fileName: 'triager.agent.md', agentId: null });
    post.flush(aDraft({ id: 'i1', source: 'IMPORT' }));
    await settle();
    for (const req of http.match(`${API}/inbox`)) req.flush({ items: [], counts: {} });
    expect(closed).toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(['/c', 'c1', 'drafts', 'i1']);
  });

  it('sends a pasted text as a change of the agent, and says which line is wrong', async () => {
    await open({ id: 'a-ba', name: 'Business analyst' });
    expect($('agent-import-dialog').textContent).toContain('Import a change of Business analyst');
    const field = document.body.querySelector<HTMLTextAreaElement>('#agent-import-text')!;
    field.value = 'tols: []';
    field.dispatchEvent(new Event('input'));
    await settle();
    const post = await send();
    expect(post.request.body).toEqual({ text: 'tols: []', fileName: null, agentId: 'a-ba' });
    post.flush(
      { ...problem(400, 'VALIDATION_FAILED'), detail: 'An agent’s file has no key "tols"' },
      { status: 400, statusText: 'Bad Request' },
    );
    await settle();
    expect($('agent-import-error').textContent).toContain('An agent’s file has no key "tols"');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('refuses a file too large to be an agent’s before it is sent', async () => {
    await open();
    await pick('dump.md', 'a'.repeat(200_001));
    expect($('agent-import-error').textContent).toContain('dump.md is too large');
    expect($<HTMLButtonElement>('agent-import-send').disabled).toBe(true);
  });

  it('keeps the file picked last when an earlier one is read after it', async () => {
    await open();
    let slowText!: (text: string) => void;
    const slow = new File(['slow'], 'slow.agent.md');
    slow.text = () => new Promise((resolve) => (slowText = resolve));
    const field = $<HTMLInputElement>('agent-import-file');
    Object.defineProperty(field, 'files', { value: [slow], configurable: true });
    field.dispatchEvent(new Event('change'));
    await pick('triager.agent.md', FILE);
    slowText('slow');
    await settle();
    expect($('agent-import-chosen').textContent).toContain('triager.agent.md');
  });

  it('drops a file that is read once the dialog was closed and opened again', async () => {
    await open();
    let slowText!: (text: string) => void;
    const slow = new File(['slow'], 'slow.agent.md');
    slow.text = () => new Promise((resolve) => (slowText = resolve));
    const field = $<HTMLInputElement>('agent-import-file');
    Object.defineProperty(field, 'files', { value: [slow], configurable: true });
    field.dispatchEvent(new Event('change'));
    for (const opened of [false, true]) {
      fixture.componentRef.setInput('open', opened);
      await settle();
    }
    slowText('slow');
    await settle();
    expect($('agent-import-chosen')).toBeNull();
  });
});
