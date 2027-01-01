import { Injectable, signal } from '@angular/core';

/** Tells the list of findings that one of them, open beside it or over it, was decided. */
@Injectable()
export class FindingDecisions {
  /** How many were decided since the list was opened. */
  readonly made = signal(0);
}
