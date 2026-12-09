'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {randomUUID} = require('node:crypto');
const Mesa = require('./mesa.js');

const token = 'a'.repeat(64);
const sessao = 'b'.repeat(64);
const item = {id:1,nome:'Bife',preco:27.9,estoque:4,categoriaId:5};
const body = {acao:'observacao',pedidoId:87,observacao:'bem passado',chaveEnvio:randomUUID()};
const key = 'mc_mesa_v1';

test('sessão e envio pendente não atravessam mesas',() => {
    const armazenamento = {getItem:() => JSON.stringify({token,sessao,mesa:'Mesa 1',pendente:body})};
    assert.equal(Mesa.lerSessao(armazenamento,'').pendente.chaveEnvio,body.chaveEnvio);
    assert.deepEqual(Mesa.lerSessao(armazenamento,'c'.repeat(64)),{token:'c'.repeat(64),sessao:'',mesa:'',pendente:null});
    assert.equal(Mesa.lerSessao({getItem:() => 'invalido'},'sem-token').token,'');
});
test('pedido preserva comentários e aplica oferta em centavos, validar limite de estoque',() => {
    const produtos = new Map([[1,{...item,ofertaAtiva:true,precoPromocional:22.91}]]);
    const cart = new Map([[1,{quantidade:3,observacao:' bem passado '}]]);
    const chaveEnvio = randomUUID();
    assert.deepEqual(Mesa.montarPedido(cart,produtos,chaveEnvio,' Servir juntos '),{
        acao:'pedido',chaveEnvio,itens:[{produtoId:1,quantidade:3,observacao:'bem passado'}],
        totalEsperado:68.73,observacao:'Servir juntos'
    });
    cart.get(1).quantidade = 5;
    assert.throws(() => Mesa.montarPedido(cart,produtos,chaveEnvio,''), /quantidade/);
});
test('observação não sai em pedidos prontos, e resposta incerta nunca confirma',() => {
    assert(Mesa.permiteNota('recebido')); assert(Mesa.permiteNota('preparando'));
    for (const s of ['pronto','entregue','cancelado','desconhecido']) assert(!Mesa.permiteNota(s));
    assert(!Mesa.resultadoValido(body,{aceito:'true'}));
    assert(Mesa.resultadoValido(body,{aceito:true}));
    assert(!Mesa.rejeicaoDefinitiva(503));
    assert(!Mesa.rejeicaoDefinitiva(429));
    assert(Mesa.rejeicaoDefinitiva(409));
});
test('foto de produto apenas no endereço esperado da própria API',() => {
    const base = 'https://api.pedidocerto.uk';
    assert.equal(Mesa.urlImagem('/DevMiranda_2/imagens/produtos/a.jpg',base),base+'/DevMiranda_2/imagens/produtos/a.jpg');
    for (const url of ['//outro.com/a.jpg','/\\outro.com/a.jpg','/outra/a.jpg','javascript:alert(1)']) assert.equal(Mesa.urlImagem(url,base),'');
});

class Elemento {
    constructor(tag,id='') {
        this.tagName = tag; this.id = id; this.listeners = {}; this.children = []; this.value = ''; this.textContent = '';
        this.classList = {toggle(){}};
    }
    append(...els) { this.children.push(...els); }
    replaceChildren(...els) { this.children = els; }
    setAttribute() {}
    focus() {}
    scrollIntoView() {}
    contains() { return false; }
    addEventListener(event,listener) { this.listeners[event] = listener; }
    fire(event) { this.listeners[event]?.({preventDefault(){}}); }
}
const procura = (e,p) => p(e) ? e : e.children.map(c => procura(c,p)).find(Boolean);
const temTexto = (e,palavra) => Boolean(procura(e,n => n.textContent.includes(palavra)));
const tick = () => new Promise(resolve => setImmediate(resolve));

