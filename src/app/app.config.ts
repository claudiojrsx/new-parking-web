import { provideHttpClient, withInterceptors } from '@angular/common/http';
import {
  ApplicationConfig,
  LOCALE_ID,
  provideBrowserGlobalErrorListeners,
  provideZonelessChangeDetection,
} from '@angular/core';
import { provideRouter } from '@angular/router';
import { registerLocaleData } from '@angular/common';
import localePt from '@angular/common/locales/pt';
import { provideServiceWorker } from '@angular/service-worker';
import { routes } from './app.routes';
import { authInterceptor } from './core/auth.interceptor';
import { environment } from '../environments/environment';

registerLocaleData(localePt);

export const appConfig: ApplicationConfig = {
  providers: [
    // Zoneless: sem Zone.js vigiando tudo; quem avisa a tela é o signal
    // que mudou. O app já nasceu em signals e sem o polyfill do zone.js;
    // deixar explícito aqui trava a intenção (31/12/2026).
    provideZonelessChangeDetection(),
    provideBrowserGlobalErrorListeners(),
    provideRouter(routes),
    provideHttpClient(withInterceptors([authInterceptor])),
    { provide: LOCALE_ID, useValue: 'pt-BR' },
    // Service worker só no build de produção: no ng serve de
    // desenvolvimento ele fica desligado (cache atrapalharia o dev).
    // O script é o mare-sw.js (public/): ele importa o ngsw-worker.js
    // (cache/PWA e atualizações, como sempre) e acrescenta a
    // exibição/toque dos avisos push, que o ngsw sozinho não faz com
    // o payload plano da API. Ver o cabeçalho do mare-sw.js.
    provideServiceWorker('mare-sw.js', {
      enabled: environment.production,
      registrationStrategy: 'registerWhenStable:30000',
      // Sempre revalidar mare-sw.js e o ngsw-worker.js importado:
      // nenhum dos dois pode ficar preso em cache HTTP antigo.
      updateViaCache: 'none',
    }),
  ],
};
