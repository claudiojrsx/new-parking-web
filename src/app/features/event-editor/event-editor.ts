import { HttpErrorResponse } from '@angular/common/http';
import {
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AccountSyncService } from '../../core/account-sync.service';
import { apiErrorMessage } from '../../core/api-error';
import { EventsService } from '../../core/events.service';
import { ParkingLotsService } from '../../core/parking-lots.service';
import { ToastService } from '../../core/toast.service';
import {
  ParkingLotResponse,
  PlaceEventCategory,
  PlaceEventRecurrence,
  PlaceEventResponse,
  UpsertPlaceEventRequest,
} from '../../shared/models';
import {
  EVENT_CATEGORIES,
  EventCategoryIcon,
  crossesMidnightOf,
  eventCategoryLabel,
  eventScheduleLabel,
} from '../../shared/events';
import { DAY_NAMES, WEEK_ORDER } from '../../shared/opening-hours';
import { PlanLock } from '../../shared/plan-lock';
import { resolvePhotoUrl } from '../../shared/parking-photo';
import { PlaceTypeBadge, placeTypeMeta } from '../../shared/place-type';

type EditorState = 'loading' | 'ready' | 'not-found' | 'error';

/**
 * Editor da agenda de eventos e happy hour do dono
 * (/meus-locais/:id/eventos), para qualquer tipo de local: lista dos
 * eventos (semanal "Toda sexta · 18h–21h", único com data),
 * criar/editar (título, categoria, descrição, data única × toda
 * semana, início/fim com aviso de virada de madrugada, ativo/pausado),
 * pausar/ativar em um toque (PUT completo) e excluir com confirmação.
 *
 * Validações em português espelhando o servidor (título 2–120, data
 * obrigatória no único, fim diferente do início); erro da API aparece
 * sem perder o que foi digitado.
 */
@Component({
  selector: 'app-event-editor',
  imports: [FormsModule, RouterLink, PlaceTypeBadge, EventCategoryIcon, PlanLock],
  templateUrl: './event-editor.html',
  styleUrl: './event-editor.css',
})
export class EventEditor implements OnInit, OnDestroy {
  private readonly accountSync = inject(AccountSyncService);
  private readonly toast = inject(ToastService);
  private readonly parkingLots = inject(ParkingLotsService);
  private readonly eventsService = inject(EventsService);
  private readonly route = inject(ActivatedRoute);

  private readonly formEl = viewChild<ElementRef<HTMLElement>>('eventForm');

  readonly state = signal<EditorState>('loading');
  readonly lot = signal<ParkingLotResponse | null>(null);
  readonly events = signal<PlaceEventResponse[]>([]);
  readonly error = signal<string | null>(null);
  /** Chaves de operações em andamento (event:{id}). */
  readonly busy = signal<ReadonlySet<string>>(new Set());

  readonly categories = EVENT_CATEGORIES;
  /** Dias da semana na ordem de exibição (segunda a domingo). */
  readonly weekdayOptions = WEEK_ORDER.map((weekday) => ({
    weekday,
    label: DAY_NAMES[weekday],
  }));

