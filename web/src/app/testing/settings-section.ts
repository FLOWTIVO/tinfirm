import type { Type } from '@angular/core';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import { SettingsData } from '../pages/company/settings/settings-data';
import type { SectionId } from '../pages/company/settings/settings-view';
import { type OpenOptions, openPage, type OpenPage } from './open-page';
import type { Answer } from './serve';

/**
 * Opens one section of the settings alone, as a phone does by its address, so that it reads for
 * itself only. Call `closePage` after the test.
 */
export function openSection<T>(
  component: Type<T>,
  section: SectionId | `${SectionId}/${string}`,
  routes: Record<string, Answer>,
  options: OpenOptions = {},
): Promise<OpenPage<T>> {
  const open = {
    firstChild: null,
    paramMap: convertToParamMap({}),
    routeConfig: { path: section },
  };
  return openPage(component, routes, {
    ...options,
    providers: [
      { provide: ActivatedRoute, useValue: { snapshot: { firstChild: open } } },
      SettingsData,
      ...(options.providers ?? []),
    ],
  });
}
