import { Component, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { apiErrorMessage } from '../../../core/api-error';
import { AccountSyncService } from '../../../core/account-sync.service';
import { AuthService } from '../../../core/auth.service';
import { GoogleSignIn } from '../../../shared/google-sign-in';

@Component({
  selector: 'app-login',
  imports: [ReactiveFormsModule, RouterLink, GoogleSignIn],
  templateUrl: './login.html',
  styleUrl: './login.css',
})
export class Login {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);
  private readonly accountSync = inject(AccountSyncService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);

  /** Para onde voltar depois de entrar (ex.: o local do cupom). */
  readonly returnUrl = this.route.snapshot.queryParamMap.get('returnUrl');
  /** Veio do guard de /admin deslogado: explica por que caiu no login. */
  readonly adminNotice =
    this.route.snapshot.queryParamMap.get('aviso') === 'admin-login'
      ? 'O painel de administração é só para contas administradoras da Maré. Entre com uma conta administradora para continuar.'
      : null;

  readonly loading = signal(false);
  readonly showPassword = signal(false);
  readonly error = signal<string | null>(null);

  readonly form = this.fb.nonNullable.group({
    email: ['', [Validators.required, Validators.email]],
    password: ['', [Validators.required]],
  });

  googleCredential(idToken: string): void {
    this.loading.set(true);
    this.error.set(null);
    this.auth.googleLogin({ idToken }).subscribe({
      next: () =>
        void this.accountSync
          .destinationAfterAuth(this.returnUrl)
          .then((destination) => this.router.navigateByUrl(destination)),
      error: (err: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(err, 'Não foi possível entrar com Google. Tente de novo.'));
      },
    });
  }

  submit(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.loading.set(true);
    this.error.set(null);
    this.auth.login(this.form.getRawValue()).subscribe({
      // A migração do aparelho roda em segundo plano (AccountSync);
      // aqui só escolhemos o destino: returnUrl, dono ou conta.
      next: () =>
        void this.accountSync
          .destinationAfterAuth(this.returnUrl)
          .then((destination) => this.router.navigateByUrl(destination)),
      error: (err: unknown) => {
        this.loading.set(false);
        this.error.set(apiErrorMessage(err, 'Não foi possível entrar. Confira e-mail e senha.'));
      },
    });
  }
}
