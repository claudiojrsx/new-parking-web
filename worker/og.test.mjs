import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FALLBACK_IMAGE,
  buildPlaceMeta,
  cityFromAddress,
  isPreviewBot,
  placeIdFromPath,
} from './og.js';

const ID = 'e5f8246b-0c1b-4d8a-9317-3ffb74ea302d';

test('robôs de prévia são reconhecidos, navegador não', () => {
  assert.equal(isPreviewBot('WhatsApp/2.23.20.0'), true);
  assert.equal(isPreviewBot('facebookexternalhit/1.1'), true);
  assert.equal(isPreviewBot('Twitterbot/1.0'), true);
  assert.equal(isPreviewBot('TelegramBot (like TwitterBot)'), true);
  assert.equal(
    isPreviewBot('Mozilla/5.0 (Linux; Android 14; SM-S916B) Chrome/120 Mobile Safari/537.36'),
    false,
  );
  assert.equal(isPreviewBot(null), false);
});

test('id só nas rotas de local, com guid válido', () => {
  assert.equal(placeIdFromPath(`/local/${ID}`), ID);
  assert.equal(placeIdFromPath(`/estacionamento/${ID}/`), ID);
  assert.equal(placeIdFromPath('/local/nao-e-guid'), null);
  assert.equal(placeIdFromPath(`/local/${ID}/noite-completa`), null);
  assert.equal(placeIdFromPath('/'), null);
});

test('cidade sai do endereço', () => {
  assert.equal(cityFromAddress('R. Mexico, 141, Guilhermina, Praia Grande/SP'), 'Praia Grande');
  assert.equal(cityFromAddress('Av. Mal. Mallet, 97, Canto do Forte, Praia Grande/SP'), 'Praia Grande');
  assert.equal(cityFromAddress(null), null);
});

test('meta completa com foto, status e descrição', () => {
  const meta = buildPlaceMeta(
    {
      name: 'Cinthia Mendes Hair Profissional',
      type: 'beautyStudio',
      neighborhood: 'Guilhermina',
      address: 'R. Mexico, 141, Guilhermina, Praia Grande/SP',
      description: 'Salão de beleza no bairro Guilhermina.',
      openingStatusLabel: 'Aberto agora · fecha às 16:00',
      photoUrl: 'https://pub-exemplo.r2.dev/parking-lots/x/foto.jpg',
    },
    ID,
  );
  assert.equal(
    meta.title,
    'Cinthia Mendes Hair Profissional · Estúdio de beleza em Guilhermina, Praia Grande | Maré',
  );
  assert.match(meta.description, /^Aberto agora · fecha às 16:00 — Salão de beleza/);
  assert.equal(meta.image, 'https://pub-exemplo.r2.dev/parking-lots/x/foto.jpg');
  assert.equal(meta.url, `https://marecidade.com.br/local/${ID}`);
});

test('sem foto cai na arte da Maré; foto relativa resolve na API', () => {
  assert.equal(buildPlaceMeta({ name: 'Bar X', type: 'bar' }, ID).image, FALLBACK_IMAGE);
  assert.equal(
    buildPlaceMeta({ name: 'Bar X', type: 'bar', photoUrl: '/uploads/bar.jpg' }, ID).image,
    'https://mare-api-c8h8.onrender.com/uploads/bar.jpg',
  );
  assert.equal(
    buildPlaceMeta({ name: 'Bar X', type: 'bar', photoUrl: 'http://inseguro.exemplo/x.jpg' }, ID)
      .image,
    FALLBACK_IMAGE,
  );
});

test('descrição longa é cortada e nome vazio não quebra', () => {
  const meta = buildPlaceMeta(
    { name: '', type: 'bar', description: 'a'.repeat(400) },
    ID,
  );
  assert.ok(meta.description.length <= 200);
  assert.match(meta.title, /Local na Maré/);
});
