'use strict';
const fs=require('node:fs'),vm=require('node:vm'),test=require('node:test'),assert=require('node:assert/strict');
const s=fs.readFileSync(require('node:path').join(__dirname,'pedido.js'),'utf8').replace(/\r\n/g,'\n');
const grab=(from,to)=>{const x=s.indexOf(from),y=s.indexOf(to,x+from.length);assert(x>=0&&y>x);return s.slice(x,y);};
function harness(){
 const nodes={btnIrCarrinho:{disabled:undefined},reciboConvidado:{hidden:true},btnNovoPedido:{hidden:true},btnEnviar:{disabled:undefined},avisoForaHorario:{style:{}},storeStatus:{style:{},querySelector:()=>({})}};
 const card={disabled:undefined}; const plus={disabled:undefined};
 const calls={post:0,bodies:[],status:0,categories:0,products:0};
 const ctx={produtoBusca:{value:''},ofertaVigente:()=>false,crypto:require('node:crypto').webcrypto,apiStatus:{aberta:true,checkoutConvidado:true}, payload:{nome:'Teste',telefone:'27900000000',totalEsperado:11,modoEntrega:'retirada'},fixtureCache:{status:{estado:'aberta',aceitaPedidos:true}, produtos:[{id:1}]},API_BASE:'http://fixture.invalid',
 AbortController,setTimeout:()=>0,clearTimeout:()=>{},document:{getElementById:id=>nodes[id]||null,querySelectorAll:()=>[card,plus]},
 lerCache:k=>ctx.fixtureCache[k],salvarCache:()=>{},
 CACHE_KEYS:{status:'status',produtos:'produtos'},ENDPOINTS:{criarPedido:'/pedidos'},
 carregarProdutos:()=>{calls.products++},carregarCategorias:()=>{calls.categories++},renderProdutos:()=>{},animarCarrinhoFlutuante:()=>{},
 abrirAcompanhamento:p=>{ctx.acompanhado=p;},memoriaEnderecoDoPedido:()=>null,lembrarEnderecoAposPedido:()=>{},memoriaIdentificacaoDoPedido:()=>ctx.consentiu?{nome:ctx.payload.nome}:null,lembrarIdentificacaoAposPedido:d=>{if(d)ctx.memoriaIdentificacao=d;},
 montarPayload:()=>({...ctx.payload}),formatCurrency:String,preencherRevisao:()=>{},showToast:()=>{},renderCarrinho:()=>{},
 fetch:async (url,opts)=>{
  if(url.endsWith('/api/status')){
   calls.status++;
   if(ctx.onStatus)await ctx.onStatus();
   return {ok:!ctx.force404,json:async()=>ctx.apiStatus};
  }
  if(url==='/pedidos'&&opts.method==='POST'){
   calls.post++;calls.bodies.push(JSON.parse(opts.body));if(ctx.lost)throw Error('Offline after send');
   return {ok:true,status:201,json:async()=>({numeroPedido:'PED-T',valorTotal:11})};
  }
  throw Error('Requisição inesperada: '+url);
 },
 state:{step:6,pedidoEmEnvio:false,pedidoRegistrado:false,sistemaOnline:null,estadoLoja:null,aceitaPedidos:null,produtos:[],carrinho:[]}};
 const box=vm.createContext(ctx);
 vm.runInContext(grab('async function confirmarCarrinhoDisponivel()', 'function getResumo()')+'\n'+
 grab('async function enviarPedido(e)', 'function atualizarTotalPagamento()')+'\n'+
 grab('function atualizarTaxaEntrega()', 'atualizarBloqueioHorario();\nverificarStatusLoja();'),box);
 return {ctx,calls,card,plus,continuar:nodes.btnIrCarrinho,add:id=>box.adicionarAoCarrinho(id),qty:(id,n)=>box.alterarQuantidade(id,n),btn:nodes.btnEnviar,check:()=>box.verificarStatusLoja(),send:()=>box.enviarPedido({preventDefault(){}})};
}
test('404 com cache aberto: mantém catálogo e bloqueia o envio',async()=>{
 const h=harness(); h.ctx.force404=true; await h.check(); await h.send();
 assert.equal(h.ctx.state.produtos.length,1);assert.equal(h.btn.disabled,true);assert.equal(h.calls.post,0);
});
test('reconexão e estado fechado/pausado',async()=>{
 const h=harness();h.ctx.apiStatus={estado:'pausada',aceitaPedidos:true};await h.check();assert.equal(h.btn.disabled,true);
 h.ctx.force404=true;await h.check();h.ctx.apiStatus={aberta:true,checkoutConvidado:true};h.ctx.force404=false;await h.check();
 assert.equal(h.btn.disabled,false);assert.equal(h.calls.categories,1);
 h.ctx.apiStatus={aberta:false};await h.check();assert.equal(h.btn.disabled,true);
});
test('JSON vazio, site online=false, autorização sem booleano ou conflito mantêm bloqueio',async()=>{
 const h=harness();
 for(const bad of [{},null,{online:false,aberta:true},{estado:'aberta',aberta:true,aceitaPedidos:'true'},{estado:'aberta',aceitaPedidos:true,aberta:false},{estado:'agendamento',aceitaPedidos:true}]){
   h.ctx.apiStatus=bad;await h.check();assert.equal(h.btn.disabled,true);
 }
});
test('consulta ao enviar evita POST se API caiu depois de abrir',async()=>{
 const h=harness();await h.check();assert.equal(h.btn.disabled,false);h.ctx.force404=true;
 await h.send();assert.equal(h.calls.post,0);assert.equal(h.btn.disabled,true);
});
test('duplo envio e finalização não disparam POST adicional',async()=>{
 const h=harness();await h.check();await Promise.all([h.send(),h.send()]);await h.send();
 assert.equal(h.calls.post,1);assert.equal(h.btn.disabled,true);
});
test('o checkout inicia com botão desabilitado e consulta categorias',()=>{
 const html=fs.readFileSync(require('node:path').join(__dirname,'pedido.html'),'utf8');
 assert.match(html,/id="btnEnviar" disabled/);assert.match(s,/carregarProdutos\(\);\s*carregarCategorias\(\);/);
});

