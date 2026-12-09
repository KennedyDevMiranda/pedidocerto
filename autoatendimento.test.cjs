'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const kiosk = require('./autoatendimento.js');
const fs = require('node:fs');
const {randomUUID} = require('node:crypto');
const html = fs.readFileSync(require('node:path').join(__dirname,'autoatendimento.html'),'utf8');
const token = 'a'.repeat(64), outroToken = 'b'.repeat(64), key = 'mc_autoatendimento_v1';
const produtos = [
 {id:1,nome:'Açaí com banana',descricao:'350 ml, com granola.',preco:15.8,precoPromocional:12.37,ofertaAtiva:true,estoque:4,categoriaId:5},
 {id:2,nome:'Água natural',preco:3.21,estoque:1,categoriaId:6},
 {id:3,nome:'Lanche sem estoque',preco:10,estoque:0,categoriaId:5},
];
const categorias = [{id:5,nome:'Lanches'},{id:6,nome:'Bebidas'}];
const tick = () => new Promise(resolve => setImmediate(resolve));

function browser({dados = new Map(), hash = '#'+token, responder = async () => ({senha:'B-1023',total:12.37})} = {}) {
 let doc;
 class Elemento {
  constructor(tag,texto='') {
   this.tag = tag; this.textContent = String(texto); this.children = []; this.dataset = {}; this.attrs = {}; this.eventos = {};
   this.value = ''; this.disabled = false; this.hidden = false; this.open = false;
   this.classList = {toggle() {}};
  }
  append(...nodes) { this.children.push(...nodes); }
  contains(el) { return this === el || this.children.some(node => node.contains(el)); }
  replaceChildren(...nodes) { this.children = nodes; }
  addEventListener(tipo,cb) { this.eventos[tipo] = cb; }
  setAttribute(nome,valor) { this.attrs[nome] = valor; }
  focus() { doc.activeElement = this; }
  click() { if (!this.disabled) return this.eventos.click?.(); }
  showModal() { this.open = true; }
  close() { this.open = false; }
  scrollIntoView() {}
 }
 const dom = new Map([...html.matchAll(/<([^\s>]+)[^>]*\bid="([^"]+)"[^>]*>/g)].map(m => {
  const e = new Elemento(m[1]); e.hidden = /\bhidden\b/.test(m[0]); return [m[2],e];
 }));
 const el = id => {assert.ok(dom.has(id),id);return dom.get(id);};
 doc = {
  getElementById: el, createElement: tag => new Elemento(tag), createTextNode: text => new Elemento('#text',text),
  addEventListener() {}, activeElement: null
 };
 const chamadas = [], urls = [], caminhos = [];
 const storage = {getItem:k => dados.get(k),setItem:(k,v) => dados.set(k,v)};
 const win = {
  sessionStorage:storage, crypto:{randomUUID}, setTimeout() {return 1;}, clearTimeout() {},
  location:{origin:'https://menucentral.com.br',pathname:'/autoatendimento',search:'',hash},
  history:{replaceState:(_,__,p) => caminhos.push(p)},
  async fetch(url,req) {
   urls.push(url);
   if (url.endsWith('/api/produtos')) return {ok:true,json:async () => produtos};
   if (url.endsWith('/api/categorias')) return {ok:true,json:async () => categorias};
   assert.equal(url,'https://api.pedidocerto.uk/api/balcao/autoatendimento');
   assert.equal(req.method,'POST'); assert.equal(req.credentials,'omit');
   chamadas.push(req.body);
   const resposta = await responder(req);
   return {status:resposta?.status ?? 201,json:async () => resposta.body ?? resposta};
  }
 };
 kiosk.iniciar(doc,win,'https://api.pedidocerto.uk');
 const selecionar = (id,acao = 'add') => {
  const card = el('produtos').children.find(c => c.children.at(-1).children.some(b => b.dataset.acao === acao+'-'+id));
  return card?.children.at(-1).children.find(b => b.dataset.acao === acao+'-'+id);
 };
 return {el,selecionar,dados,chamadas,urls,caminhos,storage};
}

test('Tablet exige pareamento; token de fragmento é removido e não vai para o catálogo',async () => {
 const privado = browser({hash:'#invalido'});
 assert.equal(privado.el('parear').hidden,false);
 assert.equal(privado.urls.length,0);
 const b = browser(); await tick();
 assert.deepEqual(b.caminhos,['/autoatendimento']);
 assert.equal(b.urls.length,2);
 assert.ok(b.urls.every(u => !u.includes(token)));
 assert.equal(b.el('painel').hidden,false);
});

