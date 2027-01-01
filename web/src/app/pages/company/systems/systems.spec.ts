import { HttpTestingController } from '@angular/common/http/testing';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import type {
  ExternalSystem,
  InboxItem,
  KillSwitch,
  Role,
  TriggerSummary,
} from '../../../api/generated/models';
import { InboxCounts } from '../../../core/inbox-counts';
import { KillSwitchState } from '../../../core/kill-switch-state';
import { ListChanges } from '../../../core/list-changes';
import {
  aJiraSystem,
  aPausedSystem,
  aPersonalMcpServer,
  aSystem,
  aTriggerSummary,
  aWebhookSystem,
  IDS,
  INBOX_ITEMS,
} from '../../../testing/fixtures';
import {
  fakeCurrentCompany,
  fakeScreen,
  provideTestHttp,
  settle,
} from '../../../testing/test-helpers';
import { words } from '../../../testing/words';
import { Systems } from './systems';

const SYSTEMS = '/api/companies/c1/systems';
const TRIGGERS = '/api/companies/c1/triggers';

const NOTES = aSystem({
  id: 'sys-notes',
  name: 'Notes',
  handle: 'notes',
  kind: 'MCP',
  baseUrl: 'https://notes.acme.test/mcp',
  agents: 2,
});

describe('Systems', () => {
  let http: HttpTestingController;
  let fixture: ComponentFixture<Systems>;
  let el: HTMLElement;
  let refreshInbox: ReturnType<typeof vi.fn<() => void>>;

  async function open(
    items: ExternalSystem[],
    options: {
      role?: Role;
      status?: string;
      rem?: number;
      inbox?: InboxItem[];
      switches?: KillSwitch[];
      triggers?: TriggerSummary[];
    } = {},
  ): Promise<void> {
    fakeScreen(options.rem ?? 64);
    refreshInbox = vi.fn<() => void>();
    TestBed.configureTestingModule({
      imports: [Systems],
      providers: [
        provideRouter([]),
        ...provideTestHttp(),
        fakeCurrentCompany(options.role ?? 'ADMIN').provider,
        {
          provide: InboxCounts,
          useValue: { items: () => options.inbox ?? [], refresh: refreshInbox },
        },
        {
          provide: KillSwitchState,
          useValue: {
            switches: {
              hasValue: () => true,
              value: () => ({ switches: options.switches ?? [] }),
            },
          },
        },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(Systems);
    if (options.status) fixture.componentRef.setInput('status', options.status);
    el = fixture.nativeElement;
    await settle();
    const req = http.expectOne((r) => r.url === SYSTEMS);
    expect(req.request.params.get('limit')).toBe('200');
    req.flush({ items });
    await settle();
    if (items.length && (options.rem ?? 64) >= 64) {
      http.expectOne((r) => r.url === TRIGGERS).flush({ items: options.triggers ?? [] });
      await settle();
    }
  }

  afterEach(() => {
    http.verify();
    vi.unstubAllGlobals();
  });

  const q = (testId: string, root: Element | null = el) =>
    root?.querySelector<HTMLElement>(`[data-testid="${testId}"]`) ?? null;
  const row = (handle: string) => q(`system-row-${handle}`)!;
  const headings = () => [...el.querySelectorAll('app-row-group h2')].map((h) => words(h));

  it('puts those that need somebody first, then what works, then what is paused', async () => {
    await open(
      [
        aSystem({ agents: 3 }),
        aJiraSystem({ status: 'ERROR', lastError: 'Connection refused', agents: 0 }),
        { ...NOTES, toolsToConfirm: 3 },
        aPersonalMcpServer({ agents: 1 }),
        aWebhookSystem({ paused: true }),
      ],
      { switches: [aPausedSystem({ targetId: IDS.hook, reason: 'Too loud' })] },
    );
    expect(headings()).toEqual(['Needs you 2', 'Working 2', 'Paused 1']);

    const jira = row('jira');
    expect(q('systems-NEEDS_YOU')!.contains(jira)).toBe(true);
    expect(jira.getAttribute('href')).toBe(`/c/c1/systems/${IDS.jira}`);
    expect(words(q('system-meta', jira))).toBe('Tracker · acme.atlassian.net');
    expect(words(q('system-unreachable', jira))).toBe('Unreachable');
    expect(words(q('system-note', jira))).toBe('Connection refused');
    expect(words(q('system-confirm', row('notes')))).toBe('3 tools to confirm');
    expect(words(q('system-reachable', row('github')))).toBe('Reachable');
    expect(words(q('system-meta', row('crm')))).toBe('Your own MCP server · crm.acme.test');
    expect(words(q('system-note', row('ops_alerts')))).toBe('by Adam Admin: Too loud');
  });

  it('says how many agents use a system, and how many triggers start on a webhook', async () => {
    await open([aSystem({ agents: 3 }), aJiraSystem({ agents: 0 }), NOTES, aWebhookSystem()], {
      triggers: [
        aTriggerSummary({ id: 't-1', systemId: IDS.hook }),
        aTriggerSummary({ id: 't-2', systemId: IDS.jira }),
      ],
    });
    const used = (handle: string) => words(q('system-used', row(handle)));
    expect(used('github')).toBe('3 agents');
    expect(used('jira')).toBe('No agent');
    expect(used('notes')).toBe('2 agents');
    expect(used('ops_alerts')).toBe('1 trigger');
  });

  it('asks for the account that keeps the reader’s conversations waiting', async () => {
    await open([aSystem()], { inbox: [INBOX_ITEMS.ACCOUNT()] });
    expect(headings()).toEqual(['Needs you 1']);
    expect(words(q('system-account', row('github')))).toBe('Sign in again');
    expect(words(q('system-note', row('github')))).toBe('svc-reader no longer works');
  });

  it('does not read the triggers on a phone, which has no room for their number', async () => {
    await open([aWebhookSystem()], { rem: 24 });
    http.expectNone((r) => r.url === TRIGGERS);
    expect(q('add-system')?.getAttribute('aria-label')).toBe('Add a system');
  });

  it('narrows to those that need somebody, and says when none does', async () => {
    await open([aSystem()], { status: 'NEEDS_YOU' });
    expect(headings()).toEqual([]);
    expect(words(q('systems-none'))).toBe('No system needs you now.');
    const pills = [...el.querySelectorAll('app-segmented label')].map((l) => words(l));
    expect(pills).toEqual(['All 1', 'Needs you', 'Paused']);

    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    el.querySelector<HTMLInputElement>('#systems-shown-PAUSED')!.click();
    expect(navigate.mock.calls[0][1]).toMatchObject({ queryParams: { status: 'PAUSED' } });
  });

  it('says what to connect when there is none yet', async () => {
    await open([]);
    expect(words(q('systems-empty'))).toContain('No system yet');
    expect(q('add-system')?.getAttribute('href')).toBe('/c/c1/systems/new');
  });

  it('reads the list again, and the inbox, when a system changed on its page', async () => {
    await open([aSystem()]);
    TestBed.inject(ListChanges).changed('systems');
    await settle();
    http.expectOne((r) => r.url === SYSTEMS).flush({ items: [aSystem({ name: 'Code' })] });
    await settle();
    // What it lists changed, so the triggers on it are counted again.
    http.match((r) => r.url === TRIGGERS).forEach((r) => r.flush({ items: [] }));
    await settle();
    expect(words(row('github'))).toContain('Code');
    expect(refreshInbox).toHaveBeenCalled();
  });
});
