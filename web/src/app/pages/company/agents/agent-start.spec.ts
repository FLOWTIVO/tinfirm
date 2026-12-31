import { TestBed } from '@angular/core/testing';
import { Api } from '../../../api/generated/api';
import { AgentStart } from './agent-start';

const template = (key: string) => ({
  key,
  notes: [],
  agent: { name: key, handle: key, instructions: `You are ${key}.` },
});

describe('AgentStart (ADR-0139)', () => {
  let start: AgentStart;
  let answers: Map<string, { resolve: (value: unknown) => void; reject: (reason: Error) => void }>;

  beforeEach(() => {
    answers = new Map();
    // A template answers when the test says so; what else the form needs is empty.
    const invoke = (_: unknown, params: { templateKey?: string }) => {
      if (!params.templateKey) return Promise.resolve({ items: [] });
      const key = params.templateKey;
      return new Promise((resolve, reject) => answers.set(key, { resolve, reject }));
    };
    TestBed.configureTestingModule({
      providers: [AgentStart, { provide: Api, useValue: { invoke } }],
    });
    start = TestBed.inject(AgentStart);
  });

  it('keeps the latest start when an earlier one answers after it', async () => {
    const first = start.template('c1', 'first');
    const second = start.template('c1', 'second');
    answers.get('second')!.resolve(template('second'));
    expect((await second)?.name).toBe('second');
    answers.get('first')!.resolve(template('first'));
    expect(await first).toBeNull();
    expect(start.started()?.name).toBe('second');
    expect(start.loading()).toBe(false);
  });

  it('says nothing about an earlier start that failed', async () => {
    const first = start.template('c1', 'first');
    const second = start.template('c1', 'second');
    answers.get('first')!.reject(new Error('gone'));
    expect(await first).toBeNull();
    expect(start.problem()).toBeNull();
    expect(start.loading()).toBe(true);
    answers.get('second')!.resolve(template('second'));
    await second;
    expect(start.started()?.name).toBe('second');
    expect(start.loading()).toBe(false);
  });
});
