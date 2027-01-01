import { HttpTestingController, type TestRequest } from '@angular/common/http/testing';
import type { EnvironmentProviders, Provider, Type } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { CurrentUser, Licence, Role } from '../api/generated/models';
import { Session } from '../core/session';
import { type Answer, serve } from './serve';
import {
  fakeCurrentCompany,
  fakeLicence,
  fakeNotify,
  fakeScreen,
  provideTestHttp,
} from './test-helpers';

/** The dialogs, panels and toasts the page opened. */
export const overlay = () => document.querySelector<HTMLElement>('.cdk-overlay-container');

/** A page that is open in a test, with what it asked for answered. */
export interface OpenPage<T> {
  readonly fixture: ComponentFixture<T>;
  readonly http: HttpTestingController;
  readonly el: HTMLElement;
  readonly notify: ReturnType<typeof fakeNotify>['notify'];
  readonly current: ReturnType<typeof fakeCurrentCompany>['fake'];
  /** What it asked for when it opened. */
  readonly asked: TestRequest[];
  /** By test id, in the page or in an open panel. */
  find<E extends HTMLElement = HTMLElement>(testId: string): E | null;
  /** The button of this name, in an open panel or else in the page. */
  button(name: string): HTMLButtonElement;
  /** Clicks, and answers what follows. */
  click(target: HTMLElement | null, routes?: Record<string, Answer>): Promise<TestRequest[]>;
  /** Answers what the page asks for now, and lets it settle. */
  answer(routes?: Record<string, Answer>): Promise<TestRequest[]>;
}

export interface OpenOptions {
  /** The window's width in rem: 24 is a phone, 64 a computer. */
  rem?: number;
  role?: Role;
  /** Who is signed in. */
  user?: CurrentUser;
  licence?: Licence;
  /** The current company, as the app holds it. */
  company?: object;
  /** The inputs that the router gives the page from the address. */
  inputs?: Record<string, unknown>;
  providers?: (Provider | EnvironmentProviders)[];
}

/** Opens a page and answers what it reads; call `closePage` after the test. */
export async function openPage<T>(
  component: Type<T>,
  routes: Record<string, Answer>,
  options: OpenOptions = {},
): Promise<OpenPage<T>> {
  fakeScreen(options.rem ?? 24);
  const notifier = fakeNotify();
  const current = fakeCurrentCompany(options.role ?? 'ADMIN');
  if (options.company) {
    Object.assign(current.fake.company, { hasValue: () => true, value: () => options.company });
  }
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      ...provideTestHttp(),
      current.provider,
      notifier.provider,
      fakeLicence(options.licence).provider,
      ...(options.providers ?? []),
    ],
  });
  if (options.user) TestBed.inject(Session).setUser(options.user);
  const http = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(component);
  Object.entries(options.inputs ?? {}).forEach(([name, value]) =>
    fixture.componentRef.setInput(name, value),
  );
  const el: HTMLElement = fixture.nativeElement;
  const answer = async (next: Record<string, Answer> = {}) => {
    const served = await serve(http, next);
    await fixture.whenStable();
    return served;
  };
  const find = <E extends HTMLElement>(testId: string) =>
    el.querySelector<E>(`[data-testid="${testId}"]`) ??
    overlay()?.querySelector<E>(`[data-testid="${testId}"]`) ??
    null;
  return {
    fixture,
    http,
    el,
    notify: notifier.notify,
    current: current.fake,
    asked: await answer(routes),
    find,
    button: (name) => {
      const all = [overlay(), el].flatMap((root) => [...(root?.querySelectorAll('button') ?? [])]);
      const found = all.find((b) => b.textContent?.trim() === name || b.ariaLabel === name);
      if (!found) throw new Error(`No button “${name}”`);
      return found;
    },
    click: async (target, next) => {
      if (!target) throw new Error('Nothing to click');
      target.click();
      return answer(next);
    },
    answer,
  };
}

/** After a test: no request is left open, and no panel. */
export function closePage(page: OpenPage<unknown> | undefined): void {
  page?.http.verify();
  overlay()?.replaceChildren();
  page?.fixture.destroy();
  vi.unstubAllGlobals();
}