test('sem indicação explícita do novo checkout, não oferece envio',async()=>{
 const h=harness();h.ctx.apiStatus={aberta:true,aceitaPedidos:true};await h.check();await h.send();
 assert.equal(h.btn.disabled,true);assert.equal(h.calls.post,0);
});
test('reenvio após falha ambígua mantém a chave e impede pedido alterado',async()=>{
 const h=harness();await h.check();h.ctx.lost=true;await h.send();
 h.ctx.payload.nome='outro';await h.send();assert.equal(h.calls.post,1);
 h.ctx.lost=false;h.ctx.payload.nome='Teste';await h.send();
 assert.equal(h.calls.post,2);assert.equal(h.calls.bodies[0].chaveEnvio,h.calls.bodies[1].chaveEnvio);
 assert.ok(!('clienteId' in h.calls.bodies[0]));assert.ok(!('documento' in h.calls.bodies[0]));
});
test('a página só pede nome e telefone e os acessos DOM continuam consistentes',()=>{
 const html=fs.readFileSync(require('node:path').join(__dirname,'pedido.html'),'utf8');
 assert.match(html,/id="nomeCliente"/);assert.match(html,/id="telefoneCliente"/);
 assert.doesNotMatch(html,/id="(?:cpf|emailCliente|btnConfirmarPix)"/);
 assert.doesNotMatch(s,/api\/(?:clientes|pedidos|pix|fidelidade)/);
 const ids=new Set([...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]));
 for(const [,id] of s.matchAll(/getElementById\('([^']+)'\)/g))assert.ok(ids.has(id),id);
});

test('taxa considera bairro, cidade e UF juntos e não inventa cobertura',async()=>{
 const h=harness();
 h.ctx.state.modoEntrega='novo';h.ctx.state.endereco={cidade:'Cidade Teste',uf:'ES',bairro:'Báirro Teste'};
 h.ctx.apiStatus.zonasEntrega=[{cidade:'Cidade Teste',uf:'ES',bairro:'Bairro Teste',taxa:3},{cidade:'Cidade Teste',uf:'ES',bairro:'Outro',taxa:5}];
 await h.check();assert.equal(h.ctx.state.taxaEntrega,3);
 h.ctx.state.endereco.bairro='Outro';await h.check();assert.equal(h.ctx.state.taxaEntrega,5);
 h.ctx.state.endereco.uf='MG';await h.check();assert.equal(h.ctx.state.taxaEntrega,null);
});

