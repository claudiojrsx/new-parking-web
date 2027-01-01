/**
 * O pacote "leaflet" da Maré é o fork leaflet-rotate-map (Leaflet
 * 1.9.4 + rotação de bearing, BSD-2), instalado via alias no
 * package.json. Ele gira dentro do próprio Leaflet (tiles, arrastar
 * e pinos acompanham), diferente de girar o contêiner via CSS, que
 * deixou o mapa em branco no Galaxy em 01/01/2027.
 */
import 'leaflet';

declare module 'leaflet' {
  interface MapOptions {
    /** Habilita a rotação do mapa (setBearing/getBearing). */
    rotate?: boolean;
  }

  interface Map {
    /** Bearing atual em graus (0 = norte pra cima). */
    getBearing(): number;
    /** Gira o mapa; negativo = anti-horário (heading-up usa -rumo). */
    setBearing(theta: number): void;
  }
}
