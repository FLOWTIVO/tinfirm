import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { anAgent, aSystem, aSystemTool, IDS } from '../../../testing/fixtures';
import {
  fakeCurrentCompany,
  fakeNotify,
  provideTestHttp,
  settle,
} from '../../../testing/test-helpers';
import { draftOf } from './agent-draft';
import { AgentEditing } from './agent-editing';

describe('AgentEditing', () => {
  it('adds a system again with its tools while they are still read, asking once', async () => {
    TestBed.configureTestingModule({
      providers: [
        AgentEditing,
        ...provideTestHttp(),
        fakeCurrentCompany('MEMBER').provider,
        fakeNotify().provider,
      ],
    });
    const http = TestBed.inject(HttpTestingController);
    const editing = TestBed.inject(AgentEditing);
    await settle();
    http.expectOne((r) => r.url === '/api/companies/c1/systems').flush({ items: [aSystem()] });
    await settle();

    editing.draft.set(draftOf(anAgent()));
    editing.readServed();
    editing.removeSystem(IDS.github);
    const added = editing.addSystem(IDS.github);
    http
      .expectOne(`/api/companies/c1/systems/${IDS.github}/tools`)
      .flush({ items: [aSystemTool()] });

    expect(await added).toBe(true);
    const system = editing.draft().systems.find((s) => s.systemId === IDS.github);
    expect(system?.tools.map((t) => t.name)).toEqual(['create_pull_request']);
  });
});
