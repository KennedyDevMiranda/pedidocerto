'use strict';
const fs=require('node:fs'),vm=require('node:vm'),test=require('node:test'),assert=require('node:assert/strict');
const s=fs.readFileSync(require('node:path').join(__dirname,'pedido.js'),'utf8').replace(/\r\n/g,'\n');
const grab=(from,to)=>{const x=s.indexOf(from),y=s.indexOf(to,x+from.length);assert(x>=0&&y>x);return s.slice(x,y);};
function harness(){
 const nodes={btnEnviar:{disabled:undefined},avisoForaHorario:{style:{}},storeStatus:{style:{},querySelector:()=>({})}};
 const calls={post:0,client:0,status:0,categories:0,products:0};
 const ctx={apiStatus:{aberta:true},fixtureCache:{status:{estado:'aberta',aceitaPedidos:true}, produtos:[{id:1}]},API_BASE:'http://fixture.invalid',
 AbortController,setTimeout:()=>0,clearTimeout:()=>{},document:{getElementById:id=>nodes[id]||null},
 lerCache:k=>ctx.fixtureCache[k],salvarCache:()=>{},
 CACHE_KEYS:{status:'status',produtos:'produtos'},ENDPOINTS:{criarPedido:'/pedidos'},
 carregarProdutos:()=>{calls.products++},carregarCategorias:()=>{calls.categories++},renderProdutos:()=>{},
 garantirClienteId:async()=>{calls.client++;return 1},montarPayload:()=>({}),showToast:()=>{},resetarPedido:()=>{},
 fetch:async (url,opts)=>{
  if(url.endsWith('/api/status')){
   calls.status++;
   if(ctx.onStatus)await ctx.onStatus();
   return {ok:!ctx.force404,json:async()=>ctx.apiStatus};
  }
  if(url==='/pedidos'&&opts.method==='POST'){calls.post++; return {ok:true,status:201,json:async()=>({pedidoId:4})};}
  if(url.endsWith('/api/site/compra'))return {ok:true};
  throw Error('Requisição inesperada: '+url);
 },
 state:{step:6,pedidoEmEnvio:false,pedidoRegistrado:false,sistemaOnline:null,estadoLoja:null,aceitaPedidos:null,produtos:[]}};
 const box=vm.createContext(ctx);
 vm.runInContext(grab('async function enviarPedido(e)', '/* ===================================================================')+'\n'+
 grab('function podeEnviarPedido()', 'atualizarBloqueioHorario();\nverificarStatusLoja();'),box);
 return {ctx,calls,btn:nodes.btnEnviar,check:()=>box.verificarStatusLoja(),send:()=>box.enviarPedido({preventDefault(){}})};
}
test('404 com cache aberto: mantém catálogo, bloqueia POST e cadastro',async()=>{
 const h=harness(); h.ctx.force404=true; await h.check(); await h.send();
 assert.equal(h.ctx.state.produtos.length,1);assert.equal(h.btn.disabled,true);assert.equal(h.calls.post,0);assert.equal(h.calls.client,0);
});
test('reconexão e estado fechado/pausado',async()=>{
 const h=harness();h.ctx.apiStatus={estado:'pausada',aceitaPedidos:true};await h.check();assert.equal(h.btn.disabled,true);
 h.ctx.force404=true;await h.check();h.ctx.apiStatus={aberta:true};h.ctx.force404=false;await h.check();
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
 await h.send();assert.equal(h.calls.post,0);assert.equal(h.calls.client,0);assert.equal(h.btn.disabled,true);
});
test('duplo envio e finalização não disparam POST adicional',async()=>{
 const h=harness();await h.check();await Promise.all([h.send(),h.send()]);await h.send();
 assert.equal(h.calls.post,1);assert.equal(h.calls.client,1);assert.equal(h.btn.disabled,true);
});
test('o checkout inicia com botão desabilitado e consulta categorias',()=>{
 const html=fs.readFileSync(require('node:path').join(__dirname,'pedido.html'),'utf8').replace(/\r\n/g,'\n');
 assert.match(html,/id="btnEnviar" disabled/);assert.match(s,/inicializarIdentificacao\(\);\s*carregarProdutos\(\);\s*carregarCategorias\(\);/);
});
