import { Component, OnDestroy, OnInit, computed, inject, input, signal } from '@angular/core';
import { Subscription } from 'rxjs';
import { WeatherService } from '../../core/weather.service';
import { PlaceWeatherResponse } from '../../shared/models';
import {
  WeatherCondition,
  cardinalDirection,
  formatInteger,
  formatOneDecimal,
  observedAtLabel,
  seaStateLabel,
  weatherCondition,
} from '../../shared/weather';

type WeatherSectionState = 'loading' | 'ready' | 'hidden';

interface WeatherStat {
  label: string;
  value: string;
}

/**
 * Seção "Clima e mar agora" do detalhe público — SÓ quiosque de praia
 * (o parking-detail só renderiza para type === 'beachKiosk'; estaciona-
 * mento e bar nem chamam o endpoint).
 *
 * Carrega preguiçoso depois do detalhe, sem travar a página: skeleton
 * discreto no tamanho aproximado da seção e, em qualquer erro (503 da
 * fonte, rede, timeout), a seção some em silêncio — sem mensagem de
 * erro e sem quebrar o resto. Campo null omite só aquele item; marine
 * null mostra só o clima e weather null mostra só o mar; os dois null
 * (ou sem nenhum dado exibível) também some.
 *
 * O rodapé traz o horário da observação (America/Sao_Paulo) e a
 * atribuição "Dados: Open-Meteo (CC BY 4.0)" com link — exigência da
 * licença da fonte, não remover.
 */
@Component({
  selector: 'app-weather-section',
  templateUrl: './weather-section.html',
  styleUrl: './weather-section.css',
})
export class WeatherSection implements OnInit, OnDestroy {
  private readonly weatherService = inject(WeatherService);
  private subscription: Subscription | null = null;

  readonly lotId = input.required<string>();
  /** Mar só no quiosque; previsão vale para todos os tipos. */
  readonly isBeachKiosk = input(false);
  readonly latitude = input<number | null>(null);
  readonly longitude = input<number | null>(null);

  readonly state = signal<WeatherSectionState>('loading');
  readonly data = signal<PlaceWeatherResponse | null>(null);

  /** Condição traduzida do código WMO; null = sem rótulo/ícone. */
  readonly condition = computed<WeatherCondition | null>(() => {
    const weather = this.data()?.weather;
    return weather ? weatherCondition(weather.weatherCode, weather.isDay) : null;
  });

  /** Temperatura grande "28,4"; null = sem bloco de temperatura. */
  readonly temperature = computed(() =>
    formatOneDecimal(this.data()?.weather?.temperatureC ?? null),
  );

  /** Altura da onda "0,8"; null = sem bloco do mar. */
  readonly waveHeight = computed(() =>
    formatOneDecimal(this.data()?.marine?.waveHeightMeters ?? null),
  );

  /** "Mar calmo/moderado/agitado/bem agitado" (critério em shared/weather). */
  readonly seaLabel = computed(() =>
    seaStateLabel(this.data()?.marine?.waveHeightMeters ?? null),
  );

  /** Itens pequenos (sensação, umidade, vento, onda…); null sai da lista. */
  readonly stats = computed<WeatherStat[]>(() => {
    const data = this.data();
    if (!data) return [];
    const stats: WeatherStat[] = [];
    const weather = data.weather;
    const marine = data.marine;

    const apparent = formatOneDecimal(weather?.apparentTemperatureC ?? null);
    if (apparent) stats.push({ label: 'Sensação térmica', value: `${apparent} °C` });

    const humidity = formatInteger(weather?.relativeHumidityPercent ?? null);
    if (humidity) stats.push({ label: 'Umidade do ar', value: `${humidity}%` });

    const wind = formatInteger(weather?.windSpeedKmh ?? null);
    if (wind) {
      const from = cardinalDirection(weather?.windDirectionDegrees ?? null);
      stats.push({
        label: 'Vento',
        value: from ? `${wind} km/h de ${from}` : `${wind} km/h`,
      });
    }

    const gusts = formatInteger(weather?.windGustsKmh ?? null);
    if (gusts) stats.push({ label: 'Rajadas de vento', value: `${gusts} km/h` });

    const period = formatOneDecimal(marine?.wavePeriodSeconds ?? null);
    if (period) stats.push({ label: 'Período da onda', value: `${period} s` });

    const waveFrom = cardinalDirection(marine?.waveDirectionDegrees ?? null);
    if (waveFrom) stats.push({ label: 'Direção da onda', value: `de ${waveFrom}` });

    const seaTemperature = formatOneDecimal(marine?.seaSurfaceTemperatureC ?? null);
    if (seaTemperature)
      stats.push({ label: 'Temperatura da água', value: `${seaTemperature} °C` });

    return stats;
  });

