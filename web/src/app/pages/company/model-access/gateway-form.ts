import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { HlmInput } from '@spartan-ng/helm/input';
import { HlmSwitch } from '@spartan-ng/helm/switch';
import type { ModelGateway, ModelSettings } from '../../../api/generated/models';
import { Choice } from '../../../shared/place/choice';
import { Field } from '../../../shared/place/field';
import { Setting } from '../../../shared/place/rows';
import { Segmented, type SegmentedOption } from '../../../shared/segmented';
import {
  adminKeyRequired,
  GATEWAY_LABELS,
  GATEWAY_NOTES,
  type SettingsField,
  type SettingsForm,
  VENDOR_LABELS,
} from './model-access-view';

const GATEWAYS: readonly ModelGateway[] = ['BUNDLED', 'EXTERNAL', 'PROVIDED'];

/**
 * Where the keys come from: the three gateways (ADR-0059, ADR-0094), each with what it asks for
 * under it while it is picked. The host keeps the values and saves them.
 */
@Component({
  selector: 'app-gateway-form',
  imports: [Choice, Field, HlmInput, HlmSwitch, Segmented, Setting],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex flex-col gap-3' },
  template: `
    @for (gateway of gateways; track gateway) {
      <label
        app-choice
        [heading]="labels[gateway]"
        [note]="
          gateway === 'BUNDLED' && !settings().bundledAvailable
            ? 'This deployment comes with none'
            : notes[gateway]
        "
        [attr.data-gateway]="gateway"
      >
        <input
          type="radio"
          name="gateway"
          [id]="'gateway-' + gateway"
          [checked]="form().gateway === gateway"
          [disabled]="gateway === 'BUNDLED' && !settings().bundledAvailable"
          (change)="changed.emit({ gateway })"
        />
      </label>
      @if (form().gateway === gateway) {
        @switch (gateway) {
          @case ('EXTERNAL') {
            <div class="flex flex-col gap-3.5 pt-1 pb-2">
              <app-field for="gateway-url" label="Admin address" [error]="errors().adminUrl">
                <input
                  hlmInput
                  id="gateway-url"
                  type="url"
                  spellcheck="false"
                  autocomplete="off"
                  placeholder="https://litellm.example.com"
                  [value]="form().adminUrl"
                  (input)="changed.emit({ adminUrl: $any($event.target).value })"
                />
              </app-field>
              <app-field
                for="gateway-key"
                label="Master or admin key"
                hint="Kept in the vault. Nobody can read it again."
                [error]="errors().adminKey"
              >
                <input
                  hlmInput
                  id="gateway-key"
                  type="password"
                  class="font-mono placeholder:font-sans"
                  spellcheck="false"
                  autocomplete="new-password"
                  [placeholder]="
                    keyRequired() ? 'Paste the key' : 'Kept, paste a new one to replace it'
                  "
                  [value]="form().adminKey"
                  (input)="changed.emit({ adminKey: $any($event.target).value })"
                />
              </app-field>
            </div>
          }
          @case ('PROVIDED') {
            <div class="flex flex-col gap-3.5 pt-1 pb-2">
              <app-field
                for="gateway-model-url"
                label="Address of the models"
                hint="Each request goes there with the key of whoever pays."
                [error]="errors().modelUrl"
              >
                <input
                  hlmInput
                  id="gateway-model-url"
                  type="url"
                  spellcheck="false"
                  autocomplete="off"
                  placeholder="https://ai-gateway.example.com"
                  [value]="form().modelUrl"
                  (input)="changed.emit({ modelUrl: $any($event.target).value })"
                />
              </app-field>
              <app-field
                group
                for="gateway-vendor"
                label="Gateway"
                hint="Tinfirm reads a spent budget in the gateway’s own words."
              >
                <div class="flex">
                  <app-segmented
                    inputId="gateway-vendor"
                    labelledBy="gateway-vendor-label"
                    [options]="vendors"
                    [value]="form().vendor"
                    (valueChange)="changed.emit({ vendor: $any($event) })"
                  />
                </div>
              </app-field>
              <div
                app-setting
                wrap
                class="px-0!"
                name="Members may paste their own key"
                value="Among their accounts, in place of yours"
                [opens]="false"
              >
                <hlm-switch
                  settingEnd
                  class="shrink-0"
                  inputId="gateway-member-keys"
                  aria-label="Members may paste their own key"
                  [checked]="form().memberKeys"
                  (checkedChange)="changed.emit({ memberKeys: $event })"
                />
              </div>
            </div>
          }
        }
      }
    }
  `,
})
export class GatewayForm {
  readonly form = input.required<SettingsForm>();
  readonly settings = input.required<ModelSettings>();
  readonly errors = input<Partial<Record<SettingsField, string>>>({});
  readonly changed = output<Partial<SettingsForm>>();

  protected readonly gateways = GATEWAYS;
  protected readonly labels = GATEWAY_LABELS;
  protected readonly notes = GATEWAY_NOTES;
  protected readonly vendors: SegmentedOption[] = [
    { value: 'LITELLM', label: VENDOR_LABELS.LITELLM },
    { value: 'GENERIC', label: VENDOR_LABELS.GENERIC },
  ];
  protected readonly keyRequired = computed(() => adminKeyRequired(this.form(), this.settings()));
}
