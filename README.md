# Maré — Front-end

> **Marca:** o produto se chama **Maré** — *Veja como a cidade está agora* (antes, Parking). Internamente o código mantém os nomes históricos Parking (projetos, rotas `/parking-lots`, tabelas, pastas e zips) de propósito, para não quebrar banco nem instalações existentes; renomear o código é etapa separada e opcional.

Front-end Angular do **Maré**, plataforma de locais para várias cidades —
**estacionamentos, quiosques de praia, bares, pizzarias, cafés, sorveterias, padarias e estúdios de beleza**: **busca pública com mapa**
na página inicial (sem login, com abas por tipo), **página pública
compartilhável** de cada local (`/local/:id`, com **galeria de fotos** em
carrossel e badge **"Aberto agora"**; o alias legado `/estacionamento/:id`
continua funcionando) e **área do dono** com cadastro/login, **recuperação
de senha**, CRUD dos locais (**Meus locais**), controle de vagas livres
(estacionamento), do **movimento agora** e do **cardápio/serviços** (demais tipos),
**câmeras ao vivo** (qualquer tipo), **cupons** com validação no balcão
(qualquer tipo), **métricas** e **avaliações** (moderação). Local novo
**aguarda aprovação** da administração antes de entrar no ar (selo
**Local verificado** no público), e quem é admin tem o **painel
`/admin`** (ver seção Aprovação de locais e administração). Na criação
da conta a pessoa escolhe **Sou visitante** (conta na hora, sem análise)
ou **Tenho um estabelecimento** (informa o local e passa por uma análise
rápida do admin antes de poder cadastrar locais — visitante também pode
pedir depois, na mesma conta; ver seção Visitante ou dono). A **conta é
opcional e uma só** para visitante e dono: sem conta, visitante pesquisa,
favorita, avalia e pega cupom guardando tudo no aparelho; com conta,
**cupons, favoritos e avaliações** seguem a pessoa em qualquer aparelho
(ver seção Conta do visitante). O header é responsivo: no celular, os links
vão para um menu hambúrguer acessível. Consome a API do Maré (backend .NET, na pasta
onde você extraiu o zip do backend).

## Stack

- **Angular 21** (standalone components, signals, formulários reativos, TypeScript strict)
- **PWA instalável** (`@angular/service-worker` + manifest): ícone na tela
  inicial e tela cheia no celular; offline só a casca do app, dados sempre da
  rede (ver seção PWA no fim deste README).
- **hls.js** para o vídeo ao vivo das câmeras onde o navegador não toca HLS
  nativamente (Safari toca nativo) — carregado **sob demanda**, fora do bundle
  inicial (ver seção Câmeras).
- **qrcode** para gerar o QR do cupom **no aparelho** (data URL local, nenhum
  serviço externo vê o código); a leitura do QR pelo dono usa o
  `BarcodeDetector` nativo do navegador quando existe (sem lib pesada).
- **@microsoft/signalr** (cliente oficial) para o **tempo real** logado:
  sino, reservas e pontos atualizam sozinhos via hub `/hubs/realtime`,
  carregado sob demanda só depois do login (ver seção Tempo real).
- **Leaflet + OpenStreetMap** no mapa público: sem chave de API (os tiles vêm do
  OpenStreetMap, então o mapa precisa de internet para carregar as imagens; a atribuição
  ao OpenStreetMap fica visível no canto do mapa).
- **Node.js**: `^20.19.0 || ^22.12.0 || >=24` — com nvm-windows, use a **v22.15.0**
  (`nvm use 22.15.0`). A v20.18.3 fica um pouco abaixo do mínimo do Angular 21.
- Sem biblioteca de UI: CSS próprio e mobile-first, com design system em variáveis
  (`src/styles.css`): tema claro elegante — azul-petróleo profundo + champanhe sobre
  neutros frios, topbar azul-marinho com linha champanhe, fonte Inter (Google Fonts,
  com fallback), microinterações discretas e respeito a `prefers-reduced-motion`.

## Como rodar (sequência exata)

1. **Backend primeiro**: na pasta do backend, siga o README dele e deixe a API rodando
   no perfil `http`, em **http://localhost:5096** (o CORS dela já libera
   `http://localhost:4200`).
2. Nesta pasta, com o Node na versão certa:

```bash
npm install
npm start        # ng serve, em http://localhost:4200
```

3. Abra **http://localhost:4200** — cai direto na **busca pública com mapa**, sem login.
   O local que você já cadastrou aparece na lista e no mapa **se estiver
   aprovado (no ar)** — cadastro novo aguarda aprovação (status em
   Meus locais; admin aprova em `/admin`). Se o pino dele cair no lugar errado, edite o cadastro (em Meus
   locais) e arraste o pino do seletor de localização até a entrada certa.
4. Para entrar ou criar conta, clique em **Entrar**/**Criar conta** no topo
   (ou vá a `/login` / `/register`) — a mesma conta serve visitante e dono.
   Criar conta começa escolhendo **Sou visitante** ou **Tenho um
   estabelecimento** (`/register?tipo=dono` já abre no cartão de dono).
   Depois de entrar, quem pode criar locais ou já tem locais cai em
   **Meus locais**; visitante e dono em análise/recusado caem na **Conta**
   (onde o status da solicitação fica visível) — ou de volta para onde
   estava, quando veio de um convite. O token JWT fica no `localStorage`.

Build de produção:

```bash
npm run build    # gera dist/parking-frontend
```

## O que a busca pública faz

- **Abas de tipo** no topo — **Todos · Estacionamentos · Quiosques ·
  Comer e beber · Beleza** (acessíveis por teclado, sincronizadas com a
  busca e com a URL). Dentro de **Comer e beber** há chips de subfiltro
  (**Todos · Bares · Pizzarias · Cafés · Sorveterias · Padarias**): o grupo inteiro é
  `/?tipo=comer-e-beber` (a API recebe
  `type=bar,pizzeria,cafe,iceCreamShop`) e o subfiltro é
  `/?tipo=bar|pizzeria|cafe|iceCreamShop` — link antigo `/?tipo=bar`
  continua abrindo direto nos bares, já com a aba do grupo e o chip
  certos; Beleza é `/?tipo=beautyStudio`. Trocar de aba/subfiltro poda os
  filtros que o tipo não tem (ex.: "só com vagas" só existe em
  Estacionamentos; as comodidades do filtro são as do tipo/subfiltro, no
  grupo sem subfiltro vale a união dos 4 tipos e em Todos a de todas).
- Mapa com pinos por tipo — **P** azul-petróleo (estacionamento; cinza =
  sem vagas), **Q** champanhe escuro (quiosque), **B** azul-marinho (bar),
  **Pz** terracota (pizzaria), **C** marrom (café), **S** rosa framboesa
  (sorveteria), **E** ameixa (estúdio de beleza), anel champanhe no
  selecionado, com **legenda** discreta sob o mapa — e
  lista sincronizada: clicar no card centraliza o mapa e abre o popup
  (adaptado ao tipo); clicar no pino destaca o card.
  **Pinos sob demanda** (performance): o mapa começa limpo e os pinos só
  aparecem depois que a pessoa pesquisa, aplica filtro/aba ou usa a
  localização. Ao filtrar/buscar, o mapa **voa para a posição atual da
  pessoa** com zoom de bairro (sem localização, mantém o centro e só
  corrige zoom afastado demais — nunca enquadra o país inteiro).
  **Arrastar/zoom atualiza os pinos do recorte automaticamente** ao
  terminar o movimento (sem botão "Buscar nesta área"); teto de **60
  pinos**, priorizando os mais próximos do centro da vista, com aviso
  honesto de quantos estão na área e quantos há na busca. A lista/cards
  não recorta com o mapa: segue ordenada pela distância da pessoa. Limpar
  filtros volta ao mapa limpo. No **celular (≤860px)** a busca é
  mapa-primeiro: mapa alto (58dvh) logo após busca/abas e **card do local
  sobreposto** na parte de baixo do mapa ao tocar num pino (o primeiro
  resultado já entra em destaque após pesquisar), com foto, aberto agora,
  distância, movimento, favorito e Ver detalhes; a lista rola abaixo.
- Filtros ligados à API pública: busca por texto (nome/endereço/bairro), bairro, raio
  (Todos/1/2/5/10 km), **ordenação** (mais perto, menor/maior preço —
  primeira hora no estacionamento, **faixa de preço $–$$$$** em
  quiosque/bar, com o rótulo adaptado à aba —, **melhor avaliados** ou nome),
  "só com vagas" (aba Estacionamentos), **"só abertos agora"** (pelo horário
  cadastrado; sem horário, o local fica fora desse filtro), **"só favoritos"**
  (os guardados neste aparelho, com a contagem; filtro local, combinável com os
  demais — lista e pinos recortam juntos), **"só com cupom"** (campanha
  ativa, pela API) e **comodidades**
  em chips selecionáveis (as do tipo da aba; em Todos, a união — marcar
  várias exige todas).
  A área de filtros é organizada em linhas agrupadas: busca em destaque +
  **Usar minha localização**, selects de refino (bairro/raio/nota/ordenação)
  em grade alinhada, atalhos liga/desliga em pílulas e comodidades em bloco
  próprio separado. **Limpar filtros** aparece na própria área quando há
  filtro ativo, com a contagem, e zera tudo, inclusive comodidades e
  ordenação. Sem localização,
  as distâncias e o raio são a
  partir do **centro do mapa**; o botão **Usar minha localização** pede a permissão do
  navegador e passa a medir a partir de você (em `localhost` isso funciona; se você
  negar, a busca continua normalmente a partir do centro do mapa).
- Cada card mostra a **foto de capa** (com **selo do tipo** e selo da quantidade de fotos da galeria, quando há mais de uma),
  o **coração de favoritar** sobre a foto (favoritar não navega; o popup do pino
  também tem coração), badge **"Aberto agora · fecha às…"** /
  **"Fechado · abre…"** (calculado pela API em America/Sao_Paulo; sem horário
  cadastrado, sem badge), selo **"Tem cupom"** quando há campanha ativa e
  até 4 **chips de comodidades**
  (o restante vira "+N") — e leva para a **página do local**. Estacionamento
  mostra vagas e preços; quiosque/bar mostram **faixa de preço** ($–$$$$, ou
  "Preço não informado"), **movimento agora** (Tranquilo/Moderado/Cheio +
  horário da atualização, quando informado), descrição curta e até 3 **tags**
  (+N). Clicar num pino destaca o card e abre um popup com o status e
  **Ver detalhes**. Os cards do painel do dono mostram o mesmo badge; sem foto,
  aparece um placeholder no tema (gradiente azul-petróleo/champanhe com a marca "P").

## Tipos de local (multi-tipo)

O nome **Maré** continua sendo a marca; o local cadastrado pode ser
**estacionamento** (`parking`), **quiosque de praia** (`beachKiosk`),
**bar** (`bar`), **pizzaria** (`pizzeria`), **café** (`cafe`),
**sorveteria** (`iceCreamShop`) ou **estúdio de beleza**
(`beautyStudio`). O tipo é escolhido no cadastro — a tela **Novo local**
começa nos sete cartões de tipo (e o pedido de acesso de dono novo
também oferece sorveteria) — e **não pode ser alterado** na edição (a
tela mostra o tipo travado). Na busca, as abas são **Todos ·
Estacionamentos · Quiosques · Comer e beber · Beleza**, com chips de
subfiltro dentro do grupo (no celular as fileiras rolam na horizontal
por dentro, sem rolagem horizontal da página, e a aba ativa é trazida
para a vista; `?tipo=` sincroniza com a URL — ver "O que a busca
pública faz"). Pinos: **P** petróleo, **Q** champanhe escuro, **B**
azul-marinho, **Pz** terracota, **C** marrom, **S** rosa framboesa e
**E** ameixa, com legenda sob o mapa.

- **Estacionamento**: como sempre — tabela de preços, total/vagas livres e
  controle de vagas +/- em **Meus locais**.
- **Demais tipos** (quiosque, bar, pizzaria, café, sorveteria, estúdio de beleza):
  sem tabela de preços nem vagas. No lugar, **faixa de
  preço** ($ a $$$$, ou não informado), **movimento agora**
  (Tranquilo/Moderado/Cheio, ou não informado) com **controle rápido em um
  toque** no card de Meus locais (otimista, com rollback em erro), além de
  **descrição** (até 600 caracteres) e **tags** (até 8, de 2 a 30
  caracteres; editor com adicionar/remover) — descrição e tags valem para
  todos os tipos.
- **Comodidades por tipo**: estacionamento tem as 8 de sempre (coberto,
  câmeras, manobrista, aceita moto, carregador elétrico, acessível, Pix,
  cartão); quiosque tem atendimento na areia, ducha, Wi-Fi, música ao vivo,
  área externa, pet friendly, espaço kids, acessível, Pix e cartão; bar tem
  Wi-Fi, música ao vivo, área externa, pet friendly, espaço kids, TV com
  jogos, acessível, Pix e cartão; pizzaria tem delivery, rodízio, forno a
  lenha, Wi-Fi, área externa, pet friendly, espaço kids, acessível, Pix e
  cartão; café tem Wi-Fi, bom para trabalhar, pet friendly, área externa,
  espaço kids, acessível, Pix e cartão; sorveteria tem self-service,
  açaí, delivery, área externa, pet friendly, espaço kids, acessível,
  Wi-Fi, Pix e cartão; estúdio de beleza tem agendamento
  online, estacionamento no local, acessível, Wi-Fi, Pix e cartão. Ícones
  SVG inline no padrão do app.
- Galeria de fotos, horários/aberto agora, avaliações, favoritos e
  métricas funcionam igual nos sete tipos. Tipos, rótulos, pinos e chips
  vivem em `src/app/shared/place-type.ts`.

## Página do local (compartilhável)

`/local/:id`, sem login — é o link para mandar no WhatsApp, por exemplo
(o alias legado `/estacionamento/:id` abre a mesma página, e o
compartilhar sempre gera o link genérico `/local/:id`).
Mostra a **galeria de fotos** em carrossel no topo (swipe no celular, setas e
indicadores no desktop, contador 1/5, setas do teclado e **lightbox** em tela
cheia ao tocar na foto), badge aberto/fechado com o horário de hoje,
selo do tipo, descrição e tags, preços e vagas no estacionamento (e quando
foram atualizadas) ou faixa de preço e movimento agora em quiosque/bar,
**comodidades** do tipo (lista completa em
chips com ícone), endereço (com **CEP**, quando cadastrado), **mini-mapa** com o pino,
**horários da semana** (segunda a domingo, hoje destacado) e os botões **Como
chegar** (Google Maps), **WhatsApp**, **Ligar** e **Favoritar/Favoritado**. **Compartilhar** usa a Web Share
API do celular quando existe, com **Copiar link** (feedback "Link copiado") e
**Enviar no WhatsApp** como alternativas. O título da aba vira o nome do
local. Link de local inexistente/inativo mostra uma mensagem
amigável com volta para a busca.

As meta tags do `index.html` são genéricas da Maré (description/Open Graph,
arte `og-image.png` 1200×630). A prévia personalizada por local ao colar o
link (nome, descrição e foto no card do WhatsApp/Instagram) é feita pelo
Worker em `worker/` (Cloudflare, `run_worker_first` só em `/local/*` e
`/estacionamento/*`): robô de prévia recebe o `index.html` com as tags do
local, buscado na API pública (não aprovado não vaza; falha cai na arte
genérica; cache de 5 min no edge). Navegador de verdade recebe o SPA
intacto, sem chamada à API. Teste local: `node --test worker/og.test.mjs`
e `npx wrangler dev --var MARE_API_ORIGIN:http://127.0.0.1:8800` com uma
API de mentira na porta 8800.
- Estados de carregamento, lista vazia (com limpar filtros) e erro (com tentar de novo).

## Cadastro com seletor de localização

No passo 1 do formulário (novo e edição), a localização é marcada num **mapa
clicável**: toque/clique no mapa ou arraste o pino para onde fica o
local. Latitude/longitude continuam existindo, recolhidas em
"Ajustar coordenadas manualmente" — editar os números também move o pino.

- **Buscar endereço no mapa**: usa o endereço + bairro preenchidos e procura no
  Nominatim/OpenStreetMap, em qualquer cidade do Brasil (a consulta prefere
  resultados perto do pino atual, sem viés fixo de cidade). Precisa de
  internet. A busca só acontece no clique do botão — nada é enviado enquanto
  você digita — e o endereço digitado vai para o serviço do OpenStreetMap
  nessa consulta. Se não encontrar, confira rua/número/bairro/cidade ou
  marque direto no mapa.
- **Usar minha localização**: pede a permissão do navegador e coloca o pino onde
  você está (útil cadastrando no próprio local). Negar não trava nada.
- Cadastro novo abre num ponto padrão do mapa; edição abre centrado nas coordenadas
  já salvas. O payload para a API não muda (latitude/longitude como antes).

## Busca por CEP no cadastro

No passo 1 do formulário (os três tipos de local), antes do endereço, há o
campo **CEP** (opcional, máscara `00000-000` enquanto digita). Ao completar
os 8 dígitos — ou clicando em **Buscar CEP** — o front consulta o endereço e:

- preenche **logradouro** e **bairro**; o **número já digitado** no endereço
  é preservado (sem número, o cursor vai para o endereço para completar);
- mostra um aviso discreto **"CEP localizado: rua, bairro, Cidade/UF"** —
  cidade/UF não têm campo próprio no cadastro, então entram nesse aviso e na
  consulta ao mapa;
- posiciona o **pino** reaproveitando a busca de endereço no
  Nominatim/OpenStreetMap (logradouro + bairro + cidade + UF + Brasil, só
  resultado no Brasil). Se o mapa não encontrar, os campos ficam preenchidos
  e o aviso pede para arrastar o pino;
- **CEP geral** (cidade inteira, sem logradouro): não apaga o endereço
  digitado, avisa para completar rua e número e coloca o pino de forma
  aproximada na cidade.

A consulta usa serviços públicos e **gratuitos, sem chave de API**:
**ViaCEP** (`https://viacep.com.br/ws/{cep}/json/`) como principal e
**BrasilAPI** (`https://brasilapi.com.br/api/cep/v2/{cep}`) como fallback
quando o ViaCEP falha (rede, timeout de ~8s ou erro HTTP). A chamada é feita
direto do navegador com `fetch` nativo — **só o CEP sai para o serviço**,
sem token de login nem nenhum outro dado do cadastro. O mesmo CEP não é
consultado duas vezes seguidas pela busca automática (o botão reconsulta), e
editar endereço/bairro depois da busca nunca dispara nova consulta: a edição
manual prevalece.

Limites honestos: são serviços de terceiros, podem cair ou limitar consultas
— nesse caso nada é apagado e dá para preencher na mão ou tentar de novo.
**CEP não encontrado** (ViaCEP responde `{"erro": "true"}`; BrasilAPI,
404) também mantém tudo o que foi digitado. As bases dos dois serviços podem
divergir ou estar desatualizadas em relação aos Correios, e o CEP nunca traz
o número do imóvel: confira rua, número, bairro e pino antes de salvar. O
CEP salvo vai normalizado (`postalCode: "00000-000"`, ou `null` se vazio;
preenchido incompleto bloqueia o salvar) e aparece junto ao endereço na
página pública do local. A lógica fica em `src/app/shared/postal-code.ts`.

## Horário de funcionamento

No passo 1 do formulário (novo e edição) há a seção **Horário de funcionamento**,
com três grupos — **Segunda a sexta**, **Sábado** e **Domingo** — cada um
**personalizado** (abre/fecha), **24 horas** ou **fechado**. Ao salvar, os grupos
expandem para os 7 dias que a API guarda. Fecha antes de abrir vale como **virada
de madrugada** (abre 18:00, fecha 02:00). Desmarcar **Informar horário** remove o
horário (o local continua na busca, só sem badge de aberto/fechado).

Se um horário salvo tiver dias úteis diferentes entre si (ex.: editado direto pela
API), a seção avisa: sem mexer nela, o horário original é reenviado como está;
alterando qualquer grupo, o horário de "Segunda a sexta" passa a valer para todos
os dias úteis. O antigo campo de texto livre ("Seg a sáb, 7h às 22h") saiu do
formulário — quem manda agora é o horário estruturado.

## Comodidades

No passo 1 do formulário (novo e edição) há a seção **Comodidades**: chips
alternáveis dos itens do tipo do local (ver "Tipos de local" acima). Ao
salvar, o conjunto marcado vai no payload como códigos (`covered`, `pix`,
`wifi`...); desmarcar tudo limpa as comodidades. Na busca pública, os
chips do tipo da aba viram **filtro** (marcar várias exige todas; em
Todos, a união). Cards da busca e do painel do dono mostram até 4 chips +
"+N"; a página do local mostra a lista completa. Catálogo, rótulos,
ícones e listas por tipo vivem em `src/app/shared/amenities.ts`.

## Galeria de fotos

No passo 1 do formulário (novo e edição) há a seção **Fotos do
local**: grade de miniaturas com até **8 fotos**, contador
"x de 8", selo **Capa** na primeira (é ela que aparece na busca e nos
cards), botões de mover (setas), **definir como capa** (estrela) e remover.
Dá para adicionar **várias de uma vez** pelo seletor de arquivos ou
**arrastando** para a seção. Formatos: **JPEG, PNG ou WebP, até 5 MB cada**
— o front valida tipo, tamanho e o teto na hora da escolha e a API valida
de novo no upload.

Tudo é aplicado **ao salvar**: no cadastro, o local é criado e as
fotos sobem logo em seguida; na edição, salvar aplica remoções, uploads e
a nova ordem. Se algo falhar, o cadastro **não se perde**: a tela avisa,
recarrega a galeria do servidor sem perder os arquivos ainda não enviados
e fica aberta já editando o registro salvo, para tentar de novo sem
duplicar upload. As fotos ficam no backend
(`wwwroot/uploads/parking-lots/...`) e as URLs que a API devolve são
caminhos relativos (`/uploads/...`); o front monta a URL absoluta a partir
do `apiUrl` do environment — nada de localhost cravado em componente. Na
página pública, a galeria vira o **carrossel** com lightbox descrito acima;
no PWA, as fotos já vistas ficam em cache (`/uploads/**`, 30 dias).

## Rotas

| Rota | Tela |
|---|---|
| `/` | **Busca pública com mapa** (sem login; `?tipo=parking\|beachKiosk\|bar\|pizzeria\|cafe\|beautyStudio` abre na aba do tipo; `?hoje=1` abre com o filtro **Acontecendo hoje** ligado) |
| `/local/:id` | **Página pública do local** (compartilhável, sem login) |
| `/estacionamento/:id` | Alias legado da página do local |
| `/favoritos` | **Favoritos** (conta logado, aparelho deslogado; ordenação recentes/nome) |
| `/meus-cupons` | **Meus cupons** (conta ∪ aparelho logado; QR/código + status conferido na API) |
| `/login` | Entrar (visitante ou dono; aceita `?returnUrl=` interno) |
| `/register` | Criar conta (**Sou visitante** na hora ou **Tenho um estabelecimento** com análise; aceita `?returnUrl=` interno e `?tipo=dono`) |
| `/conta` | **Minha conta** (só logado: perfil, **Meu estabelecimento**/acesso de dono, **Avisos**/preferências, senha, atalhos, exportar, excluir) |
| `/avisos` | **Central de avisos** (só logado: cupons, eventos, movimento/vagas, pontos, reservas e decisões da conta; sino no header) |
| `/meus-pontos` | **Meus pontos** (só logado: saldo, progresso, recompensas para trocar e histórico de fidelidade) |
| `/minhas-reservas` | **Minhas reservas** (só logado: próximas e histórico de mesa/vaga, status, motivo e cancelar) |
| `/minhas-avaliacoes` | **Minhas avaliações** da conta (só logado: editar/apagar) |
| `/privacidade` | **Privacidade** em linguagem clara (pública) |
| `/esqueci-minha-senha` | Pedir o link de redefinição de senha |
| `/redefinir-senha?token=...` | Criar nova senha a partir do link do e-mail |
| `/meus-locais`, `/metricas`, `/avaliacoes` | Meus locais (cards + vagas +/- ou movimento em um toque) |
| `/meus-estacionamentos` | Alias legado de Meus locais |
| `/meus-locais/:id/cardapio` | **Editor de cardápio/serviços** do local (estacionamento vê aviso) |
| `/meus-locais/:id/cameras` | **Editor de câmeras** do local (qualquer tipo) |
| `/meus-locais/:id/cupons` | **Editor de cupons** do local + validação no balcão (qualquer tipo) |
| `/meus-locais/:id/eventos` | **Editor da agenda de eventos** e happy hour do local (qualquer tipo) |
| `/meus-locais/:id/reservas` | **Reservas do local** (dono: liga/desliga + capacidade, fila de pendentes, filtros e decisões) |
| `/reservas-recebidas` | **Central de reservas do dono** (só logado: todos os locais numa tela, contadores, período/local/status/busca, decisões e badge de pendentes no menu) |
| `/parking-lots/new` | Novo local (só dono aprovado/admin; começa escolhendo o tipo; nasce aguardando aprovação) |
| `/parking-lots/:id/edit` | Editar local (tipo travado) |
| `/admin` | **Administração** (só `isAdmin`: visão geral, **solicitações de dono**, fila de aprovação de locais, locais, usuários — bloquear/desbloquear e **excluir conta** digitando o e-mail, com resumo do que vai embora) |
| `/admin/locais/:id/editar` | **Editar qualquer local** (só `isAdmin`; mesmo formulário do dono em modo admin, com banner do dono; salvar volta a `/admin?aba=places` com toast) |

