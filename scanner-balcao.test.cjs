'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { lerSessao, montarLeitor, LEITOR_SESSAO } = require('./scanner-balcao.js');

const token = 'abc123ef'.repeat(8);
const id = '10997cea-6a69-4488-ada7-0a75e6aa1110';
const url = '/api/balcao/scan';
const tick = () => new Promise(resolve => setImmediate(resolve));
const retorno = (status, dados) => ({ status, ok: status >= 200 && status < 300, json: async () => dados });

function preparar({ anterior, hash = '#' + token, requisitar, camera } = {}) {
    const dados = new Map(anterior ? [[LEITOR_SESSAO, JSON.stringify(anterior)]] : []);
    const storage = { getItem: k => dados.get(k), setItem: (k, v) => dados.set(k, v), removeItem: k => dados.delete(k) };
    const req = [], nodes = new Map(), trocas = [], eventos = new Map(), docEventos = new Map();
    const el = nome => {
        if (!nodes.has(nome)) nodes.set(nome, { addEventListener() {}, value: '', pause() {}, play: async () => {}, readyState: 4 });
        return nodes.get(nome);
    };
    const win = {
        sessionStorage: storage, AbortController, setTimeout, clearTimeout,
        crypto: { randomUUID: () => id }, navigator: camera?.navigator ?? {},
        ZXingBrowser: camera?.zxing, BarcodeDetector: camera?.native,
        location: { hash, pathname: '/scanner-balcao', search: '' },
        history: { replaceState: (state, _, loc) => trocas.push(loc) },
        addEventListener: (nome, f) => eventos.set(nome, f)
    };
    const doc = { getElementById: el, addEventListener: (nome, f) => docEventos.set(nome, f), hidden: false };
    const leitor = montarLeitor({ win, doc, endpoint: url, requisitar: (path, opt) => {
        req.push({ path, opt, dados: JSON.parse(opt.body) });
        return requisitar ? requisitar(path, opt) : Promise.resolve(retorno(200, { aceito: true }));
    } });
    return { leitor, req, storage, el, trocas, eventos, doc, docEventos };
}

test('pareamento opta por token válido e remove fragmento antes do envio', () => {
    const s = preparar({ hash: '#' + token.toUpperCase() });
    assert.deepEqual(s.trocas, ['/scanner-balcao']);
    assert.equal(s.el('scannerArea').hidden, false);
    assert.equal(lerSessao(s.storage).token, token);
    assert.equal(s.req.length, 0);
    const invalido = preparar({ anterior: { token, pendente: null }, hash: '#inválido' });
    assert.equal(invalido.el('scannerArea').hidden, true);
    assert.equal(lerSessao(invalido.storage), null);
});

test('leitura incerta é persistida, bloqueia outra leitura e repete com o mesmo evento', async () => {
    const falha = preparar({ requisitar: async () => { throw Error('falha de rede'); } });
    assert.equal(falha.leitor.novoCodigo('0011234567890'), true);
    await tick();
    assert.deepEqual(falha.req[0].dados, { token, codigo: '0011234567890', eventoId: id });
    assert.equal(falha.req[0].path, url);
    assert.equal(falha.el('repetirEnvio').hidden, false);
    assert.equal(falha.leitor.novoCodigo('MC999'), false);
    assert.equal(falha.req.length, 1);
    const reaberto = preparar({ anterior: lerSessao(falha.storage), hash: '' });
    assert.equal(reaberto.leitor.novoCodigo('MC999'), false);
    await reaberto.leitor.transmitir();
    assert.deepEqual(reaberto.req[0].dados, falha.req[0].dados);
    assert.equal(reaberto.el('repetirEnvio').hidden, true);
    assert.equal(lerSessao(reaberto.storage).pendente, null);
});

test('resposta de rejeição definitiva permite corrigir o código', async () => {
    const e = preparar({ requisitar: async () => retorno(422, { mensagem: 'Código não encontrado.' }) });
    assert.equal(e.leitor.novoCodigo('<svg>'), false);
    assert.equal(e.req.length, 0);
    assert.equal(e.leitor.novoCodigo('MC-100'), true);
    await tick();
    assert.equal(e.el('scannerAviso').textContent, 'Código não encontrado.');
    assert.equal(lerSessao(e.storage).pendente, null);
});

test('câmera só abre por ação explícita, uma leitura aceita fecha e exige novo clique', async () => {
    let abertas = 0, fechadas = 0, controle = 0, responder;
    class Alternativo {
        async decodeFromStream(_, video, cb) { responder = cb; return { stop() { controle++; } }; }
    }
    const camera = { navigator: { mediaDevices: { getUserMedia: async () => {
        abertas++;
        return { getTracks: () => [{ stop(){ fechadas++; } }] };
    }}}, zxing: { BrowserMultiFormatOneDReader: Alternativo } };
    const e = preparar({ camera });
    assert.equal(abertas, 0);
    await e.leitor.iniciarCamera();
    assert.equal(abertas, 1);
    responder({ getText: () => 'MC-7', getBarcodeFormat: () => 4 });
    responder({ getText: () => 'MC-7', getBarcodeFormat: () => 4 });
    await tick();
    assert.equal(e.req.length, 1);
    assert.equal(e.req[0].dados.codigo, 'MC-7');
    assert.equal(fechadas, 1);
    assert.equal(controle, 1);
    assert.equal(e.el('cameraQuadro').hidden, true);
    await e.leitor.iniciarCamera();
    e.doc.hidden = true;
    e.docEventos.get('visibilitychange')();
    assert.equal(fechadas, 2);
});
