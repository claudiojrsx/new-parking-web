import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { apiErrorMessage } from '../../../core/api-error';
import { AccountSyncService } from '../../../core/account-sync.service';
import { AuthService } from '../../../core/auth.service';
import { GoogleSignIn } from '../../../shared/google-sign-in';
import { AccountType, RegisterRequest } from '../../../shared/models';
import {
  OwnerRequestFields,
  createOwnerRequestForm,
  ownerRequestPayload,
} from '../../../shared/owner-access';

@Component({
  selector: 'app-register',
  imports: [ReactiveFormsModule, RouterLink, OwnerRequestFields, GoogleSignIn],
  templateUrl: './register.html',
  styleUrl: './register.css',
})
export class Register {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);
  private readonly accountSync = inject(AccountSyncService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  /** Para onde voltar depois de criar a conta (ex.: Meus cupons). */
  readonly returnUrl = this.route.snapshot.queryParamMap.get('returnUrl');

  readonly loading = signal(false);
  readonly showPassword = signal(false);
  readonly error = signal<string | null>(null);

  /**
   * Visitante ou dono? Visitante cria a conta na hora; dono informa o
   * estabelecimento e passa por análise antes de cadastrar locais.
   * ?tipo=dono já abre no cartão de dono (links de convite).
   */
  readonly accountType = signal<AccountType>(
    this.route.snapshot.queryParamMap.get('tipo') === 'dono' ? 'owner' : 'visitor',
  );
  /** Dados do estabelecimento (só validados/enviados p/ dono). */
  readonly ownerForm = createOwnerRequestForm(this.fb);

  selectAccountType(type: AccountType): void {
    this.accountType.set(type);
    this.error.set(null);
  }

  readonly form = this.fb.nonNullable.group({
    name: ['', [Validators.required, Validators.minLength(2), Validators.maxLength(120)]],
    email: ['', [Validators.required, Validators.email, Validators.maxLength(180)]],
    password: ['', [Validators.required, Validators.minLength(8), Validators.maxLength(100)]],
  });

  googleCredential(idToken: string): void {
    const isOwner = this.accountType() === 'owner';
    if (isOwner && this.ownerForm.invalid) {
      this.ownerForm.markAllAsTouched();
      this.error.set('Para criar a conta de dono com Google, preencha os dados do estabelecimento acima.');
      return;
    }
    this.loading.set(true);
    this.error.set(null);
    this.auth.googleLogin({
      idToken,
      accountType: this.accountType(),
      ...(isOwner ? { ownerRequest: ownerRequestPayload(this.ownerForm) } : {}),
    }).subscribe({
      next: () => {
        if (isOwner) {
          void this.router.navigate(['/conta'], {
            queryParams: { solicitacao: 'enviada' },
          });
          return;
        }
        void this.accountSync
          .destinationAfterAuth(this.returnUrl)
          .then((destination) => this.router.navigateByUrl(destination));
      },
      error: (err: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(err, 'Não foi possível criar sua conta com Google.'));
      },
    });
  }

  submit(): void {
    const isOwner = this.accountType() === 'owner';
    if (this.form.invalid || (isOwner && this.ownerForm.invalid)) {
      this.form.markAllAsTouched();
      if (isOwner) this.ownerForm.markAllAsTouched();
      return;
    }
    const request: RegisterRequest = {
      ...this.form.getRawValue(),
      name: this.form.controls.name.value.trim(),
      email: this.form.controls.email.value.trim(),
      accountType: this.accountType(),
      ...(isOwner ? { ownerRequest: ownerRequestPayload(this.ownerForm) } : {}),
    };
    this.loading.set(true);
    this.error.set(null);
    this.auth.register(request).subscribe({
      // Favoritos/cupons/avaliações deste aparelho migram em segundo
      // plano (AccountSync). Dono recém-cadastrado cai na Conta com o
      // aviso de solicitação em análise (nunca fica sem saber);
      // visitante vai para returnUrl ou a conta nova.
      next: () => {
        if (isOwner) {
          void this.router.navigate(['/conta'], {
            queryParams: { solicitacao: 'enviada' },
          });
          return;
        }
        void this.accountSync
          .destinationAfterAuth(this.returnUrl)
          .then((destination) => this.router.navigateByUrl(destination));
      },
      error: (err: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(err, 'Não foi possível criar sua conta.'));
      },
    });
  }
}