As rotas logadas (`/conta`, `/avisos`, `/minhas-avaliacoes` e as do dono) são
protegidas por guard; sem token (ou com token expirado), cai no login com
`returnUrl` para voltar depois de entrar. `/admin` tem guard próprio:
deslogado cai no login com aviso; logado sem `isAdmin` (conferido no
`GET /me`) volta para a busca com aviso — e a API responde 403 em
`/admin-api` para não-admin de qualquer forma. Quem já está logado e abre
`/login` ou `/register` vai direto para `/conta`. As rotas de recuperação
de senha não têm guard de propósito: o link do e-mail precisa funcionar
mesmo com uma sessão aberta no navegador. Um 401 da API em rota autenticada
desloga e redireciona para o login; a busca pública não leva token — só as
escritas do visitante que aceitam conta (pegar cupom, avaliar) levam o JWT
quando logado, e um 401 ali repete a ação anônima uma vez em vez de travar
o visitante.

## URL da API

Configurada em `src/environments/environment.ts` (produção) e
`src/environments/environment.development.ts` (dev, via `fileReplacements` no
`angular.json`).

- **Dev (`npm start`): `apiUrl` vazio de propósito.** As chamadas vão
  relativas, na mesma origem do front, e o proxy do servidor de dev
  (`proxy.conf.json`, incluindo `/hubs` com WebSocket) repassa para a API em
  `http://localhost:5096`. É o que permite o túnel único do ngrok (no celular,
  `localhost` seria o próprio celular). Não mexa nisso para publicar.
- **Produção: `apiUrl` é a URL pública da API**, porque no combo gratuito o
  front (Cloudflare Pages) e a API (Render) ficam em domínios diferentes.
  O arquivo vem com um **placeholder óbvio**
  (`https://troque-aqui-a-url-da-api.onrender.com`) para você trocar pela URL
  real do Render antes de publicar — o comentário no próprio arquivo diz
  exatamente o que trocar. Todas as chamadas saem dessa URL: REST, hub de
  tempo real (`/hubs/realtime`) e fotos antigas em `/uploads/...`; foto nova
  já vem com URL absoluta do R2 e passa direto. A API precisa liberar a
  origem do front no CORS (ver capítulo da Cloudflare Pages no fim deste
  README e o guia geral de hospedagem).
- **`apiUrl` vazio em produção só** no deploy em VPS/Docker com reverse proxy
  na mesma origem, ou temporariamente no teste local do PWA
  (`npm run start:pwa`, que repassa para `localhost:5096`) — nesse caso volte
  a URL do Render antes de publicar, senão o site publicado chama a API no
  domínio errado. O `serve-pwa.mjs` avisa na subida se o build estiver com o
  placeholder.

## Estrutura

```
src/app/
  core/       AuthService, interceptor (Bearer só na própria API; em /public/
              só no claim de cupom e na avaliação; 401 desloga), guards,
              AccountService (/me) + AccountSyncService (perfil e migração
              pós-login), FavoritesService (aparelho/conta),
              ParkingLotsService (dono), PublicParkingService (busca pública),
              MenuService (cardápio do dono e público), CamerasService (câmeras do dono),
              CouponsService (cupons do dono/público + Meus cupons aparelho/conta),
              EventsService (agenda de eventos do dono e pública),
              NotificationsService (central de avisos + badge do sino),
              PushService (avisos push neste aparelho: SwPush + registro
              na API; exibição/toque no public/mare-sw.js),
              PointsService (saldo de fidelidade p/ menus e detalhe),
              ReservationsService (pedir reserva, Minhas reservas e
              decisões/configuração do dono),
              StudioBookingService (agenda do estúdio: grade pública,
              profissionais, jornada e bloqueios do dono),
              RealtimeService (hub SignalR /hubs/realtime: só logado,
              reconexão com backoff, eventos de aviso/reserva/pontos),
              AdminService (/admin-api + badge das filas de locais e de donos), ToastService (feedback flutuante global que some sozinho), ReviewsService,
              MetricsService, erro da API,
              PwaService (convite de instalação e aviso de atualização)
  shared/     models TypeScript espelhando os DTOs do backend, tipos de local
              (place-type.ts), aprovação/selo verificado (approval.ts),
              acesso de dono (owner-access.ts: status, selo, formulário e
              resumo da solicitação, compartilhados por cadastro/conta/
              Meus locais/admin),
              comodidades, card do local, selo/player de câmera
              (cameras.ts, camera-player.ts), cupons (coupons.ts: selo Tem cupom,
              QR local, rótulos), agenda (events.ts: categorias/ícones,
              selo Hoje/Agora, formatação), reservas (reservations.ts:
              mesa × vaga, selos de status, data/hora em São Paulo),
              pontos (points.ts: estrela,
              formatação pt-BR), busca por CEP (postal-code.ts:
              ViaCEP + fallback BrasilAPI), banners do PWA
  features/
    public-search/  busca pública com mapa Leaflet (rota /)
    parking-detail/ página pública compartilhável (rota /local/:id)
    auth/           login, register, forgot-password e reset-password
    parking-lots/   lista do dono (controle de disponibilidade) e formulário criar/editar
    menu-editor/    editor de cardápio do dono (quiosque/bar)
    camera-editor/  editor de câmeras do dono (qualquer tipo)
    coupon-editor/  editor de cupons do dono + validar no balcão (qualquer tipo)
    event-editor/   editor da agenda de eventos e happy hour (qualquer tipo)
    my-coupons/     Meus cupons (conta ∪ aparelho)
    my-points/      Meus pontos (saldo, recompensas, histórico)
    my-reservations/ Minhas reservas (próximas, histórico, cancelar)
    reservation-manager/ Reservas do local do dono (configuração + decisões)
    owner-reservations/ Central de reservas do dono (todos os locais)
    account/        página da conta (/conta, incl. preferências de avisos)
    notifications/  central de avisos (/avisos)
    my-reviews/     Minhas avaliações da conta (/minhas-avaliacoes)
    privacy/        privacidade em linguagem clara (/privacidade)
    metrics/        painel de métricas do dono
    admin/          painel da administração (/admin, só isAdmin)
    reviews/        moderação de avaliações do dono
    favorites/      favoritos (conta/aparelho)
```

## Contrato com a API

Espelha os DTOs reais de `Parking.Application/Dtos`:

- `GET /public/parking-lots?type=&search=&neighborhood=&latitude=&longitude=&radiusKm=&onlyAvailable=&onlyOpenNow=&amenities=&sort=&minRating=`
  → lista pública ordenada por distância (com coordenadas) ou por nome — ou
  pela ordenação pedida em `sort` (`distance`, `priceAsc`, `priceDesc`,
  `name`, `rating`) — com `type`, `distanceKm`, `description`, `priceLevel`,
  `liveStatus`/`liveStatusUpdatedAt`, `tags`, preços e disponibilidade
  (só estacionamento; `null` nos outros tipos), `weeklyHours`, `isOpenNow`,
  `openingStatusLabel`, `todayHoursLabel`, `amenities` (códigos),
  `postalCode` (CEP normalizado `00000-000` ou `null`) e
  `hasMenu`/`menuItemCount` (cardápio, só quiosque/bar) e `isVerified`
  (aprovado = selo **Local verificado** nos cards e no detalhe), sem
  dados do dono. Só local **aprovado** aparece no público. `type=parking|beachKiosk|bar` filtra pelo tipo (omitido = todos);
  `amenities=covered,pix` filtra exigindo todas as comodidades pedidas.
  `GET /public/parking-lots/{id}` é o detalhe da página compartilhável e
  `GET /public/parking-lots/by-ids` monta os favoritos.
- Criação aceita `type` (imutável na edição), `postalCode` (CEP opcional
  normalizado `00000-000`; o front envia `null` se vazio, inclusive na
  edição para limpar), `description` (máx. 600),
  `priceLevel` (1–4, só quiosque/bar), `liveStatus`
  (`unknown|quiet|moderate|busy`), `tags` (máx. 8, 2–30 caracteres),
  `weeklyHours` (7 dias; `[]` remove; omitido preserva) e `amenities`
  (códigos do tipo; `[]` limpa; omitido/null preserva na edição). Na edição,
  omitido/null preserva; `description: ""` limpa, `tags: []` limpa e
  `priceLevel: 0` limpa. Quiosque/bar enviam `priceTable`/`totalSpots`
  como `null`. O cálculo de aberto agora é da API, em America/Sao_Paulo —
  o front só exibe (o horário do movimento também é exibido nesse fuso).
- `POST /auth/register` com `{ name, email, password, accountType:
  "visitor"|"owner", ownerRequest?: { establishmentName, placeType, city,
  phone } }` (o `ownerRequest` é obrigatório para dono e omitido para
  visitante; erros `400 { error }` em português) e `POST /auth/login` →
  `{ token, expiresAt, user }`, com `user` trazendo `isAdmin`,
  `ownerAccessStatus` (`none|pending|approved|rejected`),
  `canCreatePlaces` e `ownerRequest` (`{ establishmentName, placeType,
  city, phone, rejectionReason, requestedAtUtc, reviewedAtUtc }` ou
  `null`).
- `POST /auth/forgot-password` com `{ email }` → sempre 200 com mensagem
  genérica (exista ou não a conta); `POST /auth/reset-password` com
  `{ token, newPassword }` → 200, sem login automático. Token inválido,
  expirado ou usado → 400 com erro genérico e caminho para pedir novo link.
- `GET/POST /parking-lots`, `GET/PUT/DELETE /parking-lots/{id}` (exclusão lógica no backend).
  Na visão do dono, cada local traz `approvalStatus`
  (`pending|approved|rejected|suspended`), `rejectionReason`,
  `submittedAtUtc`, `reviewedAtUtc` e `isVerified`; cadastro novo nasce
  `pending` (fora da busca). Recusado reenvia com
  `POST /parking-lots/{id}/submit-review` (volta a `pending`). Criar
  local sem acesso de dono aprovado → `403 { error }` em português (o
  front nem mostra o botão de novo local para quem não pode criar).
- `PATCH /parking-lots/{id}/availability` com `{ availableSpots }` — os botões +/- usam
  atualização otimista com rollback se a API recusar.
- `PATCH /parking-lots/{id}/live-status` com `{ liveStatus }` — controle
  rápido do movimento (quiosque/bar), também otimista com rollback; a
  resposta pode trazer o local inteiro ou só os campos de movimento.
- Galeria: `POST /parking-lots/{id}/photos` (multipart, campo `files`, uma ou
  várias; até 8 no total) adiciona ao fim, `DELETE
  /parking-lots/{id}/photos/{photoId}` remove uma e `PUT
  /parking-lots/{id}/photos/order` com `{ photoIds }` reordena (a primeira
  vira a capa). Todos retornam o local atualizado, com `photos[]`
  ordenadas, `photoCount` e `photoUrl` (capa) relativos (`/uploads/...`).
  Os endpoints antigos `/photo` seguem na API como atalho da capa.
- Cardápio (só quiosque/bar; ver seção própria abaixo):
  `GET /parking-lots/{id}/menu` e `GET /public/parking-lots/{id}/menu`
  devolvem `{ parkingLotId, categories: [{ id, name, sortOrder, items:
  [{ id, categoryId, name, description, price, isAvailable, isFeatured,
  sortOrder, photoUrl }] }] }` já ordenado (preço `0` = "Consultar").
  Dono: `POST/PUT/DELETE .../menu/categories[/{categoryId}]`,
  `PUT .../menu/categories/order` (`{ categoryIds }`),
  `POST .../menu/categories/{categoryId}/items`,
  `PUT/DELETE .../menu/items/{itemId}` (o PUT leva `categoryId`, então
  move de categoria), `PUT .../menu/categories/{categoryId}/items/order`
  (`{ itemIds }`), `PATCH .../menu/items/{itemId}/availability` e
  `.../featured`, `POST/DELETE .../menu/items/{itemId}/photo`
  (multipart, campo `file`). Reordenar devolve o cardápio inteiro;
  toggles e foto devolvem o item. O público responde 404 se o local
  está inativo ou sem cardápio acessível.
- Câmeras (qualquer tipo; ver seção própria abaixo): dono em
  `GET/POST /parking-lots/{id}/cameras`, `PUT/DELETE
  /parking-lots/{id}/cameras/{cameraId}` e `PUT
  /parking-lots/{id}/cameras/order` (`{ cameraIds }`, devolve a lista
  ordenada). Corpo de criar/editar: `{ name, streamUrl, kind?, isPublic,
  consentAccepted }` — `kind` é `hls|snapshot` (omitido, a API detecta
  pela URL) e salvar como pública exige `consentAccepted: true`. Teto de
  4 câmeras por local. Os DTOs de busca, detalhe, by-ids e dono trazem
  `hasLiveCamera`/`liveCameraCount`; o detalhe público traz também
  `cameras: [{ id, name, streamUrl, kind, sortOrder }]` (só as públicas).
- Cupons (qualquer tipo; ver seção própria abaixo): dono em
  `GET/POST /parking-lots/{id}/coupons`, `PUT/DELETE
  .../coupons/{campaignId}`, `PATCH .../coupons/{campaignId}/active`
  (`{ isActive }`) e `POST .../coupons/validate` (`{ code }` → sempre 200
  com `{ status, message, title?, placeName?, redeemedAt? }`, status
  `redeemed|alreadyUsed|expired|exhausted|notFound|wrongPlace|notStarted|paused`).
  Campanha: `{ id, parkingLotId, title, description, startsAt, endsAt,
  usageLimit, isActive, claimedCount, redeemedCount, remainingCount,
  status, createdAt, updatedAt }` (`usageLimit`/`remainingCount` null = sem
  limite; status `active|paused|scheduled|expired|exhausted`). Público:
  `GET /public/parking-lots/{id}/coupons` → `[{ id, title, description,
  endsAt, remainingCount, status }]`, `POST
  /public/parking-lots/{id}/coupons/{campaignId}/claim` com header
  `X-Device-Token` → `{ code, campaignId, parkingLotId, placeName, title,
  description, endsAt, status, claimedAt, redeemedAt, alreadyClaimed }`
  (pegar de novo no mesmo aparelho devolve o mesmo código) e `POST
  /public/coupons/status` (`{ codes: [...] }`) para conferir os códigos
  guardados. Busca/detalhe/by-ids/dono trazem `hasCoupon`/`couponCount` e
  a busca aceita `onlyWithCoupon=true`.
- Administração (`/admin-api`, sempre com JWT e só `isAdmin`; senão 403):
  `GET /admin-api/summary` → `{ users, pendingOwnerRequests,
  placesByStatus: { pending, approved, rejected, suspended },
  couponsClaimed, couponsRedeemed }`, `GET
  /admin-api/owner-requests?status=pending|approved|rejected` (omitido =
  `pending`) → `[{ userId, name, email, isBlocked, ownerAccessStatus,
  establishmentName, placeType, city, phone, rejectionReason,
  requestedAtUtc, reviewedAtUtc, createdAt }]`, `POST
  /admin-api/owner-requests/{userId}/approve` e `.../reject`
  (`{ reason }`, obrigatório) → item atualizado, `GET
  /admin-api/places?status=&search=`, `GET /admin-api/places/{id}`
  (detalhe completo, com o dono), `POST /admin-api/places/{id}/approve`,
  `.../reject` (`{ reason }`, obrigatório), `.../suspend` (`{ reason }`,
  opcional), `.../reactivate`, `GET /admin-api/users?search=` (cada
  usuário com `ownerAccessStatus` e `avatarUrl`) e `POST /admin-api/users/{id}/block`
  / `.../unblock`.