test('Busca sem acentos, categorias, ficha real, ajuda humana e carrinho com limite de estoque',async () => {
 const b = browser(); await tick();
 const busca = b.el('busca');
 busca.value = 'acai'; busca.eventos.input();
 assert.equal(b.el('produtos').children.length,1);
 b.selecionar(1,'detalhe').click();
 assert.equal(b.el('detalhesTitulo').textContent,produtos[0].nome);
 assert.equal(b.el('detalhesConteudo').children.at(-1).textContent,produtos[0].descricao);
 b.el('ajudaDetalhe').click(); assert.equal(b.el('ajuda').open,true);
 assert.equal(b.chamadas.length,0);
 busca.value = ''; busca.eventos.input();
 b.el('categorias').children.find(c => c.textContent === 'Bebidas').click();
 assert.equal(b.el('produtos').children.length,1);
 b.selecionar(2).click(); assert.equal(b.selecionar(2).disabled,true);
 assert.equal(b.el('quantidade').textContent,'1 item');
 assert.match(b.el('total').textContent,/3,21/);
 b.el('limpar').click(); assert.equal(b.el('enviar').disabled,true);
});

test('Preço é em centavos e oferta ativa é usada; não aceita quantidade acima do estoque',() => {
 const p = new Map(produtos.map(x => [x.id,x]));
 const ch = randomUUID();
 assert.deepEqual(kiosk.montarTentativa(new Map([[2,1],[1,2]]),p,ch),{
  chaveEnvio:ch,itens:[{produtoId:1,quantidade:2},{produtoId:2,quantidade:1}],totalEsperado:27.95
 });
 assert.throws(() => kiosk.montarTentativa(new Map([[1,5]]),p,ch),/quantidades/i);
});

test('Envio incerto trava carrinho; recarregar e verificar usa o mesmo corpo e exibe uma senha',async () => {
 const b = browser({responder:async () => {throw new Error('resposta perdida depois do envio');}});
 await tick();
 b.selecionar(1).click(); b.el('enviar').click();
 assert.equal(b.el('revisao').open,true);
 b.el('confirmarEnvio').click(); b.el('confirmarEnvio').click();
 await tick();
 assert.equal(b.chamadas.length,1);
 assert.equal(b.el('limpar').disabled,true);
 assert.equal(b.el('enviar').textContent,'Verificar envio');
 const tentativa = JSON.parse(b.chamadas[0]);
 assert.deepEqual(Object.keys(tentativa).sort(),['chaveEnvio','itens','token','totalEsperado']);
 const c = browser({dados:b.dados,hash:'#'+outroToken});
 await tick();
 assert.equal(c.el('limpar').disabled,true);
 c.el('enviar').click(); await tick();
 assert.deepEqual(c.chamadas,b.chamadas);
 assert.equal(c.el('reciboSenha').textContent,'B-1023');
 assert.equal(c.el('recibo').hidden,false);
 assert.equal(JSON.parse(c.dados.get(key)).pendente,null);
 c.el('novoPedido').click(); await tick();
 assert.equal(c.el('reciboSenha').textContent,'');
 assert.equal(c.el('recibo').hidden,true);
 assert.equal(c.el('quantidade').textContent,'0 itens');
});

test('422 destrava, 409 e token revogado não liberam o carrinho',async () => {
 for (const status of [422,409,403]) {
  const b = browser({responder:async () => ({status,body:{mensagem:'Preço mudou.'}})});
  await tick(); b.selecionar(1).click(); b.el('enviar').click(); b.el('confirmarEnvio').click(); await tick();
  assert.equal(b.el('limpar').disabled,status!==422);
  assert.equal(b.el('recibo').hidden,true);
  assert.equal(!!JSON.parse(b.dados.get(key)).pendente,status!==422);
 }
});

test('Imagem não aceita outra origem, URL absoluta ou referência fora da pasta pública',() => {
 const base = 'https://api.pedidocerto.uk';
 assert.equal(kiosk.urlImagem('/DevMiranda_2/imagens/produtos/x.png',base),base+'/DevMiranda_2/imagens/produtos/x.png');
 for (const url of ['//outro.invalid/logo.png','https://outro.invalid/logo.png','/redirect?x=y','/DevMiranda_2/imagens/produtos/../../../private'])
  assert.equal(kiosk.urlImagem(url,base),'');
});

test('perguntas usam a ficha real e nunca afirmam qualidade ou segurança alimentar',()=>{
 assert.match(kiosk.responderProduto(produtos[0],'O que vem no combo?'),/350 ml, com granola/);
 assert.match(kiosk.responderProduto(produtos[0],'Qual o preço?'),/12,37/);
 assert.match(kiosk.responderProduto(produtos[0],'É bom?'),/depende do seu gosto/);
 assert.match(kiosk.responderProduto(produtos[0],'Tenho alergia'),/confirme os ingredientes com o atendente/);
 assert.match(kiosk.responderProduto(produtos[1],'Qual o sabor?'),/não cadastrou/);
});
