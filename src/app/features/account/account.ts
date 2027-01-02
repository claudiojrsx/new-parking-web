import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Component, ElementRef, OnDestroy, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { AccountSyncService } from '../../core/account-sync.service';
import { AccountService } from '../../core/account.service';
import { apiErrorMessage } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { CouponsService } from '../../core/coupons.service';
import { FavoritesService } from '../../core/favorites.service';
import { NotificationsService } from '../../core/notifications.service';
import { PlanPaymentService } from '../../core/plan-payment.service';
import { PointsService } from '../../core/points.service';
import { ToastService } from '../../core/toast.service';
import { AvatarResponse, MeResponse, NotificationPreferencesResponse } from '../../shared/models';
import { planName } from '../../shared/plans.config';
import { formatPoints } from '../../shared/points';
import { PushToggle } from '../../shared/push-toggle';
import { UserAvatar } from '../../shared/user-avatar';
import {
  OWNER_ACCESS_META,
  OwnerAccessBadge,
  OwnerRequestFields,
  OwnerRequestSummary,
  createOwnerRequestForm,
  ownerRequestPayload,
} from '../../shared/owner-access';

/**
 * Página da conta (/conta, só logado) — uma conta para visitante e dono:
 * perfil (foto de perfil com preview antes de enviar, nome editável,
 * e-mail), atalhos (avisos/cupons/favoritos/
 * avaliações e, para quem tem, locais/métricas), a seção do
 * estabelecimento (pedir acesso de dono, acompanhar a análise,
 * corrigir recusa), as preferências de avisos (cupons/eventos/
 * movimento/pontos/reservas/decisões e, só para conta admin — o
 * isAdmin do accountSync já diz —, avisos de administração), trocar
 * senha, exportar os dados, privacidade e
 * excluir a conta com confirmação forte.
 *
 * Excluir com locais: a API responde 409 { placesCount } sem apagar
 * nada; a tela mostra quantos locais são e exige a confirmação
 * explícita de apagar tudo antes de reenviar com confirmDeletePlaces.
 */