test('pausa bloqueia cartao, aumento e continuar sem limpar o carrinho', async()=>{
 const h=harness(); h.ctx.state.produtos=[{id:7,nome:'Suco',preco:5,estoque:6}];
 await h.add(7); assert.equal(h.ctx.state.carrinho.length,0);
 await h.check(); await h.add(7);
 assert.equal(h.ctx.state.carrinho[0].quantidade,1);
 h.ctx.apiStatus={estado:'pausada',aberta:true,aceitaPedidos:false,checkoutConvidado:true};
 await h.add(7); await h.qty(7,1);
 assert.equal(h.ctx.state.carrinho[0].quantidade,1);
 assert.equal(h.card.disabled,true); assert.equal(h.plus.disabled,true); assert.equal(h.continuar.disabled,true);
 h.ctx.apiStatus={aberta:true,checkoutConvidado:true}; await h.check();
 assert.equal(h.card.disabled,false); await h.qty(7,1); assert.equal(h.ctx.state.carrinho[0].quantidade,2);
});

test('sem a faixa, as seis etapas e a navegacao continuam funcionando',()=>{
 const html=fs.readFileSync(require('node:path').join(__dirname,'pedido.html'),'utf8');
 assert.doesNotMatch(html,/wizard-progress|progress-step/);
 const steps=[...html.matchAll(/class="step-card(?: active| etapa-carrinho)?" data-step="(\d)"/g)].map(m=>({
  dataset:{step:m[1]}, classList:{toggle(_,active){this.active=active;}}
 }));
 assert.deepEqual(steps.map(x=>Number(x.dataset.step)),[1,2,3,4,5,6]);
 const chamadas=[];
 const ctx=vm.createContext({state:{},steps,atualizarOpcaoIdentificacaoLocal:()=>{},selecionarModoEntrega:()=>chamadas.push(4),
  atualizarTotalPagamento:()=>chamadas.push(5),preencherRevisao:()=>chamadas.push(6),
  window:{scrollTo:()=>{}}});
 vm.runInContext(grab('function irParaEtapa(step)', 'function validarEtapaAtual()'),ctx);
 for(const etapa of [1,2,3,4,5,6,5,1]){
  ctx.irParaEtapa(etapa);
  assert.equal(ctx.state.step,etapa);
  assert.deepEqual(steps.filter(x=>x.classList.active).map(x=>Number(x.dataset.step)),[etapa]);
 }
 assert.deepEqual(chamadas,[4,5,6,5]);
});

