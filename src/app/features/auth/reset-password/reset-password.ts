import { Component, inject, signal } from '@angular/core';
import {
  AbstractControl,
  FormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { apiErrorMessage } from '../../../core/api-error';
import { AuthService } from '../../../core/auth.service';

/** Nova senha e confirmação precisam ser iguais. */
function passwordsMatch(control: AbstractControl): ValidationErrors | null {
  const newPassword = control.get('newPassword')?.value as string | undefined;
  const confirmPassword = control.get('confirmPassword')?.value as string | undefined;
  if (!newPassword || !confirmPassword) return null;
  return newPassword === confirmPassword ? null : { passwordMismatch: true };
}

@Component({
  selector: 'app-reset-password',
  imports: [ReactiveFormsModule, RouterLink],
  templateUrl: './reset-password.html',
  styleUrl: './reset-password.css',
})
export class ResetPassword {
  private readonly fb = inject(FormBuilder);
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);

  /** Token do link do e-mail (?token=...); null se a URL veio sem ele. */
  readonly token = this.route.snapshot.queryParamMap.get('token');

  readonly loading = signal(false);
  readonly showPassword = signal(false);
  readonly error = signal<string | null>(null);
  readonly done = signal(false);
  readonly doneMessage = signal('');

  // Mesma política do cadastro: 8 a 100 caracteres.
  readonly form = this.fb.nonNullable.group(
    {
      newPassword: ['', [Validators.required, Validators.minLength(8), Validators.maxLength(100)]],
      confirmPassword: ['', [Validators.required]],
    },
    { validators: passwordsMatch },
  );

  submit(): void {
    if (!this.token) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    this.loading.set(true);
    this.error.set(null);
    this.auth
      .resetPassword({ token: this.token, newPassword: this.form.controls.newPassword.value })
      .subscribe({
        next: (response) => {
          this.loading.set(false);
          this.doneMessage.set(response.message);
          this.done.set(true);
        },
        error: (err: unknown) => {
          this.loading.set(false);
          // Erro genérico da API (token inválido/expirado/usado) + caminho
          // para pedir um novo link, exibido no template.
          this.error.set(
            apiErrorMessage(
              err,
              'Este link de redefinição é inválido ou expirou. Solicite um novo link.',
            ),
          );
        },
      });
  }
}