test('fluxo da tela: QR, PIN, cardápio, reenvio do mesmo pedido, nova observação e leitura da cozinha', async () => {
    const ids = new Map();
    const doc = {getElementById:id => { if (!ids.has(id)) ids.set(id,new Elemento('html',id)); return ids.get(id); },
        createElement:tag => new Elemento(tag)};
    const $ = doc.getElementById;
    const mem = new Map(), chamadas = [];
    let nota, lida = false, status = 'preparando', tentativas = 0;
    const win = {
        sessionStorage:{getItem:k => mem.get(k),setItem:(k,v) => mem.set(k,v)},
        history:{replaceState:(a,b,path) => assert.equal(path,'/mesa')},
        crypto:{randomUUID},location:{origin:'https://menucentral.com.br',hash:'#'+token,pathname:'/mesa'},
        setInterval(){},
        async fetch(url,opts) {
            const resp = (status,dados) => ({ok:status < 400,status,json:async () => dados});
            if (url.endsWith('/api/produtos')) return resp(200,[item]);
            if (url.endsWith('/api/categorias')) return resp(200,[{id:5,nome:'Pratos'}]);
            assert(url.endsWith('/api/mesa')); assert.equal(opts.credentials,'omit');
            const p = JSON.parse(opts.body); chamadas.push(p);
            assert.equal(p.token,token);
            if (p.acao === 'abrir') return p.pin === '123456' ? resp(200,{sessao,mesa:'Mesa 1'}) : resp(403,{});
            assert.equal(p.sessao,sessao);
            if (p.acao === 'pedido') return ++tentativas === 1 ? resp(503,{}) : resp(201,{pedidoId:87,total:27.9});
            if (p.acao === 'observacao') { nota = p.observacao; return resp(201,{aceito:true}); }
            assert.equal(p.acao,'status');
            return resp(200,{pedidos:[{pedidoId:87,total:27.9,status,itens:[{nome:'Bife',quantidade:1}],
                observacoes:nota ? [{texto:nota,lida}] : []}]});
        }
    };
    Mesa.iniciar(doc,win,'https://api.pedidocerto.uk');
    await tick();
    assert.match($('estadoEntrada').textContent,/código de 6 dígitos/);
    $('pin').value = '123456'; $('formPin').fire('submit'); await tick();
    assert.equal($('mesaNome').textContent,'Mesa 1');
    assert(!mem.get(key).includes('123456'));
    const add = () => procura($('produtos'),e => e.tagName === 'button' && e.textContent === 'Adicionar');
    add().fire('click');
    const obs = procura($('itens'),e => e.tagName === 'input');
    obs.value = 'sem cebola'; obs.fire('input');
    $('formPedido').fire('submit'); $('formPedido').fire('submit');
    await tick();
    assert.equal($('enviarPedido').textContent,'Verificar envio');
    assert.equal(tentativas,1);
    assert.equal(JSON.parse(mem.get(key)).pendente.itens[0].observacao,'sem cebola');
    $('formPedido').fire('submit'); await tick();
    const pedidos = chamadas.filter(p => p.acao === 'pedido');
    assert.deepEqual(pedidos[0],pedidos[1]);
    assert.equal($('pedidos').hidden,false);
    assert(temTexto($('listaPedidos'),'Em preparo'));
    const caixa = procura($('listaPedidos'),e => e.tagName === 'textarea');
    caixa.value = 'Preciso do bife bem passado'; caixa.fire('input');
    procura($('listaPedidos'),e => e.tagName === 'form').fire('submit'); await tick();
    assert(temTexto($('listaPedidos'),'aguardando leitura'));
    lida = true; $('atualizar').fire('click'); await tick();
    assert(temTexto($('listaPedidos'),'Vista pela cozinha'));
    status = 'pronto'; $('atualizar').fire('click'); await tick();
    assert(!procura($('listaPedidos'),e => e.tagName === 'textarea'));
    assert(temTexto($('listaPedidos'),'fale com o atendente'));
    $('novoPedido').fire('click');
    assert.equal($('cardapio').hidden,false);
    assert(temTexto($('itens'),'vazio'));
});