function harnessOfertas() {
 const listaProdutos={innerHTML:''};
 const tabs={_html:'',botoes:[],get innerHTML(){return this._html;},set innerHTML(html){
  this._html=html;
  this.botoes=[...html.matchAll(/<button[^>]+data-cat-id="(-?\d+)" aria-pressed="(true|false)"/g)].map(m=>({
   dataset:{catId:m[1]},pressed:m[2], classList:{toggle(){}},focus(){},
   addEventListener(_,fn){this.click=fn;},setAttribute(_,value){this.pressed=value;}
  }));
 },querySelectorAll(){return this.botoes;}};
 const produtos=[
  {id:1,nome:'Cafe',categoriaId:1,categoriaNome:'Bebidas',preco:12,precoPromocional:8,ofertaAtiva:true,estoque:3,percentualDesconto:33},
  {id:2,nome:'Sanduiche',categoriaId:2,categoriaNome:'Lanches',preco:20,precoPromocional:15,ofertaAtiva:false,estoque:2},
  {id:3,nome:'Suco sem saldo',categoriaId:1,categoriaNome:'Bebidas',preco:10,precoPromocional:5,ofertaAtiva:true,estoque:0},
  {id:4,nome:'Desconto invalido',categoriaId:1,categoriaNome:'Bebidas',preco:9,precoPromocional:10,ofertaAtiva:true,estoque:2}
 ];
 const ctx=vm.createContext({produtos,state:{produtos:[],categorias:[{id:1,nome:'Bebidas',totalProdutos:3},{id:2,nome:'Lanches',totalProdutos:1}],
  categoriaFiltro:0,catalogoVerificado:false,catalogoBusca:'',totalOfertasCatalogo:0},
  listaProdutos,produtoBusca:{value:''},document:{getElementById:()=>tabs},FILTRO_OFERTAS:-1,
  escaparHtml:String,formatCurrency:String,podeEnviarPedido:()=>false,API_BASE:'',
  CACHE_KEYS:{produtos:'p'},lerCache:()=>produtos,salvarCache:()=>{},ENDPOINTS:{listarProdutos:q=>q},
  fetch:async q=>({ok:!ctx.offline,json:async()=>q?produtos.filter(p=>p.nome===q):produtos})
 });
 vm.runInContext(grab('let ultimaConsultaCatalogo', 'let buscaTimeout')+'\n'+
  grab('function ofertaVigente(', 'async function confirmarCarrinhoDisponivel()'),ctx);
 return {ctx,listaProdutos,tabs,produtos,selecionar:id=>tabs.botoes.find(b=>b.dataset.catId===String(id)).click(),
  carregar:async (q='')=>{ctx.produtoBusca.value=q;await ctx.carregarProdutos(q);}};
}
test('Ofertas reune apenas promocoes vigentes com estoque, sem tirar os produtos das categorias',async()=>{
 const h=harnessOfertas();await h.carregar();
 assert.match(h.tabs.innerHTML,/Ofertas <span class="cat-count">1/);
 h.selecionar(-1);
 assert.match(h.listaProdutos.innerHTML,/Cafe/);
 assert.match(h.listaProdutos.innerHTML,/product-price-old/);
 assert.match(h.listaProdutos.innerHTML,/product-price-new/);
 assert.match(h.listaProdutos.innerHTML,/data-produto-id="1"[^>]* disabled/);
 assert.doesNotMatch(h.listaProdutos.innerHTML,/Sanduiche|Suco sem saldo|Desconto invalido/);
 assert.equal(h.tabs.botoes.find(b=>b.dataset.catId==='-1').pressed,'true');
 h.selecionar(1);assert.match(h.listaProdutos.innerHTML,/Cafe/);
 h.selecionar(0);assert.match(h.listaProdutos.innerHTML,/Sanduiche/);
});
test('buscar em Ofertas nao apaga a selecao e o cache nao anuncia promocoes',async()=>{
 const h=harnessOfertas();await h.carregar();h.selecionar(-1);await h.carregar('Sanduiche');
 assert.equal(h.ctx.state.categoriaFiltro,-1);assert.match(h.tabs.innerHTML,/Ofertas <span class="cat-count">0/);
 assert.match(h.listaProdutos.innerHTML,/Nenhuma oferta encontrada/);
 await h.carregar('Cafe');assert.match(h.listaProdutos.innerHTML,/Cafe/);
 h.ctx.offline=true;await h.carregar();assert.match(h.listaProdutos.innerHTML,/Nenhuma oferta ativa/);
 h.selecionar(0);assert.match(h.listaProdutos.innerHTML,/Cafe/);
 assert.doesNotMatch(h.listaProdutos.innerHTML,/product-price-old/);
 h.ctx.offline=false;h.produtos[0].ofertaAtiva=false;await h.carregar();
 assert.doesNotMatch(h.tabs.innerHTML,/>Ofertas /);
});
test('consulta antiga que termina depois nao substitui o resultado de busca',async()=>{
 const h=harnessOfertas();const fetch=h.ctx.fetch;let concluir;
 h.ctx.fetch=q=>q?fetch(q):new Promise(r=>{concluir=r;});
 const inicial=h.carregar();await h.carregar('Sanduiche');
 concluir({ok:true,json:async()=>h.produtos});await inicial;
 assert.match(h.listaProdutos.innerHTML,/Sanduiche/);
 assert.doesNotMatch(h.listaProdutos.innerHTML,/Cafe/);
});