- Conta do visitante/dono (`/me`, sempre com JWT; ver seção própria):
  `GET /me` → `{ id, name, email, placesCount, isAdmin,
  ownerAccessStatus, canCreatePlaces, ownerRequest, avatarUrl }` (o login também
  traz esses campos no `user`), `PATCH /me` (`{ name }`),
  `POST /me/avatar` (multipart, campo `file`, JPEG/PNG/WebP até 5 MB →
  perfil inteiro ou `{ avatarUrl }`; o front trata os dois) e
  `DELETE /me/avatar` (remove a foto), `POST
  /me/owner-request` (`{ establishmentName, placeType, city, phone }` →
  perfil atualizado, já `pending`; `400` se já `pending`/`approved`),
  `POST /me/change-password` (`{ currentPassword, newPassword }`),
  `DELETE /me` (`{ password, confirmDeletePlaces }`; com locais e sem
  confirmação → `409 { error, placesCount }`), `GET /me/export` (JSON para
  baixar), `GET /me/favorites` → `[{ parkingLotId, createdAt }]`,
  `PUT/DELETE /me/favorites/{id}`, `POST /me/favorites/merge`
  (`{ parkingLotIds }` → lista final), `GET /me/coupons` (mesmo formato de
  status dos cupons), `POST /me/coupons/merge` (`{ deviceToken }`),
  `GET /me/reviews`, `PATCH/DELETE /me/reviews/{id}` e
  `POST /me/reviews/merge` (`{ deviceToken }`). O claim público de cupom e
  a avaliação pública aceitam JWT opcional: logado, nascem ligados à conta.
- Alertas da conta (`/me/notifications`, sempre com JWT; ver seção
  própria): `GET /me/notifications?take=50` → `{ items: [{ id, type,
  category, title, body, linkUrl, placeId, createdAtUtc, readAtUtc,
  isRead }], unreadCount }` (recentes primeiro; `category` é
  `coupons|movement|decisions`), `GET /me/notifications/unread-count`,
  `POST /me/notifications/{id}/read` e `POST /me/notifications/read-all`
  (os três devolvem `{ unreadCount }`), `GET/PUT
  /me/notification-preferences` → `{ coupons, movement, decisions }`.
- Avisos push (`/me/push-subscriptions`, sempre com JWT; ver seção
  própria): `GET /me/push-subscriptions/config` →
  `{ enabled, publicKey }`, `POST /me/push-subscriptions`
  (`{ endpoint, keys: { p256dh, auth }, userAgent }` → 204, upsert por
  endpoint) e `DELETE /me/push-subscriptions` (`{ endpoint }` → 204).
  O payload enviado ao aparelho é
  `{ title, body, url, notificationId, category, tag }`, com `url`
  sendo rota interna do app.
- Tempo real (hub SignalR `/hubs/realtime`, só logado; ver seção
  própria): JWT como `access_token` na negociação/WebSocket e três
  eventos do servidor para a conta — `notificationCreated`
  (`{ notificationId, category, title, unreadCount }`),
  `reservationChanged` (`{ reservationId, placeId, status }`) e
  `pointsChanged` (`{ balance }`).
- Erros de negócio vêm como `{ "error": "mensagem" }` e erros de validação no formato
  ProblemDetails do ASP.NET; os dois são exibidos de forma amigável.

## Visitante ou dono (acesso de dono)

Conta é **uma só**, mas o acesso de dono é separado: **visitante nunca
passa por aprovação** e **dono só cadastra locais depois de aprovado**
pela administração. O status (`ownerAccessStatus`) mora na conta:

- **`none`** — visitante, nunca pediu. Em **Minha conta → Meu
  estabelecimento**, o botão **Quero cadastrar meu estabelecimento** abre
  a solicitação (nome do estabelecimento, tipo
  estacionamento/quiosque/bar, cidade e telefone/WhatsApp com DDD).
- **`pending`** — solicitação em análise. A conta mostra o aviso e os
  dados enviados; cupons, favoritos e avaliações funcionam normalmente.
- **`rejected`** — recusada, com o **motivo** da administração na conta e
  o formulário já preenchido para corrigir e reenviar.
- **`approved`** (ou admin) — `canCreatePlaces` libera **Meus locais** e
  o cadastro de locais. Cada local novo ainda passa pela aprovação de
  local da seção seguinte.

**Criar conta** (`/register`) começa com dois cartões: **Sou visitante**
(cupons, favoritos e avaliações; conta criada na hora) e **Tenho um
estabelecimento** (aparecem os campos do estabelecimento, com validações
em português). Cadastrando como dono, a pessoa entra logada e cai na
**Conta** com o aviso de que a solicitação está em análise. Pós-login,
quem pode criar locais ou já tem locais vai para **Meus locais**;
visitante/pending/rejected vai para a **Conta** (o `returnUrl` interno,
quando existe, continua mandando).

**Header**: o link **Meus locais** só aparece para quem pode criar ou já
tem locais — pending/rejected/none sem locais acompanham o status na
Conta. **Métricas/Avaliações** seguem só para quem já tem local. Em
**Meus locais**, quem não pode criar não vê botão de novo local: vê o
status (em análise, motivo da recusa com atalho para reenviar na Conta,
ou o convite a solicitar). Quem já tem locais e não pode criar novos
continua gerenciando os que tem, com o aviso no topo.

**Painel `/admin`**: a aba **Solicitações de dono** traz a fila pendente
(nome, e-mail, estabelecimento, tipo, cidade, telefone/WhatsApp e quando
pediu), com **aprovar** e **recusar com motivo obrigatório** (mesmo
diálogo da recusa de local), estados de carregando/vazio/erro e contagem
na aba. O badge do menu **Administração** soma as duas filas (locais
aguardando aprovação + solicitações de dono pendentes, do
`GET /admin-api/summary`). Na aba **Usuários**, o status de dono aparece
num selo discreto ao lado do nome.

## Aprovação de locais e administração

Local novo **não entra direto no ar**: nasce **Aguardando aprovação**
(`pending`) e fica fora da busca pública até a administração aprovar.
Os status que o dono vê nos cards de **Meus locais**:

- **Aguardando aprovação** — fora da busca; pode continuar editando
  (dados, fotos, cardápio, câmeras, cupons) enquanto espera.
- **No ar** (`approved`) — visível na busca, com o selo discreto
  **Local verificado** nos cards de busca/favoritos e no detalhe
  público; página pública e compartilhar link liberados.
- **Recusado** (`rejected`) — fora da busca, com o **motivo** escrito
  pela administração no card. O botão **Corrigir e reenviar para
  aprovação** abre a confirmação (editar primeiro ou reenviar direto);
  na edição de um recusado dá para marcar "ao salvar, reenviar". O
  reenvio (`submit-review`) volta o local para a fila.
- **Suspenso** (`suspended`) — tirado do ar pela administração, com
  aviso e motivo (quando informado); só a administração reativa.

Ao cadastrar, a tela avisa antes e a mensagem de sucesso em Meus locais
reforça que o local aguarda aprovação e ainda não aparece na busca.
Link público/compartilhar fica **indisponível** (botão desabilitado, com
explicação) enquanto o local não está no ar.

**Painel `/admin`** (menu **Administração**, desktop e mobile, só para
conta `isAdmin`, com badge somando locais aguardando aprovação e
solicitações de dono pendentes — atualizado ao entrar e ao abrir o menu,
sem polling):

- **Visão geral** — usuários, solicitações de dono em análise, locais por
  status e cupons pegos/usados; os cards levam à fila/lista filtrada.
- **Solicitações de dono** — a fila de quem quer cadastrar
  estabelecimento (ver seção Visitante ou dono): aprovar libera o
  cadastro de locais; recusar pede o motivo em diálogo.
- **Aguardando aprovação** — a fila, com **prévia completa** de cada
  local (fotos, endereço/CEP, contato, horários, descrição/tags,
  comodidades, preços/vagas ou faixa/movimento, resumo de
  cardápio/cupons/câmeras e dono com nome/e-mail): **aprovar** coloca
  no ar na hora; **recusar** pede o motivo em diálogo (é o texto que o
  dono lê).
- **Locais** — busca (local/dono) + filtro por status; suspender (com
  motivo opcional), reativar, aprovar/recusar conforme o status.
- **Usuários** — busca por nome/e-mail, selo discreto do acesso de dono
  (em análise/aprovado/recusado) e **bloquear/desbloquear** com
  confirmação explicando o efeito (bloqueado não entra nem gerencia os
  locais até desbloquear).

**Como virar admin é configuração do servidor** (não há botão no front):
siga o **README do backend** (pasta onde você extraiu o zip dele) para
marcar a conta como administradora. Depois disso, o menu Administração
aparece no próximo login/abertura (o front confere o `isAdmin` no
`GET /me`).

## Métricas do dono

Rota `/metricas` (menu **Métricas**, só logado): cards de totais
(apareceu na busca, visualizações, como chegar, WhatsApp, ligações,
compartilhamentos, favoritos, **cardápio**, **câmeras** e, quando o DTO
traz os campos, **cupons pegos/usados** e **agenda**) com variação vs. período anterior, card de conversão,
gráfico de barras diário em CSS próprio (visualizações em azul-petróleo,
cliques de contato em champanhe) e seletores de período (7/30 dias) e de
local (todos ou um). Estado vazio orienta compartilhar o link.

A instrumentação é discreta e à prova de falha (`core/metrics.service.ts`):
impressões da busca vão em lote com debounce de 800 ms, detalhe e cliques
vão com `fetch` keepalive sem bloquear link nenhum, erro é engolido em
silêncio e nenhum token acompanha o registro público. Deduplicação por
sessão (30 min em `sessionStorage`) evita refresh/filtro inflarem os
números, e o dono logado não conta nos próprios locais.

## Favoritos (aparelho ou conta)

Conta é opcional: deslogado, favorito mora no **localStorage** do aparelho
(`core/favorites.service.ts`, chave `parking.favorites.v1`: ids + data,
teto de 200, sincroniza entre abas pelo evento `storage`); logado, o
**servidor é a fonte** (`/me/favorites`) e o coração/badge/filtro/página
leem a lista da conta — detalhes e regras de migração na seção Conta do
visitante. O coração
(`shared/favorite-button.ts`) aparece nos cards da busca e de
`/favoritos`, no popup do pino e como botão **Favoritar/Favoritado** no
detalhe — tocar nunca navega, e favoritar registra o evento
`favoriteClick` nas métricas do dono (desfavoritar não registra; dono
logado não conta nos próprios lotes).

O header mostra **Favoritos** para todo mundo, com **badge de contagem**:
no desktop ao lado dos demais links; no mobile logado, coração com badge
ao lado do hambúrguer (e o link também está no painel do menu);
deslogado, ao lado de "Entrar" (em tela bem estreita vira só
coração + badge). A página `/favoritos` monta os mesmos cards ricos da
busca (`shared/parking-lot-card.ts`) via
`GET /public/parking-lots/by-ids` (em lotes de 100), ordena por **mais recentes** ou
**nome**, e limpa em silêncio favorito de local
desativado/excluído (id que a API não devolve). Estado vazio orienta a
favoritar pela busca. Na busca, o filtro **Só favoritos** recorta lista e
pinos localmente, combinável com todos os outros filtros.

## Recuperação de senha

