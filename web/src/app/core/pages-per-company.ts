import { Injectable } from '@angular/core';
import { type ActivatedRouteSnapshot, BaseRouteReuseStrategy } from '@angular/router';

/**
 * A page belongs to one company: going to the same page of another company starts it anew, so
 * nothing read, typed, picked or settled in one shows in the other. Within a company a page stays
 * as the router keeps it (a list beside its open item), and so does the shell around the pages.
 */
@Injectable({ providedIn: 'root' })
export class PagesPerCompany extends BaseRouteReuseStrategy {
  override shouldReuseRoute(future: ActivatedRouteSnapshot, now: ActivatedRouteSnapshot): boolean {
    return (
      super.shouldReuseRoute(future, now) && future.params['companyId'] === now.params['companyId']
    );
  }
}