test('checkout abre acompanhamento com a chave da mesma tentativa',async()=>{
 const h=harness(); await h.check();await h.send();
 assert.equal(h.calls.post,1);
 assert.equal(h.ctx.acompanhado.numero,'PED-T');
 assert.equal(h.ctx.acompanhado.chave,h.calls.bodies[0].chaveEnvio);
 assert.equal(h.ctx.acompanhado.status,'recebido');
});
test('acompanhamento atualiza, mantém último estado se cair e não coloca a chave na URL',async()=>{
 const nodes={};const node=id=>nodes[id]??=( {hidden:false,textContent:'',dataset:{},focus(){},classList:{toggle(){}}} );
 const requests=[], timers=[];
 let corpo={numeroPedido:'PED-T',status:'em_preparo',modoEntrega:'entrega'}, ok=true;
 const ctx=vm.createContext({document:{getElementById:node,querySelectorAll:()=>[]},state:{pedidoRegistrado:true},
  sessionStorage:{setItem(){}},formatCurrency:String,window:{scrollTo(){}},ENDPOINTS:{acompanhar:'/api/checkout/convidado/acompanhar'},
  AbortController,setTimeout:(fun,ms)=>{timers.push({fun,ms});return 1},clearTimeout(){},
  fetch:async (url,opts)=>{requests.push({url,body:JSON.parse(opts.body)});return {ok,status:ok?200:503,json:async()=>corpo};}});
 vm.runInContext(grab('const ESTADOS_ACOMPANHAMENTO', 'async function enviarPedido(e)'),ctx);
 ctx.abrirAcompanhamento({numero:'PED-T',chave:'secret',total:12,status:'recebido',modoEntrega:'entrega'});
 await new Promise(setImmediate);
 assert.equal(node('formPedido').hidden,true);
 assert.equal(node('statusAcompanhamento').dataset.estado,'em_preparo');
 assert.deepEqual(requests[0],{url:'/api/checkout/convidado/acompanhar',body:{chaveEnvio:'secret',incluirDespacho:true}});
 assert.ok(timers.some(x=>x.ms===15000));
 ok=false;await ctx.atualizarAcompanhamento();
 assert.equal(node('statusAcompanhamento').dataset.estado,'em_preparo');
 assert.match(node('infoAcompanhamento').textContent,/ltimo status conhecido/);
 ok=true;corpo={...corpo,status:'saiu_entrega'};await ctx.atualizarAcompanhamento();
 assert.equal(node('statusAcompanhamento').textContent,'Saiu para entrega');
 assert.equal(node('passoSaiuEntrega').hidden,false);
 corpo={...corpo,status:'concluido',modoEntrega:'retirada'};await ctx.atualizarAcompanhamento();
 assert.equal(node('passoSaiuEntrega').hidden,true);
 assert.equal(node('statusAcompanhamento').textContent,'Retirado');
 corpo={...corpo,status:'cancelado'};timers.length=0;
 await ctx.atualizarAcompanhamento();
 assert.equal(node('linhaAcompanhamento').hidden,true);
 assert.equal(node('statusAcompanhamento').textContent,'Cancelado');
 assert.equal(timers.some(x=>x.ms===15000),false);
});

test('memoria local requer opt-in e deduplica rua normalizada sem guardar referencia',async()=>{
 const kv=new Map(),nodes={lembrarEndereco:{checked:false}};
 const ctx=vm.createContext({
  document:{getElementById:id=>nodes[id]},state:{endereco:{logradouro:'R. das Flores',numero:'12',bairro:'Centro',cidade:'Cidade',uf:'ES',cep:'12345-000',complemento:'Apto 3',referencia:'privado'}},
  onlyDigits:x=>String(x??'').replace(/\D/g,''),crypto:require('node:crypto').webcrypto,TextEncoder,
  localStorage:{getItem:k=>kv.get(k),setItem:(k,v)=>kv.set(k,v),removeItem:k=>kv.delete(k)}
 });
 vm.runInContext(grab('const ENDERECOS_LOCAIS', 'function usarEnderecoSalvo'),ctx);
 const p={nome:'Pessoa Teste',telefone:'+55 (27) 90000-0000',modoEntrega:'novo'};
 assert.equal(ctx.memoriaEnderecoDoPedido(p),null);
 nodes.lembrarEndereco.checked=true;
 await ctx.lembrarEnderecoAposPedido(ctx.memoriaEnderecoDoPedido(p));
 ctx.state.endereco.logradouro='Rua das Flóres';
 await ctx.lembrarEnderecoAposPedido(ctx.memoriaEnderecoDoPedido({...p,telefone:'27900000000'}));
 const salvos=JSON.parse([...kv.values()][0]);
 assert.equal(salvos.length,1);assert.equal(salvos[0].enderecos.length,1);
 assert.doesNotMatch([...kv.values()][0],/privado|Pessoa Teste|27900000000/);
 const outro=await ctx.chaveEnderecoLocal(ctx.identidadeEndereco({...p,nome:'Outra Pessoa'}));
 assert.notEqual(outro,salvos[0].id);
 assert.equal(ctx.memoriaEnderecoDoPedido({...p,modoEntrega:'retirada'}),null);
});