@Component({
  selector: 'app-account',
  imports: [DatePipe, ReactiveFormsModule, RouterLink, OwnerAccessBadge, OwnerRequestFields, OwnerRequestSummary, PushToggle, UserAvatar],
  templateUrl: './account.html',
  styleUrl: './account.css',
})
export class Account implements OnInit, OnDestroy {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);
  private readonly account = inject(AccountService);
  private readonly accountSync = inject(AccountSyncService);
  private readonly favorites = inject(FavoritesService);
  private readonly coupons = inject(CouponsService);
  private readonly notifications = inject(NotificationsService);
  private readonly points = inject(PointsService);
  private readonly planPayments = inject(PlanPaymentService);
  private readonly toast = inject(ToastService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  readonly user = this.auth.user;
  readonly profile = this.accountSync.profile;
  readonly placesCount = this.accountSync.placesCount;
  readonly hasPlaces = this.accountSync.hasPlaces;
  readonly favoritesCount = this.favorites.count;
  readonly couponsCount = this.coupons.usableCount;
  /** Não lidos da central de avisos (atalho Avisos). */
  readonly notificationsUnread = this.notifications.unreadCount;
  /** Saldo de pontos formatado p/ o atalho; null = ainda não carregou. */
  readonly pointsBalanceLabel = computed(() => {
    const balance = this.points.balance();
    return balance === null ? null : formatPoints(balance);
  });
  readonly profileError = signal<string | null>(null);

  // ----- estabelecimento (acesso de dono) -----
  readonly ownerStatus = this.accountSync.ownerAccessStatus;
  readonly ownerRequest = this.accountSync.ownerRequest;
  readonly canCreatePlaces = this.accountSync.canCreatePlaces;
  readonly isAdmin = this.accountSync.isAdmin;
  readonly ownerMeta = computed(() => OWNER_ACCESS_META[this.ownerStatus()]);
  /** Veio do cadastro como dono: confirma que a solicitação foi enviada. */
  readonly justSentOwnerRequest =
    this.route.snapshot.queryParamMap.get('solicitacao') === 'enviada';
  readonly ownerForm = createOwnerRequestForm(this.fb, this.ownerRequest());
  readonly ownerFormOpen = signal(false);
  readonly sendingOwnerRequest = signal(false);
  readonly ownerFeedback = signal<string | null>(null);
  readonly ownerError = signal<string | null>(null);

  /** Plano atual da conta (nome exibido); null = perfil ainda não confirmou. */
  readonly currentPlanName = computed(() => {
    const plan = this.accountSync.plan();
    return plan ? planName(plan) : null;
  });
  /** Validade do plano pago (ISO); null = sem validade (Essencial). */
  readonly planExpiresAtUtc = this.accountSync.planExpiresAtUtc;
  /** Já tem plano pago (atalho vira "Renovar com Pix"). */
  readonly hasPaidPlan = computed(() => {
    const plan = this.accountSync.plan();
    return plan !== null && plan !== 'essential';
  });
  /** Pix de planos ligado no servidor (atalho só aparece ligado). */
  readonly pixEnabled = signal(false);

  readonly name = computed(() => this.profile()?.name ?? this.user()?.name ?? '');
  readonly email = computed(() => this.profile()?.email ?? this.user()?.email ?? '');

  // ----- foto de perfil -----
  /**
   * Foto atual: perfil fresco manda (inclusive null = removida, sem
   * ressuscitar a do retrato salvo); antes dele, o retrato do login.
   */
  readonly avatarUrl = computed<string | null>(() => {
    const profile = this.profile();
    return profile ? (profile.avatarUrl ?? null) : (this.user()?.avatarUrl ?? null);
  });
  readonly hasAvatar = computed(() => this.avatarUrl() !== null);
  /** Arquivo escolhido aguardando envio (preview na tela). */
  readonly pendingAvatarFile = signal<File | null>(null);
  readonly avatarPreviewUrl = signal<string | null>(null);
  /** O que o círculo grande mostra: preview novo ou a foto atual. */
  readonly displayedAvatarUrl = computed(
    () => this.avatarPreviewUrl() ?? this.avatarUrl(),
  );
  readonly uploadingAvatar = signal(false);
  readonly removingAvatar = signal(false);
  readonly avatarBusy = computed(() => this.uploadingAvatar() || this.removingAvatar());
  /** Confirmação inline da remoção (sem modal). */
  readonly confirmRemoveAvatar = signal(false);
  private readonly avatarInput =
    viewChild<ElementRef<HTMLInputElement>>('avatarInput');

  // ----- perfil -----
  readonly profileForm = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(120)]],
  });
  readonly savingProfile = signal(false);
  readonly profileFeedback = signal<string | null>(null);
  readonly profileFormError = signal<string | null>(null);

  // ----- avisos (preferências da central) -----
  /** Null = ainda carregando (o padrão, tudo ligado, vem do servidor). */
  readonly notificationPrefs = signal<NotificationPreferencesResponse | null>(null);
  readonly notificationPrefsError = signal<string | null>(null);
  readonly notificationPrefsFeedback = signal<string | null>(null);
  readonly savingNotificationPrefs = signal(false);

  // ----- senha -----
  readonly passwordForm = this.fb.nonNullable.group({
    currentPassword: ['', [Validators.required]],
    newPassword: ['', [Validators.required, Validators.minLength(8)]],
    confirmPassword: ['', [Validators.required]],
  });
  readonly savingPassword = signal(false);
  readonly passwordFeedback = signal<string | null>(null);
  readonly passwordError = signal<string | null>(null);

  // ----- exportar -----
  readonly exporting = signal(false);
  readonly exportError = signal<string | null>(null);

  // ----- excluir -----
  readonly deleteForm = this.fb.nonNullable.group({
    password: ['', [Validators.required]],
    confirmText: ['', [Validators.required]],
    understand: [false, [Validators.requiredTrue]],
    deletePlacesToo: [false],
  });
  readonly deleting = signal(false);
  readonly deleteError = signal<string | null>(null);
  /** 409 da API: quantos locais seriam apagados junto. */
  readonly placesBlockingDelete = signal<number | null>(null);

  ngOnInit(): void {
    this.planPayments.config().subscribe({
      next: (config) => this.pixEnabled.set(config.enabled === true),
      error: () => this.pixEnabled.set(false),
    });
    this.points.refreshBalance();
    this.loadNotificationPrefs();
    this.profileForm.controls.name.setValue(this.name());
    this.accountSync.loadProfile().then(
      (profile) => {
        this.profileError.set(null);
        if (!this.profileForm.dirty) {
          this.profileForm.controls.name.setValue(profile.name);
        }
        // Recusado: formulário de correção já vem com o que foi enviado.
        if (profile.ownerRequest && !this.ownerForm.dirty) {
          this.ownerForm.patchValue(profile.ownerRequest);
        }
      },
      (err: unknown) => {
        this.profileError.set(
          apiErrorMessage(err, 'Não consegui atualizar os dados da conta agora.'),
        );
      },
    );
  }

  ngOnDestroy(): void {
    this.clearPendingAvatar();
  }

  /** Abre o seletor de arquivo (o input fica escondido na tela). */
  openAvatarPicker(): void {
    if (this.avatarBusy()) return;
    this.avatarInput()?.nativeElement.click();
  }

  /**
   * Arquivo escolhido: valida tipo/tamanho aqui (mesmos limites da
   * API) com erro em pt-BR no toast global e mostra o preview —
   * nada é enviado até a pessoa tocar em Enviar foto.
   */
  onAvatarFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    // Limpa já: escolher o mesmo arquivo de novo dispara o change.
    input.value = '';
    if (!file) return;
    if (!isAcceptedAvatarFile(file)) {
      this.toast.error('Formato não aceito: envie uma foto JPEG, PNG ou WebP.');
      return;
    }
    if (file.size === 0) {
      this.toast.error('Esse arquivo está vazio. Escolha outra foto.');
      return;
    }
    if (file.size > AVATAR_MAX_BYTES) {
      this.toast.error('Foto muito grande: o limite é 5 MB. Escolha uma imagem menor.');
      return;
    }
    this.clearPendingAvatar();
    this.confirmRemoveAvatar.set(false);
    this.pendingAvatarFile.set(file);
    this.avatarPreviewUrl.set(URL.createObjectURL(file));
  }

  /** Desiste do preview e volta a mostrar a foto atual. */
  cancelAvatarPreview(): void {
    if (this.uploadingAvatar()) return;
    this.clearPendingAvatar();
  }

  /** Envia a foto do preview (POST /me/avatar) e atualiza o topo na hora. */
  sendAvatar(): void {
    const file = this.pendingAvatarFile();
    if (!file || this.avatarBusy()) return;
    this.uploadingAvatar.set(true);
    this.account.uploadAvatar(file).subscribe({
      next: (response) => {
        this.uploadingAvatar.set(false);
        this.clearPendingAvatar();
        this.applyAvatarResponse(response, false);
        this.toast.success('Foto de perfil atualizada.');
      },
      error: (err: unknown) => {
        // Preview fica na tela: dá para tentar de novo sem reescolher.
        this.uploadingAvatar.set(false);
        this.toast.error(
          apiErrorMessage(err, 'Não foi possível enviar a foto agora. Tente de novo.'),
        );
      },
    });
  }

  askRemoveAvatar(): void {
    if (this.avatarBusy()) return;
    this.confirmRemoveAvatar.set(true);
  }

  cancelRemoveAvatar(): void {
    if (this.removingAvatar()) return;
    this.confirmRemoveAvatar.set(false);
  }

  /** Remove a foto (DELETE /me/avatar): topo e conta voltam às iniciais. */
  removeAvatar(): void {
    if (this.avatarBusy()) return;
    this.removingAvatar.set(true);
    this.account.removeAvatar().subscribe({
      next: (response) => {
        this.removingAvatar.set(false);
        this.confirmRemoveAvatar.set(false);
        this.clearPendingAvatar();
        this.applyAvatarResponse(response, true);
        this.toast.success('Foto de perfil removida.');
      },
      error: (err: unknown) => {
        this.removingAvatar.set(false);
        this.toast.error(
          apiErrorMessage(err, 'Não foi possível remover a foto agora. Tente de novo.'),
        );
      },
    });
  }

  /**
   * Aplica a resposta do upload/remoção nos dois formatos do contrato:
   * perfil inteiro (MeResponse) ou só `{ avatarUrl }`. Sem corpo só
   * faz sentido na remoção (204 = foto fora); no upload, recarrega o
   * perfil para pegar a URL nova.
   */
  private applyAvatarResponse(
    response: MeResponse | AvatarResponse | null,
    emptyMeansRemoved: boolean,
  ): void {
    if (response && 'name' in response && 'email' in response) {
      this.accountSync.applyProfile(response);
      if (response.avatarUrl === undefined) {
        // Perfil sem o campo: na remoção a foto saiu de qualquer
        // forma; no upload, recarrega para pegar a URL nova.
        if (emptyMeansRemoved) this.accountSync.applyAvatarUrl(null);
        else void this.accountSync.loadProfile().catch(() => undefined);
      }
      return;
    }
    if (response && 'avatarUrl' in response) {
      this.accountSync.applyAvatarUrl(response.avatarUrl ?? null);
      return;
    }
    if (emptyMeansRemoved) this.accountSync.applyAvatarUrl(null);
    else void this.accountSync.loadProfile().catch(() => undefined);
  }

  private clearPendingAvatar(): void {
    const preview = this.avatarPreviewUrl();
    if (preview) URL.revokeObjectURL(preview);
    this.avatarPreviewUrl.set(null);
    this.pendingAvatarFile.set(null);
  }

  openOwnerForm(): void {
    const request = this.ownerRequest();
    if (request && !this.ownerForm.dirty) this.ownerForm.patchValue(request);
    this.ownerError.set(null);
    this.ownerFeedback.set(null);
    this.ownerFormOpen.set(true);
  }

  closeOwnerForm(): void {
    this.ownerFormOpen.set(false);
    this.ownerError.set(null);
  }

  /**
   * Envia (ou reenvia, depois de recusa) a solicitação de dono.
   * Erro da API aparece sem perder o que foi digitado.
   */
  submitOwnerRequest(): void {
    if (this.ownerForm.invalid) {
      this.ownerForm.markAllAsTouched();
      return;
    }
    this.sendingOwnerRequest.set(true);
    this.ownerError.set(null);
    this.ownerFeedback.set(null);
    this.account.requestOwnerAccess(ownerRequestPayload(this.ownerForm)).subscribe({
      next: (profile) => {
        this.sendingOwnerRequest.set(false);
        this.accountSync.applyProfile(profile);
        this.ownerForm.markAsPristine();
        this.ownerFormOpen.set(false);
        this.ownerFeedback.set(
          'Solicitação enviada! Ela está em análise — assim que a administração aprovar, você já pode cadastrar seu local em Meus locais.',
        );
      },
      error: (err: unknown) => {
        this.sendingOwnerRequest.set(false);
        this.ownerError.set(
          apiErrorMessage(err, 'Não foi possível enviar a solicitação agora. Tente de novo.'),
        );
        // Se a API diz que já existe solicitação em análise/aprovada,
        // atualiza o status na tela (o digitado continua no formulário).
        void this.accountSync.loadProfile().catch(() => undefined);
      },
    });
  }

  loadNotificationPrefs(): void {
    this.notificationPrefsError.set(null);
    this.notifications.getPreferences().subscribe({
      next: (prefs) => this.notificationPrefs.set(prefs),
      error: (err: unknown) => {
        this.notificationPrefsError.set(
          apiErrorMessage(err, 'Não consegui carregar suas preferências de avisos agora.'),
        );
      },
    });
  }

  /**
   * Liga/desliga uma categoria de aviso: otimista na tela, PUT com o
   * conjunto inteiro e reversão se o servidor recusar. Enquanto salva,
   * os interruptores travam para um PUT não atropelar o outro.
   */
  toggleNotificationPref(key: keyof NotificationPreferencesResponse, event: Event): void {
    const current = this.notificationPrefs();
    const input = event.target as HTMLInputElement;
    if (!current || this.savingNotificationPrefs()) {
      if (current) input.checked = current[key];
      return;
    }
    const next = { ...current, [key]: input.checked };
    this.notificationPrefs.set(next);
    this.savingNotificationPrefs.set(true);
    this.notificationPrefsError.set(null);
    this.notificationPrefsFeedback.set(null);
    this.notifications.updatePreferences(next).subscribe({
      next: (saved) => {
        this.savingNotificationPrefs.set(false);
        this.notificationPrefs.set(saved);
        this.notificationPrefsFeedback.set('Preferências de avisos salvas.');
      },
      error: (err: unknown) => {
        this.savingNotificationPrefs.set(false);
        this.notificationPrefs.set(current);
        this.notificationPrefsError.set(
          apiErrorMessage(err, 'Não foi possível salvar a preferência agora. Tente de novo.'),
        );
      },
    });
  }

  saveProfile(): void {
    if (this.profileForm.invalid) {
      this.profileForm.markAllAsTouched();
      return;
    }
    this.savingProfile.set(true);
    this.profileFeedback.set(null);
    this.profileFormError.set(null);
    this.account.updateName(this.profileForm.controls.name.value).subscribe({
      next: (profile) => {
        this.savingProfile.set(false);
        this.profileForm.markAsPristine();
        this.auth.updateUser({
          name: profile.name,
          email: profile.email,
          placesCount: profile.placesCount,
          ...(profile.avatarUrl !== undefined
            ? { avatarUrl: profile.avatarUrl }
            : {}),
        });
        void this.accountSync.loadProfile().catch(() => undefined);
        this.profileFeedback.set('Nome atualizado.');
      },
      error: (err: unknown) => {
        this.savingProfile.set(false);
        this.profileFormError.set(apiErrorMessage(err, 'Não foi possível salvar o nome.'));
      },
    });
  }

  changePassword(): void {
    const { currentPassword, newPassword, confirmPassword } = this.passwordForm.getRawValue();
    if (this.passwordForm.invalid) {
      this.passwordForm.markAllAsTouched();
      return;
    }
    if (newPassword !== confirmPassword) {
      this.passwordError.set('A confirmação não bate com a nova senha.');
      return;
    }
    if (newPassword === currentPassword) {
      this.passwordError.set('A nova senha precisa ser diferente da atual.');
      return;
    }
    this.savingPassword.set(true);
    this.passwordFeedback.set(null);
    this.passwordError.set(null);
    this.account.changePassword({ currentPassword, newPassword }).subscribe({
      next: () => {
        this.savingPassword.set(false);
        this.passwordForm.reset();
        this.passwordFeedback.set('Senha trocada. Use a nova senha da próxima vez que entrar.');
      },
      error: (err: unknown) => {
        this.savingPassword.set(false);
        this.passwordError.set(
          err instanceof HttpErrorResponse && err.status === 401
            ? 'Senha atual incorreta.'
            : apiErrorMessage(err, 'Não foi possível trocar a senha agora.'),
        );
      },
    });
  }

  exportData(): void {
    this.exporting.set(true);
    this.exportError.set(null);
    this.account.exportData().subscribe({
      next: (blob) => {
        this.exporting.set(false);
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'mare-meus-dados.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
      error: (err: unknown) => {
        this.exporting.set(false);
        this.exportError.set(apiErrorMessage(err, 'Não foi possível exportar agora.'));
      },
    });
  }

  deleteAccount(): void {
    const { password, confirmText, understand, deletePlacesToo } = this.deleteForm.getRawValue();
    if (!password) {
      this.deleteError.set('Informe sua senha para excluir a conta.');
      return;
    }
    if (confirmText.trim().toUpperCase() !== 'EXCLUIR') {
      this.deleteError.set('Digite EXCLUIR para confirmar.');
      return;
    }
    if (!understand) {
      this.deleteError.set('Marque que você entende que não dá para desfazer.');
      return;
    }
    const blocking = this.placesBlockingDelete();
    if (blocking !== null && blocking > 0 && !deletePlacesToo) {
      this.deleteError.set(
        `Confirme também apagar seus ${blocking} ${blocking === 1 ? 'local' : 'locais'} para continuar.`,
      );
      return;
    }
    this.deleting.set(true);
    this.deleteError.set(null);
    this.account.deleteAccount({ password, confirmDeletePlaces: deletePlacesToo }).subscribe({
      next: () => {
        this.deleting.set(false);
        this.auth.logout();
        void this.router.navigate(['/']);
      },
      error: (err: unknown) => {
        this.deleting.set(false);
        if (err instanceof HttpErrorResponse && err.status === 409) {
          const body = err.error as { error?: string; placesCount?: number } | null;
          const count =
            typeof body?.placesCount === 'number' ? body.placesCount : this.placesCount();
          this.placesBlockingDelete.set(count);
          this.deleteError.set(
            body?.error ?? 'Sua conta tem locais cadastrados. Confirme apagar tudo para excluir.',
          );
          return;
        }
        this.deleteError.set(
          err instanceof HttpErrorResponse && err.status === 401
            ? 'Senha incorreta. A conta não foi excluída.'
            : apiErrorMessage(err, 'Não foi possível excluir a conta agora.'),
        );
      },
    });
  }
}

/** Foto de perfil: mesmos limites que a API valida (JPEG/PNG/WebP, 5 MB). */
const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
const AVATAR_ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * Tipo aceito pelo MIME; arquivo sem MIME (alguns aparelhos) vale pela
 * extensão — a API confere o conteúdo de qualquer forma.
 */
function isAcceptedAvatarFile(file: File): boolean {
  if (AVATAR_ACCEPTED_TYPES.includes(file.type)) return true;
  return file.type === '' && /\.(jpe?g|png|webp)$/i.test(file.name);
}
