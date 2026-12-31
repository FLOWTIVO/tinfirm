import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { AiApp, AiAppPolicy } from '../../../api/generated/models';
import {
  fakeCurrentCompany,
  fakeNotify,
  problem,
  provideTestHttp,
  settle,
  submitForm,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { AiAppsSettingsSection, aiAppsDetail, parseAppAddress, TOKENS } from './ai-apps-settings';
import { SettingsData } from './settings-data';

const BASE = '/api/companies/c1';
const POLICY = `${BASE}/ai-apps/policy`;
const CLAUDE = 'https://claude.ai/oauth/client.json';

const claude = (chosen = false): AiApp => ({
  clientId: CLAUDE,
  name: 'Claude',
  domain: 'claude.ai',
  members: 3,
  chosen,
});
const inspector = (chosen = false): AiApp => ({
  clientId: 'mcp-inspector',
  name: 'MCP Inspector',
  domain: null,
  members: 1,
  chosen,
});
const tokens = (chosen = false): AiApp => ({
  clientId: TOKENS,
  name: 'Personal access tokens',
  chosen,
});

function policy(overrides: Partial<AiAppPolicy> = {}): AiAppPolicy {
  return {
    shown: 'NONE',
    restrictedToo: false,
    apps: [claude(), inspector(), tokens()],
    version: 0,
    ...overrides,
  };
}

describe('AiAppsSettingsSection', () => {
  let fixture: ComponentFixture<AiAppsSettingsSection>;
  let http: HttpTestingController;
  let el: HTMLElement;
  let notify: ReturnType<typeof fakeNotify>['notify'];

  async function open(saved: AiAppPolicy) {
    const notifier = fakeNotify();
    notify = notifier.notify;
    TestBed.configureTestingModule({
      providers: [
        ...provideTestHttp(),
        fakeCurrentCompany('ADMIN').provider,
        notifier.provider,
        SettingsData,
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(AiAppsSettingsSection);
    el = fixture.nativeElement;
    await settle();
    // The other sections' states, which the settings' index reads.
    for (const req of http.match((r) => r.url !== POLICY)) {
      req.flush(req.request.url.endsWith('/secrets') ? { items: [] } : null);
    }
    http.expectOne(POLICY).flush(saved);
    await stable();
  }

  async function stable() {
    await settle();
    await fixture.whenStable();
  }

  const choice = (value: string) =>
    el.querySelector<HTMLInputElement>(`input[data-choice="${value}"]`)!;
  const app = (clientId: string) =>
    el.querySelector<HTMLInputElement>(`input[data-app="${clientId}"]`)!;
  const save = () => el.querySelector<HTMLButtonElement>('[data-testid=ai-apps-save]');
  const click = async (target: HTMLElement) => {
    target.click();
    await stable();
  };

  afterEach(() => http.verify());

  it('shows them to no app until an admin says so, and then only to the chosen ones', async () => {
    await open(policy());
    expect(choice('NONE').checked).toBe(true);
    expect(el.querySelectorAll('input[data-app]')).toHaveLength(0);
    expect(save()).toBeNull();

    await click(choice('CHOSEN'));
    expect(words(el)).toContain('Apps that see them');
    expect(words(el)).toContain('claude.ai · 3 members');
    expect(words(el)).toContain('mcp-inspector · 1 member');
    expect(words(el)).toContain('Any client that signs in with a token');
    // Nothing chosen yet: nothing to save.
    expect(save()!.disabled).toBe(true);
    expect(words(el.querySelector('[data-testid=unsaved-names]'))).toBe(
      'Choose at least one app first.',
    );

    await click(app(CLAUDE));
    submitForm(el.querySelector('#ai-apps-form'));
    await settle();
    const req = http.expectOne({ method: 'PUT', url: POLICY });
    expect(req.request.body).toEqual({
      shown: 'CHOSEN',
      restrictedToo: false,
      clientIds: [CLAUDE],
      version: 0,
    });
    req.flush(policy({ shown: 'CHOSEN', apps: [claude(true), inspector(), tokens()], version: 1 }));
    await stable();
    expect(save()).toBeNull();
    expect(app(CLAUDE).checked).toBe(true);
    expect(notify.success).toHaveBeenCalledWith('AI apps saved', 'Confidential: 1 app');
  });

  it('never carries what is ticked over to the opposite choice', async () => {
    await open(
      policy({ shown: 'CHOSEN', apps: [claude(true), inspector(), tokens()], version: 1 }),
    );
    await click(choice('ALL_BUT_CHOSEN'));
    expect(words(el)).toContain('Apps that don’t');
    expect(app(CLAUDE).checked).toBe(false);
    await click(app(TOKENS));
    await click(el.querySelector<HTMLElement>('#ai-apps-levels-both')!);
    submitForm(el.querySelector('#ai-apps-form'));
    await settle();
    const req = http.expectOne({ method: 'PUT', url: POLICY });
    expect(req.request.body).toEqual({
      shown: 'ALL_BUT_CHOSEN',
      restrictedToo: true,
      clientIds: [TOKENS],
      version: 1,
    });
    req.flush(problem(409, 'SETTINGS_CHANGED', 'changed'), { status: 409, statusText: 'Conflict' });
    await settle();
    // Another admin was first: the page reads the policy again and says so.
    http.expectOne({ method: 'GET', url: POLICY }).flush(policy({ version: 2 }));
    await stable();
    expect(choice('NONE').checked).toBe(true);
    expect(words(el.querySelector('[data-testid=ai-apps-error]'))).toContain(
      'Someone changed this meanwhile',
    );
  });

  it('adds an app by its address, and forgets it when the change is discarded', async () => {
    await open(policy({ shown: 'ALL_BUT_CHOSEN', version: 1 }));
    typeInto(el.querySelector('#ai-app-address'), 'chatgpt.com');
    await stable();
    await click(el.querySelector<HTMLElement>('[data-testid=ai-app-add]')!);
    expect(words(el.querySelector('[data-testid=ai-app-invalid]'))).toContain('An https address');

    typeInto(el.querySelector('#ai-app-address'), ' https://chatgpt.com/oauth/client.json ');
    await stable();
    await click(el.querySelector<HTMLElement>('[data-testid=ai-app-add]')!);
    const added = app('https://chatgpt.com/oauth/client.json');
    expect(added.checked).toBe(true);
    expect(words(added.closest('label'))).toContain('chatgpt.com · nobody connected it');
    expect(el.querySelector<HTMLInputElement>('#ai-app-address')!.value).toBe('');

    const discard = Array.from(el.querySelectorAll('button')).find((b) => words(b) === 'Discard')!;
    await click(discard);
    expect(app('https://chatgpt.com/oauth/client.json')).toBeNull();
    expect(save()).toBeNull();
  });
});

describe('aiAppsDetail', () => {
  it('says who sees them, in a few words', () => {
    expect(aiAppsDetail(null)).toBe('');
    expect(aiAppsDetail(policy())).toBe('Confidential: shown to no app');
    expect(aiAppsDetail(policy({ shown: 'CHOSEN', apps: [claude(true), tokens(true)] }))).toBe(
      'Confidential: 2 apps',
    );
    expect(aiAppsDetail(policy({ shown: 'ALL_BUT_CHOSEN', restrictedToo: true }))).toBe(
      'Confidential and Restricted: every app',
    );
  });
});

describe('parseAppAddress', () => {
  it('takes an https address with a path, as the app gives it', () => {
    expect(parseAppAddress(` ${CLAUDE} `)).toBe(CLAUDE);
    for (const text of [
      'claude.ai',
      'http://claude.ai/client.json',
      'https://claude.ai',
      'https://Claude.ai/client.json',
      'https://me@claude.ai/client.json',
      'https://claude.ai/client.json#x',
    ]) {
      expect(parseAppAddress(text)).toBeNull();
    }
  });
});
