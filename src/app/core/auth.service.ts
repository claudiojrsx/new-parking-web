import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, tap } from 'rxjs';
import { environment } from '../../environments/environment';
import {
  AuthResponse,
  ForgotPasswordRequest,
  GoogleAuthConfig,
  GoogleLoginRequest,
  LoginRequest,
  MessageResponse,
  RegisterRequest,
  ResetPasswordRequest,
  UserResponse,
} from '../shared/models';

const TOKEN_KEY = 'parking.token';
const USER_KEY = 'parking.user';
const EXPIRES_KEY = 'parking.expiresAt';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);
  private readonly baseUrl = `${environment.apiUrl}/auth`;

  private readonly tokenSignal = signal<string | null>(this.readStoredToken());
  /**
   * Token atual como signal (somente leitura): quem precisa reagir a
   * login, logout e troca de conta/token — ex.: o tempo real
   * (core/realtime.service.ts) — observa daqui, sem polling.
   */
  readonly currentToken = this.tokenSignal.asReadonly();
  readonly user = signal<UserResponse | null>(this.readStoredUser());
  readonly isAuthenticated = computed(() => this.tokenSignal() !== null);
  /** Administra a Maré (menu/painel /admin); o /me confirma a cada abertura. */
  readonly isAdmin = computed(() => this.user()?.isAdmin === true);

  get token(): string | null {
    return this.tokenSignal();
  }

  register(request: RegisterRequest): Observable<AuthResponse> {
    return this.http
      .post<AuthResponse>(`${this.baseUrl}/register`, request)
      .pipe(tap((response) => this.storeSession(response)));
  }

  /** Login com Google ligado no servidor? (Client ID público) */
  googleConfig(): Observable<GoogleAuthConfig> {
    return this.http.get<GoogleAuthConfig>(`${this.baseUrl}/google/config`);
  }

  /** Entra ou cria conta com o ID token do Google. */
  googleLogin(request: GoogleLoginRequest): Observable<AuthResponse> {
    return this.http
      .post<AuthResponse>(`${this.baseUrl}/google`, request)
      .pipe(tap((response) => this.storeSession(response)));
  }

  login(request: LoginRequest): Observable<AuthResponse> {
    return this.http
      .post<AuthResponse>(`${this.baseUrl}/login`, request)
      .pipe(tap((response) => this.storeSession(response)));
  }

  /** Pede o link de redefinição. A API responde sempre a mesma mensagem
   * genérica, exista ou não a conta. */
  forgotPassword(request: ForgotPasswordRequest): Observable<MessageResponse> {
    return this.http.post<MessageResponse>(`${this.baseUrl}/forgot-password`, request);
  }

  /** Redefine a senha com o token do link. Não loga automaticamente. */
  resetPassword(request: ResetPasswordRequest): Observable<MessageResponse> {
    return this.http.post<MessageResponse>(`${this.baseUrl}/reset-password`, request);
  }

  /** Atualiza o retrato local do usuário (nome/e-mail/placesCount vindos
   * de GET /me ou PATCH /me) sem mexer no token. */
  updateUser(patch: Partial<UserResponse>): void {
    const current = this.user();
    if (!current) return;
    const next = { ...current, ...patch };
    this.user.set(next);
    try {
      localStorage.setItem(USER_KEY, JSON.stringify(next));
    } catch {
      // Sem localStorage: vale só nesta sessão.
    }
  }

  logout(): void {
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(EXPIRES_KEY);
    this.tokenSignal.set(null);
    this.user.set(null);
  }

  private storeSession(response: AuthResponse): void {
    localStorage.setItem(TOKEN_KEY, response.token);
    localStorage.setItem(USER_KEY, JSON.stringify(response.user));
    localStorage.setItem(EXPIRES_KEY, response.expiresAt);
    this.tokenSignal.set(response.token);
    this.user.set(response.user);
  }

  private readStoredToken(): string | null {
    const token = localStorage.getItem(TOKEN_KEY);
    const expiresAt = localStorage.getItem(EXPIRES_KEY);
    if (!token) return null;
    if (expiresAt && new Date(expiresAt).getTime() <= Date.now()) {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
      localStorage.removeItem(EXPIRES_KEY);
      return null;
    }
    return token;
  }

  private readStoredUser(): UserResponse | null {
    try {
      const raw = localStorage.getItem(USER_KEY);
      return raw ? (JSON.parse(raw) as UserResponse) : null;
    } catch {
      return null;
    }
  }
}
