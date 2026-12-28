export const environment = {
  production: false,
  /**
   * Vazio de propósito em desenvolvimento: as chamadas vão para caminhos
   * relativos (/auth, /parking-lots, /public, /me, /uploads, /admin-api, /hubs) e o proxy do
   * servidor de dev (proxy.conf.json) repassa para a API em
   * http://localhost:5096. Assim um túnel só (ex.: ngrok no front)
   * expõe a aplicação inteira, sem CORS e sem trocar URL.
   */
  apiUrl: '',
};
