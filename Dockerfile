# Parking front (Angular + PWA) — imagem de produção.
# Build a partir da raiz do front:  docker build -t parking-front .
# Quem faz o proxy /auth, /parking-lots, /public e /uploads para a API
# é o Caddy do pacote parking-deploy (mesma origem, sem CORS).
# Em desenvolvimento nada muda: npm start / npm run start:pwa.

FROM node:22-alpine AS build
WORKDIR /app

# Instala dependências primeiro para aproveitar o cache de camadas.
COPY package.json package-lock.json ./
RUN npm ci

COPY . .
RUN npm run build

FROM nginx:1.27-alpine AS runtime
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist/parking-frontend/browser /usr/share/nginx/html
EXPOSE 80
