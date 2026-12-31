import {
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { EventsService } from '../../core/events.service';
import { MetricsService } from '../../core/metrics.service';
import { PublicPlaceEventOccurrenceResponse } from '../../shared/models';
import { resolvePhotoUrl } from '../../shared/parking-photo';
import {
  EventCategoryIcon,
  eventCategoryLabel,
  occurrenceDayLabel,
  timeRangeLabel,
} from '../../shared/events';

type EventSectionState = 'hidden' | 'loading' | 'ready' | 'error';

interface OccurrenceGroup {
  date: string;
  label: string;
  isToday: boolean;
  items: PublicPlaceEventOccurrenceResponse[];
}

/**
 * Seção "Agenda" do detalhe público: ocorrências dos próximos 14 dias
 * (o servidor já expande o semanal nas datas, no fuso de São Paulo),
 * hoje em destaque ("Acontecendo agora" quando isOngoing) e os
 * próximos dias agrupados ("Amanhã", "Sex, 26 de dez"), com categoria
 * discreta e indicação de virada de madrugada.
 *
 * Sem ocorrência, a seção não polui o detalhe: se o DTO já diz
 * hasEvents=false nem busca; 404 ou lista vazia também somem. Erro de
 * rede vira um aviso discreto com "tentar de novo" — nunca quebra o
 * resto da página. Quando a seção entra na tela, registra o evento
 * eventView uma vez (deduplicado por sessão no MetricsService; o dono
 * logado não conta nos próprios locais).
 */
@Component({
  selector: 'app-event-section',
  imports: [EventCategoryIcon],
  templateUrl: './event-section.html',
  styleUrl: './event-section.css',
})
export class EventSection implements OnInit, OnDestroy {
  private readonly eventsService = inject(EventsService);
  private readonly metrics = inject(MetricsService);

  readonly lotId = input.required<string>();
  /** Do DTO do detalhe; false = sem agenda (nem busca), undefined = busca e decide. */
  readonly hasEvents = input<boolean | undefined>(undefined);

  private readonly sectionEl = viewChild<ElementRef<HTMLElement>>('eventSection');
  private observer: IntersectionObserver | null = null;
  private eventViewRecorded = false;

  private readonly failedBanners = signal<ReadonlySet<string>>(new Set());

  readonly state = signal<EventSectionState>('hidden');
  readonly occurrences = signal<PublicPlaceEventOccurrenceResponse[]>([]);

  /** Ocorrências agrupadas por dia, na ordem que o servidor mandou. */
  readonly groups = computed<OccurrenceGroup[]>(() => {
    const groups: OccurrenceGroup[] = [];
    for (const occurrence of this.occurrences()) {
      const last = groups[groups.length - 1];
      if (last && last.date === occurrence.date) {
        last.items.push(occurrence);
      } else {
        groups.push({
          date: occurrence.date,
          label: occurrenceDayLabel(occurrence.date, occurrence.isToday),
          isToday: occurrence.isToday,
          items: [occurrence],
        });
      }
    }
    return groups;
  });

  constructor() {
    // eventView: observa a seção quando ela renderiza com ocorrências
    // e registra uma única vez ao entrar na tela. À prova de falha:
    // qualquer problema aqui é engolido, métrica nunca quebra a página.
    effect(() => {
      const element = this.sectionEl()?.nativeElement;
      if (this.state() !== 'ready' || !element || this.eventViewRecorded || this.observer) return;
      try {
        if (typeof IntersectionObserver === 'undefined') {
          this.recordEventView();
          return;
        }
        this.observer = new IntersectionObserver(
          (entries) => {
            if (entries.some((entry) => entry.isIntersecting)) this.recordEventView();
          },
          { threshold: 0.08, rootMargin: '0px 0px -8% 0px' },
        );
        this.observer.observe(element);
      } catch {
        this.observer = null;
      }
    });
  }

  ngOnInit(): void {
    if (this.hasEvents() === false) {
      this.state.set('hidden');
      return;
    }
    this.load();
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
    this.observer = null;
  }

  retry(): void {
    this.load();
  }

  /** Banner do evento resolvido; sem banner/erro de carga = card como antes. */
  bannerSrc(occurrence: PublicPlaceEventOccurrenceResponse): string | null {
    if (this.failedBanners().has(occurrence.eventId)) return null;
    return resolvePhotoUrl(occurrence.imageUrl);
  }

  hideBanner(occurrence: PublicPlaceEventOccurrenceResponse): void {
    this.failedBanners.update((failed) => new Set(failed).add(occurrence.eventId));
  }

  categoryLabel(occurrence: PublicPlaceEventOccurrenceResponse): string {
    return eventCategoryLabel(occurrence.category);
  }

  timeLabel(occurrence: PublicPlaceEventOccurrenceResponse): string {
    return timeRangeLabel(occurrence.startTime, occurrence.endTime);
  }

  private recordEventView(): void {
    if (this.eventViewRecorded) return;
    this.eventViewRecorded = true;
    this.observer?.disconnect();
    this.observer = null;
    try {
      this.metrics.recordEventView(this.lotId());
    } catch {
      // Métrica nunca quebra a experiência.
    }
  }

  private load(): void {
    this.state.set('loading');
    this.eventsService.listPublic(this.lotId()).subscribe({
      next: (response) => {
        const items = response.items ?? [];
        this.occurrences.set(items);
        this.state.set(items.length > 0 ? 'ready' : 'hidden');
      },
      error: (err: unknown) => {
        // 404 = sem agenda acessível: some sem poluir o detalhe.
        // Outro erro só aparece se o DTO prometia agenda (hasEvents),
        // e mesmo assim discreto, com tentar de novo.
        if (err instanceof HttpErrorResponse && err.status === 404) {
          this.state.set('hidden');
          return;
        }
        this.state.set(this.hasEvents() ? 'error' : 'hidden');
      },
    });
  }
}
