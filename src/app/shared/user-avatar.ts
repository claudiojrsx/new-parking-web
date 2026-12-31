import { Component, computed, effect, input, signal } from '@angular/core';
import { resolvePhotoUrl } from './parking-photo';

/**
 * Avatar de pessoa (foto de perfil do usuário): foto redonda quando há
 * `photoUrl` e ela carrega; senão — sem foto, API antiga sem o campo ou
 * imagem que falhou — as iniciais do nome, no tema claro/escuro.
 *
 * O tamanho, o fundo e a cor das iniciais quem manda é a classe do pai
 * (`.user-avatar` no topo/admin, `.review-avatar` nas avaliações,
 * `.profile-avatar` na conta): este componente só recorta em círculo e
 * preenche o espaço com `object-fit: cover`, sem deformar a foto.
 * URL relativa resolve contra a origem da API, como as fotos dos
 * locais (shared/parking-photo.ts); `blob:` de preview passa direto.
 */

/** Iniciais para o avatar sem foto: "Ana Paula" -> "AP", "Ana" -> "A". */
export function userInitials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0].charAt(0);
  const last = parts.length > 1 ? parts[parts.length - 1].charAt(0) : '';
  return `${first}${last}`.toUpperCase();
}

@Component({
  selector: 'app-user-avatar',
  template: `
    @if (src() && !failed()) {
      <img
        class="avatar-img"
        [src]="src()"
        [alt]="alt()"
        loading="lazy"
        decoding="async"
        (error)="failed.set(true)"
      />
    } @else {
      <span class="avatar-initials" aria-hidden="true">{{ initials() }}</span>
    }
  `,
  styles: `
    :host {
      overflow: hidden;
      border-radius: 50%;
    }
    .avatar-img {
      display: block;
      width: 100%;
      height: 100%;
      object-fit: cover;
    }
    .avatar-initials {
      display: grid;
      place-items: center;
      width: 100%;
      height: 100%;
      font-weight: 800;
      text-transform: uppercase;
      line-height: 1;
    }
  `,
})
export class UserAvatar {
  /** Foto de perfil (avatarUrl/authorAvatarUrl); null/ausente = iniciais. */
  readonly photoUrl = input<string | null | undefined>(null);
  readonly name = input('');
  /**
   * Texto alternativo da foto. Vazio (padrão) quando o nome já está ao
   * lado do avatar — a foto é decorativa e o leitor de tela não repete.
   */
  readonly alt = input('');

  protected readonly failed = signal(false);
  protected readonly src = computed(() => resolvePhotoUrl(this.photoUrl()));
  protected readonly initials = computed(() => userInitials(this.name()));

  constructor() {
    // Foto trocou (upload/remoção sem F5): tenta carregar de novo,
    // mesmo se a anterior tinha falhado.
    effect(() => {
      this.src();
      this.failed.set(false);
    });
  }
}