  readonly typeLabel = computed(() => placeTypeMeta(this.lot()?.type).label);
  /**
   * Cadeado de plano: agenda é do Plus para cima. Travado não cria/
   * edita/reativa evento, mas a agenda existente continua visível e
   * pausar/excluir seguem liberados. 403 do servidor mostra a
   * mensagem pt-BR dele no erro da tela.
   */
  readonly eventsLocked = computed(() => this.accountSync.isPlanLocked('events'));
  /**
   * Ativos primeiro; dentro deles, os semanais (segunda a domingo) e
   * depois os únicos por data — é como o dono lê a própria agenda.
   */
  readonly sortedEvents = computed<PlaceEventResponse[]>(() =>
    [...this.events()].sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      if (a.recurrence !== b.recurrence) return a.recurrence === 'weekly' ? -1 : 1;
      if (a.recurrence === 'weekly') {
        const byWeekday =
          WEEK_ORDER.indexOf(a.weekday ?? 0) - WEEK_ORDER.indexOf(b.weekday ?? 0);
        if (byWeekday !== 0) return byWeekday;
      } else {
        const byDate = (a.eventDate ?? '').localeCompare(b.eventDate ?? '');
        if (byDate !== 0) return byDate;
      }
      return a.startTime.localeCompare(b.startTime);
    }),
  );
  readonly activeCount = computed(
    () => this.events().filter((event) => event.isActive).length,
  );

  readonly confirmDeleteId = signal<string | null>(null);

  // Formulário (criar/editar evento)
  readonly formOpen = signal(false);
  readonly editingId = signal<string | null>(null);
  readonly formTitle = signal('');
  readonly formCategory = signal<PlaceEventCategory>('liveMusic');
  readonly formDescription = signal('');
  readonly formRecurrence = signal<PlaceEventRecurrence>('weekly');
  /** input date "yyyy-MM-dd"; obrigatório no evento único. */
  readonly formEventDate = signal('');
  /** Dia da semana do evento semanal (0 = domingo … 6 = sábado). */
  readonly formWeekday = signal(5);
  /** input time "HH:mm". */
  readonly formStartTime = signal('18:00');
  readonly formEndTime = signal('21:00');
  readonly formIsActive = signal(true);
  readonly formError = signal<string | null>(null);
  readonly formSaving = signal(false);
  /**
   * Banner do evento: arquivo escolhido no formulário (preview local;
   * sobe junto ao salvar — na criação, logo depois de criar) e a URL
   * atual quando editando. Remover é ação imediata no evento salvo.
   */
  readonly formBannerFile = signal<File | null>(null);
  readonly formBannerPreview = signal<string | null>(null);
  readonly formBannerUrl = signal<string | null>(null);
  readonly bannerBusy = signal(false);

  /** Fim antes do início no formulário: aviso "vira a madrugada". */
  readonly formCrossesMidnight = computed(() =>
    crossesMidnightOf(this.formStartTime(), this.formEndTime()),
  );

  private lotId = '';

  ngOnInit(): void {
    const id = this.route.snapshot.paramMap.get('id');
    if (!id) {
      this.state.set('not-found');
      return;
    }
    this.lotId = id;
    this.load();
  }

  ngOnDestroy(): void {
    this.clearBannerPreview();
  }

  retry(): void {
    this.load();
  }

  isBusy(key: string): boolean {
    return this.busy().has(key);
  }

  categoryLabel(event: PlaceEventResponse): string {
    return eventCategoryLabel(event.category);
  }

  scheduleLabel(event: PlaceEventResponse): string {
    return eventScheduleLabel(event);
  }

  // ----- carregamento -----

  private load(): void {
    this.state.set('loading');
    this.error.set(null);
    this.parkingLots.getById(this.lotId).subscribe({
      next: (lot) => {
        this.lot.set(lot);
        this.eventsService.list(this.lotId).subscribe({
          next: (events) => {
            this.events.set(events);
            this.state.set('ready');
          },
          error: (err: unknown) => {
            this.state.set('error');
            this.error.set(apiErrorMessage(err, 'Não foi possível carregar os eventos agora.'));
          },
        });
      },
      error: (err: unknown) => {
        if (err instanceof HttpErrorResponse && err.status === 404) {
          this.state.set('not-found');
          return;
        }
        this.state.set('error');
        this.error.set(apiErrorMessage(err, 'Não foi possível carregar o local agora.'));
      },
    });
  }

  // ----- formulário -----

  openNew(): void {
    if (this.eventsLocked()) return;
    this.editingId.set(null);
    this.formTitle.set('');
    this.formCategory.set('liveMusic');
    this.formDescription.set('');
    // Happy hour de sexta é o caso clássico: semanal, sexta, 18h–21h.
    this.formRecurrence.set('weekly');
    this.formEventDate.set('');
    this.formWeekday.set(5);
    this.formStartTime.set('18:00');
    this.formEndTime.set('21:00');
    this.formIsActive.set(true);
    this.formError.set(null);
    this.resetBanner(null);
    this.confirmDeleteId.set(null);
    this.formOpen.set(true);
    this.scrollToForm();
  }

  openEdit(event: PlaceEventResponse): void {
    if (this.eventsLocked()) return;
    this.editingId.set(event.id);
    this.formTitle.set(event.title);
    this.formCategory.set(event.category);
    this.formDescription.set(event.description ?? '');
    this.formRecurrence.set(event.recurrence);
    this.formEventDate.set(event.eventDate ?? '');
    this.formWeekday.set(event.weekday ?? 5);
    this.formStartTime.set(event.startTime);
    this.formEndTime.set(event.endTime);
    this.formIsActive.set(event.isActive);
    this.formError.set(null);
    this.resetBanner(event.imageUrl ?? null);
    this.confirmDeleteId.set(null);
    this.formOpen.set(true);
    this.scrollToForm();
  }

  closeForm(): void {
    this.formOpen.set(false);
    this.editingId.set(null);
    this.formError.set(null);
    this.resetBanner(null);
  }

  // ----- banner do evento -----

  bannerSrc(event: PlaceEventResponse): string | null {
    return resolvePhotoUrl(event.imageUrl);
  }

  /** Preview do formulário: arquivo novo escolhido ou banner atual. */
  formBannerSrc(): string | null {
    return this.formBannerPreview() ?? resolvePhotoUrl(this.formBannerUrl());
  }

  onBannerSelected(inputEvent: Event): void {
    const input = inputEvent.target as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    input.value = '';
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      this.formError.set('O banner precisa ser uma imagem JPEG, PNG ou WebP.');
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      this.formError.set('O banner pode ter no máximo 5 MB.');
      return;
    }
    this.formError.set(null);
    this.clearBannerPreview();
    this.formBannerFile.set(file);
    this.formBannerPreview.set(URL.createObjectURL(file));
  }

  /** Descarta o arquivo escolhido (o banner atual, se houver, fica). */
  discardBannerFile(): void {
    this.clearBannerPreview();
    this.formBannerFile.set(null);
  }

  /** Remove o banner já salvo do evento em edição (ação imediata). */
  removeBanner(): void {
    const editingId = this.editingId();
    if (!editingId || this.bannerBusy()) return;
    this.bannerBusy.set(true);
    this.eventsService.removeImage(this.lotId, editingId).subscribe({
      next: (updated) => {
        this.upsertEvent(updated);
        this.formBannerUrl.set(updated.imageUrl ?? null);
        this.bannerBusy.set(false);
        this.toast.success('Banner removido do evento.');
      },
      error: (err: unknown) => {
        this.bannerBusy.set(false);
        this.formError.set(
          apiErrorMessage(err, 'Não foi possível remover o banner agora.'),
        );
      },
    });
  }

  private resetBanner(imageUrl: string | null): void {
    this.clearBannerPreview();
    this.formBannerFile.set(null);
    this.formBannerUrl.set(imageUrl);
  }

  private clearBannerPreview(): void {
    const preview = this.formBannerPreview();
    if (preview) URL.revokeObjectURL(preview);
    this.formBannerPreview.set(null);
  }

  onCategoryChange(event: Event): void {
    this.formCategory.set((event.target as HTMLSelectElement).value as PlaceEventCategory);
  }

  onWeekdayChange(event: Event): void {
    this.formWeekday.set(Number((event.target as HTMLSelectElement).value));
  }

  save(): void {
    if (this.formSaving()) return;
    const title = this.formTitle().trim();
    if (title.length < 2 || title.length > 120) {
      this.formError.set(
        'Dê um título ao evento, com 2 a 120 caracteres (ex.: Happy hour, Show do Trio Maré).',
      );
      return;
    }
    const recurrence = this.formRecurrence();
    const eventDate = this.formEventDate().trim();
    if (recurrence === 'none' && !/^\d{4}-\d{2}-\d{2}$/.test(eventDate)) {
      this.formError.set('Informe a data do evento.');
      return;
    }
    const startTime = this.formStartTime().trim();
    const endTime = this.formEndTime().trim();
    if (!isTime(startTime) || !isTime(endTime)) {
      this.formError.set('Informe o horário de início e de fim do evento.');
      return;
    }
    if (endTime === startTime) {
      this.formError.set(
        'O horário de fim precisa ser diferente do início. Para virar a madrugada, o fim fica antes do início (ex.: 22h–2h).',
      );
      return;
    }

    const request: UpsertPlaceEventRequest = {
      title,
      category: this.formCategory(),
      description: this.formDescription().trim() || null,
      recurrence,
      eventDate: recurrence === 'none' ? eventDate : null,
      weekday: recurrence === 'weekly' ? this.formWeekday() : null,
      startTime,
      endTime,
      isActive: this.formIsActive(),
    };
    const editingId = this.editingId();

    this.formSaving.set(true);
    this.formError.set(null);
    this.error.set(null);
    const call = editingId
      ? this.eventsService.update(this.lotId, editingId, request)
      : this.eventsService.create(this.lotId, request);
    const bannerFile = this.formBannerFile();
    call.subscribe({
      next: (saved) => {
        this.upsertEvent(saved);
        if (!bannerFile) {
          this.formSaving.set(false);
          this.closeForm();
          this.toast.success(
            saved.isActive
              ? `“${saved.title}” está na agenda pública do local.`
              : `“${saved.title}” salvo pausado — ative quando quiser mostrar.`,
          );
          return;
        }
        // Banner escolhido sobe logo depois de salvar o evento.
        this.eventsService.uploadImage(this.lotId, saved.id, bannerFile).subscribe({
          next: (withBanner) => {
            this.upsertEvent(withBanner);
            this.formSaving.set(false);
            this.closeForm();
            this.toast.success(`“${saved.title}” salvo com banner na agenda pública.`);
          },
          error: (err: unknown) => {
            this.formSaving.set(false);
            this.closeForm();
            this.toast.error(
              apiErrorMessage(
                err,
                'O evento foi salvo, mas o banner não subiu. Edite o evento e tente de novo.',
              ),
            );
          },
        });
      },
      error: (err: unknown) => {
        this.formSaving.set(false);
        // O formulário fica aberto com tudo o que foi digitado.
        this.formError.set(
          apiErrorMessage(err, 'Não foi possível salvar o evento. Confira e tente de novo.'),
        );
      },
    });
  }

  // ----- lista: pausar/ativar e excluir -----

  /** Um toque pausa ou reativa o evento (PUT completo). */
  toggleActive(event: PlaceEventResponse): void {
    const key = `event:${event.id}`;
    if (this.isBusy(key)) return;
    const nextActive = !event.isActive;
    const request: UpsertPlaceEventRequest = {
      title: event.title,
      category: event.category,
      description: event.description,
      recurrence: event.recurrence,
      eventDate: event.eventDate,
      weekday: event.weekday,
      startTime: event.startTime,
      endTime: event.endTime,
      isActive: nextActive,
    };
    this.setBusy(key, true);
    this.error.set(null);
    this.eventsService.update(this.lotId, event.id, request).subscribe({
      next: (updated) => {
        this.upsertEvent(updated);
        this.setBusy(key, false);
        this.toast.success(
          nextActive
            ? `“${event.title}” ativado — já aparece na agenda pública.`
            : `“${event.title}” pausado — saiu da agenda pública por enquanto.`,
        );
      },
      error: (err: unknown) => {
        this.setBusy(key, false);
        this.error.set(apiErrorMessage(err, 'Não foi possível mudar o estado do evento.'));
      },
    });
  }

  askDelete(id: string): void {
    this.confirmDeleteId.set(id);
  }

  cancelDelete(): void {
    this.confirmDeleteId.set(null);
  }

  deleteEvent(event: PlaceEventResponse): void {
    const key = `event:${event.id}`;
    if (this.isBusy(key)) return;
    this.setBusy(key, true);
    this.error.set(null);
    this.eventsService.delete(this.lotId, event.id).subscribe({
      next: () => {
        this.events.update((events) =>
          events.filter((current) => current.id !== event.id),
        );
        if (this.editingId() === event.id) this.closeForm();
        this.confirmDeleteId.set(null);
        this.setBusy(key, false);
        this.toast.success(`“${event.title}” excluído da agenda.`);
      },
      error: (err: unknown) => {
        this.setBusy(key, false);
        this.error.set(apiErrorMessage(err, 'Não foi possível excluir o evento.'));
      },
    });
  }

  // ----- estado local -----

  private upsertEvent(event: PlaceEventResponse): void {
    this.events.update((events) => {
      const without = events.filter((current) => current.id !== event.id);
      return [...without, event];
    });
  }

  private setBusy(key: string, busy: boolean): void {
    this.busy.update((keys) => {
      const next = new Set(keys);
      if (busy) next.add(key);
      else next.delete(key);
      return next;
    });
  }

  private scrollToForm(): void {
    setTimeout(() => {
      try {
        this.formEl()?.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
      } catch {
        // Rolagem é conforto, não requisito.
      }
    }, 30);
  }
}

/** "HH:mm" válido (o input time já garante; isto protege o envio). */
function isTime(value: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
}