  /** Previsão hoje + 2 dias formatada; vazia = sem grade. */
  readonly forecast = computed(() => {
    const days = this.data()?.dailyForecast ?? [];
    return days.map((day, index) => {
      const [year, month, dayOfMonth] = day.date.split('-').map(Number);
      const date = new Date(year, (month ?? 1) - 1, dayOfMonth ?? 1);
      const weekday = new Intl.DateTimeFormat('pt-BR', { weekday: 'short' })
        .format(date).replace('.', '');
      const label = index === 0 ? 'Hoje' : index === 1 ? 'Amanhã' : weekday;
      const min = formatInteger(day.temperatureMinC);
      const max = formatInteger(day.temperatureMaxC);
      const rain = formatInteger(day.precipitationProbabilityPercent);
      const wind = formatInteger(day.windSpeedMaxKmh);
      return {
        date: day.date,
        label,
        dateLabel: `${String(dayOfMonth).padStart(2, '0')}/${String(month).padStart(2, '0')}`,
        condition: weatherCondition(day.weatherCode, true)?.label ?? null,
        icon: weatherCondition(day.weatherCode, true)?.icon ?? null,
        temperatures: min && max ? `${min}° – ${max}°` : max ? `máx ${max}°` : min ? `mín ${min}°` : null,
        rain: rain ? `Chuva ${rain}%` : null,
        wind: wind ? `Vento até ${wind} km/h` : null,
      };
    });
  });

  /** "28/12 às 11:15" no fuso de Brasília; null = omite o horário. */
  readonly observedLabel = computed(() => {
    const observedAtUtc = this.data()?.observedAtUtc;
    return observedAtUtc ? observedAtLabel(observedAtUtc) : null;
  });

  ngOnInit(): void {
    this.subscription = this.weatherService.getWeather(this.lotId()).subscribe({
      next: (response) => {
        // API sem previsão (limite da fonte no IP do servidor):
        // completa direto do navegador, mantendo o mar do quiosque.
        if ((response.dailyForecast?.length ?? 0) === 0) {
          this.loadDirect(response);
          return;
        }
        this.show(response);
      },
      // 503/rede: tenta direto do navegador antes de sumir.
      error: () => this.loadDirect(null),
    });
  }

  private loadDirect(fromApi: PlaceWeatherResponse | null): void {
    const latitude = this.latitude();
    const longitude = this.longitude();
    if (latitude === null || longitude === null) {
      if (fromApi) this.show(fromApi);
      else this.state.set('hidden');
      return;
    }
    this.subscription?.unsubscribe();
    this.subscription = this.weatherService
      .getWeatherDirect(latitude, longitude)
      .subscribe({
        next: (direct) =>
          this.show(
            fromApi
              ? {
                  ...direct,
                  marine: fromApi.marine,
                  weather: direct.weather ?? fromApi.weather,
                }
              : direct,
          ),
        error: () => {
          if (fromApi) this.show(fromApi);
          else this.state.set('hidden');
        },
      });
  }

  private show(response: PlaceWeatherResponse): void {
    this.data.set(response);
    const hasSomething =
      this.temperature() !== null ||
      this.condition() !== null ||
      this.waveHeight() !== null ||
      this.stats().length > 0 ||
      this.forecast().length > 0;
    this.state.set(hasSomething ? 'ready' : 'hidden');
  }

  ngOnDestroy(): void {
    this.subscription?.unsubscribe();
  }
}