Na tela de login, **Esqueci minha senha** leva a `/esqueci-minha-senha`:
informe o e-mail e a tela mostra a mensagem genérica da API ("Se houver uma
conta com esse e-mail, você receberá um link para redefinir a senha.") —
idêntica exista ou não a conta. O link do e-mail abre
`/redefinir-senha?token=...`, com nova senha + confirmação e a mesma política
do cadastro (mínimo 8 caracteres). Link inválido/expirado mostra o erro
genérico com atalho para pedir um novo; sem `token` na URL, a tela orienta a
pedir um novo link. Ao salvar, **não loga automaticamente**: aparece o botão
para entrar com a nova senha.

Testando local sem SMTP: em Development, a API imprime o link de redefinição
no console dela — copie e abra no navegador (detalhes e como ligar o SMTP de
verdade no README do backend).

## Próximos passos

- Deploy de verdade (sair do ngrok).

## Acessar de qualquer lugar (ngrok)

Em desenvolvimento o front chama caminhos relativos e o proxy do servidor
de dev (`proxy.conf.json`, já ligado no `angular.json`) repassa
`/auth`, `/parking-lots`, `/public`, `/me`, `/uploads`, `/admin-api` e
`/hubs` (tempo real, com WebSocket) para a API em `http://localhost:5096`.
Por isso **um túnel só** basta:

1. Suba a API (perfil http, porta 5096) e o front (`npm start`, porta 4200).
2. `ngrok http 4200` e abra a URL pública gerada em qualquer aparelho.

Sem CORS e sem trocar URL quando o ngrok reinicia. Os hosts
`*.ngrok-free.app`/`*.ngrok.app`/`*.ngrok.io` já estão liberados no
`allowedHosts` do `angular.json`. Não exponha a API direto: pelo proxy,
só o front fica público.

## Cardápio e serviços

Quiosque, bar, pizzaria, café e sorveteria têm **cardápio completo** e o estúdio de
beleza tem a lista de **serviços** (mesma estrutura — categorias e itens —
só o rótulo muda na tela, para dono e visitante); estacionamento não tem
(a rota do editor mostra um aviso amigável e volta para Meus locais).

- **Editor do dono** (`/meus-locais/:id/cardapio`, atalho **Cardápio/Serviços** no
  card de Meus locais (só nos tipos que têm), com a contagem de itens):
  categorias com adicionar, **renomear inline**, remover com
  confirmação (avisa que os itens vão junto) e **reordenar com setas**;
  itens com adicionar/editar em formulário — nome, descrição, **preço
  em pt-BR** (aceita vírgula, ex.: `12,90`, mostra como o visitante vê;
  vazio ou `0` vira **"Consultar"**), **foto** com preview/trocar/remover
  (JPEG, PNG ou WebP, até 5 MB, aplicada ao salvar), **destaque**,
  **disponível/esgotado** e **categoria destino** (dá para mover o item
  de categoria editando). Na lista, **esgotado** e **destaque** alternam
  em **um toque** (otimista, com rollback em erro), itens reordenam com
  setas dentro da categoria e remover pede confirmação. Sem cardápio
  ainda, a tela convida a criar a primeira categoria, com sugestões
  (Entradas, Porções, Bebidas...). Erro da API **não perde o que foi
  digitado**; se o item salva mas a foto falha, o formulário passa a
  editar o item já criado e mantém o arquivo para tentar de novo, sem
  duplicar. Resumo no topo: categorias, itens, destaques e esgotados.
- **Público no detalhe** (`/local/:id` dos tipos que têm): seção
  **Cardápio** (ou **Serviços** no estúdio) com **Destaques da casa** primeiro (bloco champanhe),
  **chips de categorias** com rolagem suave até cada categoria, **busca
  dentro do cardápio** (nome/descrição, sem acento nem caixa — "acai"
  acha "Açaí"; durante a busca os destaques somem para não duplicar) e
  itens com miniatura (placeholder no tema sem foto), nome, descrição,
  preço `R$` em pt-BR ou **"Consultar"**, selo **Destaque** e item
  **esgotado** esmaecido com selo. Sem cardápio (`hasMenu: false`), a
  seção nem aparece e nem busca; carregando mostra skeleton; erro de
  cardápio vira aviso discreto com "tentar de novo" e **não quebra** o
  resto do detalhe. Quando a seção entra na tela, registra o evento
  **`menuView`** uma vez por sessão/local (`IntersectionObserver`,
  deduplicado no `MetricsService` como o `detailView`; dono logado não
  conta nos próprios locais) — é o card **Cardápio** do painel de
  métricas.
- **Selo na busca**: card com cardápio/serviços ganha o selo
  **Cardápio/Serviços · N itens** na linha de meta (busca e favoritos, que
  reaproveitam o card), a partir de `hasMenu`/`menuItemCount` dos DTOs.
- Tipos em `src/app/shared/models.ts` (`MenuResponse`,
  `MenuCategoryResponse`, `MenuItemResponse` e requests), chamadas em
  `src/app/core/menu.service.ts` (relativas, pelo proxy existente; o
  público vai sem token, como o resto de `/public/`) e helpers de
  preço/busca + miniatura em `src/app/shared/menu.ts`.

## Câmeras dos locais (ao vivo)

Qualquer tipo de local — estacionamento, quiosque ou bar — pode mostrar
**câmeras ao vivo** na página pública: a entrada, o salão, a vista da praia.
Até **4 câmeras por local**, cada uma **privada** (só o dono vê no editor)
ou **pública** (aparece para o visitante).

- **Editor do dono** (`/meus-locais/:id/cameras`, atalho **Câmeras** no card
  de Meus locais, com a contagem de públicas): lista com **contador
  "x de 4"**, adicionar/editar/remover (com confirmação), **reordenar com
  setas** e **ligar/desligar a exibição pública em um toque**. O formulário
  pede nome, **URL HTTPS de streaming** e o **tipo** — **automático**
  (detectado pela URL: `.m3u8` = vídeo HLS; imagem/`snapshot` = foto que
  atualiza; sem detecção, a API decide ao salvar) ou manual
  **HLS/snapshot** — e tem **prévia/teste** com o mesmo player do visitante,
  antes de salvar. Câmera nova nasce **privada**; publicar é um passo
  consciente. Erro da API **não perde o que foi digitado**.
- **Aceite obrigatório para publicar**: ao marcar **Pública** (no formulário
  ou no toque rápido de uma câmera que nunca teve aceite), aparece o
  checkbox *"Confirmo que tenho direito de exibir estas imagens e que avisei
  no local que há transmissão ao vivo."* Sem marcar, o front não salva como
  pública — e a API recusa de novo (`consentAccepted`). A lista mostra a
  data do aceite das câmeras públicas.
- **Aviso de segurança no formulário**: usar apenas a URL **HTTPS** de um
  serviço de transmissão (HLS `.m3u8` ou foto snapshot). Nunca expor a
  câmera direto na internet nem colar link **RTSP** ou com a **senha da
  câmera** — o front recusa esses formatos na hora e a API valida de novo.
- **Público no detalhe** (`/local/:id`, qualquer tipo): seção **Ao vivo**
  (só com câmera pública) com selo **AO VIVO** pulsante discreto
  (respeita `prefers-reduced-motion`), **seletor de câmeras** quando há
  mais de uma e player em 16:9. **HLS** toca nativo onde o navegador
  suporta (Safari/iOS); nos demais, o **hls.js é carregado sob demanda**
  (`dynamic import` em `src/app/shared/camera-player.ts`): ele vira um
  **chunk separado** (~591 kB raw / ~152 kB transfer), **fora do bundle
  inicial e da busca** — só baixa quem abre um detalhe com câmera HLS ou
  testa no editor. **Snapshot** é imagem atualizada a cada **~10 s** com
  cache-busting. **Autoplay mudo só quando o player está visível**;
  rolou para fora da tela ou trocou de aba, pausa (e o snapshot para de
  atualizar). Com **economia de dados** ativa
  (`navigator.connection.saveData`), não dá autoplay: mostra o botão de
  play. Câmera fora do ar vira *"Câmera indisponível no momento"* com
  **tentar de novo**, sem quebrar o resto da página. Quando a seção entra
  na tela, registra o evento **`cameraView`** uma vez por sessão/local
  (deduplicado no `MetricsService` como o `menuView`; dono logado não
  conta nos próprios locais) — é o card **Câmeras** do painel de métricas.
- **Selo na busca**: card com câmera pública ganha o selo **Ao vivo**
  (ponto pulsante + texto; com mais de uma, "· N câmeras") na linha de
  meta (busca e favoritos), a partir de `hasLiveCamera`/`liveCameraCount`
  dos DTOs.
- Tipos em `src/app/shared/models.ts` (`ParkingLotCameraResponse`,
  `PublicCameraResponse`, `UpsertCameraRequest`), chamadas do dono em
  `src/app/core/cameras.service.ts` (relativas, pelo proxy existente; o
  público vem no detalhe, sem endpoint próprio) e selo/helpers/player em
  `src/app/shared/cameras.ts` + `src/app/shared/camera-player.ts`.

## Avaliações dos usuários

- **Cards da busca e do dono**: estrelas champanhe com preenchimento
  proporcional à média, média em pt-BR e contagem — ou "Sem avaliações"
  discreto. A busca ganhou ordenação **Melhor avaliados** e filtro
  **Nota mínima** (4,5+/4,0+/3,0+); o popup do pino também mostra a nota.
- **Detalhe público** (`/local/:id`): seção **Avaliações** com
  média grande, distribuição em barras (5→1), lista paginada ("Ver mais")
  e formulário do visitante **com conta opcional** (logado, nome da conta
  pré-preenchido e editável; a avaliação nasce ligada à conta) — estrelas tocáveis acessíveis
  (radiogroup), nome, comentário com contador. Uma avaliação por aparelho:
  o token aleatório fica no `localStorage` (`parking.reviewerToken`) e o
  servidor grava só o hash; quem já avaliou vê "você já avaliou" com
  editar/apagar a própria. Resposta do dono aparece com destaque discreto.
  Dono logado no próprio lote não avalia: vê o aviso com atalho para a
  moderação.
- **Minhas avaliações** (`/minhas-avaliacoes`, só logado): as avaliações
  da conta em qualquer aparelho, com editar (nota/nome/comentário) e apagar.
- **Foto do autor**: cada avaliação traz `authorAvatarUrl` (conta com
  foto de perfil); no detalhe, na área do dono e em Minhas avaliações
  aparece a foto redonda — sem foto (anônimo) ou em API antiga sem o
  campo, ficam as iniciais do nome (`shared/user-avatar.ts`).
- **Área do dono** (`/avaliacoes`, menu **Avaliações**): seletor de
  local com média/contagem, lista completa incluindo ocultas
  (marcadas), **ocultar/reexibir** e **responder** inline (até 500
  caracteres). O dono não edita nota/comentário do visitante nem apaga a
  avaliação — oculta some do público e da média, mas continua aqui.

## Cupons

Campanhas de benefício para qualquer tipo de local (desconto, brinde,
cortesia), com conta opcional — sem conta, o aparelho é a identidade;
logado, o cupom nasce ligado à conta (ver Conta do visitante).

**Dono** (`/meus-locais/:id/cupons`, atalho **Cupons (N)** no card de Meus
locais, N = campanhas ativas): no topo fica **Validar cupom**, o uso do
balcão — digitar o código (normalizado sem espaços/maiúsculas) ou **ler o
QR com a câmera** quando o navegador tem `BarcodeDetector` nativo
(Chrome/Android; sem suporte o botão nem aparece e é só digitar — nenhuma
lib pesada de leitura foi instalada). O resultado sai grande e colorido
por status: válido (verde, queima o código e atualiza os contadores), já
usado/esgotado/ainda não começou/pausado (âmbar) e
expirado/não encontrado/de outro local (vermelho, com o nome do local dono
do código quando a API informa). Abaixo, as campanhas com contadores
**pegos/usados/restantes** (+ limite e barra do quanto já foi pego),
estado calculado pela API (ativa/agendada/pausada/esgotada/expirada),
criar/editar (título, regras, início opcional, fim da validade — sugestão
de 30 dias — e limite opcional de cupons), **pausar/ativar em um toque**
e excluir com confirmação.

**Visitante**: local com campanha ativa ganha o selo **Tem cupom** nos
cards da busca e dos favoritos (e menção no popup do pino), e a busca tem
o filtro **Só com cupom** (`onlyWithCoupon=true`, combinável com os
demais; limpar filtros zera). Na página do local, a seção **Cupons**
(só aparece se houver campanha) mostra título, regras, validade e
restantes; **Pegar cupom** salva no aparelho (e na conta, se logado) e mostra **código grande +
QR gerado localmente** (lib `qrcode`, data URL — nenhum serviço externo
vê o código; se a geração falhar, o código grande continua valendo).
Quem já pegou vê o próprio código/status no card; campanha esgotada,
agendada, pausada ou expirada tem estado próprio sem botão. O dono
logado no próprio local não pega: vê o aviso e o atalho para o editor
(a posse é conferida pela lista de locais dele, como nas métricas).

**Meus cupons** (`/meus-cupons`, link **Cupons** no header para todo
mundo, com badge dos ainda válidos — desktop na barra; mobile logado,
ícone ao lado do coração de favoritos e link no painel do menu;
deslogado, ao lado de "Entrar"): lista da conta ∪ aparelho (logado) ou do aparelho (deslogado), com QR/código,
validade, link para o local, copiar código e remover da lista local
(com confirmação; não cancela no servidor e pegar de novo devolve o
mesmo código). Ao abrir, confere o status em `GET /me/coupons` (logado) e
`POST /public/coupons/status` para os só do aparelho (usado/expirado atualizam sozinhos); sem
rede, mostra o retrato guardado com aviso. Válidos primeiro, os que
vencem antes na frente.

**Onde mora**: `core/coupons.service.ts` — token do aparelho é o **mesmo
das avaliações** (`parking.reviewerToken`, enviado como `X-Device-Token`
só no claim; o servidor guarda só o hash) e Meus cupons ficam em
`parking.myCoupons.v1` (códigos + retrato da campanha, teto de 200,
sincroniza entre abas pelo evento `storage`, como os favoritos). Limpar
os dados do navegador apaga a lista local. Nas **métricas**, os cards
**Cupons pegos/usados** aparecem quando o DTO traz
`couponClaims`/`couponRedeems` nos totais (leitura defensiva de
variantes óbvias; sem os campos, nada muda).

## Conta do visitante (opcional, uma conta só)

Princípio: **conta é opcional**. Anônimo continua pesquisando, favoritando,
avaliando e pegando cupom igual a antes. Quem cria conta (a **mesma** conta
de visitante e de dono) guarda **cupons, favoritos e avaliações** no
servidor e vê em qualquer aparelho; quem tem local gerencia os locais na
mesma conta. Login/cadastro falam com os dois ("Guarde cupons e favoritos,
ou cuide do seu local"), aceitam `?returnUrl=` interno e, depois de entrar,
quem pode criar locais ou já tem locais cai em **Meus locais** e
visitante/dono em análise na **Conta** — ou de volta para onde estava
(ex.: o local do cupom). O cadastro distingue visitante de dono e o acesso
de dono passa por análise: detalhes na seção Visitante ou dono. Pegar cupom anônimo mostra um
convite discreto ("Criar conta para não perder") **sem bloquear** nada;
favoritos e Meus cupons deslogados têm o mesmo convite.

**Header**: deslogado, **Favoritos · Cupons · Entrar · Criar conta** (no
mobile, Criar conta fica a um toque dentro do Entrar). Logado, o chip com
nome/avatar abre o menu da conta no desktop (**Meus cupons · Meus pontos
(com o saldo) · Favoritos ·
Minhas avaliações · Meus locais, se pode criar ou já tem · Conta ·
Sair**) e, no mobile, tudo isso vai para o painel do hambúrguer (avatar
na barra leva à conta). **Meus locais** só aparece para quem pode criar
locais (`canCreatePlaces`) ou já tem locais (`placesCount > 0`);
**Métricas/Avaliações** só para quem já tem local. Enquanto o perfil não
chega e o retrato salvo não diz nada, os links aparecem, para o dono
nunca ficar sem acesso. Rodapé discreto com
**Privacidade** e **Minha conta/Entrar**.

**Página da conta** (`/conta`, só logado): saudação com nome/e-mail e
quantidade de locais, atalhos (cupons/favoritos/avaliações e, para quem
pode criar ou já tem, locais/métricas/moderação), **foto de perfil**
na seção Perfil (círculo grande, **Adicionar/Trocar foto** com
preview antes de enviar, validação de tipo/tamanho no aparelho com
erro no toast, **Remover** com confirmação inline; o avatar do
topo/menus atualiza na hora, sem F5), a seção **Meu
estabelecimento** (pedir acesso de dono, acompanhar a análise, corrigir
recusa ou atalho para Meus locais — ver Visitante ou dono), **editar nome** (`PATCH /me`; e-mail é o login e não muda
por aqui), **trocar senha** (atual + nova + confirmação;
`POST /me/change-password` — senha atual errada não desloga),
**exportar meus dados** (`GET /me/export`, baixa `mare-meus-dados.json`),
resumo de privacidade com link para `/privacidade` e **excluir conta**
(senha + digitar `EXCLUIR` + marcar que entende; se a API responder
`409 { placesCount }`, a tela mostra quantos locais seriam apagados e
exige a confirmação explícita de apagar tudo antes de reenviar com
`confirmDeletePlaces: true`).

**Privacidade** (`/privacidade`, pública): o que guarda (conta, favoritos,
cupons, avaliações, locais do dono, métricas sem dado pessoal, token do
aparelho só como hash), para quê, aparelho × conta, terceiros consultados
(mapa/CEP, sem token), controles (exportar/excluir) e contato como
**placeholder honesto** a preencher pelo responsável antes de publicar —
nenhum e-mail inventado.

**Migração automática pós-login/cadastro** (`core/account-sync.service.ts`):
favoritos do aparelho (`POST /me/favorites/merge`), cupons e avaliações do
aparelho (`POST /me/coupons/merge` e `POST /me/reviews/merge`, pelo token
do aparelho) são ligados à conta em segundo plano. **Falha parcial não
trava o login**: aviso discreto sob o header com **Tentar de novo**, e o
que faltou fica marcado (`parking.accountSync.pending.v1`) para repetir no
próximo login — ou na próxima abertura já logado. Abertura com sessão
guardada carrega perfil/favoritos/cupons da conta sem repetir merge à toa.

**Favoritos logado**: servidor é a fonte (coração, badge, filtro **Só
favoritos** e `/favoritos` leem a mesma lista efetiva). O merge manda só
os ids do aparelho que esta conta ainda não viu (retrato em
`parking.favorites.merged.v1`), para remover um favorito na conta e
relogar não ressuscitá-lo pelo aparelho; favorito novo feito anônimo
depois entra no próximo login. Favoritar/desfavoritar logado também
reflete na lista do aparelho: deslogar volta a mostrar os do aparelho sem
apagar os da conta. **Falha de rede não perde favorito**: a escrita fica
otimista na tela, guardada no aparelho e numa fila de pendências
(`parking.favorites.pending.v1`) com aviso e retry; o último retrato da
conta neste aparelho (`parking.favorites.account.v1`) mantém os corações
certos ao reabrir. Sincronização entre abas continua pelo evento
`storage` (aparelho e retrato da conta).

**Cupons logado**: pegar manda o JWT no claim público (interceptor) e o
cupom nasce na conta. **Meus cupons** lista conta ∪ aparelho sem duplicar
código, marcando **Na sua conta** / **Só neste aparelho**; remover da
lista só aparece para cupom só do aparelho (o da conta não some por aqui).
Badge conta os válidos da lista efetiva. Último retrato da conta em
`parking.myCoupons.account.v1`.

**Avaliações logado**: nome da conta pré-preenchido e editável no
formulário do detalhe; a avaliação nasce ligada à conta (JWT na escrita
pública). **Minhas avaliações** lista/edita/apaga pela conta; no detalhe,
"você já avaliou" também encontra a avaliação feita em outro aparelho.

**Token**: o interceptor só anexa JWT em chamada à **própria API** — fora
de `/public/` sempre; em `/public/`, **só** no claim de cupom e nas
escritas da própria avaliação. Nominatim/ViaCEP/BrasilAPI usam `fetch`
fora do HttpClient e nunca veem o token (URL absoluta de terceiro também
não recebe `Authorization`). Sessão vencida numa dessas escritas públicas
repete a ação anônima uma vez — o visitante não perde o cupom/avaliação, e
o merge do próximo login liga à conta.

## Alertas da Maré (central de avisos)

Quem tem conta recebe avisos dentro do app — sem precisar ficar
conferindo: **cupom novo num favorito** e **cupom vencendo**,
**evento novo num favorito**, **favorito que ficou tranquilo** ou
**vaga que abriu** onde estava cheio, e as **decisões da conta**
(acesso de dono aprovado/recusado, local aprovado/recusado/suspenso).
Anônimo não vê sino nem central: aviso é da conta (favoritos do
aparelho, sem conta, não geram aviso).

**Sino no header** (só logado, desktop e mobile, ao lado de
Favoritos/Cupons; também há **Avisos** no menu da conta e no
hambúrguer): badge champanhe com os não lidos, teto visual `99+`,
`aria-label` com a contagem ("Avisos, 3 não lidos"). Tocar leva para
`/avisos`. Em tela estreita os ícones do topo apertam um pouco
(alvo ≥ 40px) e o avatar sai da barra abaixo de 380px, como já era.

**Como a contagem atualiza** (`core/notifications.service.ts`): com o
**tempo real** conectado, aviso novo atualiza o badge na hora (ver
seção Tempo real). Sem conexão, segue a rede de segurança sem
polling agressivo: ao logar e ao abrir o app já logado, ao navegar
(no máximo 1x/15s), ao abrir os menus do header, quando a janela
volta ao foco ou a aba volta a ficar visível e, de leve, a cada 60s
só logado e com a aba visível. Marcar lido/todos reflete no badge na
hora (otimista, com o servidor mandando no valor final). **Erro de
rede não quebra o header**: o badge mantém o último valor conhecido
(ou nem aparece, se nunca carregou) e a próxima navegação/foco tenta
de novo. Deslogar esconde o sino e para o intervalo.

**Central** (`/avisos`, só logado; deslogado cai no login com
`returnUrl` e volta): os 50 avisos mais recentes, recentes primeiro,
com ícone/cor por categoria (cupons champanhe, eventos azul-marinho
com calendário champanhe, movimento/vagas azul-petróleo, decisões
verde — recusa/suspensão em vermelho suave),
título, texto, categoria e tempo relativo em português ("agora",
"há 2 h", "ontem", data). Não lido vem destacado (fundo suave, ponto
champanhe, título forte). **Abrir a página não marca nada como
lido**: tocar num aviso marca aquele como lido e segue para o destino
(`linkUrl` interno do servidor, ou a página do local pelo `placeId`);
**Marcar todos como lidos** aparece só quando há não lidos. Lista
vazia tem estado próprio ("Nenhum aviso por aqui..."), e
carregamento/erro seguem o padrão das outras páginas (skeleton,
"Tentar de novo").

**Preferências** (seção **Avisos** em `/conta`, com atalho na grade
da conta): cinco interruptores — **Cupons**, **Eventos dos
favoritos**, **Movimento e vagas**, **Pontos de fidelidade** e
**Decisões da minha conta** —
com o padrão (tudo ligado) vindo do servidor
(`GET /me/notification-preferences`). Mexer salva na hora
(`PUT` com o conjunto inteiro, os cinco campos, otimista com reversão se der erro;
enquanto salva, os interruptores travam para um salvamento não
atropelar o outro). Desligar para os avisos **novos** da categoria;
os já recebidos continuam na central.

**Cache**: avisos são dado da API e nunca entram no cache do PWA —
`/me` (e `/admin-api`, `/hubs`) estão fora dos `dataGroups` e das
`navigationUrls` do `ngsw-config.json`, como o resto da API.

**Push no celular**: por cima desta central, o interruptor
**Avisos neste aparelho** (em `/avisos` e na seção Avisos de
`/conta`) liga o Web Push — ver a seção seguinte. As preferências
por categoria valem para os dois canais.

## Avisos push no celular

Quem está logado pode ligar **Avisos neste aparelho** em `/avisos`
(cartão no topo) ou em `/conta` → **Avisos** (acima das categorias) —
é o mesmo interruptor, por aparelho/navegador. Ligado, os avisos das
categorias escolhidas chegam como notificação do celular mesmo com a
Maré fechada; tocar na notificação abre a rota do aviso (local,
cupons, reservas...), nunca um site externo. A **permissão do
navegador só é pedida no toque de ligar**, nunca ao abrir o app.
Desligar remove o registro no servidor e cancela a assinatura local.
Sair da conta também remove o registro do servidor (a assinatura
local fica para religar rápido; sem registro, nenhum aviso chega) e,
se a remoção falhar ou a sessão cair, a assinatura local é cancelada
para aviso da conta anterior não chegar neste aparelho. Trocar de
conta e ligar de novo reassocia o mesmo aparelho à conta nova.

Estados que a tela mostra com honestidade, sem fingir que ligou:
navegador sem suporte a push; permissão bloqueada (com o caminho
para reativar nas configurações do site/aparelho); **servidor sem
push configurado** (sem as chaves VAPID na API, o interruptor fica
desabilitado com explicação e os avisos seguem no sino/central); e
**iPhone/iPad**, onde push só funciona com a Maré instalada na tela
de início (Safari → Compartilhar → Adicionar à Tela de Início, abrir
pelo ícone, iOS 16.4+). No `npm start` (desenvolvimento) o push fica
desligado porque não há service worker — teste no site publicado ou
com `npm run start:pwa`.

Por dentro (`core/push.service.ts` + `shared/push-toggle.ts`): a
assinatura usa o `SwPush` do Angular com a chave pública que a API
entrega em `GET /me/push-subscriptions/config`; ligar registra em
`POST /me/push-subscriptions` e desligar remove em
`DELETE /me/push-subscriptions` (sempre autenticado). Quem mostra a
notificação é o **`public/mare-sw.js`**, o service worker registrado:
ele importa o `ngsw-worker.js` (cache da casca, PWA e atualizações
continuam como sempre) e acrescenta a exibição/toque do payload da
API (`{ title, body, url, notificationId, category, tag }`), que o
ngsw sozinho não mostraria — ele só exibe o formato
`{ notification: { title } }` dele. O `mare-sw.js` sai no build sem
hash, fora do cache da casca (`ngsw-config.json`) e com `no-cache`
no `public/_headers`, no `nginx.conf` e no `tools/serve-pwa.mjs`,
igual ao ngsw.

Para testar no aparelho: publique front e API (com VAPID
configurado no servidor), instale/atualize o PWA, entre na conta,
ligue **Avisos neste aparelho** e aceite a permissão; depois gere um
aviso (ex.: cupom novo num favorito de outra conta, ou decisão de
reserva) com o app fechado e toque na notificação.

## Agenda de eventos e happy hour

Cada local (os três tipos) tem uma **agenda**: happy hour toda sexta,
música ao vivo no sábado, feijoada, jogo na TV, uma festa numa data
só. É a segunda ideia da lista aprovada em 25/12/2026, depois dos
alertas.

**Editor do dono** (`/meus-locais/:id/eventos`, atalho **Eventos (N)**
no card de Meus locais, mesmo padrão dos editores de
cardápio/câmeras/cupons): lista com os ativos primeiro — semanal
mostra "Toda sexta · 18h–21h", único mostra a data ("sex, 26 de dez ·
20h–23h") —, criar/editar com título, categoria (música ao vivo,
happy hour, feijoada, esporte na TV, festa, promoção, outro),
descrição opcional, escolha **Toda semana × Data única** (dia da
semana ou data), início/fim e ativo/pausado. Fim antes do início
mostra o aviso **"vira a madrugada"** (ex.: 22h–2h); fim igual ao
início é recusado na tela, como no servidor (título 2–120, data
obrigatória no único). Pausar/ativar é um toque (PUT completo),
excluir pede confirmação, erro da API aparece sem perder o digitado
e a agenda vazia convida ao primeiro evento. O formulário já nasce no
caso clássico: semanal, sexta, 18h–21h.

**Detalhe público**: a seção **Agenda** (antes dos cupons) mostra as
ocorrências dos próximos **14 dias** já expandidas pelo servidor no
fuso America/Sao_Paulo (`GET /public/parking-lots/{id}/events`):
**Hoje** em bloco champanhe de destaque, com selo verde
**Acontecendo agora** quando está rolando, e os próximos dias
agrupados ("Amanhã", "Sex, 26 de dez"), cada evento com ícone/rótulo
da categoria, horário e selo "vira a madrugada" quando cruza a
meia-noite. Sem ocorrência, a seção some (se o DTO diz
`hasEvents=false`, nem busca). Ver a agenda conta a métrica
`eventView` uma vez por sessão (IntersectionObserver, dono não conta
nos próprios locais — mesmo padrão de cardápio/câmeras) e o painel
`/metricas` ganha o card **Agenda** com variação.

**Busca e favoritos**: local com evento hoje ganha o selo discreto no
card — **"Hoje: música ao vivo às 20h"**, ou verde **"Agora: happy
hour · até 21h"** quando está acontecendo (vem do `todayEvent` do
DTO; favoritos usam o mesmo card). O popup do pino mostra a mesma
linha, numa linha só. O filtro **Acontecendo hoje** é mais uma pílula
liga/desliga no grupo de atalhos (combinável com os demais, entra na
contagem do **Limpar filtros (N)** e o limpar zera), chama a busca
com `onlyHappeningToday=true` e sincroniza com a URL como `?hoje=1`
(link compartilhado já abre filtrado; voltar/avançar acompanha).
Sem resultado com ele ligado, o estado vazio explica que a agenda
muda todo dia.

**Alertas**: evento novo num favorito gera aviso `placeEventNew`
(categoria `events`, ícone de calendário azul-marinho/champanhe na
central) e `/conta` ganha o interruptor **Eventos dos favoritos** na
seção Avisos, salvando junto das outras preferências.

**Contrato**: dono em `GET/POST /parking-lots/{id}/events` e
`PUT/DELETE /parking-lots/{id}/events/{eventId}` (`recurrence`
`none|weekly`; único com `eventDate`, semanal com `weekday` 0–6;
horários `HH:mm`); público em `GET /public/parking-lots/{id}/events`
→ `{ items: [...] }` com `isToday`/`isOngoing` calculados no
servidor. Busca/detalhe/by-ids ganham `hasEvents`, `eventCount` e
`todayEvent`; o DTO do dono ganha `eventCount`. Tudo passa pelo
proxy existente (`/parking-lots` e `/public`) — nenhuma rota nova de
proxy. Models em `shared/models.ts`, categorias/formatação em
`shared/events.ts`, chamadas em `core/events.service.ts`.

## Pontos e fidelidade

Terceira ideia da lista aprovada em 25/12/2026, depois dos alertas e da
agenda: quem usa cupom da conta junta pontos e troca por recompensas
dos locais. **Você ganha 10 pontos quando usa um cupom vinculado à sua
conta. Cupom pego sem conta não gera pontos.** Recompensa é uma
campanha de cupom com custo em pontos — a troca debita o saldo e gera
o código de sempre, guardado em **Meus cupons**. **Recompensa trocada
e não usada até o fim da validade não devolve os pontos.**

**Página Meus pontos** (`/meus-pontos`, só logado; deslogado cai no
login com `returnUrl` e volta): saldo em destaque, barra de progresso
até a recompensa mais barata disponível ("faltam X pontos" ou "você
já pode trocar"), **recompensas para trocar** (título, regras, local
com link para o detalhe, custo, validade e restantes quando há
limite; da mais barata para a mais cara) com botão **Trocar** quando
o saldo basta — sem saldo o botão desabilita já mostrando quantos
faltam — e o **histórico** de ganhos/gastos (data/hora pt-BR,
descrição, local, `+10` verde / `−N` champanhe). Trocar mostra o
**código + QR** no topo da página (como Meus cupons) e recarrega
saldo/histórico/restantes; erro do servidor (ex.: saldo mudou em
outro aparelho) aparece no card com a mensagem exata da API.
Carregando/vazio/erro seguem o padrão das outras páginas (skeleton,
estados próprios, **Tentar de novo**). Entradas: **Meus pontos** no
menu da conta (desktop) e no hambúrguer (mobile), com o saldo ao
lado, e atalho com saldo na grade de `/conta`. O saldo
(`core/points.service.ts`) busca ao logar e ao abrir os menus (teto
de 1x/15s, sem polling; erro de rede mantém o último valor e não
quebra o header — mesmo padrão do sino).

**Editor do dono** (`/meus-locais/:id/cupons`): campo opcional
**Custo em pontos (fidelidade)** — vazio = cupom normal, qualquer
pessoa pega; preenchido (inteiro de **10 a 10.000**, validado na tela
em pt-BR e no servidor) = recompensa, só quem tem conta e saldo
troca. Na lista, a campanha ganha o selo champanhe **Recompensa ·
X pontos** ao lado do estado.

**Detalhe público**: campanha-recompensa mostra o selo **X pontos** e
o estado conforme login/saldo — anônimo vê **Entre para trocar**
(login com retorno para o local), logado sem saldo vê o botão
desabilitado com quantos faltam e o saldo atual, com saldo vê
**Trocar por X pontos**; campanha normal continua igual (**Pegar
cupom**). No rodapé da seção, nota discreta de que cupom usado
vinculado à conta rende 10 pontos (logado, com link para
`/meus-pontos`). A troca reusa o claim existente
(`POST /public/parking-lots/{id}/coupons/{campaignId}/claim`, com JWT
quando logado): anônimo numa recompensa recebe `401` com a mensagem
de entrar na conta e sem saldo recebe `400` dizendo quantos tem,
quanto custa e quantos faltam — a tela mostra a mensagem do servidor.

**Avisos e admin**: ganhar pontos gera aviso `pointsEarned`
(categoria `points`, estrela champanhe na central, toque leva para
`/meus-pontos`) e `/conta` ganha o interruptor **Pontos de
fidelidade** na seção Avisos (o `PUT` de preferências leva os cinco
campos: `coupons`, `movement`, `decisions`, `events`, `points`). A
visão geral do `/admin` mostra o card **Pontos em circulação**
quando o summary traz `totalPointsInCirculation`.

**Contrato**: campanhas (dono e público) ganham `pointsCost`
(`null` ou inteiro; `> 0` = recompensa) e `GET /me/points` devolve
`{ balance, transactions: [{ id, type: earn|spend, points,
description, placeName, createdAtUtc }], rewards: [{ campaignId,
title, description, pointsCost, placeId, placeName, endsAtUtc,
remaining }] }`. Tudo passa pelo proxy existente (`/me`,
`/parking-lots`, `/public`) — nenhuma rota nova de proxy, e
`/meus-pontos` é rota de página como `/avisos` (o `ngsw` já exclui a
API `/me/**` do cache; a casca da página entra no cache como as
outras). Models em `shared/models.ts`, formatação/ícone em
`shared/points.ts`, chamadas em `core/points.service.ts`.

**Como testar o ciclo** (backend no perfil http + `npm start`):

1. Como **dono**, crie um cupom normal num local seu e, no mesmo
   local (ou outro), uma **recompensa** com custo baixo (ex.: 10
   pontos) no editor de cupons.
2. Como **visitante logado** (outra conta), abra o local, pegue o
   cupom normal e mostre o código; como dono, **valide** o código no
   editor. O visitante ganha **10 pontos** (aviso na central e saldo
   no menu da conta).
3. Na conta do visitante, abra **Meus pontos**: saldo 10, progresso
   cheio e a recompensa com **Trocar** habilitado. Troque: o código
   + QR aparece na página e em **Meus cupons**, o saldo zera e o
   histórico mostra `+10` e `−10`.
4. Confira os outros estados: deslogado, a recompensa no detalhe
   mostra **Entre para trocar**; logado sem saldo, mostra quantos
   faltam; no `/admin`, o card **Pontos em circulação** acompanha.

## Reserva de mesa e vaga

Quarta ideia da lista aprovada em 25/12/2026, depois dos alertas, da
agenda e dos pontos: o visitante com conta pede uma **mesa** (quiosque/
bar) ou uma **vaga** (estacionamento) e o dono confirma ou recusa.
**A Maré só leva o pedido — quem confirma é o local, e não há
pagamento nem sinal pela Maré** (qualquer valor é acertado direto com
o local; o texto da tela diz isso).

**Detalhe público** (`/local/:id`): a seção **Reservar** só aparece
quando o local ligou as reservas (`reservationsEnabled` no DTO
público) e está aprovado/no ar — desligado, a seção some. Deslogado
vê o convite para entrar (login/cadastro com retorno para o local,
sem bloquear a navegação); logado pede com **início** (data e hora,
no futuro e até 30 dias), **duração** (1, 2, 3 ou 4 horas),
**quantidade** (pessoas ou veículos, 1–20), **telefone/WhatsApp** e
**observação** opcionais. As validações da tela espelham o servidor e
o erro dele (lotado no horário, fora do horário de funcionamento,
reservas desligadas) aparece sem perder o digitado. Sucesso mostra
**"Pedido enviado, aguardando confirmação do local"**, com o resumo e
link para **Minhas reservas**.

**Minhas reservas** (`/minhas-reservas`, só logado; deslogado cai no
login com `returnUrl` e volta): **Próximas** (aguardando/confirmadas
por vir) e **Histórico** separados, status em pt-BR com selo no tema
(Aguardando confirmação, Confirmada, Recusada, Cancelada, Concluída,
Não compareceu, Expirada), motivo quando o local recusou/cancelou,
link para a página do local e **cancelar** aguardando/confirmada
futura com confirmação na tela. Vazio amigável com atalho para a
busca. Entradas: **Minhas reservas** no menu da conta (desktop) e no
hambúrguer (mobile) e atalho na grade de `/conta`.

**Dono** (`/meus-locais/:id/reservas`, atalho **Reservas** no card de
Meus locais com badge de pendentes quando `pendingReservationsCount`
> 0): configuração **liga/desliga + capacidade** simultânea (rótulo
mesas/vagas por tipo, 1–200) salva via
`PUT /parking-lots/{id}/reservations/settings`; **fila de pendentes**
em destaque; lista com **filtros por status e dia**; cada pedido com
visitante (nome, e-mail, telefone/WhatsApp se houver), quando/
duração/quantidade/observação e ações conforme status e horário —
**confirmar**, **recusar** (motivo obrigatório, o visitante vê),
**cancelar** confirmada futura (motivo opcional), **concluir** e
**não compareceu** depois que começa — com confirmação no destrutivo
e erro do servidor no card sem perder o estado. Local ainda não
aprovado mostra aviso de que os pedidos só chegam depois da aprovação
(a configuração já pode ficar pronta).

**Avisos, conta e métricas**: avisos de reserva são a categoria
`reservations` (calendário petróleo na central; recusa/cancelamento
pelo dono ganham o tom de alerta) com tipos `reservationNew` e
`reservationCancelledByVisitor` para o dono e `reservationConfirmed`,
`reservationRejected` e `reservationCancelledByOwner` para o
visitante. `/conta` ganha o interruptor **Reservas** na seção Avisos
(padrão ligado; o `PUT` de preferências leva os seis campos:
`coupons`, `movement`, `decisions`, `events`, `points`,
`reservations`). O painel `/metricas` mostra o card **Reservas
pedidas** quando os totais trazem `reservationRequests`.

**Contrato**: DTO público e do dono ganham `reservationsEnabled` e
`reservationCapacity` (o do dono também `pendingReservationsCount`).
Pedir é `POST /public/parking-lots/{id}/reservations` **logado** —
o interceptor anexa o JWT nessa rota pública (exceção que exige
conta: 401 ali desloga e vai ao login com retorno, nunca repete
anônimo) — com `{ startsAtUtc, durationMinutes: 60|120|180|240,
partySize: 1–20, phone?, note? }` → `201` com a reserva; erros
`{ error }` em pt-BR. `GET /me/reservations` → `{ items }` e
`POST /me/reservations/{id}/cancel` → reserva atualizada. Dono:
`GET /parking-lots/{id}/reservations?status=&date=YYYY-MM-DD` →
`{ items }` com `visitorEmail`;
`PUT /parking-lots/{id}/reservations/settings { enabled, capacity }`
→ `{ reservationsEnabled, reservationCapacity }`;
`POST /parking-lots/{id}/reservations/{reservationId}/confirm|reject
{reason}|cancel{reason?}|complete|no-show` → reserva atualizada.
Reserva: `{ id, placeId, placeName, placeType, startsAtUtc,
endsAtUtc, durationMinutes, partySize, phone, note, status:
pending|confirmed|rejected|cancelled|completed|noShow|expired,
statusReason, visitorName, createdAtUtc }` (dono também
`visitorEmail`). Datas exibidas no fuso America/Sao_Paulo. Tudo passa
pelo proxy existente (`/public`, `/me`, `/parking-lots`) — nenhuma
rota nova de proxy, e a chave `^/me(/.*)?$` continua valendo (não
voltar para `/me`, que roubava `/meus-*` e `/metricas` no F5).
Models em `shared/models.ts`, rótulos/selos/formatação em
`shared/reservations.ts`, chamadas em `core/reservations.service.ts`.

**Como testar o ciclo** (backend no perfil http + `npm start`):

1. Como **dono**, abra **Meus locais → Reservas** num local aprovado,
   ligue as reservas, defina a capacidade (ex.: 5 mesas) e salve.
2. Como **visitante logado** (outra conta), abra a página pública do
   local: a seção **Reservar** aparece. Peça para daqui a algumas
   horas e confira o "pedido enviado, aguardando confirmação" e o
   pedido em **Minhas reservas** (Aguardando confirmação). Deslogado,
   a seção mostra o convite para entrar.
3. Como dono, o pedido está na fila **Aguardando sua decisão** (e o
   badge aparece no card em Meus locais): **confirme** — o visitante
   recebe o aviso e vê Confirmada. Peça outra e **recuse** com motivo:
   o visitante vê Recusada com o motivo.
4. Cancele uma confirmada futura como visitante (o dono é avisado) e
   outra como dono; depois do horário de início, **conclua** uma e
   marque **não compareceu** em outra. Confira os filtros por status
   e dia, o interruptor **Reservas** em `/conta` e o card **Reservas
   pedidas** em `/metricas`.

## Tempo real (SignalR)

Logado, o app mantém uma conexão de **tempo real** com a API (hub
SignalR em **`/hubs/realtime`**, na mesma origem do front) para as
telas acompanharem o que acontece sem você recarregar:

- **Sino de avisos**: aviso novo atualiza o badge na hora; com
  `/avisos` aberta, o aviso entra na lista sozinho, sem duplicar.
- **Reservas**: em `/minhas-reservas`, o selo muda sozinho quando o
  dono confirma/recusa/cancela; em `/meus-locais/:id/reservas`,
  pedido novo entra na fila e cancelamento do visitante reflete na
  hora; o **badge de pendentes** do card em Meus locais acompanha.
- **Pontos**: saldo no menu, no atalho em `/conta` e em
  `/meus-pontos` (com progresso e histórico) atualiza quando um
  cupom da conta é validado no balcão ou uma recompensa é trocada.

**Como funciona** (`src/app/core/realtime.service.ts`, pacote oficial
**`@microsoft/signalr`**): conecta **só logado** — deslogar
desconecta, trocar de conta reconecta já com o token novo. A
autenticação é o padrão do SignalR: o JWT atual vai como
`access_token` na negociação/WebSocket (WebSocket no navegador não
aceita header `Authorization`). Os eventos do servidor são
`notificationCreated` (`notificationId`, `category`, `title`,
`unreadCount`), `reservationChanged` (`reservationId`, `placeId`,
`status`) e `pointsChanged` (`balance`), sempre só para a conta dona
da conexão. A biblioteca é carregada **sob demanda** ao logar: quem
só navega na busca pública não baixa esse código no carregamento
inicial. Não há toast nem indicador de conexão: reconectar é rotina
silenciosa.

**Para aplicar esta etapa**: rode **`npm install`** nesta pasta (o
`@microsoft/signalr` é pacote novo, já travado no
`package-lock.json`) e **reinicie o `npm start`** — o
`proxy.conf.json` ganhou a rota `/hubs` com `ws: true` repassando
para `http://localhost:5096`, e proxy só é lido na subida do
servidor de dev. No `npm run start:pwa`, o `tools/serve-pwa.mjs` já
repassa a negociação e o upgrade de WebSocket de `/hubs/*` para a
API. O hub fica **fora do cache do PWA** (`!/hubs/**` nas
`navigationUrls` do `ngsw-config.json`, nenhum `dataGroup`): tempo
real nunca vem de cache. Em produção, o reverse proxy do domínio
(Caddy no pacote de deploy) precisa repassar **`/hubs`** para a API
com upgrade de WebSocket, como já faz com `/me` e `/admin-api` —
sem isso, o app funciona normal, só sem tempo real (ver limites).

**Como testar** (backend no perfil http + `npm start`, duas janelas
ou dois navegadores/perfis, um para cada conta):

1. Janela do **dono**: entre, abra **Meus locais** (ou a fila em
   **Reservas** do local) e deixe a tela parada, sem tocar.
2. Janela do **visitante** (outra conta): peça uma reserva no local.
   Na janela do dono, o badge de pendentes/fila atualiza **sozinho**
   e o sino ganha o aviso — sem F5.
3. Como dono, **confirme** a reserva: na janela do visitante aberta
   em **Minhas reservas**, o selo vira **Confirmada** sozinho e o
   sino atualiza.
4. Pontos: com `/meus-pontos` aberta numa janela, valide um cupom da
   conta na outra (dono, em **Cupons → validar**): o saldo sobe na
   hora, com o lançamento novo no histórico.
5. Para conferir a conexão: DevTools → **Network → WS** mostra
   `realtime` conectado (101) depois do login, e some ao deslogar.

**Limites — tempo real é melhoria, nunca requisito**: sem conexão
(backend antigo sem o hub, API fora do ar, rede caiu, proxy sem
WebSocket), **o app funciona como antes**: sino pelo polling leve de
60s e ao navegar/focar, páginas recarregando ao abrir/navegar. A
reconexão é automática com espera crescente (0s, 2s, 5s, 10s, 30s e
depois 1x/minuto) enquanto estiver logado; se a negociação for
**recusada** (401/403 — token inválido/expirado — ou 404 — backend
ainda sem o hub), o front **para de tentar com aquele token**, sem
loop: volta a tentar ao entrar de novo ou recarregar a página. Com a
aba fechada ou o celular bloqueado, o tempo real não chega — quem
cobre esse caso é o **push no celular** (seção Avisos push), para
quem ligou o interruptor neste aparelho; sem push, ao reabrir sino e
telas conferem pela API como sempre.

## PWA — instalar no celular

O Maré é um **PWA**: dá para instalar no celular como aplicativo, com ícone
na tela inicial e abertura em tela cheia, sem loja de aplicativos. O
`manifest.webmanifest` (nome, cores do tema e ícones "P" em `public/icons/`) e
o **service worker** já estão prontos: o registrado é o
`public/mare-sw.js`, que importa o service worker do Angular
(`ngsw-worker.js`/`ngsw-config.json`, cache da casca e atualizações) e
cuida dos avisos push (seção Avisos push no celular).

Detalhe importante: o service worker **só existe no build de produção** — no
`npm start` (desenvolvimento) ele fica desligado de propósito, porque cache
atrapalha o desenvolvimento. E PWA instalável exige **HTTPS**. Por isso existe
um jeito simples de servir o build de produção na sua máquina, com o mesmo
proxy da API do desenvolvimento:

```bash
npm run start:pwa   # faz o build de produção e serve na porta 4200
```

Isso roda o `tools/serve-pwa.mjs` (Node puro, sem dependência nova): serve a
pasta `dist/parking-frontend/browser` com fallback de SPA e repassa `/auth`,
`/parking-lots`, `/public`, `/me`, `/uploads`, `/admin-api` e `/hubs`
(tempo real, incluindo o upgrade de WebSocket) para a API em
`http://localhost:5096`.

### Instalar no Android (pelo ngrok)

1. Suba a **API** no perfil http (porta 5096).
2. Nesta pasta: `npm install` (primeira vez) e `npm run start:pwa`.
3. Em outro terminal: `ngrok http 4200`.
4. Abra a URL **https** do ngrok no **Chrome do celular** e navegue um pouco.
5. Toque em **Instalar aplicativo** — no banner que aparece no rodapé do app
   ou no menu do Chrome (⋮ → **Instalar app** / **Adicionar à tela inicial**).
6. Abra pelo ícone **Maré** na tela inicial: ele abre em tela cheia, sem a
   barra do navegador.

No iPhone/iPad a instalação é manual (o Safari não oferece o botão): abra no
Safari, toque em **Compartilhar** e depois em **Adicionar à Tela de Início** —
o app mostra essa dica num banner discreto. Se você dispensar o convite
("Agora não"), ele só volta a aparecer depois de 30 dias.

### O que fica offline — e o que não fica

- **Offline só a casca do app**: telas, JS/CSS e ícones ficam em cache, então o
  aplicativo abre mesmo sem rede. As **fotos** não ficam no cache do service
  worker: no combo Cloudflare Pages + Render + R2 elas vêm de outro domínio
  (R2, ou `/uploads` no Render), onde a resposta para o `<img>` é opaca e o
  service worker não a cachearia de qualquer forma — quem guarda é o cache
  HTTP normal do navegador, conforme os headers de quem serve a foto. (O
  grupo de cache de fotos que existia para o deploy de mesma origem foi
  removido na adaptação para a Pages: o padrão `/uploads/**` do service
  worker casa com a URL completa, inclusive a de outro domínio, e com o
  timeout dele uma foto antiga no Render "acordando" viraria erro em vez de
  esperar. Se um dia o deploy voltar a ser de mesma origem e você quiser as
  fotos offline de volta, é recriar um `dataGroups` com `urls:
  ["/uploads/**"]` no `ngsw-config.json`.)
- **Dados sempre da rede**: vagas, preços e horários **nunca** são cacheados —
  as respostas da API (`/auth`, `/parking-lots`, `/public`, `/me`,
  `/admin-api`, `/hubs`) passam direto, inclusive os avisos da conta
  e o tempo real. Isso vale também com a API em outro domínio (Render): o
  service worker não tem nenhum `dataGroups` — só cacheia a casca do app —
  então API, hub e fotos de outro domínio nunca entram em cache nem são
  interceptados.
  Sem internet, a busca não carrega dados novos (e o mapa não carrega os
  tiles do OpenStreetMap, que também ficam fora do cache).

### Atualização

Quando uma versão nova é publicada (novo build servido), o service worker
baixa em segundo plano e o app mostra **"Nova versão disponível — Atualizar"**
no rodapé. Nada recarrega sozinho no meio do uso: a troca acontece quando
você toca em **Atualizar**.

### `npm start` × `npm run start:pwa`

| Comando | Para quê |
|---|---|
| `npm start` | Desenvolvimento: `ng serve` com live reload, sem service worker. |
| `npm run start:pwa` | Testar como produção: build otimizado + service worker + proxy, pronto para instalar pelo ngrok. Sem live reload — mudou o código, rode de novo. |

## Deploy em produção

O pacote completo de deploy (Docker Compose com Caddy/HTTPS, SQL Server,
API, backup e passo a passo) fica na pasta irmã **`parking-deploy`** —
comece pelo `README.md` dela. Este front já traz o `Dockerfile` de
produção (build Angular servido pelo nginx, com cache correto para o PWA);
o Caddy repassa `/auth`, `/parking-lots`, `/public`, `/me`, `/uploads`,
`/admin-api` e `/hubs` para a API na mesma origem — nesse deploy o `apiUrl`
de produção deve ficar **vazio** (`''`), trocando o placeholder que vem no
`environment.ts` (pensado para o combo Pages + Render, capítulo abaixo).
**Atenção:** o `/me` (conta do visitante),
o `/admin-api` (painel de administração) e o `/hubs` (tempo real, com
upgrade de WebSocket) precisam estar na lista de repasse do Caddy do
pacote de deploy — sem os dois primeiros, a conta e o painel não
carregam em produção; sem o `/hubs`, só o tempo real fica de fora.

## Publicar o front na Cloudflare Pages (combo gratuito)

Este é o caminho do **combo gratuito**: front na **Cloudflare Pages**, API no
**Render** (outro domínio) e fotos no **Cloudflare R2**. O passo a passo
completo do combo (contas, Render, R2, variáveis e CORS) fica no **guia geral
de hospedagem**; aqui está só a parte do front, na ordem certa:

1. **Publique a API no Render primeiro** (guia geral) e pegue a URL pública
   dela, algo como `https://mare-api.onrender.com`.
2. **Troque o placeholder da `apiUrl`**: em
   `src/environments/environment.ts`, na linha do `apiUrl`, troque
   `'https://troque-aqui-a-url-da-api.onrender.com'` pela URL do Render
   (https, sem barra no final). É a única troca de código para publicar —
   REST, tempo real (SignalR) e fotos antigas `/uploads/...` saem todos
   dessa URL; foto nova já vem com URL absoluta do R2 e passa direto.
3. **Publique o front na Pages** por um dos dois caminhos abaixo. Você ganha
   uma URL tipo `https://mare.pages.dev`.
4. **Volte no Render e libere o CORS** para a URL da Pages (origem exata,
   ex.: `https://mare.pages.dev`) — sem isso o navegador bloqueia as
   chamadas, inclusive a negociação do hub de tempo real. Esse passo é do
   guia geral; se depois ligar um domínio próprio na Pages, libere esse
   domínio no CORS também.

### Build de produção

```bash
npm install   # só na primeira vez
npm run build
```

A saída é a pasta **`dist/parking-frontend/browser`** — é ela (o conteúdo
dela) que vai para a Pages. Dentro já saem o `index.html`, os JS/CSS com
hash, `manifest.webmanifest`, ícones, `mare-sw.js` (service worker
registrado), `ngsw-worker.js`/`ngsw.json` e os
arquivos `public/_redirects` e `public/_headers` (abaixo). Não há
`404.html` na raiz — e não crie um (ver fallback de SPA abaixo).

### Caminho A (recomendado): Pages conectado ao GitHub

Com o código num repositório do GitHub, cada `push` publica sozinho — é o
caminho mais simples no dia a dia, porque trocar a `apiUrl` ou qualquer tela
vira só commit + push:

1. No painel da Cloudflare: **Workers & Pages → Create → Pages → Connect to
   Git** e escolha o repositório.
2. Configure o build:
   - **Root directory**: a pasta deste front dentro do repositório (se o
     repositório for só o front, deixe a raiz).
   - **Build command**: `npm run build`
   - **Build output directory**: `dist/parking-frontend/browser`
     (relativo ao root directory).
   - **Node**: o `.nvmrc` deste projeto já pede Node 22 (o Angular 21 exige
     Node `^20.19 || ^22.12 || >=24`); se a Pages ignorar o arquivo, defina a
     variável de ambiente `NODE_VERSION` = `22` nas configurações do projeto.
3. **Save and Deploy**. A primeira publicação gera a URL `*.pages.dev`.

### Caminho B: upload direto da pasta do build

Sem Git: rode `npm run build` na sua máquina e, no painel da Cloudflare,
**Workers & Pages → Create → Pages → Upload assets**, arrastando o
**conteúdo** de `dist/parking-frontend/browser` (não a pasta `dist` inteira).
Funciona igual, mas cada atualização exige build + upload de novo — por isso
o caminho A é o recomendado. Quem preferir terminal pode usar o Wrangler:
`npx wrangler pages deploy dist/parking-frontend/browser --project-name mare`.

### F5 nas rotas, cache e PWA na Pages (já resolvido no projeto)

- **F5 em qualquer rota** (`/meus-pontos`, `/metricas`, `/minhas-reservas`,
  `/local/<id>`): a Pages tem fallback de SPA **embutido** — sem arquivo
  estático e sem `404.html`, ela entrega o `index.html` e o Angular resolve
  a rota. Por isso o `public/_redirects` **não tem regra nenhuma** (só o
  comentário explicando): a regra clássica do Netlify
  (`/* /index.html 200`) é detectada como loop e ignorada na Pages, e uma
  regra `/*` que funcione engoliria os JS/CSS e o service worker. A única
  coisa que quebra o fallback é criar um `404.html` na raiz do build — não
  crie.
- **Cache** (`public/_headers`): `index.html` (inclusive via fallback),
  `mare-sw.js`, `ngsw.json`, `ngsw-worker.js`, `safety-worker.js` e `manifest.webmanifest`
  com `no-cache` (revalidam sempre, para o PWA nunca ficar preso numa versão
  antiga); JS/CSS/media com hash no nome imutáveis por um ano; ícones por
  uma semana.
- **PWA**: manifest e ícones são da mesma origem da Pages, então instala
  direto pelo domínio publicado (HTTPS já vem da Pages). O service worker
  cacheia só a casca do app (nenhum `dataGroups`); API, hub e fotos de outro
  domínio (Render/R2) nunca entram no cache dele nem são interceptados. Se
  um dia trocar o domínio do front, o PWA instalado continua apontando para
  o domínio antigo — reinstale pelo novo.

### Conferência rápida depois de publicar

1. Abra a URL da Pages: a busca carrega os locais (chamada cross-origin para
   o Render; se a API gratuita estiver "dormindo", a primeira chamada pode
   demorar — comportamento do Render, detalhado no guia geral).
2. Dê **F5** em `/local/<id>` de um local e em `/meus-pontos` (logado): a
   página volta na mesma rota, sem 404.
3. Confira uma **foto** de local: foto nova vem do R2 (URL absoluta), foto
   antiga de `/uploads/...` vem do domínio do Render.
4. **Login** e uma ação de tempo real (ex.: dono confirma uma reserva e a
   tela do visitante atualiza sem F5): valida REST + SignalR cross-origin e
   o CORS dos dois.
5. Instale o **PWA** pelo Chrome do celular a partir do domínio da Pages.

## Noite completa (28/12/2026)

Na página pública de bar ou quiosque de praia, o cartão **Montar noite
completa** leva a `/local/:id/noite-completa`: destino, resumo "Sua noite"
e estacionamentos próximos sugeridos pela API
(`GET /public/parking-lots/{id}/night-plan`, sem login), com distância,
caminhada estimada, vagas/aberto/cupom/reserva em estado honesto, seletor
de raio 1/2/5 km e compartilhamento do roteiro (Web Share ou copiar).
Pegar cupom e reservar vaga continuam no detalhe do estacionamento.
Sem migration e sem variável nova. Para publicar esta etapa: substitua a
pasta preservando `src/environments/environment.ts` (URL real da API) e
`wrangler.jsonc`, commit e push em `new-parking-web` (e o backend em
`new-parking-api`); teste abrindo um bar/quiosque aprovado, montando o
roteiro e dando F5 na rota `/noite-completa`.

## Preço e vagas desconhecidos (29/12/2026)

Correção a partir do card do Estacionamento Gonzaga (Santos), cadastrado
só com diária/mensal e sem total de vagas: preço zerado e
`totalSpots = 0` são dado **desconhecido**, não "grátis"/"lotado".
Helper `src/app/shared/parking-info.ts` (`knownPrices`, `chipPrices`,
`spotsState`) usado em card, popup/pino do mapa, detalhe público,
Noite completa e painel admin: só preço conhecido (> 0) aparece
(sem nenhum, "Preço não informado"); vagas desconhecidas viram
"Vagas não informadas" e "Sem vagas" só com total conhecido e zero
livres. Sem migration e sem variável nova. Publicação: preservar
`src/environments/environment.ts` (URL real da API) e `wrangler.jsonc`,
commit/push no repositório do front (e do backend, que ordena preço
desconhecido por último).

## Sorveteria + aba Comer e beber (29/12/2026)

Novo tipo **sorveteria** (`iceCreamShop`), com o comportamento de
bar/café: descrição, faixa de preço, movimento agora, **cardápio**
(rótulo Cardápio), agenda, cupons/pontos, reserva de mesa e destino da
**Noite completa** — sem clima/mar (só quiosque) e sem vagas/preço por
hora (só estacionamento). Comodidades dela: **self-service**
(`selfService`), **açaí** (`acai`), delivery, área externa, pet
friendly, espaço kids, acessível, Wi-Fi, Pix e cartão (rótulos
existentes reaproveitados). Pino **S** rosa framboesa, selo Sorveteria,
7 cartões no cadastro e sorveteria no pedido de acesso de dono novo.

A busca trocou as abas por tipo por **Todos · Estacionamentos ·
Quiosques · Comer e beber · Beleza**; dentro de Comer e beber, chips
**Todos · Bares · Pizzarias · Cafés · Sorveterias** refinam o grupo.
URL: grupo `?tipo=comer-e-beber`, subfiltro
`?tipo=bar|pizzeria|cafe|iceCreamShop` (link antigo `?tipo=bar`
continua funcionando e cai na aba do grupo com o chip Bares), Beleza
`?tipo=beautyStudio`, estacionamento/quiosque como antes e Todos sem
parâmetro — F5 direto em cada URL funciona. Na API, o grupo chama
`type=bar,pizzeria,cafe,iceCreamShop` (o parâmetro `type` aceita um
tipo ou lista por vírgula). As comodidades do filtro acompanham:
subfiltro específico mostra as do tipo, o Todos do grupo mostra a
união dos 4 tipos sem duplicar, e trocar de aba/subfiltro limpa as
comodidades incompatíveis selecionadas.

Sem variável nova no front. Publicação: junto do backend que aceita
`iceCreamShop` e a lista em `type`; preservar
`src/environments/environment.ts` (URL real da API) e `wrangler.jsonc`,
commit/push no repositório do front (e do backend). Teste: abrir
`/?tipo=comer-e-beber` (4 tipos + chips), refinar em Sorveterias,
abrir o link antigo `/?tipo=bar`, cadastrar uma sorveteria e conferir
cardápio/reserva/Noite completa no detalhe dela.

## Avisos de administração (29/12/2026)

Quem administra a Maré passa a ser avisado — central de avisos, sino
e push, como os outros avisos — quando chega **solicitação de dono
nova** (tipo `adminOwnerRequest`) ou **local novo aguardando
aprovação** (tipo `adminPlacePending`), na categoria nova `admin`.
Na central, o aviso vem com selo **Administração** e ícone
azul-petróleo com desenho champanhe (escudo na solicitação de dono,
prancheta no local aguardando); categoria/tipo desconhecido continua
caindo no ícone e no rótulo genéricos, sem quebrar a lista.

Tocar no aviso (ou na notificação push) abre o painel já na aba
certa pelo `linkUrl` do servidor: `/admin?aba=owners` (Solicitações
de dono) ou `/admin?aba=queue` (Aguardando aprovação) — a query
string sobrevive nos dois caminhos (clique na central via roteador;
push via `mare-sw.js`/`push.service.ts`, que só aceitam rota interna
e preservam `pathname + search + hash`). O painel aceita
`?aba=overview|owners|queue|places|users` na abertura e no F5,
carregando os dados da aba; valor ausente ou inválido cai em Visão
geral, sem reescrever a URL. Trocar de aba na tela atualiza o
`?aba=` com `replaceUrl` (o botão voltar não passeia pelas abas), e
navegar para outra aba com o painel já aberto (ex.: toque no push
estando em `/admin`) também troca a aba. O sino/badge não muda:
aviso de administração conta nos não lidos pelo mesmo fluxo
(SignalR na hora, polling de 60s de reserva).

Preferência nova `admin` em
`GET/PUT /me/notification-preferences` (padrão ligado; campo ausente
em API antiga = ligado, como `events`/`points`/`reservations`, e o
PUT seguinte já leva os sete campos). Na seção **Avisos** de
`/conta`, o interruptor **Avisos de administração** aparece **só
para conta admin** (o front já sabe pelo `isAdmin` do perfil) junto
dos outros; para as demais contas ele nem aparece, e o campo segue
no conjunto enviado ao servidor sem efeito.

Sem variável nova no front e sem mexer em `mare-sw.js`,
`wrangler.jsonc` ou no proxy. Publicação: junto do backend que gera
os avisos `admin` (categoria/tipos/preferência e `linkUrl` acima);
preservar `src/environments/environment.ts` (URL real da API) e
`wrangler.jsonc`, commit/push no repositório do front (e do
backend). Teste: como admin, pedir acesso de dono com outra conta e
cadastrar um local novo; conferir o aviso na central e no celular,
tocar e cair na aba certa do painel, dar F5 em `/admin?aba=queue` e
desligar/religar **Avisos de administração** em `/conta`.

## Aprovar todos no painel admin (29/12/2026)

Botão **Aprovar todos** nas abas **Aguardando aprovação** e
**Solicitações de dono** do `/admin`, visível só quando a fila tem
itens. O clique abre confirmação com a quantidade ("Aprovar os N
locais aguardando?"); confirmando, o botão vira "Aprovando…"
desabilitado (decisões individuais também travam durante o lote),
chama `POST /admin-api/places/approve-all` ou
`POST /admin-api/owner-requests/approve-all`, recarrega a lista e o
badge e mostra a mensagem do servidor com a contagem. Se restarem
itens (teto de 200 por chamada no backend) ou algum falhar, a tela
avisa e o botão continua para aprovar o restante.

Sem variável nova. Publicação junto do backend dos endpoints acima;
preservar `src/environments/environment.ts` (URL real da API) e
`wrangler.jsonc`, commit/push no repositório do front (e do
backend). Teste: com itens nas duas filas, aprovar todos em cada
aba e conferir confirmação com quantidade, lista esvaziando, badge
zerando e mensagem de sucesso.

## Planos e gating de recursos (29/12/2026)

Planos do dono (o plano é da **conta**): **Essencial** grátis,
**Plus** R$ 29,90/mês por local (cupons, agenda de eventos e
reservas), **Pro** R$ 49,90/mês por local (tudo do Plus + pontos/
recompensa, câmeras, métricas e avisos push de divulgação) e
**Multi** R$ 99,90/mês na conta (o Pro em até 10 locais da mesma
conta; acima disso, contato com a equipe). Visitante continua
grátis para sempre (faixa separada no topo de `/planos`, sem card).

**Preço, contato, limite do Multi e textos** ficam num único arquivo
comentado em pt-BR: `src/app/shared/plans.config.ts`
(`PLUS/PRO/MULTI_MONTHLY_PRICE_BRL`, `MULTI_PLACE_LIMIT`,
`PLANS_CONTACT` — WhatsApp com DDD, o DDI 55 entra na hora de montar
o link `wa.me`; e-mail é o fallback). É só editar ali e publicar o
front de novo.

**Contrato com o backend:** o perfil (`GET /me`) traz `plan`
(`essential`/`plus`/`pro`/`multi`), `planExpiresAtUtc` e
`planFeatures` (`coupons`, `events`, `reservations`, `points`,
`cameras`, `metrics`, `pushMarketing`). O front lê isso via
`AccountSyncService` (`plan`, `planExpiresAtUtc`, `planFeatures`,
`isPlanLocked`) e mostra o cadeado; o backend confere de novo e
responde **403 com mensagem em pt-BR**, que as telas exibem como
recebida. Sem `plan`/`planFeatures` (API antiga ou perfil ainda não
carregado) nenhuma tela trava — publicar o front antes do backend
não quebra ninguém. A ativação é **manual**: o CTA de cada plano
pago abre o WhatsApp da equipe com mensagem pronta do plano, e a
administração troca o plano na aba **Usuários** do `/admin` (selo
com o plano e a validade, select Essencial/Plus/Pro/Multi +
validade opcional, `PUT /admin-api/users/{id}/plan`
`{plan, planExpiresAtUtc}`; validade vai como fim do dia UTC da
data escolhida e Essencial vai sem validade). Não há pagamento
online nesta etapa.

**Cadeado por tela** (componente `src/app/shared/plan-lock.ts`,
estilo global `.plan-lock` em `src/styles.css` — plano mínimo +
preço + plano atual, botão para `/planos`). A regra é não esconder
o que já existe; trava criar/configurar de novo:

- **Cupons** (`/meus-locais/:id/cupons`, Plus): lista, contadores e
  validar no balcão continuam; pausar e excluir continuam; criar,
  editar e reativar campanha travam. Cupom já criado vale até
  expirar. No formulário, o **custo em pontos** (recompensa, Pro)
  fica desabilitado com cadeado compacto para quem é Plus.
- **Eventos** (`/meus-locais/:id/eventos`, Plus): agenda existente
  visível, pausar/excluir liberados; criar/editar/reativar travam.
- **Reservas** (`/meus-locais/:id/reservas`, Plus): pedidos que já
  chegaram continuam visíveis e confirmar/recusar/cancelar/
  concluir seguem liberados; a configuração (ligar/capacidade) não
  salva.
- **Câmeras** (`/meus-locais/:id/cameras`, Pro): câmeras existentes
  visíveis, ocultar/remover/reordenar liberados; adicionar, editar
  e tornar pública travam.
- **Métricas** (`/metricas`, Pro): sabendo que está travado, nem
  chama a API e mostra só o cadeado; se o servidor responder 403, a
  mensagem dele aparece junto do cadeado.
- **Push de divulgação** não tem tela própria do dono (é automático
  ao criar cupom/evento): entra no comparativo e a trava é do
  backend.

**Conta e menus:** `/conta` mostra o plano atual com a validade
(se houver) e link para `/planos`; quem está logado vê o card do
plano atual marcado em `/planos`. Links para `/planos`: rodapé,
cadastro de dono, seção "Meu estabelecimento" da conta e menu da
conta (desktop e mobile) de quem tem local.

Publicação: preservar `src/environments/environment.ts` (URL real
da API — no zip ele segue placeholder) e `wrangler.jsonc`,
commit/push no repositório do front, junto do backend com o
contrato acima. Teste: abrir `/planos` direto (F5 funciona),
conferir os 4 cards/preços e os CTAs de WhatsApp, entrar com conta
Essencial/Plus/Pro e conferir os cadeados das telas acima, a conta
mostrando o plano e a troca de plano na aba Usuários do `/admin`.

## Polimento visual + toast que some sozinho (30/12/2026)

Etapa só de front, **sem migration e sem backend**, sem trocar a
identidade (azul-petróleo + champanhe) nem a escala aprovada (base
13,5px, botões 38px, inputs 40px):

- **Toast global** (`core/toast.service.ts` + `shared/toast-host.ts`,
  montado no `app-root`): antes cada tela tinha seu `feedback` e
  algumas esqueciam o timer — a notificaçãozinha de aprovar/alterar
  nunca sumia sozinha. Agora o ciclo de vida mora num lugar só:
  sucesso some em ~4s, info ~4,5s, erro ~6,5s; animação de entrada
  e saída; botão × para fechar na mão; passar o mouse (ou focar)
  pausa a contagem; vários empilham sem sobrepor (teto de 3, mensagem
  repetida renova o tempo em vez de duplicar); `aria-live` educado
  para sucesso e assertivo para erro. Todas as telas que mostravam
  feedback flutuante migraram para ele (admin, Meus locais, editores
  de cardápio/câmeras/cupons/eventos/reservas, avaliações, Minhas
  avaliações e Minhas reservas).
- **Fluidez e conforto** (`src/styles.css`): transições consistentes
  com tokens de movimento (`--dur-fast/--dur-med/--ease-soft`), botão
  eleva 1px no hover (só com mouse) e responde ao toque, card de
  local eleva de leve com zoom contido na foto, abas/chips/toggles
  com troca de estado suave, foco de teclado com anel bem visível,
  `--faint` um degrau mais escuro para legenda/placeholder legível,
  `text-wrap: balance/pretty` nos títulos/textos e respeito a
  `prefers-reduced-motion` (que já existia e continua valendo).
- **Busca pública rola até os resultados**: Enter no campo de busca
  (envia na hora, fecha o teclado no celular), localização obtida e
  filtro aplicado descem suavemente até mapa/resultados quando eles
  ainda não estão à vista — principalmente no celular, onde os
  filtros ocupam a tela. Digitar não rola a cada tecla, o
  carregamento inicial não rola, ordenar/limpar filtros não rolam e
  quem prefere movimento reduzido vai direto, sem animação.
- **Admin → Usuários refeita**: cabeçalho com contagem
  ("4 de 4 contas"), busca por nome/e-mail (da API, como antes) +
  chips de filtro rápido locais (Todos, Donos, Dono em análise,
  Plano pago, Administração, Bloqueados), cards com avatar de
  iniciais, selos claros de papel/plano/bloqueado, grade de dados
  (locais, conta desde, plano válido até), editor de plano em painel
  próprio dentro do card e ações organizadas na lateral (no celular
  viram linha embaixo, 390px sem rolagem horizontal). Estados de
  carregando (skeleton), erro com retry e vazio (busca sem resultado
  × filtro sem ninguém, com "Ver todos"). Nenhum endpoint ou regra
  mudou: plano continua `PUT /admin-api/users/{id}/plan`, bloquear/
  excluir seguem com as mesmas confirmações.

Publicação: preservar `src/environments/environment.ts` com a URL
real da API (no zip ele segue placeholder) e o `wrangler.jsonc`
(agora com `name: "mare"` — endereço atual
https://new-parking-web.mareapp.workers.dev), commit/push no
repositório do front; a Cloudflare publica sozinha. Como o endereço
mudou de subdomínio, quem instalou o PWA ou ligou push no endereço
antigo precisa reinstalar/reativar no novo. Teste: aprovar um local
no `/admin` e ver o toast sumir sozinho, buscar um local no celular
e apertar Enter (desce até os resultados), "Usar minha localização"
idem, e a aba Usuários no desktop e no celular.


## Edição de qualquer local pelo admin (30/12/2026)

No painel `/admin`, cada card de local (fila de aprovação e aba
**Locais**) ganhou o botão **Editar**, que abre o **mesmo formulário**
do dono em modo administração na rota `/admin/locais/:id/editar`
(guard `adminGuard`, como o painel):

- Banner claro no topo: "Editando como administrador — local de
  {dono}. Salvar não muda o dono nem o status de aprovação."
- Carrega, salva e mexe na galeria pelas rotas `/admin-api/places/...`
  (a API exige `isAdmin`; dono comum é barrado no guard e receberia
  403 da API). Tipo continua imutável e as validações são as mesmas
  do dono. Sem caixa de "reenviar para aprovação" neste modo.
- Salvar volta para `/admin?aba=places` com **toast** de sucesso
  (toast global, some sozinho); voltar/cancelar também retornam ao
  painel. Cardápio, cupons, eventos, câmeras e reservas de terceiros
  não são editáveis por aqui — só dados do local e galeria.

Publicação: preservar `src/environments/environment.ts` com a URL
real da API (no zip ele segue placeholder) e o `wrangler.jsonc`
(`name: "mare"`), commit/push nos dois repositórios (backend junto,
sem migration). Teste: editar um local de outro dono pela aba
Locais, salvar e conferir o toast e a lista atualizada, no desktop e
no celular.

## Agenda de verdade para estúdios de beleza (30/12/2026)

Etapa do front contra o contrato novo do backend (publicar junto;
front antes do backend degrada sem quebrar — ver abaixo). A agenda
online do estúdio é **recurso Pro** (`planFeatures.studioBooking`;
Multi também tem), ao lado de pontos/câmeras/métricas/push no card
do Pro e no comparativo de `/planos` — preços e contato inalterados.

**Serviços com duração**: no editor de Serviços
(`/meus-locais/:id/cardapio`, só `beautyStudio`) cada serviço ganha
**duração em minutos** (5–480, padrão 30; o input numérico é
convertido com `String(valor ?? '').trim()` antes de validar, como
os outros campos numéricos). A lista do editor e a seção Serviços
do detalhe público mostram **"45 min"**. Outros tipos não têm o
campo e não mandam `durationMinutes` ao salvar.

**Detalhe público do estúdio** (`/local/:id`): com a agenda ligada,
o fluxo guiado (`parking-detail/studio-booking-section`) substitui
a reserva genérica — **serviço** (nome, duração, preço ou
"Consultar", agrupado por categoria) → **profissional ou Qualquer
um** (avatar com foto ou iniciais; só quem atende o serviço, com
`serviceIds` vazio = atende todos) → **dia** (chips dos próximos
dias até `maxAdvanceDays`, teto 30, fuso America/Sao_Paulo) →
**horários livres** da grade (chips; dia sem horário mostra o vazio
honesto; com "Qualquer um" o mesmo horário de vários profissionais
vira um chip só) → telefone/observação opcionais → **resumo** →
confirmar. Escolher pode ser deslogado; confirmar exige conta,
como hoje (convite de login/cadastro com retorno, no resumo).
Sucesso com toast global: confirmação automática mostra
**"Horário confirmado!"**, manual mostra **"aguardando confirmação
do estúdio"**. Erro de horário ocupado (409 ou mensagem do
servidor) mostra o erro, limpa a escolha e **recarrega a grade**.
Agenda desligada/indisponível (`unavailableReason`), erro ou API
antiga (404): volta a **reserva genérica atual** quando ela está
ligada; desligada também, a seção some como antes.

**Dono** (`/meus-locais/:id/reservas`, seção **Agenda do estúdio**,
`reservation-manager/studio-agenda-manager`; outros tipos com o
gerenciador intacto): ligar/desligar a agenda online (cadeado Pro
com convite para `/planos` quando `planFeatures.studioBooking` é
false — o que já existe continua visível), **confirmação
automática × manual**, **passo da grade** e **antecedência mínima**
em minutos. Ligar a agenda também liga os pedidos de reserva do
local (senão o cliente veria a grade e não confirmaria). CRUD de
**profissionais** (nome, ativo/pausado, serviços que atende — todos
por padrão —, remover com confirmação) com **jornada semanal**
editável por dia (trabalha/folga/24h + abre/fecha) ou **usar
horário do local** (salva `days: []`). **Bloqueios** criar/listar/
excluir, de um profissional ou do local todo, com motivo opcional.
**Atendimentos** do dia/semana agrupados por profissional (a
partir das reservas existentes: serviço, duração, cliente, status,
telefone/observação), com **cancelar com motivo** e **reagendar**
escolhendo novo dia e horário livre da grade — reusando as ações de
reserva de sempre. Os cards da fila/lista e **Minhas reservas**
mostram serviço · duração · profissional quando a reserva veio da
agenda.

**Contrato consumido** (camelCase; models em `shared/models.ts`,
chamadas em `core/studio-booking.service.ts` +
`core/reservations.service.ts`):

- `MenuItem.durationMinutes` (padrão 30, 5–480) na resposta e
  opcional no create/update; `planFeatures.studioBooking`.
- `PUT /parking-lots/{id}/reservations/settings` aceita
  `studioBookingEnabled`/`studioAutoConfirm`/`slotStepMinutes`/
  `minLeadMinutes` opcionais e devolve esses campos junto de
  `reservationsEnabled`/`reservationCapacity`. Se o DTO do dono
  ainda não trouxer os campos da agenda, a tela semeia o estado
  pela configuração pública.
- Dono: `GET/POST /parking-lots/{id}/studio-professionals`,
  `PUT/DELETE /{professionalId}`,
  `PUT /{professionalId}/working-hours {days:[{dayOfWeek
  0=domingo, opensAt "09:00"|null, closesAt, isClosed,
  is24Hours}]}` (`[]` limpa); item `{id, name, photoUrl, isActive,
  sortOrder, serviceIds, workingHours}`.
  `GET/POST /parking-lots/{id}/studio-blocks
  {professionalId?, startsAtUtc, endsAtUtc, reason?}` e
  `DELETE /{blockId}`; item `{id, professionalId,
  professionalName, startsAtUtc, endsAtUtc, reason}`. Lista pura ou
  `{items}` são aceitas.
- `POST /parking-lots/{id}/reservations/{reservationId}/reschedule
  {startsAtUtc, professionalId?}`.
- Público: `GET /public/parking-lots/{id}/studio-booking` →
  `{placeId, enabled, autoConfirm, slotStepMinutes,
  minLeadMinutes, maxAdvanceDays, services:[{id, categoryId,
  categoryName, name, description, price, durationMinutes,
  isFeatured, photoUrl}], professionals:[{id, name, photoUrl,
  serviceIds}], unavailableReason: null|"disabled"|"plan"|
  "noServices"|"noProfessionals"|"noHours"}` e
  `GET .../studio-booking/slots?serviceId=&professionalId=&
  date=YYYY-MM-DD` → `{date, serviceId, durationMinutes,
  slots:[{startsAtUtc, endsAtUtc, professionalId,
  professionalName}]}`.
- Agendar é o `POST /public/parking-lots/{id}/reservations` de
  sempre, com `serviceId`/`professionalId` opcionais (omitido/null
  = qualquer um), `durationMinutes` = duração do serviço e
  `partySize: 1`. `ReservationResponse` ganha `serviceId`,
  `serviceName`, `serviceDurationMinutes`, `servicePrice`,
  `professionalId`, `professionalName` (nullable).

**Degradação com API antiga**: sem os endpoints/campos novos, o
detalhe do estúdio cai para a reserva genérica, a duração ausente
exibe o padrão de 30 min, `planFeatures` sem `studioBooking` é
derivado do plano (Pro/Multi liberam) e a seção do dono mostra o
erro só nela, sem derrubar fila/lista do gerenciador.

**Testado nesta etapa**: build de produção **0 erros** (só os
warnings de budget já conhecidos; CSS novo do fluxo guiado 6,35 kB
e do gerenciador de agenda 5,82 kB, abaixo do teto de 10 kB) e
Chromium headless com stub da API **59/59** — cliente completo
(serviço → profissional/qualquer um → dia → slot → confirmar
automático e manual, slot ocupado 409 recarregando a grade, grade
vazia, elegibilidade por serviço, deslogado com convite), fallback
genérico do estúdio e reserva de bar intacta, dono configurando
agenda/profissional (criar, editar, pausar, remover)/jornada/
bloqueio (criar e excluir), agenda dia/semana agrupada, reagendar
pela grade, cancelar com motivo, cadeado Pro no Plus, duração no
editor (estúdio sim, bar não), Minhas reservas e `/planos`,
mobile 390px no detalhe e no gerenciador sem overflow horizontal,
reduced-motion e chip focável. Screenshots mobile conferidos.
Não testado: front + API novos juntos sem stub, SQL Server real,
Galaxy/PWA e produção.

Publicação: preservar `src/environments/environment.ts` com a URL
real da API (no zip ele segue placeholder) e o `wrangler.jsonc`
(`name: "mare"`), commit/push no repositório do front junto do
backend com o contrato acima. **Roteiro de teste no ar**: conta
Pro dona de um estúdio aprovado → Serviços com duração → Reservas
→ Agenda do estúdio: cadastrar profissional e jornada, ligar a
agenda (automática) e salvar → página pública do estúdio em outra
conta: agendar serviço/profissional/horário e ver "Horário
confirmado!" → voltar ao dono: atendimento na agenda do dia →
reagendar pela grade e cancelar outro com motivo → trocar para
confirmação manual e repetir (pedido aguardando; confirmar na
fila) → conta Plus no mesmo local vê o cadeado Pro → bar continua
com a reserva genérica de mesa.

## Modo escuro (30/12/2026)

Mesmo design e escala de sempre (azul-petróleo + champanhe, base
13,5px), agora com tema escuro compatível: fundo azul-marinho
profundo `#0b1620` (não preto puro), cards `#112433` com borda
sutil `#1e3448`, champanhe como destaque, texto branco-azulado
`#f2f6f8`, verde suave `#7fd1a8` para "aberto agora". O tema claro
não mudou de cor: as cores que estavam fixas nos componentes viraram
tokens em `src/styles.css` com os valores exatos de antes, e o
escuro só redefine as variáveis em `:root[data-theme="dark"]`
(inclui busca, detalhe, admin, formulários, modais, toast global,
skeleton, badges, popup/controles do mapa — os tiles do Leaflet
seguem claros —, grade da agenda e planos; fotos não escurecem).

**Preferência**: automática por padrão, seguindo o
`prefers-color-scheme` do aparelho. Interruptor
Automático/Claro/Escuro no rodapé, no menu da conta e no menu
mobile, mais botão rápido lua/sol no topo. A escolha manual fica em
`localStorage` (`mare-theme`) e vale no próximo acesso; um script
inline no `index.html` aplica o tema antes da primeira pintura (sem
piscar branco) e o `meta theme-color` acompanha (`#13283a` claro,
`#0b1620` escuro). Sem migration e sem mudança no backend.

**Testado nesta etapa**: build de produção 0 erros (só warnings de
budget já conhecidos) e Chromium headless com stub da API **16/16**
— automático seguindo sistema escuro e claro, botão do topo
trocando e persistindo após reload, interruptor do rodapé
Escuro/Automático, busca/login/planos/detalhe/admin em 390px nos
dois temas sem overflow, desktop 1280px, meta theme-color. Contraste
amostrado da paleta escura: texto 14,6:1, secundário 8,1:1, links
8,9:1, branco no botão primário 6,4:1, champanhe 9,8:1, sucesso
8,1:1, perigo 8,3:1. Screenshot mobile da busca no escuro
conferido. Não testado: Galaxy/PWA instalado, produção e detalhe
com dados completos da API real (stub parcial mostrou o estado de
erro, já no tema).

Publicação: só o front — preservar
`src/environments/environment.ts` com a URL real da API (no zip
segue placeholder) e o `wrangler.jsonc` (`name: "mare"`),
commit/push no repositório do front. **Roteiro de teste no ar**:
abrir a Maré com o celular em tema escuro (abre escura sozinha) →
tocar no sol do topo (fica clara e continua clara ao recarregar) →
rodapé/menu → Tema → Automático (volta a seguir o aparelho).

## Comanda digital — pedido pelo cardápio (30/12/2026)

Pedido pelo cardápio com validação no local, **v1 sem pagamento**:
o cliente pede no celular e a conta fecha no local, do jeito de
sempre (a tela diz isso em todos os passos). Vale para os tipos de
comida — quiosque, bar, pizzaria, café e sorveteria — e é recurso do
plano **Pro** (`planFeatures.menuOrdering` no perfil; cadeado na
configuração do dono, comparativo e destaques em `/planos`).

**Cliente** (detalhe público `/local/:id`, seção Cardápio): com a
comanda ligada no local, o cardápio ganha carrinho — Adicionar,
quantidade, observação por item e do pedido, barra fixa com total e
painel "Seu pedido". Item com preço 0 ("Consultar") é marcado como
"não entra no pedido pelo aplicativo" e esgotado não adiciona. O
carrinho fica guardado no aparelho por local (sobrevive ao login e a
F5). Pedir exige **login + validação de presença**: código do local
digitado (a tela explica que o código fica no balcão/mesas, sem
travar a navegação de quem ainda não validou) e/ou QR da mesa —
chegar por `/local/{id}?mesa={token}` valida sozinho logado e mostra
"Mesa X vinculada · válido até HH:MM"; deslogado, pede login e volta
para a mesma página com a mesa. Comanda pausada
(`unavailableReason`) mostra o motivo e não deixa montar pedido;
desligada, o cardápio é só vitrine, como sempre. Depois de enviar,
painel de sucesso com status e atalho para **Meus pedidos**
(`/meus-pedidos`, menu da conta e atalho na Conta): ativos com linha
do tempo Recebido → Preparando → Pronto → Entregue, histórico,
motivo de recusa e cancelar só antes do aceite.

**Dono** (`/meus-locais/:id/pedidos`, botão Pedidos em Meus locais
nos tipos de comida): fila do dia em grupos (Novos com selo, Em
preparo, Prontos, Histórico com soma dos entregues), seletor de dia,
ações aceitar / marcar pronto / entregue / recusar com motivo
(obrigatório) / cancelar com motivo opcional. Atualiza pelo tempo
real (`menuOrderChanged` ouvido de forma defensiva + aviso genérico)
e por polling leve de 15s de reserva. Configuração: ligar/desligar,
modo de validação (código do local, QR da mesa ou os dois) e horas
de validade do código. Código do local: gerar/trocar mostrando o
valor **uma vez** com validade e copiar — o anterior para de valer;
na leitura só vem `hasCode`/`codeExpiresAtUtc`. Mesas: CRUD + QR por
mesa gerado no aparelho (lib `qrcode` já usada nos cupons, nenhum
serviço externo) com baixar PNG, imprimir (janela própria com nome
do local/mesa) e copiar link; regenerar token pede confirmação
porque o QR impresso antigo para de valer. Travado pelo plano, a
configuração não salva, mas a fila continua visível e acionável.

**Contrato consumido** (documentado em
`src/app/core/menu-orders.service.ts`): dono
`GET|PUT /parking-lots/{id}/menu-orders/settings`,
`POST .../settings/code/regenerate`, mesas
`GET|POST|PUT|DELETE /parking-lots/{id}/menu-order-tables` +
`POST /{tableId}/regenerate-token`,
`GET /parking-lots/{id}/menu-orders?status=&date=` e
`POST .../menu-orders/{orderId}/accept|ready|deliver|reject|cancel`;
cliente `GET /public/parking-lots/{id}/menu-ordering` (leitura
pública), `POST .../menu-ordering/validate {code?|tableToken?}`,
`POST /public/parking-lots/{id}/menu-orders`, `GET /me/menu-orders`,
`POST /me/menu-orders/{id}/cancel`. As escritas públicas da comanda
exigem JWT (interceptor, como a reserva). Listas aceitam array puro
ou `{ items }`; mesa sem `orderUrlPath`/`token` na listagem mostra
"Gerar QR da mesa" (regenera o token). Status `accepted` e
`preparing` são o mesmo passo "Preparando" para o cliente (não há
endpoint de preparo no contrato). Sem variável nova; proxy e ngsw já
cobrem as rotas novas (`/meus-pedidos` não colide com `/me/**`).

**Testado nesta etapa**: build de produção 0 erros (só warnings de
budget de CSS já conhecidos) e Chromium headless com stub fiel ao
contrato **67/67 + 5/5** — cliente nos dois temas a 390px (banner,
consultar fora do carrinho, carrinho 3 itens com observação, código
errado/certo, envio, Meus pedidos com linha do tempo, cancelar antes
do aceite, QR da mesa validando sozinho e vinculando o pedido),
anônimo pelo QR (navega, monta carrinho, login só para enviar), dono
nos dois temas (fila, aceitar→pronto→entregue, gerar código uma vez,
criar mesa, QRs gerados no front, regenerar token com confirmação,
salvar modo de validação), cadeado Pro com plano Essencial,
recusar com/sem motivo e cliente vendo o motivo, comanda desligada
sem carrinho e pausada com motivo — sem overflow horizontal em
nenhuma tela. Screenshots conferidos (detalhe, carrinho, fila,
configuração com QR e toasts, nos dois temas). Não testado: API real
junto (backend em paralelo), SignalR real de pedido, impressão do
QR em papel, Galaxy/PWA e produção.

Publicação: front + backend da comanda juntos (sem o backend, a
seção some em silêncio e as telas novas mostram erro amigável).
Preservar `src/environments/environment.ts` com a URL real da API
(no zip segue placeholder) e o `wrangler.jsonc` (`name: "mare"`),
commit/push nos dois repositórios. **Roteiro de teste no ar**: dono
Pro liga a comanda num local de comida → gera o código e uma mesa
com QR → cliente logado pede digitando o código (e outro pelo QR da
mesa) → dono aceita, marca pronto e entregue vendo a fila atualizar
→ cliente acompanha em Meus pedidos.

## Pacote Goomer completo — adicionais, Pix, impressão e divisão (30/12/2026)

A comanda digital ganha o pacote completo estilo Goomer, sobre a v1:
adicionais/opções por item, estoque, pagamento Pix manual (QR +
copia-e-cola, cliente avisa "já paguei", dono confirma), divisão da
conta em partes com Pix próprio e cupom de cozinha 80mm com
auto-imprimir opcional. Continua recurso do plano **Pro**
(`planFeatures.menuOrdering`), nos tipos de comida.

**Dono — cardápio** (`/meus-locais/:id/cardapio`): cada item tem
**estoque** opcional (vazio = ilimitado; zerou, o visitante vê
esgotado) e **grupos de adicionais/opções** gerenciados dentro do
formulário do item já salvo (item novo salva e fica aberto para
montar os grupos): nome do grupo, obrigatório/opcional, mínimo e
máximo de escolhas, e opções com preço adicional (vazio = sem custo
extra). Na lista, selos de estoque e de grupos. Depois de cada
mexida em grupo/opção o cardápio é relido inteiro do servidor.

**Cliente** (detalhe público): item com grupos abre a **montagem**
(folha/modal) com validação de obrigatório/mínimo/máximo — o botão
de adicionar trava e diz o que falta —, preço recalculando ao
marcar, quantidade e observação. Cada montagem vira **linha própria
do carrinho** (mesmo item com adicionais diferentes = linhas
separadas, com os adicionais listados); montagem idêntica junta na
mesma linha. Item sem grupo segue o fluxo de sempre. Esgotado
(`isSoldOut`/estoque zerado) não adiciona.

**Pagamento Pix**: o dono escolhe o modo na configuração da comanda
— **desligado** (conta fecha no local), **opcional** (cliente
escolhe Pix ou fechar no local no carrinho) ou **só Pix** (trava o
Pix). Chave Pix com máscara na leitura (`hasPixKey`/`pixKeyMasked`;
digitar troca, omitir preserva, opção de remover), nome e cidade do
recebedor obrigatórios com Pix ligado. Pedido Pix mostra **QR
desenhado no aparelho** (lib `qrcode`) + **copia-e-cola com botão
copiar** + **"Já paguei"**, com texto honesto de que a confirmação
é manual pelo local. **Meus pedidos** mostra o selo do pagamento,
reabre QR/copiar/"já paguei" e acompanha a confirmação (polling
também esperando Pix). Na **fila do dono**: selo de pagamento,
**confirmar recebimento**, opções do item visíveis no pedido e
**marcar estorno manual** quando `refundPending` (pagou e o pedido
foi recusado/cancelado).

**Divisão da conta**: em Meus pedidos, pedido Pix divide em **N
partes iguais** (2–20, com prévia por pessoa); cada parte tem valor,
QR/copia-e-cola e "já paguei" próprios, e a tela **confere a soma
das partes contra o total**. O dono confirma parte a parte na fila.

**Impressão de cozinha**: botão **Imprimir cupom** em cada pedido e
**auto-imprimir opcional** (interruptor na fila, padrão desligado,
guardado no aparelho por local): pedido novo na fila de hoje — via
tempo real ou polling — imprime o cupom do mais novo uma vez (vários
de uma vez: imprime o mais novo e avisa; aba oculta espera voltar).
Cupom **80mm** via `@media print` global (`@page` 80mm, só o cupom
sai: local, mesa, cliente, horário, itens + adicionais + observações,
total, pagamento e divisão).

**Contrato consumido** (documentado em `core/menu.service.ts` e
`core/menu-orders.service.ts`): item com `optionGroups`
(`{id,name,required,minSelections,maxSelections,options:[{id,name,
priceDelta}]}`), `stockQuantity` (null = ilimitado) e `isSoldOut`;
grupos/opções do dono em rotas aninhadas no item —
`POST /parking-lots/{id}/menu/items/{itemId}/option-groups`,
`PUT|DELETE .../option-groups/{groupId}`,
`POST .../option-groups/{groupId}/options`,
`PUT|DELETE .../options/{optionId}` (padrão do editor; conferir com
o backend). Settings ganham `pixMode`/`pixReceiverName`/
`pixReceiverCity`/`hasPixKey`/`pixKeyMasked` e o PUT aceita `pixKey`
(omitido preserva) e `clearPixKey`; o `menu-ordering` público expõe
`pixMode`. Criar pedido manda `items[].optionIds` e `paymentChoice`
(`pix`|`payAtPlace`). Pedido traz `paymentStatus`
(`unpaid|awaitingConfirmation|paid|refundedManual`), `paymentMethod`,
`pixPayload`, `pixTxId`, `refundPending`, `splitPeople`,
`splitParts` e `items[].options`. Cliente:
`POST /me/menu-orders/{id}/payment/claim-paid`,
`POST /me/menu-orders/{id}/split {people}`,
`POST /me/menu-orders/{id}/split/{partId}/claim-paid`. Dono:
`POST /parking-lots/{id}/menu-orders/{orderId}/payment/confirm`,
`.../payment/refund-manual` e `.../split/{partId}/confirm`. API
antiga sem os campos novos degrada para a v1 (sem grupos, Pix
desligado, fecha no local). Sem variável nova; proxy/ngsw já cobrem.

**Testado nesta etapa**: build de produção 0 erros (só warnings de
budget de CSS já conhecidos) e Chromium headless com stub fiel ao
contrato **63/63** a 390px nos dois temas, sem overflow — montagem
com obrigatório bloqueando e preço recalculando (30+8+5=43),
carrinho com linhas separadas e total conferindo, checkout Pix
opcional/obrigatório/desligado, QR/copiar/"já paguei" no pedido
recém-enviado e em Meus pedidos, divisão em 3 com soma conferindo e
claim por parte, dono confirmando recebimento, estorno manual e
parte da divisão, imprimir cupom (conteúdo + `@media print` 80mm) e
auto-imprimir ao chegar pedido novo, settings Pix com máscara e
troca de chave, editor criando grupo/opção com validação e estoque
atualizando. Screenshots conferidos (montagem, Pix, fila do dono,
claro e escuro). Não testado: API real junto (backend em paralelo —
em especial as rotas de grupos/opções assumidas acima), Pix de
verdade em aplicativo de banco, impressão em papel/impressora
térmica 80mm, SignalR real de pedido novo, Galaxy/PWA e produção.

Publicação: front + backend do pacote juntos. Preservar
`src/environments/environment.ts` com a URL real da API (no zip
segue placeholder) e o `wrangler.jsonc` (`name: "mare"`),
commit/push nos dois repositórios. **Roteiro de teste no ar**: dono
Pro cadastra chave Pix e liga o modo opcional → monta um grupo
obrigatório num item → cliente pede montando adicionais, paga o QR
no banco, toca "já paguei" → dono confirma na fila e imprime o
cupom → outro pedido dividido em 2, cada parte paga e confirmada.

## Layout da busca (30/12/2026)

Busca pública reorganizada inspirada na referência do Claudio, sem
mudar identidade (azul-petróleo + champanhe, escala e temas claro/
escuro por tokens): hero enxuto com "O que você procura perto de
você?" + tagline e campo de busca em destaque; abas de tipos em
pílulas; no desktop (≥1100px) três colunas — mapa fixo (sticky) à
esquerda, coluna de filtros no meio (também sticky, com rolagem
própria) e grade de cards em 2 colunas à direita. Tablet/celular
empilha hero, busca, abas, mapa, filtros recolhíveis (botão
"Filtros" com contagem de ativos) e cards (2 colunas no tablet,
1 no celular). Cards com foto maior (16/10), selo do tipo e
favorito sobre a foto. Detalhe do local com capa mais imersiva
(16/8 no desktop, 4/3 no celular) e página um pouco mais larga.
Rolagem automática, roda budista, toast e sincronia pino↔card
preservados. Sem migration (só front).

## Correções da busca (30/12/2026, feedback com fotos)

Só front, sem migration. Roda budista agora no **centro da tela**
durante a busca, maior (84px), sobre fundo levemente esmaecido com
blur suave (overlay translúcido que não bloqueia interação; some com
os resultados/erro, rolagem automática mantida, movimento reduzido
pulsa sem girar). Campo de pesquisa e botão **Usar minha
localização** no mesmo esquadro (46px, mesma linha de base).
Botões **não pulam mais no hover** (cor/sombra mudam, posição não se
move; sem scale no clique). **Estado inicial sem locais**: hero,
busca, abas, mapa limpo com dica e convite com atalhos (Perto de
mim, Abertos agora, Acontecendo hoje, Com cupom, Meus favoritos) —
lista, pinos, filtros e contadores só aparecem após pesquisar
texto, trocar aba/chip, aplicar filtro/atalho, usar localização ou
abrir link já filtrado (`?tipo=`/`?hoje=1`); limpar filtros volta ao
estado inicial. Abas/chips roláveis ganharam respiro lateral e fade
nas bordas indicando que o trilho continua. Publicação: preservar
`src/environments/environment.ts` (URL real da API) e
`wrangler.jsonc`, commit/push no repo do front.

## Listagem gradativa dos cards (30/12/2026)

Só front, sem migration e sem mudar a API: os dados continuam
vindo todos da busca, mas os cards da busca pública são
renderizados em **lotes de 24** conforme a pessoa rola
(`IntersectionObserver` num sentinela no fim da grade, com folga de
600px; mini roda do dharma + "Carregando mais lugares…" enquanto o
lote entra). Contador honesto "Mostrando X de N lugares" e botão
**Mostrar mais lugares** como fallback acessível/teclado. Nova
busca, filtro, aba ou ordenação volta ao primeiro lote; limpar
filtros volta ao estado inicial sem locais. Clicar num pino cujo
card ainda não foi renderizado revela os lotes até ele e rola até o
card (no celular, o destaque continua sendo o card sobreposto ao
mapa). Impressões de métrica contam só os cards renderizados, lote
a lote. Fotos dos cards com `loading="lazy"` + `decoding="async"` e
`content-visibility: auto` nos cards fora da vista. Pinos seguem
sob demanda com teto de 60. Publicação: preservar
`src/environments/environment.ts` (URL real da API) e
`wrangler.jsonc`, commit/push no repo do front.

## Sombras mais suaves (30/12/2026)

Só front, sem migration: tokens de elevação recalibrados a pedido
do Claudio — sombras menores, mais difusas e menos chapadas, em
duas camadas leves com tom azulado. `--shadow`, `--shadow-hover` e
o novo `--shadow-float` (menus, toast, card sobreposto ao mapa,
banner PWA) com opacidade e deslocamento menores e spread
negativo; no tema escuro as sombras ficaram ainda mais discretas.
Hover aprofunda levemente sem mover a posição. Layout e cores de
fundo intactos. Publicação: preservar
`src/environments/environment.ts` (URL real da API) e
`wrangler.jsonc`, commit/push no repo do front.

## Sombras, bordas e hovers (30/12/2026)

Só front, sem migration: refino a pedido do Claudio — sombras um
degrau acima do ajuste suave anterior (meio-termo, presença sem
chapar), bordas de botão mais definidas (`--border-strong` mais
presente nos dois temas, primário/perigo com borda própria) e
hovers visíveis nos dois temas (novos tokens `--primary-hover`,
`--surface-hover` e `--chip-hover-bg`: no escuro o primário clareia
e ghost/chips ganham fundo; no claro o texto escurece). Menu da
conta: o bloco "Tema" ganhou tons claros próprios, porque o menu é
azul-marinho nos dois temas e o rótulo herdava a cor do tema claro.
Publicação: preservar `src/environments/environment.ts` (URL real
da API) e `wrangler.jsonc`, commit/push no repo do front.

## Vários serviços no agendamento + padaria (30/12/2026)

**Agenda de estúdio com vários serviços**: no detalhe do estúdio, os
serviços viram cartões com caixinha de seleção (1 a 10, duração e
preço em cada um); a barra de total mostra "N serviços · duração
total" e o valor somado ("R$ X + consultar" quando algum serviço é
preço sob consulta). Profissionais listados são só os que atendem
**todos** os serviços escolhidos (se o profissional já escolhido
deixar de atender, a escolha limpa); a grade pede
`serviceIds=id1,id2` e considera a duração total; o resumo antes de
confirmar lista cada serviço (nome · duração · preço), a duração
total e o valor total. Serviço único segue o fluxo de sempre.
Agenda do dono, gerenciador de reservas e Minhas reservas mostram
"Corte + Barba · 75 min · R$ 80,00" (lista + totais); remarcar busca
a grade com todos os serviços do agendamento.

**Padaria** (`bakery`), oitavo tipo: entra na aba **Comer e beber**
com chip **Padarias** (grupo `type=bar,pizzeria,cafe,iceCreamShop,bakery`,
`?tipo=bakery` abre grupo + chip), pino **Pa** trigo dourado com
legenda, selo Padaria, ícone de pão no cadastro (8 cartões) e no
pedido de acesso de dono novo, comodidades próprias (café da manhã,
encomendas, delivery, Wi-Fi, área externa, pet friendly, espaço
kids, acessível, Pix, cartão), cardápio, comanda, cupons, agenda de
eventos, reserva de mesa, movimento, faixa de preço e Noite
completa como destino — mesmo comportamento de café/bar. Tokens
`--type-bakery-*` nos dois temas; identidade, escala, modo escuro,
roda do dharma central, frase do rodapé e rolagem dos menus
preservados. (As cores da legenda do mapa mudaram para o
`styles.css` global, junto dos pinos, para o CSS da busca não
estourar o budget de componente.)

Publicação: preservar `src/environments/environment.ts` (URL real da
API) e `wrangler.jsonc`, commit/push nos dois repositórios (a
migration dos vários serviços roda na subida da API; a padaria não
tem migration). Roteiro de teste: numa barbearia com agenda ligada,
marcar corte + barba e conferir total/grade/resumo; na busca, Comer
e beber → Padarias.

## Clima no hero + mapa na localização (31/12/2026)

Ao abrir a busca, o app pede a geolocalização (se já permitida usa
direto; negada/indisponível cai no centro padrão sem erro): centra o
mapa na pessoa com o marcador "você está aqui" e distâncias a partir
dela, **sem disparar busca de locais** — pinos/cards seguem sob
demanda. No canto superior direito do hero, chip de clima em degradê
sutil azul-petróleo → champanhe com ícone, temperatura e cidade
(Open-Meteo sem chave direto do front, cache de 30 min; cidade via
Nominatim; sem localização mostra Santos rotulado). Toque abre
sensação, mín/máx do dia e vento. Sem migration, sem variável nova.
Publicado direto no GitHub (commit 38ff42b).


## Central de reservas do dono (31/12/2026)

**Reservas recebidas** (`/reservas-recebidas`, só logado) junta os
pedidos de **todos os locais do dono** numa tela só, sem abrir local
por local: cabeçalho com contadores clicáveis (**Aguardando sua
decisão**, **Hoje**, **Próximas**), abas de período
(**Hoje/Próximas/Passadas/Todas**), filtro por **local** (com os
pendentes de cada um), filtro por **status** e **busca por cliente**
(nome/e-mail/telefone, com debounce). A lista agrupa por dia
(**Hoje/Amanhã/data**, fuso America/Sao_Paulo) e cada card traz
local + tipo, cliente, contato (telefone, WhatsApp e e-mail quando
houver), horário/duração, pessoas/mesa/vaga ou serviços +
profissional + total no estúdio, selo de status, observação e as
mesmas ações do gerenciador do local — **confirmar**, **recusar**
(motivo obrigatório), **cancelar** (motivo opcional), **concluir** e
**não compareceu** — pelas rotas existentes
`POST /parking-lots/{placeId}/reservations/{id}/confirm|reject|
cancel|complete|no-show`, com toast global e atalho **Abrir no
local** para `/meus-locais/:id/reservas` (onde mora a configuração).
Entradas: **Reservas recebidas** no menu da conta (desktop) e no
hambúrguer (mobile), só para quem tem local, com **badge de
pendentes** (atualiza ao logar, ao navegar com teto de 1x/15s, ao
abrir os menus e pelo tempo real — sem polling), e botão no
cabeçalho de **Meus locais** com o mesmo badge. Com a tela aberta, o
evento `reservationChanged` do hub recarrega lista e contadores em
silêncio (debounce), sem F5.

**Contrato**: `GET /me/owner-reservations?placeId=&status=&period=
today|upcoming|past|all&search=` → `{ items, pendingCount, places:
[{ id, name, type, pendingCount }] }` (`pendingCount`/`places`
globais, sem seguir os filtros; item é a reserva de sempre, com
`visitorEmail`, serviços/profissional/total quando houver). Se a API
mandar `todayCount`/`upcomingCount`, os contadores usam; sem eles, a
tela conta pelos itens de chamadas sem filtro. **API antiga sem a
rota (404)** mostra estado honesto apontando para Reservas em cada
local. A rota cai no proxy existente (`^/me(/.*)?$` cobre
`/me/owner-reservations`) — nenhuma chave nova. Tela em
`features/owner-reservations/`, chamadas e badge em
`core/reservations.service.ts`, tipos em `shared/models.ts`.

## Transferência de local (31/12/2026)

Em **Meus locais**, cada card tem **Transferir**: painel pede o
e-mail de quem vai receber e a repetição para confirmar. O local
sai da conta na hora; erros da API (conta inexistente, sem acesso
de dono aprovado, confirmação diferente) aparecem em português.

## Trânsito TomTom (31/12/2026)

Botão discreto **Trânsito** no canto do mapa da busca liga/desliga as
camadas de fluxo e incidentes do TomTom (tiles pelo proxy da API, com
atribuição "© TomTom" no mapa enquanto ligada; preferência salva no
aparelho, padrão desligada). No detalhe do local, perto do **Como
chegar**, aparece "**X min de carro agora**" (+ atraso e distância
quando vêm) — só se já houver posição da pessoa (a conhecida da sessão,
ex.: vinda da busca, ou geolocalização já permitida; nunca pede
permissão só para isso). Sem posição ou com falha, nada aparece.

**A chave do TomTom fica só no backend**, numa variável de ambiente da
API (nome e como configurar: README da API) — o front nunca recebe a
chave. Sem a variável, `GET /public/traffic/config` responde
`{ enabled: false }` e botão/tempo de carro simplesmente não aparecem.
Contrato usado: `GET /public/traffic/config`,
`GET /public/traffic/tiles/flow|incidents/{z}/{x}/{y}.png` e
`GET /public/traffic/drive-time?fromLat&fromLng&toLat&toLng` →
`{ minutes, delayMinutes?, distanceKm }`. Chamadas em
`core/traffic.service.ts`.

## Foto de perfil do usuário (31/12/2026)

Em **Minha conta → Perfil**, a pessoa adiciona/troca a foto de perfil
(JPEG, PNG ou WebP, até 5 MB — validação no aparelho com erro em
pt-BR no toast global, preview redondo antes de enviar e estado de
envio com roda/botão desabilitado) ou remove a atual, com confirmação
inline. Contrato: perfil/login trazem `avatarUrl`;
`POST /me/avatar` (multipart, campo `file`) responde o perfil inteiro
ou `{ avatarUrl }` — o front trata os dois formatos — e
`DELETE /me/avatar` remove. Ao enviar/remover, o usuário logado
atualiza na hora (topo, menu da conta e menu mobile, sem F5).

O avatar é um componente só (`shared/user-avatar.ts`): foto redonda
com `object-fit: cover` quando há `avatarUrl`/`authorAvatarUrl` e ela
carrega; sem foto, com erro de carga ou em API antiga sem o campo,
iniciais do nome no tema claro/escuro. Vale para o topo/menus, a
conta (círculo grande), as avaliações (detalhe, área do dono e
Minhas avaliações) e a aba **Usuários** do admin.