test('feedback so aparece quando servidor autoriza; pontos independentes e sem saldo de conta', async () => {
 const nodes = new Map();
 const node = id => {
    if (!nodes.has(id)) nodes.set(id, {hidden:false, disabled:false, textContent:'', value:'', reset(){ this.resetado=true; }});
    return nodes.get(id);
 };
 const chamadas=[];
 const ctx = vm.createContext({
    document:{getElementById:node}, ENDPOINTS:{avaliar:'/api/checkout/convidado/avaliar'},
    pedidoAcompanhado:{status:'concluido',chave:'id-privado'},
    AbortController,setTimeout,clearTimeout,
    fetch:async (url,o)=>{chamadas.push([url,JSON.parse(o.body)]);return {ok:true,json:async()=>({avaliado:true})};}
 });
 vm.runInContext(grab('let pedidoSms = null', 'async function atualizarAcompanhamento'),ctx);
 ctx.exibirParticipacao(ctx.pedidoAcompanhado,{podeAvaliar:false,pontosDoPedido:12});
 assert.equal(node('formAvaliacaoPedido').hidden,true);
 assert.equal(node('pontosDoPedido').hidden,false);
 assert.match(node('pontosDoPedido').textContent,/\+12 pontos neste pedido/);
 ctx.exibirParticipacao(ctx.pedidoAcompanhado,{podeAvaliar:true});
 assert.equal(node('formAvaliacaoPedido').hidden,false);
 assert.equal(node('pontosDoPedido').hidden,true);
 node('notaPedido').value='4';
 node('comentarioPedido').value=' Muito bom ';
 await ctx.enviarAvaliacaoPedido({preventDefault(){}});
 assert.deepEqual(chamadas,[['/api/checkout/convidado/avaliar',{chaveEnvio:'id-privado',nota:4,comentario:'Muito bom'}]]);
 assert.equal(node('formAvaliacaoPedido').hidden,true);
 assert.match(node('avisoAvaliacaoPedido').textContent,/Avalia..o registrada/);
 ctx.exibirParticipacao({status:'em_preparo'},{podeAvaliar:true,pontosDoPedido:12});
 assert.equal(node('participacaoPedido').hidden,true);
 ctx.exibirParticipacao(ctx.pedidoAcompanhado,{});
 assert.equal(node('participacaoPedido').hidden,true);
 assert.doesNotMatch(fs.readFileSync('feedback.html','utf8'),/name=["']cpf|id=["']cpf/i);
});

test('SMS so envia por clique confirmado e mostra saldo apos confirmar codigo', async () => {
 const els = new Map(), chamadas = [];
 const node = id => {
    if (!els.has(id)) els.set(id, {hidden:id==='formSmsPedido', disabled:false,textContent:'',value:'',focus(){}});
    return els.get(id);
 };
 const pedido={status:'concluido',chave:'chave-privada'};
 const desafio='5b86d839-29d8-4cb9-89b3-6ede42367f29';
 const ctx=vm.createContext({document:{getElementById:node},pedidoAcompanhado:pedido,
  ENDPOINTS:{smsFidelidade:'/sms'},AbortController,setTimeout,clearTimeout,
  fetch:async(url,o)=>{
   chamadas.push([url,JSON.parse(o.body)]);
   return {ok:true,json:async()=>url.endsWith('/enviar')?{desafio,terminaEm:'21'}:{saldo:123}};
  }});
 vm.runInContext(grab('let pedidoSms = null','async function atualizarAcompanhamento'),ctx);
 const click={type:'click',preventDefault(){}}, submit={type:'submit',preventDefault(){}};
 ctx.exibirParticipacao(pedido,{podeVerificarSms:false});
 await ctx.acionarSmsPedido(click);
 assert.equal(chamadas.length,0);
 ctx.exibirParticipacao(pedido,{podeVerificarSms:true});
 assert.equal(chamadas.length,0);
 await ctx.acionarSmsPedido(click);
 assert.equal(node('formSmsPedido').hidden,false);
 assert.match(node('avisoSmsPedido').textContent,/final 21/);
 node('codigoSmsPedido').value='123456';
 await ctx.acionarSmsPedido(submit);
 assert.deepEqual(chamadas,[['/sms/enviar',{chaveEnvio:'chave-privada'}],['/sms/verificar',{chaveEnvio:'chave-privada',desafio,codigo:'123456'}]]);
 assert.equal(node('avisoSmsPedido').textContent,'Saldo: 123 pontos.');
 assert.equal(node('codigoSmsPedido').value,'');
 ctx.exibirParticipacao(pedido,{podeVerificarSms:false});
 assert.equal(node('fidelidadeSmsPedido').hidden,true);
 assert.equal(node('avisoSmsPedido').textContent,'');
});

test('conserva detalhes consultáveis com pedidos bloqueados e troca Continuar pelo carrinho', async () => {
 const html=fs.readFileSync(require('node:path').join(__dirname,'pedido.html'),'utf8');
 const menu=html.split('data-step="1"')[1].split('data-step="2"')[0];
 assert.doesNotMatch(menu,/>Continuar</);
 assert.match(html,/class="carrinho-flutuante" id="btnIrCarrinho"/);
 assert.match(html,/<dialog[^>]*id="produtoDetalhes"/);
 const h=harnessOfertas();await h.carregar();
 h.selecionar(-1);
 assert.match(h.listaProdutos.innerHTML,/data-detalhes-id="1"[^>]*>Detalhes</);
 assert.doesNotMatch(h.listaProdutos.innerHTML,/data-detalhes-id="1"[^>]* disabled/);
});

test('Seu pedido reúne os contadores sem juntar o total nem remover as ações', () => {
 const html=fs.readFileSync(require('node:path').join(__dirname,'pedido.html'),'utf8');
 const resumo=html.split('data-step="2"')[1].split('data-step="3"')[0];
 assert.match(resumo,/summary-card resumo-contagens[\s\S]*id="resumoItens"[\s\S]*id="resumoQuantidade"[\s\S]*summary-card highlight[\s\S]*id="resumoTotal"/);
 assert.match(resumo,/id="observacao"/);
 assert.match(s,/class="cart-item-valores"[\s\S]*data-acrescentar-item[\s\S]*cart-item-remover/);
});

test('identificacao local fica fora da API e so grava depois de pedido confirmado',async()=>{
 const h=harness();
 await h.check();
 h.ctx.consentiu=true;
 h.ctx.lost=true; await h.send();
 assert.equal(h.ctx.memoriaIdentificacao,undefined);
 h.ctx.lost=false; await h.send();
 assert.equal(h.ctx.memoriaIdentificacao.nome,'Teste');
 assert.ok(!('lembrarIdentificacao' in h.calls.bodies.at(-1)));
 const outro=harness();await outro.check();await outro.send();
 assert.equal(outro.ctx.memoriaIdentificacao,undefined);
});
test('ultimos dados exigem consentimento, ficam editaveis e podem ser apagados ou expirar',()=>{
 const campos=Object.fromEntries(['nomeCliente','telefoneCliente','lembrarIdentificacao','ultimosDadosCliente','avisoIdentificacaoLocal'].map(k=>[k,{value:'',focus(){}}]));
 const dados=new Map();let clock=1000;
 const ctx=vm.createContext({document:{getElementById:k=>campos[k]},capturarCliente(){},
 Date:{now:()=>clock},identidadeEndereco:x=>x.telefone==='(27) 99999-0000'?'ok':'',
 localStorage:{getItem:k=>dados.get(k)||null,setItem:(k,v)=>dados.set(k,v),removeItem:k=>dados.delete(k)}});
 vm.runInContext(grab('const IDENTIFICACAO_LOCAL','function capturarCliente()'),ctx);
 const cliente={nome:'Ana Teste',telefone:'(27) 99999-0000',endereco:'Confidencial'};
 assert.equal(ctx.memoriaIdentificacaoDoPedido(cliente),null);
 campos.lembrarIdentificacao.checked=true;
 const memoria=ctx.memoriaIdentificacaoDoPedido(cliente);
 ctx.lembrarIdentificacaoAposPedido(memoria);
 assert.deepEqual(Object.keys(JSON.parse([...dados.values()][0])).sort(),['nome','salvoEm','telefone']);
 ctx.atualizarOpcaoIdentificacaoLocal();
 assert.equal(campos.ultimosDadosCliente.hidden,false);
 assert.equal(campos.nomeCliente.value,'');
 ctx.usarUltimosDadosCliente();
 assert.equal(campos.nomeCliente.value,'Ana Teste');
 assert.equal(campos.telefoneCliente.value,cliente.telefone);
 ctx.esquecerUltimosDadosCliente();
 assert.equal(dados.size,0);
 assert.equal(campos.ultimosDadosCliente.hidden,true);
 ctx.lembrarIdentificacaoAposPedido(memoria);clock+=30*24*60*60*1000;
 assert.equal(ctx.lerIdentificacaoLocal(),null);
 assert.equal(dados.size,0);
});

test('endereco compacto mantem todos os campos obrigatorios visiveis nos modos corretos',()=>{
 const html=fs.readFileSync(require('node:path').join(__dirname,'pedido.html'),'utf8');
 const endereco=html.split('data-step="4"')[1].split('data-step="5"')[0];
 const [principal,opcional]=endereco.split('<details class="endereco-opcionais">');
 for(const id of ['cep','numero','logradouro','bairro','cidade','uf','enderecoLojaTexto','panelRetirada','panelNovo','sugestoesRuas','enderecosDesteNavegador']) assert.ok(principal.includes('id="'+id+'"'),id);
 assert.match(opcional,/id="complemento"[\s\S]*id="referencia"[\s\S]*<\/details>/);
 assert.match(endereco,/id="tabRetirada" aria-controls="panelRetirada" aria-pressed="false"/);
 assert.match(endereco,/id="tabNovo" aria-controls="panelNovo" aria-pressed="false"/);
});

test('cupom confirma o subtotal no servidor, invalida ao alterar itens e recalcula o total',async()=>{
 const els=new Map();
 const el=id=>{if(!els.has(id))els.set(id,{value:'',classList:{toggle(){}}});return els.get(id);};
 const ctx=vm.createContext({document:{getElementById:el},state:{carrinho:[{produtoId:7,quantidade:2,preco:5}],
  step:5,modoEntrega:'novo',taxaEntrega:3,cuponsCheckout:true},ENDPOINTS:{cotarCupom:'/cupom'},AbortController,
  setTimeout:()=>0,clearTimeout(){},podeEnviarPedido:()=>true,formatCurrency:String,requests:[],
  fetch:async(url,req)=>{ctx.requests.push(JSON.parse(req.body));return {ok:true,json:async()=>({subtotal:10,desconto:2})};}});
 vm.runInContext(grab('function getResumo()', 'function renderCarrinho()')+
  grab('let identificadorCotacaoCupom','let animacaoCarrinho;'),ctx);
 el('codigoCupom').value='TESTE';await ctx.aplicarCupom();
 assert.equal(ctx.getResumo().total,11);
 assert.equal(ctx.requests[0].codigo,'TESTE');
 assert.deepEqual(ctx.requests[0].itens,[{produtoId:7,quantidade:2}]);
 ctx.state.carrinho[0].quantidade=1;
 assert.equal(ctx.getResumo().total,8);
 assert.equal(ctx.cupomAtual(),null);
 await ctx.aplicarCupom();
 assert.equal(ctx.cupomAtual(),null);
 assert.match(el('avisoCupom').textContent,/preço dos itens mudou/);
});

test('revisao compacta conserva dados e limpa desconto, troco e observacao ao revisar novamente', () => {
 const nodes = new Map();
 const create = tag => ({tag, textContent:'', hidden:false, children:[],
  append(...children){this.children.push(...children);}, replaceChildren(...children){this.children=children;}});
 const el = id => {if (!nodes.has(id)) nodes.set(id, create(id));return nodes.get(id);};
 const state={cliente:{nome:'Cliente Teste',telefone:'(27) 99999-0000'},modoEntrega:'novo',
  carrinho:[{nome:'Suco <especial>',quantidade:2,preco:5}],formaPagamento:1,trocoPara:20,observacao:'Sem gelo'};
 let resumo={subtotal:10,taxaEntrega:3,desconto:2,total:11};
 const ctx=vm.createContext({state,document:{getElementById:el,createElement:create},getResumo:()=>resumo,
  formatCurrency:String,FORMAS_PAGAMENTO:{1:'Dinheiro',3:'Crédito'},montarEnderecoString:()=> 'Rua Teste, nº 4, Bloco A'});
 vm.runInContext(grab('function preencherRevisao()', 'function montarPayload()'),ctx);
 const filhos = node => node.children.map(x=>x.textContent);
 const valores = () => el('reviewValores').children.map(filhos);
 ctx.preencherRevisao();
 assert.deepEqual(filhos(el('reviewCliente')),['Cliente Teste','(27) 99999-0000']);
 assert.equal(el('reviewEndereco').textContent,'Rua Teste, nº 4, Bloco A');
 assert.deepEqual(filhos(el('reviewItens').children[0]),['2 ×','Suco <especial>','10']);
 assert.equal(el('reviewObservacao').textContent,'Observação: Sem gelo');
 assert.deepEqual(filhos(el('reviewPagamento')),['Dinheiro','Troco para: 20']);
 assert.deepEqual(valores(),[['Subtotal','10'],['Entrega','3'],['Desconto do cupom','−2'],['Total','11']]);
 Object.assign(state,{modoEntrega:'retirada',enderecoLoja:'Rua da loja',formaPagamento:3,trocoPara:0,observacao:''});
 resumo={subtotal:10,taxaEntrega:0,desconto:0,total:10};
 ctx.preencherRevisao();
 assert.equal(el('reviewModoEntrega').textContent,'Retirada na loja');
 assert.equal(el('reviewEndereco').textContent,'Rua da loja');
 assert.equal(el('reviewObservacao').hidden,true);
 assert.equal(el('reviewObservacao').textContent,'');
 assert.deepEqual(filhos(el('reviewPagamento')),['Crédito']);
 assert.deepEqual(valores(),[['Subtotal','10'],['Taxa de entrega','Sem taxa'],['Total','10']]);
});
