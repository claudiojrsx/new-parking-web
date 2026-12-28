import { Component, computed, input } from '@angular/core';
import {
  AbstractControl,
  FormBuilder,
  FormControl,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import type {
  OwnerAccessStatus,
  OwnerRequestRequest,
  OwnerRequestResponse,
  PlaceType,
} from './models';
import { PLACE_TYPES, placeTypeMeta } from './place-type';

export type { OwnerAccessStatus };

/**
 * Acesso de dono de estabelecimento: visitante cria conta na hora e
 * nunca passa por aprovação; quem quer cadastrar local pede acesso
 * (na criação da conta ou depois, em /conta — conta única) e a
 * administração analisa antes de liberar o cadastro de locais.
 * Rótulos, selo, formulário da solicitação e resumo do que foi
 * enviado moram aqui para cadastro, conta, Meus locais e /admin
 * falarem a mesma língua. Tema claro azul-petróleo/champanhe.
 */

export interface OwnerAccessMeta {
  status: OwnerAccessStatus;
  /** Selo curto ("Em análise", "Dono aprovado"...). */
  label: string;
  /** Orientação curta para a pessoa, embaixo do selo/título. */
  hint: string;
}

export const OWNER_ACCESS_META: Record<OwnerAccessStatus, OwnerAccessMeta> = {
  none: {
    status: 'none',
    label: 'Visitante',
    hint: 'Você ainda não pediu acesso de dono. Quando quiser cadastrar seu estabelecimento, é só solicitar — passa por uma análise rápida da administração.',
  },
  pending: {
    status: 'pending',
    label: 'Solicitação em análise',
    hint: 'Sua solicitação está em análise. Assim que a administração aprovar, você já pode cadastrar seu local em Meus locais. Enquanto isso, cupons, favoritos e avaliações funcionam normalmente.',
  },
  approved: {
    status: 'approved',
    label: 'Dono aprovado',
    hint: 'Acesso de dono aprovado: você já pode cadastrar estacionamento, quiosque de praia ou bar em Meus locais.',
  },
  rejected: {
    status: 'rejected',
    label: 'Solicitação recusada',
    hint: 'Sua solicitação foi recusada. Veja o motivo, corrija os dados e reenvie para uma nova análise.',
  },
};

export function isOwnerAccessStatus(value: unknown): value is OwnerAccessStatus {
  return (
    value === 'none' || value === 'pending' || value === 'approved' || value === 'rejected'
  );
}

/** Status de uma conta; campo ausente (API/retrato antigo) = nunca pediu. */
export function ownerAccessStatusOf(account: {
  ownerAccessStatus?: OwnerAccessStatus | null;
} | null | undefined): OwnerAccessStatus {
  return isOwnerAccessStatus(account?.ownerAccessStatus)
    ? account.ownerAccessStatus
    : 'none';
}

/**
 * Pode cadastrar locais? O canCreatePlaces da API manda. Sem o campo
 * (API/retrato antigo), admin e quem já tem locais continuam podendo —
 * ninguém perde o que já tinha. null = ainda não sabemos.
 */
export function canCreatePlacesOf(account: {
  canCreatePlaces?: boolean | null;
  isAdmin?: boolean | null;
  placesCount?: number | null;
} | null | undefined): boolean | null {
  if (!account) return null;
  if (typeof account.canCreatePlaces === 'boolean') return account.canCreatePlaces;
  if (account.isAdmin === true) return true;
  if (typeof account.placesCount === 'number') return account.placesCount > 0;
  return null;
}

/** Selo do status de dono (conta, Meus locais e administração). */
@Component({
  selector: 'app-owner-access-badge',
  template: `
    <span class="owner-badge" [class]="'owner-badge is-' + meta().status">
      <span class="owner-dot" aria-hidden="true"></span>
      {{ meta().label }}
    </span>
  `,
  styles: `
    :host { display: inline-flex; flex: none; }
    .owner-badge {
      display: inline-flex; align-items: center; gap: 0.4rem;
      padding: 0.28rem 0.7rem; border-radius: 999px;
      font-size: 0.78rem; font-weight: 700; line-height: 1.25;
      border: 1px solid var(--border); background: var(--surface-2);
      color: var(--muted); white-space: nowrap;
    }
    .owner-dot {
      width: 7px; height: 7px; flex: none; border-radius: 50%;
      background: currentColor;
    }
    .is-pending {
      background: var(--accent-soft); border-color: #e4d4b2;
      color: var(--accent-ink);
    }
    .is-approved {
      background: var(--success-soft); border-color: var(--success-border);
      color: var(--success);
    }
    .is-rejected {
      background: var(--danger-soft); border-color: var(--danger-border);
      color: var(--danger);
    }
  `,
})
export class OwnerAccessBadge {
  readonly status = input.required<OwnerAccessStatus>();
  protected readonly meta = computed(() => OWNER_ACCESS_META[this.status()]);
}

/* ---------- formulário da solicitação (cadastro e /conta) ---------- */

export interface OwnerRequestFormControls {
  establishmentName: FormControl<string>;
  placeType: FormControl<PlaceType>;
  city: FormControl<string>;
  phone: FormControl<string>;
}

export type OwnerRequestForm = FormGroup<OwnerRequestFormControls>;

/** Telefone/WhatsApp brasileiro: DDD + número (aceita +55 na frente). */
export function brazilianPhoneValidator(
  control: AbstractControl<string>,
): ValidationErrors | null {
  const digits = (control.value ?? '').replace(/\D/g, '');
  if (!digits) return null; // vazio é com o required
  const national = digits.startsWith('55') && digits.length > 11 ? digits.slice(2) : digits;
  return national.length === 10 || national.length === 11
    ? null
    : { phone: true };
}

/** Formulário da solicitação, pré-preenchido ao corrigir uma recusa. */
export function createOwnerRequestForm(
  fb: FormBuilder,
  initial?: Partial<OwnerRequestRequest> | null,
): OwnerRequestForm {
  return fb.nonNullable.group({
    establishmentName: [
      initial?.establishmentName ?? '',
      [Validators.required, Validators.minLength(2), Validators.maxLength(120)],
    ],
    placeType: fb.nonNullable.control<PlaceType>(initial?.placeType ?? 'parking', [
      Validators.required,
    ]),
    city: [
      initial?.city ?? '',
      [Validators.required, Validators.minLength(2), Validators.maxLength(80)],
    ],
    phone: [
      initial?.phone ?? '',
      [Validators.required, Validators.maxLength(20), brazilianPhoneValidator],
    ],
  });
}

/** Payload limpo da solicitação (trim em tudo). */
export function ownerRequestPayload(form: OwnerRequestForm): OwnerRequestRequest {
  const raw = form.getRawValue();
  return {
    establishmentName: raw.establishmentName.trim(),
    placeType: raw.placeType,
    city: raw.city.trim(),
    phone: raw.phone.trim(),
  };
}

/**
 * Campos da solicitação (nome do estabelecimento, tipo, cidade e
 * telefone/WhatsApp) com validações em português. Quem usa guarda o
 * FormGroup (createOwnerRequestForm) e decide quando enviar.
 */
@Component({
  selector: 'app-owner-request-fields',
  imports: [ReactiveFormsModule],
  template: `
    <div [formGroup]="form()">
      <label class="field">
        <span>Nome do estabelecimento</span>
        <input
          type="text"
          formControlName="establishmentName"
          autocomplete="organization"
          maxlength="120"
          placeholder="Ex.: Estacionamento Central"
        />
        @if (form().controls.establishmentName.touched && form().controls.establishmentName.invalid) {
          <small class="field-error">Informe o nome do estabelecimento (mínimo 2 letras).</small>
        }
      </label>

      <label class="field">
        <span>Tipo de estabelecimento</span>
        <select formControlName="placeType">
          @for (type of placeTypes; track type.type) {
            <option [value]="type.type">{{ type.label }}</option>
          }
        </select>
      </label>

      <label class="field">
        <span>Cidade</span>
        <input
          type="text"
          formControlName="city"
          autocomplete="address-level2"
          maxlength="80"
          placeholder="Ex.: Santos"
        />
        @if (form().controls.city.touched && form().controls.city.invalid) {
          <small class="field-error">Informe a cidade do estabelecimento.</small>
        }
      </label>

      <label class="field">
        <span>Telefone / WhatsApp</span>
        <input
          type="tel"
          formControlName="phone"
          autocomplete="tel"
          inputmode="tel"
          maxlength="20"
          placeholder="Ex.: (13) 99999-0000"
        />
        @if (form().controls.phone.touched && form().controls.phone.hasError('required')) {
          <small class="field-error">Informe um telefone ou WhatsApp para contato.</small>
        } @else if (form().controls.phone.touched && form().controls.phone.invalid) {
          <small class="field-error">Informe um telefone válido, com DDD.</small>
        }
      </label>
    </div>
  `,
})
export class OwnerRequestFields {
  readonly form = input.required<OwnerRequestForm>();
  protected readonly placeTypes = PLACE_TYPES;
}

/** Resumo do que foi enviado na solicitação (conta e Meus locais). */
@Component({
  selector: 'app-owner-request-summary',
  template: `
    <dl class="owner-summary">
      <div>
        <dt>Estabelecimento</dt>
        <dd>{{ request().establishmentName }}</dd>
      </div>
      <div>
        <dt>Tipo</dt>
        <dd>{{ typeLabel() }}</dd>
      </div>
      <div>
        <dt>Cidade</dt>
        <dd>{{ request().city }}</dd>
      </div>
      <div>
        <dt>Telefone / WhatsApp</dt>
        <dd>{{ request().phone }}</dd>
      </div>
    </dl>
  `,
  styles: `
    :host { display: block; }
    .owner-summary {
      display: grid; gap: 0.7rem 1.4rem; margin: 0;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
    }
    .owner-summary dt {
      font-size: 0.78rem; font-weight: 700; letter-spacing: 0.08em;
      text-transform: uppercase; color: var(--accent-ink); margin-bottom: 0.2rem;
    }
    .owner-summary dd { margin: 0; line-height: 1.45; overflow-wrap: anywhere; }
  `,
})
export class OwnerRequestSummary {
  readonly request = input.required<OwnerRequestResponse>();
  protected readonly typeLabel = computed(
    () => placeTypeMeta(this.request().placeType).label,
  );
}
