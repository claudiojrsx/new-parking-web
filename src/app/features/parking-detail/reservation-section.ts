import { Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { apiErrorMessage } from '../../core/api-error';
import { AccountInviteService } from '../../core/account-invite.service';
import { AuthService } from '../../core/auth.service';
import { ReservationsService } from '../../core/reservations.service';
import { PlaceType, ReservationResponse } from '../../shared/models';
import {
  CALENDAR_ICON_PATHS,
  RESERVATION_DURATIONS,
  reservationPartyLabel,
  reservationUnit,
  reservationWhenLabel,
  toDateTimeLocalValue,
} from '../../shared/reservations';

/**
 * Seção "Reservar" do detalhe público — só aparece quando o local
 * ligou as reservas (reservationsEnabled no DTO público) e está
 * aprovado/no ar. Mesa em quiosque/bar/pizzaria/café/sorveteria/padaria/churrascaria, vaga em
 * estacionamento, horário no estúdio de beleza.
 *
 * Reserva exige conta: deslogado vê o convite para entrar (login com
 * retorno para este local, sem bloquear a navegação); logado pede com
 * data/hora de início (futuro, até 30 dias), duração (1–4h),
 * quantidade (pessoas/veículos, 1–20), telefone/WhatsApp e observação
 * opcionais. As validações da tela espelham o servidor e o erro dele
 * (lotado, fora do horário, desligado) aparece sem perder o digitado.
 *
 * Texto honesto: a Maré só leva o pedido — quem confirma é o local, e
 * não há pagamento nem sinal pela Maré. Sucesso mostra o pedido
 * enviado aguardando confirmação, com link para Minhas reservas.
 */
@Component({
  selector: 'app-reservation-section',
  imports: [FormsModule, RouterLink],
  templateUrl: './reservation-section.html',
  styleUrl: './reservation-section.css',
})
export class ReservationSection {
  private readonly reservations = inject(ReservationsService);
  private readonly auth = inject(AuthService);
  private readonly invite = inject(AccountInviteService);
  private readonly router = inject(Router);

  readonly lotId = input.required<string>();
  readonly placeType = input<PlaceType>('parking');
  readonly placeName = input('');

  readonly isAuthenticated = this.auth.isAuthenticated;

  /** Entrar/Criar conta da reserva: convite suave com Google em destaque. */
  openAccountInvite(event: Event): void {
    event.preventDefault();
    this.invite.maybe('reservation', { force: true });
  }
  /** Volta para este local depois de entrar pelo convite. */
  readonly returnUrl = this.router.url.split('?')[0];
  protected readonly calendarPaths = CALENDAR_ICON_PATHS;
  protected readonly durations = RESERVATION_DURATIONS;

  readonly unit = computed(() => reservationUnit(this.placeType()));

  /** Exemplo da observação conforme o tipo de local. */
  readonly notePlaceholder = computed(() => {
    switch (this.placeType()) {
      case 'parking':
        return 'Ex.: carro grande, vaga coberta';
      case 'beautyStudio':
        return 'Ex.: corte e escova, primeira vez';
      default:
        return 'Ex.: mesa perto da janela, aniversário';
    }
  });

  // Formulário (sinais + ngModel, padrão do editor de cupons).
  readonly formStartsAt = signal(defaultStartsAt());
  readonly formDuration = signal(120);
  /** Input numérico: ngModel entrega number/null — nunca .trim() direto. */
  readonly formPartySize = signal<number | string | null>(2);
  readonly formPhone = signal('');
  readonly formNote = signal('');
  readonly formError = signal<string | null>(null);
  readonly sending = signal(false);
  /** Pedido enviado nesta visita (confirmação clara na seção). */
  readonly sent = signal<ReservationResponse | null>(null);

  /** Limites do datetime-local: agora até 30 dias à frente. */
  readonly minStartsAt = toDateTimeLocalValue(new Date());
  readonly maxStartsAt = toDateTimeLocalValue(
    new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
  );

  sentWhenLabel(): string {
    const sent = this.sent();
    return sent ? reservationWhenLabel(sent) : '';
  }

  sentPartyLabel(): string {
    const sent = this.sent();
    return sent ? reservationPartyLabel(sent.placeType, sent.partySize) : '';
  }

  submit(): void {
    if (this.sending()) return;
    const startsAt = parseStartsAt(this.formStartsAt());
    const partyText = String(this.formPartySize() ?? '').trim();
    const partySize = Number(partyText);
    const phone = this.formPhone().trim();
    const note = this.formNote().trim();

    // Validações espelhando o servidor (ele continua sendo a autoridade:
    // lotação e horário de funcionamento só ele sabe).
    if (!startsAt) {
      this.formError.set('Escolha a data e a hora de início da reserva.');
      return;
    }
    if (startsAt.getTime() <= Date.now()) {
      this.formError.set('O início da reserva precisa ser no futuro.');
      return;
    }
    if (startsAt.getTime() > Date.now() + 30 * 24 * 60 * 60 * 1000) {
      this.formError.set('A reserva pode ser pedida com até 30 dias de antecedência.');
      return;
    }
    if (!RESERVATION_DURATIONS.some((option) => option.minutes === this.formDuration())) {
      this.formError.set('Escolha a duração: 1, 2, 3 ou 4 horas.');
      return;
    }
    if (!partyText || !Number.isInteger(partySize) || partySize < 1 || partySize > 20) {
      this.formError.set(
        this.placeType() === 'parking'
          ? 'Informe a quantidade de veículos (de 1 a 20).'
          : 'Informe a quantidade de pessoas (de 1 a 20).',
      );
      return;
    }
    if (phone && phone.replace(/\D/g, '').length < 8) {
      this.formError.set('Confira o telefone/WhatsApp: parece incompleto.');
      return;
    }
    if (note.length > 500) {
      this.formError.set('A observação pode ter no máximo 500 caracteres.');
      return;
    }

    this.sending.set(true);
    this.formError.set(null);
    this.reservations
      .create(this.lotId(), {
        startsAtUtc: startsAt.toISOString(),
        durationMinutes: this.formDuration(),
        partySize,
        phone: phone || null,
        note: note || null,
      })
      .subscribe({
        next: (reservation) => {
          this.sending.set(false);
          this.sent.set(reservation);
        },
        error: (err: unknown) => {
          // Erro do servidor sem perder o digitado: o formulário fica.
          this.sending.set(false);
          this.formError.set(
            apiErrorMessage(err, 'Não foi possível enviar o pedido agora. Tente de novo.'),
          );
        },
      });
  }

  /** Pedir outra reserva depois do sucesso (formulário limpo de novo). */
  askAnother(): void {
    this.sent.set(null);
    this.formError.set(null);
    this.formNote.set('');
  }
}

/** Sugestão inicial: daqui a 2 horas, arredondado para a meia hora. */
function defaultStartsAt(): string {
  const date = new Date(Date.now() + 2 * 60 * 60 * 1000);
  date.setMinutes(date.getMinutes() > 30 ? 60 : 30, 0, 0);
  return toDateTimeLocalValue(date);
}

/** Valor do datetime-local (hora local do aparelho) -> Date; null se inválido. */
function parseStartsAt(value: string): Date | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}
