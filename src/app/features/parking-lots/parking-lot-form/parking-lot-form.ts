import {
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import * as L from 'leaflet';
import { Subscription, debounceTime, firstValueFrom, merge } from 'rxjs';
import { apiErrorMessage } from '../../../core/api-error';
import { AdminService } from '../../../core/admin.service';
import { ParkingLotsService } from '../../../core/parking-lots.service';
import { ToastService } from '../../../core/toast.service';
import {
  ApprovalStatus,
  LiveStatus,
  OpeningHourRequest,
  OpeningHourResponse,
  ParkingLotResponse,
  PlaceType,
  UpsertParkingLotRequest,
} from '../../../shared/models';
import { AmenityChips, AmenityCode, amenityOptionsFor } from '../../../shared/amenities';
import { APPROVAL_META, ApprovalBadge, approvalStatusOf } from '../../../shared/approval';
import {
  LIVE_STATUS_OPTIONS,
  PLACE_TYPES,
  PlaceTypeIcon,
  placeTypeMeta,
} from '../../../shared/place-type';
import { ParkingPhoto } from '../../../shared/parking-photo';
import {
  PostalCodeAddress,
  addressNumberSuffix,
  formatPostalCode,
  lookupPostalCode,
  normalizePostalCode,
  postalCodeDigits,
} from '../../../shared/postal-code';

/** Ponto de partida do seletor de localização num cadastro novo. */
const DEFAULT_CENTER = { latitude: -23.9608, longitude: -46.3336 };

/**
 * Caixa de preferência da busca de endereço (Nominatim `viewbox`, sem
 * `bounded`): montada em volta do pino atual, para o resultado tender a
 * ficar perto de onde o dono já está olhando — em qualquer cidade, sem
 * viés fixo. O resultado só é recusado se cair fora do Brasil.
 */
/** Galeria: mesmos limites que a API valida (JPEG/PNG/WebP, 5 MB, até 8). */
const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const PHOTO_ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_PHOTOS = 8;

/**
 * Item da galeria no formulário. Três origens: foto já salva (photoId+url),
 * capa legada ainda sem registro na galeria (só url) e arquivo novo
 * escolhido agora (file+previewUrl). Nada vai para a API até salvar.
 */
interface GalleryItem {
  key: string;
  photoId: string | null;
  url: string | null;
  file: File | null;
  previewUrl: string | null;
}

const BRAZIL_REGION = { minLat: -34, maxLat: 6, minLng: -74, maxLng: -34 };

/** Viewbox do Nominatim (esq,topo,dir,base) em volta de um ponto. */
function viewboxAround(latitude: number, longitude: number): string {
  const d = 0.6;
  return `${longitude - d},${latitude + d},${longitude + d},${latitude - d}`;
}

interface NominatimResult {
  lat?: string;
  lon?: string;
  display_name?: string;
}

type LocationFeedback = { kind: 'success' | 'error'; text: string };

/** CEP é opcional: vazio vale, preenchido precisa ter os 8 dígitos. */
function postalCodeValidator(control: AbstractControl): ValidationErrors | null {
  const digits = postalCodeDigits(control.value as string | null);
  return digits.length === 0 || digits.length === 8
    ? null
    : { postalCodeIncomplete: true };
}


/** Modo de um grupo de dias no editor de horário. */
type HoursMode = 'custom' | '24h' | 'closed';

interface HoursGroup {
  key: 'weekdays' | 'saturday' | 'sunday';
  label: string;
  /** Dias da semana do grupo (0 = domingo … 6 = sábado). */
  days: number[];
  mode: HoursMode;
  opensAt: string;
  closesAt: string;
}

/** Grupos do editor: segunda a sexta, sábado e domingo. */
function defaultHoursGroups(): HoursGroup[] {
  return [
    { key: 'weekdays', label: 'Segunda a sexta', days: [1, 2, 3, 4, 5], mode: 'custom', opensAt: '08:00', closesAt: '18:00' },
    { key: 'saturday', label: 'Sábado', days: [6], mode: 'custom', opensAt: '08:00', closesAt: '13:00' },
    { key: 'sunday', label: 'Domingo', days: [0], mode: 'closed', opensAt: '08:00', closesAt: '18:00' },
  ];
}

function groupFromEntry(group: HoursGroup, entry: OpeningHourResponse | undefined): HoursGroup {
  if (!entry) return group;
  return {
    ...group,
    mode: entry.isClosed ? 'closed' : entry.is24Hours ? '24h' : 'custom',
    opensAt: entry.opensAt ?? group.opensAt,
    closesAt: entry.closesAt ?? group.closesAt,
  };
}

function sameEntry(a: OpeningHourResponse, b: OpeningHourResponse): boolean {
  return (
    a.isClosed === b.isClosed &&
    a.is24Hours === b.is24Hours &&
    a.opensAt === b.opensAt &&
    a.closesAt === b.closesAt
  );
}

/** Vagas livres não podem passar do total. */
function spotsCoherent(group: AbstractControl): ValidationErrors | null {
  const total = group.get('totalSpots')?.value as number | null;
  const available = group.get('availableSpots')?.value as number | null;
  if (total === null || available === null || available === undefined) return null;
  return available > total ? { availableAboveTotal: true } : null;
}

function round6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function validCoordinates(latitude: unknown, longitude: unknown): boolean {
  const lat = Number(latitude);
  const lng = Number(longitude);
  return (
    latitude !== null &&
    latitude !== '' &&
    longitude !== null &&
    longitude !== '' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

@Component({
  selector: 'app-parking-lot-form',
  imports: [ReactiveFormsModule, RouterLink, ParkingPhoto, AmenityChips, PlaceTypeIcon, ApprovalBadge],
  templateUrl: './parking-lot-form.html',
  styleUrl: './parking-lot-form.css',
})
export class ParkingLotForm implements OnInit, OnDestroy {
  private readonly fb = inject(FormBuilder);
  private readonly service = inject(ParkingLotsService);
  private readonly adminService = inject(AdminService);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);

  private readonly mapEl = viewChild<ElementRef<HTMLDivElement>>('mapEl');
  private readonly postalCodeInput =
    viewChild<ElementRef<HTMLInputElement>>('postalCodeInput');
  private readonly addressInput =
    viewChild<ElementRef<HTMLInputElement>>('addressInput');
  private map: L.Map | null = null;
  private marker: L.Marker | null = null;
  private subscriptions = new Subscription();
  private geocodeAbort: AbortController | null = null;
  private destroyed = false;

  readonly editingId = signal<string | null>(null);

  /**
   * Modo administração (rota /admin/locais/:id/editar, data
   * adminEdit): o mesmo formulário edita o local de outro dono —
   * carrega/salva/galeria pelas rotas /admin-api (a API exige
   * isAdmin), mostra banner com o dono e salvar volta ao painel
   * com toast. Sem reenvio para aprovação: status não muda.
   */
  readonly adminMode = signal(false);
  readonly adminOwnerName = signal<string | null>(null);

  /**
   * Tipo do local. Cadastro novo começa sem tipo: a tela abre nos
   * cartões de escolha (10 tipos) e o formulário adapta ao tipo. Na
   * edição o tipo vem do cadastro e fica travado (imutável na API).
   */
  readonly placeType = signal<PlaceType | null>(null);
  readonly placeTypes = PLACE_TYPES;
  readonly typeMeta = computed(() => placeTypeMeta(this.placeType()));
  readonly isParking = computed(() => this.placeType() === 'parking');
  /** "Novo estacionamento" × "Nova perfumaria" (gênero do rótulo). */
  readonly newPlaceTitle = computed(() => {
    const feminine: PlaceType[] = ['pizzeria', 'iceCreamShop', 'bakery', 'perfumery', 'steakhouse'];
    const article = feminine.includes(this.placeType() ?? 'parking') ? 'Nova' : 'Novo';
    return `${article} ${this.typeMeta().label.toLowerCase()}`;
  });
  /** Exemplos de tag conforme o tipo escolhido. */
  readonly tagExamples = computed(() => {
    switch (this.placeType()) {
      case 'pizzeria':
        return 'rodízio, borda recheada, delivery';
      case 'cafe':
        return 'brunch, wi-fi rápido, bolos';
      case 'iceCreamShop':
        return 'self-service, açaí, casquinha artesanal';
      case 'bakery':
        return 'café da manhã, pão artesanal, encomendas';
      case 'steakhouse':
        return 'rodízio, buffet de saladas, espaço kids';
      case 'beautyStudio':
        return 'corte, coloração, unhas em gel';
      case 'perfumery':
        return 'perfumes importados, skincare, kits para presente';
      case 'beachKiosk':
        return 'pé na areia, porções, música ao vivo';
      case 'bar':
        return 'música ao vivo, área externa, porções';
      default:
        return 'coberto, mensalista, 24h';
    }
  });
  readonly approvalHint = computed(() => {
    const status = this.approvalStatus();
    return status ? APPROVAL_META[status].ownerHint : null;
  });
  /** Comodidades oferecidas para o tipo escolhido. */
  readonly amenityOptions = computed(() => amenityOptionsFor(this.placeType()));

  /** Descrição (máx. 600), tags (máx. 8), faixa de preço e movimento. */
  readonly description = signal('');
  readonly tags = signal<string[]>([]);
  readonly tagDraft = signal('');
  readonly tagError = signal<string | null>(null);
  readonly maxTags = 8;
  readonly priceLevel = signal<number | null>(null);
  readonly priceLevelOptions = [1, 2, 3, 4];
  readonly liveStatus = signal<LiveStatus>('unknown');
  readonly liveStatusOptions = LIVE_STATUS_OPTIONS;
  readonly loading = signal(false);
  readonly saving = signal(false);
  /** Aprovação do local em edição (null no cadastro novo). */
  readonly approvalStatus = signal<ApprovalStatus | null>(null);
  readonly rejectionReason = signal<string | null>(null);
  /** Recusado: ao salvar, reenviar para aprovação (pré-marcado vindo do card). */
  readonly resubmitAfterSave = signal(false);
  readonly error = signal<string | null>(null);

  // Galeria de fotos: itens na ordem desejada (a primeira é a capa),
  // remoções pendentes e erro de validação. Nada é enviado até salvar —
  // aí uploads, remoções e a nova ordem são aplicados em seguida.
  readonly maxPhotos = MAX_PHOTOS;
  readonly gallery = signal<GalleryItem[]>([]);
  readonly photoError = signal<string | null>(null);
  readonly dragOver = signal(false);
  private removedPhotoIds: string[] = [];
  private legacyCoverRemoved = false;
  private galleryOrderDirty = false;
  private galleryKeySeq = 0;

  // Horário de funcionamento: três grupos (seg–sex, sáb, dom) expandidos
  // para os 7 dias ao salvar. Se a edição trouxer dias úteis divergentes
  // entre si e o dono não mexer na seção, o horário original é reenviado
  // como está — nada se perde no agrupamento.
  readonly hoursEnabled = signal(true);
  readonly hoursGroups = signal<HoursGroup[]>(defaultHoursGroups());
  readonly hoursDivergent = signal(false);
  readonly hoursError = signal<string | null>(null);
  private hoursDirty = false;
  private originalWeeklyHours: OpeningHourResponse[] = [];

  /** Comodidades selecionadas (chips do passo 1). */
  readonly selectedAmenities = signal<AmenityCode[]>([]);

  readonly searchingAddress = signal(false);
  readonly locating = signal(false);
  readonly locationFeedback = signal<LocationFeedback | null>(null);
  readonly manualCoordsOpen = signal(false);

  // Busca por CEP (passo 1, vale para todos os tipos): ao completar os 8
  // dígitos (ou no botão) consulta ViaCEP/BrasilAPI, preenche endereço e
  // bairro e posiciona o pino pela busca de endereço existente. Cidade/UF
  // não têm campo próprio no modelo: aparecem no aviso e entram na
  // geocodificação. Editar os campos depois prevalece — nada re-busca
  // sozinho, e o mesmo CEP não é consultado duas vezes seguidas.
  readonly searchingPostalCode = signal(false);
  readonly postalCodeFeedback = signal<LocationFeedback | null>(null);
  /** Último CEP (8 dígitos) já consultado; evita repetir a busca automática. */
  private lastSearchedPostalCode: string | null = null;
  /** Resultado da última consulta, enquanto o CEP do campo for o mesmo. */
  private locatedPostalCode: PostalCodeAddress | null = null;
  private postalCodeAbort: AbortController | null = null;
  private postalCodeSearchSeq = 0;
  private geocodeSeq = 0;

  readonly form = this.fb.group(
    {
      name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(120)]],
      address: ['', [Validators.required, Validators.maxLength(250)]],
      neighborhood: ['', [Validators.maxLength(80)]],
      postalCode: ['', [postalCodeValidator]],
      // Ponto padrão como partida; o pino no mapa ajusta.
      latitude: [DEFAULT_CENTER.latitude, [Validators.required, Validators.min(-90), Validators.max(90)]],
      longitude: [DEFAULT_CENTER.longitude, [Validators.required, Validators.min(-180), Validators.max(180)]],
      phone: ['', [Validators.maxLength(20)]],
      whatsApp: ['', [Validators.maxLength(20)]],
      priceTable: this.fb.nonNullable.group({
        firstHour: [0, [Validators.required, Validators.min(0)]],
        additionalHour: [0, [Validators.required, Validators.min(0)]],
        dailyRate: [null as number | null, [Validators.min(0)]],
        monthlyRate: [null as number | null, [Validators.min(0)]],
      }),
      totalSpots: [0, [Validators.required, Validators.min(0)]],
      availableSpots: [null as number | null, [Validators.min(0)]],
    },
    { validators: spotsCoherent },
  );

  constructor() {
    // O formulário só entra no DOM depois do skeleton (edição), então o mapa
    // nasce quando o elemento aparece — já com as coordenadas carregadas.
    effect(() => {
      const element = this.mapEl()?.nativeElement;
      if (element && !this.map) this.initMap(element);
    });
  }

  ngOnInit(): void {
    // Editar latitude/longitude na mão move o pino (com debounce).
    this.subscriptions.add(
      merge(this.form.controls.latitude.valueChanges, this.form.controls.longitude.valueChanges)
        .pipe(debounceTime(500))
        .subscribe(() => this.syncMarkerFromForm()),
    );

    const id = this.route.snapshot.paramMap.get('id');
    if (!id) return;
    this.editingId.set(id);
    this.loading.set(true);
    const adminEdit = this.route.snapshot.data['adminEdit'] === true;
    this.adminMode.set(adminEdit);
    if (adminEdit) {
      this.adminService.place(id).subscribe({
        next: (response) => {
          this.adminOwnerName.set(
            response.owner?.name ?? response.ownerName ?? null,
          );
          const lot =
            response.place ?? (response as unknown as ParkingLotResponse);
          this.applyLoadedLot(lot);
        },
        error: (err: unknown) => {
          this.loading.set(false);
          this.error.set(apiErrorMessage(err, 'Não foi possível carregar o local.'));
        },
      });
      return;
    }
    this.service.getById(id).subscribe({
      next: (lot) => this.applyLoadedLot(lot),
      error: (err: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(err, 'Não foi possível carregar o local.'));
      },
    });
  }

  /** Preenche o formulário com o local carregado (dono ou admin). */
  private applyLoadedLot(lot: ParkingLotResponse): void {
    {
        this.placeType.set(lot.type ?? 'parking');
        this.approvalStatus.set(approvalStatusOf(lot));
        this.rejectionReason.set(lot.rejectionReason ?? null);
        if (this.route.snapshot.queryParamMap.get('reenviar')) {
          this.resubmitAfterSave.set(true);
        }
        this.description.set(lot.description ?? '');
        this.tags.set([...(lot.tags ?? [])]);
        this.priceLevel.set(lot.priceLevel ?? null);
        this.liveStatus.set(lot.liveStatus ?? 'unknown');
        this.form.patchValue({
          name: lot.name,
          address: lot.address,
          neighborhood: lot.neighborhood ?? '',
          // CEP salvo já entra mascarado; abrir a edição não consulta nada
          // (o botão Buscar CEP continua disponível para reconsultar).
          postalCode: formatPostalCode(lot.postalCode ?? ''),
          latitude: lot.latitude,
          longitude: lot.longitude,
          phone: lot.phone ?? '',
          whatsApp: lot.whatsApp ?? '',
          priceTable: lot.priceTable ?? {
            firstHour: 0,
            additionalHour: 0,
            dailyRate: null,
            monthlyRate: null,
          },
          totalSpots: lot.availability?.totalSpots ?? 0,
          availableSpots: lot.availability?.availableSpots ?? null,
        });
        // Mesmo CEP redigitado não dispara busca automática por cima do
        // endereço salvo/editado; só um CEP diferente ou o botão consulta.
        this.lastSearchedPostalCode =
          postalCodeDigits(lot.postalCode).length === 8
            ? postalCodeDigits(lot.postalCode)
            : null;
        this.locatedPostalCode = null;
        this.postalCodeFeedback.set(null);
        this.loadGallery(lot);
        this.selectedAmenities.set([...(lot.amenities ?? [])]);
        this.loadWeeklyHours(lot.weeklyHours ?? []);
        this.loading.set(false);
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.subscriptions.unsubscribe();
    this.geocodeAbort?.abort();
    this.postalCodeAbort?.abort();
    this.revokeGalleryPreviews();
    this.map?.remove();
    this.map = null;
    this.marker = null;
  }

  // ----- tipo do local, descrição, tags, faixa de preço e movimento -----

  /** Escolhe o tipo no cadastro novo e abre o formulário adaptado. */
  chooseType(type: PlaceType): void {
    this.placeType.set(type);
    // Comodidade que o novo tipo não oferece sai da seleção.
    const allowed = new Set(amenityOptionsFor(type).map((option) => option.code));
    this.selectedAmenities.update((selected) =>
      selected.filter((code) => allowed.has(code)),
    );
    this.error.set(null);
  }

  /** Volta aos cartões de tipo (só antes de salvar o cadastro novo). */
  backToTypeChooser(): void {
    if (this.editingId()) return;
    // O mapa sai do DOM com o formulário: destrói para recriar na volta
    // já com o pino do novo tipo (as coordenadas ficam no formulário).
    this.map?.remove();
    this.map = null;
    this.marker = null;
    this.placeType.set(null);
  }

  onDescriptionInput(event: Event): void {
    this.description.set((event.target as HTMLTextAreaElement).value);
  }

  onTagDraftInput(event: Event): void {
    this.tagDraft.set((event.target as HTMLInputElement).value);
    this.tagError.set(null);
  }

  /** Enter no campo de tag adiciona sem enviar o formulário. */
  onTagKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    this.addTag();
  }

  addTag(): void {
    const tag = this.tagDraft().trim().replace(/\s+/g, ' ');
    if (!tag) return;
    if (tag.length < 2 || tag.length > 30) {
      this.tagError.set('Cada tag precisa ter entre 2 e 30 caracteres.');
      return;
    }
    if (this.tags().length >= this.maxTags) {
      this.tagError.set(`No máximo ${this.maxTags} tags.`);
      return;
    }
    if (this.tags().some((item) => item.toLowerCase() === tag.toLowerCase())) {
      this.tagError.set('Essa tag já está na lista.');
      return;
    }
    this.tags.update((tags) => [...tags, tag]);
    this.tagDraft.set('');
    this.tagError.set(null);
  }

  removeTag(tag: string): void {
    this.tags.update((tags) => tags.filter((item) => item !== tag));
    this.tagError.set(null);
  }

  selectPriceLevel(level: number | null): void {
    this.priceLevel.set(level);
  }

  selectLiveStatus(status: LiveStatus): void {
    this.liveStatus.set(status);
  }

  priceLevelText(level: number): string {
    return '$'.repeat(level);
  }

  // ----- busca por CEP -----

  /**
   * Digitar/colando o CEP: aplica a máscara 00000-000 na hora e, ao
   * completar os 8 dígitos, busca sozinho — sem repetir o mesmo CEP já
   * consultado. Mudar o CEP limpa o aviso anterior; editar endereço ou
   * bairro depois nunca dispara nova consulta.
   */
  onPostalCodeInput(event: Event): void {
    const input = event.target as HTMLInputElement;
    const masked = formatPostalCode(input.value);
    if (input.value !== masked) input.value = masked;
    const control = this.form.controls.postalCode;
    control.setValue(masked, { emitEvent: false });
    control.markAsDirty();

    const digits = postalCodeDigits(masked);
    if (this.locatedPostalCode && postalCodeDigits(this.locatedPostalCode.postalCode) !== digits) {
      this.locatedPostalCode = null;
    }
    if (digits !== this.lastSearchedPostalCode) {
      this.postalCodeFeedback.set(null);
    }
    if (digits.length === 8 && digits !== this.lastSearchedPostalCode) {
      void this.searchPostalCode();
    }
  }

  /** Enter no CEP busca, sem enviar o formulário. */
  onPostalCodeKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void this.searchPostalCode();
  }

  /**
   * Consulta o CEP (botão, Enter ou automática ao completar). O botão é a
   * forma de reconsultar o mesmo CEP; a automática não repete. Em erro ou
   * CEP não encontrado, nenhum campo é apagado — o digitado fica como está.
   */
  async searchPostalCode(): Promise<void> {
    const digits = postalCodeDigits(this.form.controls.postalCode.value);
    if (digits.length !== 8) {
      this.form.controls.postalCode.markAsTouched();
      this.postalCodeFeedback.set({
        kind: 'error',
        text:
          digits.length === 0
            ? 'Digite o CEP com os 8 dígitos para buscar o endereço.'
            : 'CEP incompleto: são 8 dígitos (ex.: 11010-000). Confira e tente de novo.',
      });
      return;
    }
    if (this.searchingPostalCode() && digits === this.lastSearchedPostalCode) return;

    const seq = ++this.postalCodeSearchSeq;
    this.lastSearchedPostalCode = digits;
    this.searchingPostalCode.set(true);
    this.postalCodeFeedback.set(null);
    this.postalCodeAbort?.abort();
    const controller = new AbortController();
    this.postalCodeAbort = controller;
    try {
      const result = await lookupPostalCode(digits, { signal: controller.signal });
      // Saiu da tela, outra busca assumiu ou o CEP mudou no meio: ignora.
      if (
        this.destroyed ||
        seq !== this.postalCodeSearchSeq ||
        postalCodeDigits(this.form.controls.postalCode.value) !== digits
      ) {
        // Resultado descartado porque o CEP mudou no meio: completar o
        // mesmo CEP de novo pode buscar outra vez (nada foi preenchido).
        if (
          seq === this.postalCodeSearchSeq &&
          this.lastSearchedPostalCode === digits &&
          postalCodeDigits(this.form.controls.postalCode.value) !== digits
        ) {
          this.lastSearchedPostalCode = null;
        }
        return;
      }
      if (result.status === 'not-found') {
        this.locatedPostalCode = null;
        this.postalCodeFeedback.set({
          kind: 'error',
          text: `Não encontrei o CEP ${formatPostalCode(digits)}. Confira os dígitos ou preencha o endereço na mão — nada do que você digitou foi apagado.`,
        });
        return;
      }
      if (result.status === 'unavailable') {
        this.postalCodeFeedback.set({
          kind: 'error',
          text: 'Não consegui consultar o CEP agora (rede ou serviço de CEP fora do ar). Tente de novo em instantes ou preencha o endereço na mão.',
        });
        return;
      }
      await this.applyPostalCodeAddress(result.address, seq);
    } finally {
      if (this.postalCodeAbort === controller) this.postalCodeAbort = null;
      if (!this.destroyed && seq === this.postalCodeSearchSeq) {
        this.searchingPostalCode.set(false);
      }
    }
  }

  /**
   * Preenche endereço/bairro com o resultado do CEP e posiciona o pino.
   * Cidade/UF não têm campo: vão no aviso discreto e na geocodificação.
   * O número já digitado é preservado; sem número, o foco vai para o
   * endereço para completar. CEP geral (sem logradouro) não apaga o
   * endereço digitado: avisa para completar rua e número.
   */
  private async applyPostalCodeAddress(
    found: PostalCodeAddress,
    seq: number,
  ): Promise<void> {
    this.locatedPostalCode = found;
    const cityState = `${found.city}/${found.state}`;
    const locatedLabel = [found.street, found.neighborhood, cityState]
      .filter(Boolean)
      .join(', ');

    if (found.neighborhood) {
      this.form.controls.neighborhood.setValue(found.neighborhood);
      this.form.controls.neighborhood.markAsDirty();
    }

    let instruction: string;
    if (found.street) {
      const currentAddress = this.form.controls.address.value?.trim() ?? '';
      const numberSuffix = addressNumberSuffix(currentAddress);
      this.form.controls.address.setValue(
        numberSuffix ? `${found.street}, ${numberSuffix}` : found.street,
      );
      this.form.controls.address.markAsDirty();
      instruction = numberSuffix
        ? 'Confira o número no endereço.'
        : 'Complete o número no endereço.';
    } else {
      instruction =
        'Esse CEP é da cidade inteira e não traz a rua: complete rua e número no endereço.';
    }

    this.postalCodeFeedback.set({
      kind: 'success',
      text: `CEP localizado: ${locatedLabel}. ${instruction} Posicionando o pino no mapa…`,
    });
    // Já deixa o cursor no endereço para completar o número enquanto o
    // pino é posicionado (sem roubar o foco de quem já mudou de campo).
    this.focusAddressAfterPostalCode();

    // Pino pela mesma busca de endereço de sempre, agora com cidade/UF do
    // CEP (é o que desempata rua homônima em outra cidade). Sem logradouro,
    // a consulta cai para bairro/cidade: pino aproximado, para arrastar.
    const outcome = await this.geocodeOnMap([
      found.street,
      found.neighborhood,
      found.city,
      found.state,
      'Brasil',
    ]);
    if (this.destroyed || seq !== this.postalCodeSearchSeq) return;

    if (outcome === 'found') {
      const pinNote = found.street
        ? 'Pino posicionado no mapa — confira e arraste se precisar ajustar a entrada.'
        : 'Pino colocado de forma aproximada na cidade — depois de completar o endereço, arraste o pino até a entrada.';
      this.postalCodeFeedback.set({
        kind: 'success',
        text: `CEP localizado: ${locatedLabel}. ${instruction} ${pinNote}`,
      });
      this.locationFeedback.set({ kind: 'success', text: pinNote });
    } else if (outcome === 'not-found' || outcome === 'error') {
      const pinNote =
        'Não encontrei esse endereço no mapa: os campos ficaram preenchidos, é só arrastar o pino até o local (o mapa fica no fim desta etapa).';
      this.postalCodeFeedback.set({
        kind: 'success',
        text: `CEP localizado: ${locatedLabel}. ${instruction} ${pinNote}`,
      });
      this.locationFeedback.set({ kind: 'error', text: pinNote });
    }
    // 'superseded': o dono buscou o endereço na mão; o retorno é daquela busca.
  }

  /**
   * Leva o foco ao endereço (completar o número) só se o dono ainda estiver
   * no campo do CEP — se ele já foi para outro campo, não rouba o foco.
   */
  private focusAddressAfterPostalCode(): void {
    const cepInput = this.postalCodeInput()?.nativeElement;
    const addressInput = this.addressInput()?.nativeElement;
    if (!addressInput) return;
    if (cepInput && document.activeElement !== cepInput) return;
    addressInput.focus();
    const end = addressInput.value.length;
    addressInput.setSelectionRange(end, end);
  }

  // ----- seletor de localização -----

  private initMap(element: HTMLDivElement): void {
    const { latitude, longitude } = this.form.getRawValue();
    const start = validCoordinates(latitude, longitude)
      ? { latitude: Number(latitude), longitude: Number(longitude) }
      : DEFAULT_CENTER;

    this.map = L.map(element, {
      // Sem zoom na roda do mouse: rolar a página não fica preso no mapa.
      scrollWheelZoom: false,
      keyboard: true,
    }).setView([start.latitude, start.longitude], this.editingId() ? 16 : 14);

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
    }).addTo(this.map);

    this.marker = L.marker([start.latitude, start.longitude], {
      draggable: true,
      keyboard: true,
      title: 'Localização do local — arraste para ajustar',
      icon: L.divIcon({
        className: 'parking-pin-wrap',
        // HTML estático (só classes nossas e a letra do tipo) — nenhum
        // dado do usuário entra aqui.
        html: `<span class="parking-pin ${this.typeMeta().pinClass} is-picker"><span>${this.typeMeta().pinLetter}</span></span>`,
        iconSize: [36, 44],
        iconAnchor: [18, 42],
      }),
    }).addTo(this.map);

    this.map.on('click', (event: L.LeafletMouseEvent) => {
      this.locationFeedback.set(null);
      this.setCoordinates(event.latlng.lat, event.latlng.lng);
    });
    this.marker.on('drag', () => {
      const latLng = this.marker?.getLatLng();
      if (latLng) this.writeCoordinates(latLng.lat, latLng.lng);
    });
    this.marker.on('dragend', () => {
      const latLng = this.marker?.getLatLng();
      if (!latLng) return;
      this.locationFeedback.set(null);
      this.writeCoordinates(latLng.lat, latLng.lng);
    });

    // O container acabou de aparecer (skeleton -> formulário): recalcula o tamanho.
    requestAnimationFrame(() => this.map?.invalidateSize());
  }

  /** Atualiza form + pino; opcionalmente recentraliza o mapa. */
  private setCoordinates(
    latitude: number,
    longitude: number,
    options: { recenter?: boolean; zoom?: number } = {},
  ): void {
    this.writeCoordinates(latitude, longitude);
    this.marker?.setLatLng([latitude, longitude]);
    if (options.recenter && this.map) {
      this.map.setView(
        [latitude, longitude],
        options.zoom ?? Math.max(this.map.getZoom(), 16),
        { animate: true },
      );
    }
  }

  private writeCoordinates(latitude: number, longitude: number): void {
    // emitEvent: false evita o vai-e-volta com a sincronização manual.
    this.form.patchValue(
      { latitude: round6(latitude), longitude: round6(longitude) },
      { emitEvent: false },
    );
    this.form.controls.latitude.markAsDirty();
    this.form.controls.latitude.markAsTouched();
    this.form.controls.longitude.markAsDirty();
    this.form.controls.longitude.markAsTouched();
  }

  /** Latitude/longitude digitadas na mão movem o pino; valor inválido é ignorado. */
  private syncMarkerFromForm(): void {
    if (!this.map || !this.marker) return;
    const { latitude, longitude } = this.form.getRawValue();
    if (!validCoordinates(latitude, longitude)) return;
    const lat = Number(latitude);
    const lng = Number(longitude);
    const current = this.marker.getLatLng();
    if (Math.abs(current.lat - lat) < 1e-9 && Math.abs(current.lng - lng) < 1e-9) return;
    this.marker.setLatLng([lat, lng]);
    this.map.panTo([lat, lng], { animate: true });
  }

  onManualCoordsToggle(event: Event): void {
    this.manualCoordsOpen.set((event.target as HTMLDetailsElement).open);
  }

  /**
   * Busca explícita do endereço no Nominatim (OpenStreetMap).
   * Só roda no clique — nada de autocomplete a cada tecla — e usa fetch
   * nativo para o interceptor de auth nunca mandar o JWT para fora.
   * A busca por CEP reaproveita a mesma geocodificação (geocodeOnMap),
   * somando cidade/UF do CEP à consulta.
   */
  async searchAddressOnMap(): Promise<void> {
    if (this.searchingAddress() || this.locating()) return;
    const address = this.form.controls.address.value?.trim() ?? '';
    const neighborhood = this.form.controls.neighborhood.value?.trim() ?? '';
    if (!address) {
      this.form.controls.address.markAsTouched();
      this.locationFeedback.set({
        kind: 'error',
        text: 'Preencha o endereço primeiro, aí eu procuro ele no mapa.',
      });
      return;
    }

    this.locationFeedback.set(null);
    const outcome = await this.geocodeOnMap([address, neighborhood, 'Brasil']);
    if (outcome === 'found') {
      this.locationFeedback.set({
        kind: 'success',
        text: 'Endereço encontrado no mapa. Confira o pino e arraste se precisar ajustar a entrada.',
      });
    } else if (outcome === 'not-found') {
      this.locationFeedback.set({
        kind: 'error',
        text: 'Não encontrei esse endereço. Confira rua, número, bairro e cidade — ou marque o local direto no mapa.',
      });
    } else if (outcome === 'error') {
      this.locationFeedback.set({
        kind: 'error',
        text: 'Não consegui buscar o endereço agora (rede ou serviço do mapa). Você pode marcar o local direto no mapa.',
      });
    }
    // 'superseded': outra busca (ex.: CEP) assumiu o pino; ela dá o retorno.
  }

  /**
   * Geocodifica as partes do endereço no Nominatim e posiciona o pino.
   * Mesmos cuidados de sempre: só resultado dentro do Brasil, preferência
   * (viewbox, sem travar) em volta do pino atual e fetch nativo sem JWT.
   * Não mexe em feedback — quem chamou traduz o desfecho para a tela.
   */
  private async geocodeOnMap(
    queryParts: string[],
  ): Promise<'found' | 'not-found' | 'error' | 'superseded'> {
    const query = queryParts.filter(Boolean).join(', ');
    const { latitude: pinLat, longitude: pinLng } = this.form.getRawValue();
    const params = new URLSearchParams({
      q: query,
      format: 'jsonv2',
      limit: '1',
      countrycodes: 'br',
      // Preferência (não trava) em volta do pino atual: ajuda a achar o
      // endereço na cidade certa quando há rua homônima em outra.
      viewbox: viewboxAround(Number(pinLat) || DEFAULT_CENTER.latitude,
        Number(pinLng) || DEFAULT_CENTER.longitude),
      'accept-language': 'pt-BR',
    });

    const seq = ++this.geocodeSeq;
    this.searchingAddress.set(true);
    // Busca nova assume o pino: cancela a anterior, se ainda estiver voando.
    this.geocodeAbort?.abort();
    const controller = new AbortController();
    this.geocodeAbort = controller;
    const timeout = setTimeout(() => controller.abort(), 10_000);
    try {
      const response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!response.ok) throw new Error(`Nominatim respondeu ${response.status}`);
      const results = (await response.json()) as NominatimResult[];
      if (this.destroyed || seq !== this.geocodeSeq) return 'superseded';

      const first = Array.isArray(results) ? results[0] : undefined;
      const latitude = Number(first?.lat);
      const longitude = Number(first?.lon);
      const inRegion =
        Number.isFinite(latitude) &&
        Number.isFinite(longitude) &&
        latitude >= BRAZIL_REGION.minLat &&
        latitude <= BRAZIL_REGION.maxLat &&
        longitude >= BRAZIL_REGION.minLng &&
        longitude <= BRAZIL_REGION.maxLng;

      if (!first || !inRegion) return 'not-found';

      this.setCoordinates(latitude, longitude, { recenter: true, zoom: 17 });
      return 'found';
    } catch {
      if (this.destroyed || seq !== this.geocodeSeq) return 'superseded';
      return 'error';
    } finally {
      clearTimeout(timeout);
      if (this.geocodeAbort === controller) this.geocodeAbort = null;
      if (!this.destroyed && seq === this.geocodeSeq) {
        this.searchingAddress.set(false);
      }
    }
  }

  useMyLocation(): void {
    if (this.locating() || this.searchingAddress()) return;
    if (!navigator.geolocation) {
      this.locationFeedback.set({
        kind: 'error',
        text: 'Seu navegador não oferece localização. Sem problema: marque o local direto no mapa.',
      });
      return;
    }
    this.locating.set(true);
    this.locationFeedback.set(null);
    navigator.geolocation.getCurrentPosition(
      (position) => {
        if (this.destroyed) return;
        this.locating.set(false);
        this.setCoordinates(position.coords.latitude, position.coords.longitude, {
          recenter: true,
          zoom: 17,
        });
        this.locationFeedback.set({
          kind: 'success',
          text: 'Pino colocado na sua localização. Arraste para ajustar a entrada, se precisar.',
        });
      },
      (geoError) => {
        if (this.destroyed) return;
        this.locating.set(false);
        this.locationFeedback.set({
          kind: 'error',
          text:
            geoError.code === geoError.PERMISSION_DENIED
              ? 'Você não autorizou a localização. Sem problema: marque o local direto no mapa.'
              : 'Não consegui obter sua localização agora. Marque o local direto no mapa.',
        });
      },
      { timeout: 10000, maximumAge: 60000 },
    );
  }


  // ----- horário de funcionamento -----

  /** Agrupa os 7 dias salvos nos três grupos do editor. */
  private loadWeeklyHours(weeklyHours: OpeningHourResponse[]): void {
    this.originalWeeklyHours = weeklyHours;
    this.hoursDirty = false;
    this.hoursError.set(null);

    if (weeklyHours.length === 0) {
      this.hoursEnabled.set(false);
      this.hoursGroups.set(defaultHoursGroups());
      this.hoursDivergent.set(false);
      return;
    }

    const byDay = new Map(weeklyHours.map((hour) => [hour.dayOfWeek, hour]));
    const weekdays = [1, 2, 3, 4, 5].map((day) => byDay.get(day));
    this.hoursDivergent.set(
      weekdays.some((entry) => !entry || !sameEntry(entry, weekdays[0]!)),
    );
    this.hoursEnabled.set(true);
    this.hoursGroups.set(
      defaultHoursGroups().map((group) =>
        groupFromEntry(group, byDay.get(group.days[0])),
      ),
    );
  }

  onHoursEnabledChange(event: Event): void {
    this.hoursEnabled.set((event.target as HTMLInputElement).checked);
    this.hoursDirty = true;
    this.hoursError.set(null);
  }

  onHoursModeChange(group: HoursGroup, event: Event): void {
    const mode = (event.target as HTMLSelectElement).value as HoursMode;
    this.updateHoursGroup(group.key, { mode });
  }

  onHoursTimeChange(group: HoursGroup, field: 'opensAt' | 'closesAt', event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.updateHoursGroup(group.key, { [field]: value });
  }

  private updateHoursGroup(key: HoursGroup['key'], changes: Partial<HoursGroup>): void {
    this.hoursGroups.update((groups) =>
      groups.map((group) => (group.key === key ? { ...group, ...changes } : group)),
    );
    this.hoursDirty = true;
    this.hoursError.set(null);
  }

  /**
   * Monta o weeklyHours do payload. Retorna null (e marca hoursError) se
   * algum grupo personalizado estiver incompleto ou com abertura = fechamento.
   */
  private buildWeeklyHours(): OpeningHourRequest[] | null {
    if (!this.hoursEnabled()) return []; // remove o horário (ou segue sem)
    if (!this.hoursDirty && this.originalWeeklyHours.length > 0) {
      // Não mexeu na seção: reenvia o horário salvo como está, mesmo se
      // os dias úteis divergirem entre si.
      return this.originalWeeklyHours.map((hour) => ({ ...hour }));
    }

    const weeklyHours: OpeningHourRequest[] = [];
    for (const group of this.hoursGroups()) {
      if (group.mode === 'custom') {
        if (!group.opensAt || !group.closesAt) {
          this.hoursError.set(
            `Informe o horário de abertura e fechamento de ${group.label.toLowerCase()}, ` +
              'ou escolha Fechado/24 horas.',
          );
          return null;
        }
        if (group.opensAt === group.closesAt) {
          this.hoursError.set(
            `Em ${group.label.toLowerCase()}, abertura e fechamento estão iguais. ` +
              'Se funciona o dia todo, escolha 24 horas.',
          );
          return null;
        }
      }
      for (const dayOfWeek of group.days) {
        weeklyHours.push({
          dayOfWeek,
          opensAt: group.mode === 'custom' ? group.opensAt : null,
          closesAt: group.mode === 'custom' ? group.closesAt : null,
          isClosed: group.mode === 'closed',
          is24Hours: group.mode === '24h',
        });
      }
    }
    return weeklyHours;
  }

  // ----- comodidades -----

  onAmenityToggle(code: AmenityCode): void {
    this.selectedAmenities.update((selected) =>
      selected.includes(code)
        ? selected.filter((item) => item !== code)
        : [...selected, code],
    );
  }

  // ----- galeria de fotos -----

  /** Monta a galeria a partir do lote carregado (edição). */
  private loadGallery(lot: ParkingLotResponse): void {
    this.revokeGalleryPreviews();
    this.removedPhotoIds = [];
    this.legacyCoverRemoved = false;
    this.galleryOrderDirty = false;
    const photos = [...(lot.photos ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
    if (photos.length > 0) {
      this.gallery.set(
        photos.map((photo) => ({
          key: this.nextGalleryKey(),
          photoId: photo.id,
          url: photo.url,
          file: null,
          previewUrl: null,
        })),
      );
    } else if (lot.photoUrl) {
      // Capa legada sem registro na galeria (a API incorpora ao salvar).
      this.gallery.set([
        { key: this.nextGalleryKey(), photoId: null, url: lot.photoUrl, file: null, previewUrl: null },
      ]);
    } else {
      this.gallery.set([]);
    }
  }

  private nextGalleryKey(): string {
    return `photo-${++this.galleryKeySeq}`;
  }

  onPhotosSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = ''; // permite escolher os mesmos arquivos de novo depois
    this.addGalleryFiles(files);
  }

  onGalleryDragOver(event: DragEvent): void {
    event.preventDefault();
    this.dragOver.set(true);
  }

  onGalleryDragLeave(): void {
    this.dragOver.set(false);
  }

  onGalleryDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragOver.set(false);
    this.addGalleryFiles(Array.from(event.dataTransfer?.files ?? []));
  }

  /** Valida e adiciona arquivos novos ao fim da galeria (respeitando o teto). */
  private addGalleryFiles(files: File[]): void {
    if (files.length === 0) return;
    const errors: string[] = [];
    const accepted: GalleryItem[] = [];
    let room = MAX_PHOTOS - this.gallery().length;

    for (const file of files) {
      if (room <= 0) {
        errors.push(`A galeria comporta no máximo ${MAX_PHOTOS} fotos.`);
        break;
      }
      if (!PHOTO_ACCEPTED_TYPES.includes(file.type)) {
        errors.push(`"${file.name}": formato não aceito (JPEG, PNG ou WebP).`);
        continue;
      }
      if (file.size > PHOTO_MAX_BYTES) {
        errors.push(`"${file.name}": maior que 5 MB.`);
        continue;
      }
      accepted.push({
        key: this.nextGalleryKey(),
        photoId: null,
        url: null,
        file,
        previewUrl: URL.createObjectURL(file),
      });
      room--;
    }

    if (accepted.length > 0) {
      this.gallery.update((items) => [...items, ...accepted]);
      this.galleryOrderDirty = true;
    }
    this.photoError.set(errors.length > 0 ? errors.join(' ') : null);
  }

  movePhoto(index: number, direction: -1 | 1): void {
    const target = index + direction;
    const items = [...this.gallery()];
    if (target < 0 || target >= items.length) return;
    [items[index], items[target]] = [items[target], items[index]];
    this.gallery.set(items);
    this.galleryOrderDirty = true;
  }

  /** Move a foto para a frente: ela vira a capa ao salvar. */
  makeCover(index: number): void {
    if (index <= 0) return;
    const items = [...this.gallery()];
    const [item] = items.splice(index, 1);
    items.unshift(item);
    this.gallery.set(items);
    this.galleryOrderDirty = true;
  }

  removeGalleryItem(index: number): void {
    const items = [...this.gallery()];
    const [item] = items.splice(index, 1);
    if (!item) return;
    if (item.photoId) this.removedPhotoIds.push(item.photoId);
    else if (!item.file && item.url) this.legacyCoverRemoved = true;
    if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    this.gallery.set(items);
    this.galleryOrderDirty = true;
    this.photoError.set(null);
  }

  private revokeGalleryPreviews(): void {
    for (const item of this.gallery()) {
      if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
    }
  }

  /** Recarrega o local do servidor (rota do dono ou da administração). */
  private async reloadLot(parkingLotId: string): Promise<ParkingLotResponse> {
    if (!this.adminMode()) {
      return firstValueFrom(this.service.getById(parkingLotId));
    }
    const response = await firstValueFrom(this.adminService.place(parkingLotId));
    return response.place ?? (response as unknown as ParkingLotResponse);
  }

  /**
   * Depois de criar/editar: aplica a galeria na API — remoções, upload das
   * fotos novas e a ordem final (primeira = capa). Se algo falhar, o
   * cadastro já está salvo: avisa, recarrega a galeria do servidor (sem
   * perder os arquivos ainda não enviados) e fica na tela para tentar de
   * novo sem duplicar upload.
   */
  private async applyGalleryChanges(parkingLotId: string): Promise<boolean> {
    const hasChanges =
      this.removedPhotoIds.length > 0 ||
      this.legacyCoverRemoved ||
      this.gallery().some((item) => item.file) ||
      this.galleryOrderDirty;
    if (!hasChanges) return true;

    try {
      // 1) Remoções de fotos já salvas.
      while (this.removedPhotoIds.length > 0) {
        await firstValueFrom(this.adminMode()
          ? this.adminService.deletePlacePhoto(parkingLotId, this.removedPhotoIds[0])
          : this.service.deletePhoto(parkingLotId, this.removedPhotoIds[0]));
        this.removedPhotoIds.shift();
      }
      if (this.legacyCoverRemoved) {
        await firstValueFrom(this.adminMode()
          ? this.adminService.removePlaceCoverPhoto(parkingLotId)
          : this.service.removeCoverPhoto(parkingLotId));
        this.legacyCoverRemoved = false;
      }

      // 2) Upload das fotos novas (entram no fim, na ordem escolhida).
      const newItems = this.gallery().filter((item) => item.file);
      if (newItems.length > 0) {
        const knownIds = new Set(
          this.gallery().map((item) => item.photoId).filter(Boolean),
        );
        const updated = await firstValueFrom(
          this.adminMode()
            ? this.adminService.uploadPlacePhotos(
                parkingLotId,
                newItems.map((item) => item.file!),
              )
            : this.service.uploadPhotos(parkingLotId, newItems.map((item) => item.file!)),
        );
        const uploaded = [...updated.photos]
          .sort((a, b) => a.sortOrder - b.sortOrder)
          .filter((photo) => !knownIds.has(photo.id));
        newItems.forEach((item, i) => {
          item.photoId = uploaded[i]?.id ?? null;
          item.url = uploaded[i]?.url ?? null;
          item.file = null;
          if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
          item.previewUrl = null;
        });
        this.gallery.set([...this.gallery()]);
      }

      // 3) Ordem final. Capa legada mantida ganha id no servidor ao
      // incorporar; busca o id dela antes de reordenar.
      const legacyItem = this.gallery().find((item) => !item.photoId && item.url);
      if (legacyItem) {
        const fresh = await this.reloadLot(parkingLotId);
        legacyItem.photoId =
          fresh.photos.find((photo) => photo.url === legacyItem.url)?.id ?? null;
      }
      const desiredIds = this.gallery()
        .map((item) => item.photoId)
        .filter((id): id is string => !!id);
      if (desiredIds.length > 0 && desiredIds.length === this.gallery().length) {
        const updated = await firstValueFrom(
          this.adminMode()
            ? this.adminService.reorderPlacePhotos(parkingLotId, desiredIds)
            : this.service.reorderPhotos(parkingLotId, desiredIds),
        );
        this.loadGallery(updated);
      } else {
        this.galleryOrderDirty = false;
      }
      return true;
    } catch (err) {
      this.error.set(
        `Local salvo, mas as fotos não foram aplicadas: ` +
          `${apiErrorMessage(err, 'erro inesperado.')} Confira a galeria e tente salvar de novo.`,
      );
      // Recarrega do servidor sem perder arquivos ainda não enviados.
      try {
        const pendingFiles = this.gallery().filter((item) => item.file);
        const fresh = await this.reloadLot(parkingLotId);
        this.loadGallery(fresh);
        if (pendingFiles.length > 0) {
          this.gallery.update((items) => [...items, ...pendingFiles]);
          this.galleryOrderDirty = true;
        }
      } catch {
        // Sem rede para recarregar: mantém o estado local como está.
      }
      return false;
    }
  }

  async submit(): Promise<void> {
    const type = this.placeType();
    if (!type) return; // cadastro novo ainda nos cartões de tipo
    if (this.description().trim().length > 600) {
      this.error.set('A descrição pode ter no máximo 600 caracteres.');
      return;
    }
    // Preços/vagas só existem em estacionamento: nos outros tipos esses
    // campos nem aparecem, então não podem travar o salvar.
    const relevantInvalid =
      type === 'parking'
        ? this.form.invalid
        : this.form.controls.name.invalid ||
          this.form.controls.address.invalid ||
          this.form.controls.neighborhood.invalid ||
          this.form.controls.postalCode.invalid ||
          this.form.controls.phone.invalid ||
          this.form.controls.whatsApp.invalid ||
          this.form.controls.latitude.invalid ||
          this.form.controls.longitude.invalid;
    if (relevantInvalid) {
      this.form.markAllAsTouched();
      // Erro de coordenada mora dentro da seção recolhível: abre para aparecer.
      if (this.form.controls.latitude.invalid || this.form.controls.longitude.invalid) {
        this.manualCoordsOpen.set(true);
      }
      return;
    }
    const weeklyHours = this.buildWeeklyHours();
    if (weeklyHours === null) return; // hoursError já explica na seção

    const value = this.form.getRawValue();
    const emptyToNull = (text: string | null): string | null => {
      const trimmed = text?.trim();
      return trimmed ? trimmed : null;
    };
    const isEditing = !!this.editingId();
    const request: UpsertParkingLotRequest = {
      // Tipo só no cadastro (na edição é imutável; omitir preserva).
      ...(isEditing ? {} : { type }),
      name: value.name!.trim(),
      address: value.address!.trim(),
      neighborhood: emptyToNull(value.neighborhood),
      // CEP opcional: normalizado "00000-000" ou null se vazio (a
      // validação já barrou o preenchido incompleto antes daqui).
      postalCode: normalizePostalCode(value.postalCode),
      latitude: Number(value.latitude),
      longitude: Number(value.longitude),
      phone: emptyToNull(value.phone),
      whatsApp: emptyToNull(value.whatsApp),
      // Texto livre legado não é mais editado aqui; null preserva o atual.
      openingHours: null,
      weeklyHours,
      amenities: [...this.selectedAmenities()],
      // "" limpa a descrição e [] limpa as tags na edição (contrato da API).
      description: this.description().trim(),
      tags: [...this.tags()],
      // Faixa de preço e movimento só nos tipos que não são estacionamento. Na edição,
      // priceLevel 0 limpa; em estacionamento, null preserva (nunca teve).
      priceLevel:
        type === 'parking' ? null : (this.priceLevel() ?? (isEditing ? 0 : null)),
      liveStatus: type === 'parking' ? null : this.liveStatus(),
      priceTable:
        type === 'parking'
          ? {
              firstHour: Number(value.priceTable.firstHour),
              additionalHour: Number(value.priceTable.additionalHour),
              dailyRate: value.priceTable.dailyRate === null ? null : Number(value.priceTable.dailyRate),
              monthlyRate: value.priceTable.monthlyRate === null ? null : Number(value.priceTable.monthlyRate),
            }
          : null,
      totalSpots: type === 'parking' ? Math.trunc(Number(value.totalSpots)) : null,
      availableSpots:
        type === 'parking' && value.availableSpots !== null
          ? Math.trunc(Number(value.availableSpots))
          : null,
    };

    this.saving.set(true);
    this.error.set(null);
    const id = this.editingId();
    try {
      const saved = await firstValueFrom(
        id
          ? this.adminMode()
            ? this.adminService.updatePlace(id, request)
            : this.service.update(id, request)
          : this.service.create(request),
      );
      // Criou agora: daqui em diante o formulário edita esse registro,
      // para uma nova tentativa (ex.: foto falhou) não duplicar o cadastro.
      this.editingId.set(saved.id);
      if (await this.applyGalleryChanges(saved.id)) {
        if (this.adminMode()) {
          // Administração: volta à lista de locais do painel; dono e
          // status de aprovação não mudaram.
          this.toast.success(`Local “${saved.name}” atualizado.`);
          void this.router.navigate(['/admin'], {
            queryParams: { aba: 'places' },
          });
        } else if (!id) {
          // Cadastro novo entra na fila: Meus locais explica a espera.
          const live = saved.approvalStatus === 'approved';
          void this.router.navigate(['/meus-locais'], {
            queryParams: live ? { criadoNoAr: saved.name } : { criado: saved.name },
          });
        } else if (this.approvalStatus() === 'rejected' && this.resubmitAfterSave()) {
          try {
            await firstValueFrom(this.service.submitReview(saved.id));
            void this.router.navigate(['/meus-locais'], {
              queryParams: { reenviado: saved.name },
            });
          } catch (err) {
            this.error.set(
              'Correções salvas, mas não consegui reenviar para aprovação: ' +
                apiErrorMessage(err, 'erro inesperado.') +
                ' Você pode reenviar pelo card em Meus locais.',
            );
          }
        } else {
          void this.router.navigate(['/meus-locais']);
        }
      }
    } catch (err) {
      this.error.set(apiErrorMessage(err, 'Não foi possível salvar o local.'));
    } finally {
      this.saving.set(false);
    }
  }
}
