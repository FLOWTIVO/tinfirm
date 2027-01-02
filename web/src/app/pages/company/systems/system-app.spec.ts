import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import type { ExternalSystem } from '../../../api/generated/models';
import {
  aJiraSystem,
  aPersonalMcpServer,
  aSlackSystem,
  aSystem,
  IDS,
} from '../../../testing/fixtures';
import {
  fakeNotify,
  problem,
  provideTestHttp,
  settle,
  submitForm,
  typeInto,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { appRequest, SystemApp } from './system-app';

describe('appRequest', () => {
  it.each`
    model                                                          | body
    ${{ clientId: ' Iv1 ', clientSecret: 's3', scopes: ' repo ' }} | ${{ clientId: 'Iv1', clientSecret: 's3', scopes: 'repo' }}
    ${{ clientId: 'Iv1', clientSecret: '', scopes: '' }}           | ${{ clientId: 'Iv1' }}
    ${{ clientId: '', clientSecret: '', scopes: '' }}              | ${{}}
  `('sends $body', ({ model, body }) => {
    expect(appRequest(model)).toEqual(body);
  });

  it('confirms new endpoints only when asked to', () => {
    expect(appRequest({ clientId: '', clientSecret: '', scopes: '' }, true)).toEqual({
      confirmEndpointsChange: true,
    });
  });
});

describe('SystemApp', () => {
  let fixture: ComponentFixture<SystemApp>;
  let http: HttpTestingController;
  let changed: ExternalSystem[];

  async function create(system: ExternalSystem, canManage = true) {
    TestBed.configureTestingModule({
      imports: [SystemApp],
      providers: [...provideTestHttp(), fakeNotify().provider],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(SystemApp);
    fixture.componentRef.setInput('companyId', 'c1');
    fixture.componentRef.setInput('system', system);
    fixture.componentRef.setInput('canManage', canManage);
    changed = [];
    fixture.componentInstance.changed.subscribe((s) => changed.push(s));
    await settle();
    fixture.detectChanges();
  }

  const line = () => fixture.nativeElement.querySelector('[data-testid=system-app]') as HTMLElement;
  const overlay = () => document.querySelector('.cdk-overlay-container') as HTMLElement;
  const by = (testId: string) => overlay().querySelector<HTMLElement>(`[data-testid=${testId}]`);
  const field = (id: string) => overlay().querySelector<HTMLInputElement>(`#${id}`);
  const around = (id: string) => words(field(id)?.closest('app-field'));

  /** Opens the app from its line. */
  async function open(): Promise<void> {
    line().querySelector('button')!.click();
    await settle();
  }

  async function save(): Promise<void> {
    submitForm(overlay().querySelector('#app-form'));
    await settle();
  }

  afterEach(() => {
    http.verify();
    overlay()?.replaceChildren();
  });

  it.each`
    case                    | system                                                                    | state                                          | callback
    ${'with its app'}       | ${aSystem()}                                                              | ${'Set up: people sign in with GitHub'}        | ${'https://tinfirm.acme.test/api/oauth/callback'}
    ${'without an app yet'} | ${aJiraSystem({ oauthCallbackUrl: 'https://t.test/api/oauth/callback' })} | ${'Not set up: accounts connect with a token'} | ${'https://t.test/api/oauth/callback'}
  `(
    'says how accounts connect $case, with the callback URL to copy',
    async ({ system, state, callback }) => {
      await create(system);
      expect(words(line())).toContain(state);
      await open();
      expect(words(by('app-callback'))).toBe(callback);
      expect(!!by('remove-app')).toBe(!!system.app);
    },
  );

  it('offers no callback URL the server does not give', async () => {
    await create(aJiraSystem({ oauthCallbackUrl: null }));
    await open();
    expect(by('app-callback')).toBeNull();
  });

  it('shows the app’s client and where people sign in, never its secret', async () => {
    await create(
      aSystem({
        app: {
          clientId: 'Iv1.acme',
          clientSecretSet: true,
          callbackUrl: 'https://t/cb',
          scopes: 'repo',
          authorizationEndpoint: 'https://github.test/login/oauth/authorize',
        },
      }),
    );
    await open();
    expect(field('app-client-id')!.value).toBe('Iv1.acme');
    expect(field('app-client-secret')!.value).toBe('');
    expect(field('app-client-secret')!.placeholder).toContain('Stored');
    expect(field('app-scopes')!.value).toBe('repo');
    expect(words(by('app-endpoint'))).toContain('https://github.test/login/oauth/authorize');
  });

  it('shows someone who cannot manage it only whether there is an app', async () => {
    await create(aSystem({ app: null, oauthAvailable: true }), false);
    expect(words(line())).toContain('Set up: people sign in with GitHub');
    expect(line().querySelector('button')).toBeNull();
  });

  it('sets a tracker’s app, which needs a client ID', async () => {
    await create(aJiraSystem());
    await open();
    await save();
    expect(around('app-client-id')).toContain('Enter the client ID the system gave the app.');
    http.expectNone('/api/companies/c1/systems/sys-jira/app');

    typeInto(field('app-client-id'), 'jira-client');
    typeInto(field('app-client-secret'), 'jira-secret');
    await save();
    const req = http.expectOne('/api/companies/c1/systems/sys-jira/app');
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ clientId: 'jira-client', clientSecret: 'jira-secret' });
    const saved = aJiraSystem({
      oauthAvailable: true,
      app: { clientId: 'jira-client', clientSecretSet: true, callbackUrl: 'https://t/cb' },
    });
    req.flush(saved);
    await settle();
    expect(changed).toEqual([saved]);
  });

  it('says an MCP server without an app was not set up, and how to look again', async () => {
    await create(aPersonalMcpServer({ personal: false }));
    await open();
    expect(words(by('app-how'))).toContain(
      'None is set up yet: save with the client ID empty to look again',
    );
  });

  it('sets an MCP server’s app without a client ID, and says why the server offers none', async () => {
    await create(aPersonalMcpServer({ personal: false }));
    await open();
    await save();
    const req = http.expectOne('/api/companies/c1/systems/sys-crm/app');
    expect(req.request.body).toEqual({});
    req.flush(
      problem(
        409,
        'OAUTH_NOT_AVAILABLE',
        'The server answers without a token, so it offers no OAuth',
      ),
      { status: 409, statusText: 'Conflict' },
    );
    await settle();
    expect(words(by('app-form-error'))).toBe(
      'The server answers without a token, so it offers no OAuth',
    );
    expect(changed).toEqual([]);
  });

  it('saves an MCP server’s new endpoints only once the person confirms what they remove', async () => {
    await create(aPersonalMcpServer({ personal: false }));
    await open();
    await save();
    const first = http.expectOne('/api/companies/c1/systems/sys-crm/app');
    expect(first.request.body).toEqual({});
    const detail =
      'CRM’s sign-in now names another token endpoint: the 2 accounts and credentials that signed in would send their tokens there. Save again to remove them and set the app, or check the server’s metadata first.';
    first.flush(problem(409, 'SYSTEM_APP_ENDPOINTS_CHANGED', detail), {
      status: 409,
      statusText: 'Conflict',
    });
    await settle();
    expect(words(by('app-form-error'))).toBe(detail);
    expect(words(by('app-save'))).toBe('Remove them and save');
    expect(changed).toEqual([]);

    await save();
    const confirmed = http.expectOne('/api/companies/c1/systems/sys-crm/app');
    expect(confirmed.request.body).toEqual({ confirmEndpointsChange: true });
    const saved = aPersonalMcpServer({ personal: false, oauthAvailable: true });
    confirmed.flush(saved);
    await settle();
    expect(changed).toEqual([saved]);
  });

  it('sets Slack’s app with its secret, its scopes fixed by the manifest', async () => {
    await create(aSlackSystem({ oauthCallbackUrl: 'https://t.test/api/oauth/callback' }));
    expect(words(line())).toContain('Not set up: agents cannot read channels as a person');
    await open();
    expect(words(by('app-how'))).toContain('has the callback URL already');
    expect(field('app-scopes')).toBeNull();
    typeInto(field('app-client-id'), '1234567890.0987654321');
    await save();
    expect(around('app-client-secret')).toContain('Enter the client secret from the Slack app’s');
    http.expectNone(`/api/companies/c1/systems/${IDS.slack}/app`);

    typeInto(field('app-client-secret'), 'slack-secret');
    await save();
    const req = http.expectOne(`/api/companies/c1/systems/${IDS.slack}/app`);
    expect(req.request.body).toEqual({
      clientId: '1234567890.0987654321',
      clientSecret: 'slack-secret',
    });
    const saved = aSlackSystem({
      oauthAvailable: true,
      app: {
        clientId: '1234567890.0987654321',
        clientSecretSet: true,
        callbackUrl: 'https://t/cb',
      },
    });
    req.flush(saved);
    await settle();
    expect(changed).toEqual([saved]);
  });

  it('shows Slack’s fixed scopes, and keeps a stored secret for the same client', async () => {
    await create(
      aSlackSystem({
        oauthAvailable: true,
        app: {
          clientId: '1234567890.0987654321',
          clientSecretSet: true,
          callbackUrl: 'https://t/cb',
        },
      }),
    );
    expect(words(line())).toContain('Set up: people sign in with Acme Slack');
    await open();
    expect(words(by('app-scopes'))).toContain('channels:history groups:history');
    await save();
    const req = http.expectOne(`/api/companies/c1/systems/${IDS.slack}/app`);
    expect(req.request.body).toEqual({ clientId: '1234567890.0987654321' });
    req.flush(aSlackSystem({ oauthAvailable: true }));
    await settle();
  });

  it('removes the app after a confirmation', async () => {
    await create(aSystem());
    await open();
    by('remove-app')!.click();
    await settle();
    expect(words(overlay())).toContain('Nobody signs in with it any more');
    by('confirm-remove-app')!.click();
    await settle();
    http
      .expectOne(
        (r) => r.url === '/api/companies/c1/systems/sys-github/app' && r.method === 'DELETE',
      )
      .flush(null);
    await settle();
    expect(changed[0]?.app).toBeNull();
    expect(changed[0]?.oauthAvailable).toBe(false);
  });
});
