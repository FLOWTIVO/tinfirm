import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, RouteReuseStrategy, RouterOutlet, withRouterConfig } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { describe, expect, it } from 'vitest';
import { PagesPerCompany } from './pages-per-company';

let shells = 0;
let lists = 0;

@Component({ imports: [RouterOutlet], template: '<router-outlet />' })
class Shell {
  readonly number = ++shells;
}

@Component({ imports: [RouterOutlet], template: '<router-outlet />' })
class List {
  readonly number = ++lists;
}

@Component({ template: 'item' })
class Item {}

describe('PagesPerCompany', () => {
  it('starts a page anew for another company, and keeps it within one', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [
            {
              path: '',
              component: Shell,
              children: [
                {
                  path: 'c/:companyId',
                  children: [
                    {
                      path: 'inbox',
                      component: List,
                      children: [{ path: ':itemId', component: Item }],
                    },
                  ],
                },
              ],
            },
          ],
          withRouterConfig({ paramsInheritanceStrategy: 'always' }),
        ),
        { provide: RouteReuseStrategy, useClass: PagesPerCompany },
      ],
    });
    const harness = await RouterTestingHarness.create('/c/c1/inbox');
    expect([shells, lists]).toEqual([1, 1]);

    await harness.navigateByUrl('/c/c1/inbox/one');
    await harness.navigateByUrl('/c/c1/inbox/two');
    expect([shells, lists]).toEqual([1, 1]);

    await harness.navigateByUrl('/c/c2/inbox');
    expect([shells, lists]).toEqual([1, 2]);
  });
});
