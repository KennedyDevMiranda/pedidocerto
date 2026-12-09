'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {ler,campos,chave}=require('./menu-combos.js');
const combo=[{nome:'Whisky de 1 L',quantidade:1,opcoes:[{id:70,nome:'Tradicional',estoque:3},{id:71,nome:'Maçã verde',estoque:2}]},
{nome:'Gelinho',quantidade:2,opcoes:[{id:90,nome:'Coco',estoque:3},{id:91,nome:'Limão',estoque:1}]}];

test('valida garrafa e dois gelos, inclusive sabores distintos ou repetidos',()=>{
 assert.match(ler(combo,[[70],[90,91]]).detalhes,/Tradicional.*Coco, Limão/);
 assert.ok(ler(combo,[[71],[90,90]]));
 assert.equal(ler(combo,[[71],[91,91]]),null);
 assert.equal(ler(combo,[[90],[90,91]]),null);
 assert.equal(ler(combo,[[70],[90]]),null);
 assert.equal(chave(2,ler(combo,[[70],[91,90]]).escolhas),chave(2,ler(combo,[[70],[90,91]]).escolhas));
 assert.notEqual(chave(2,[[70],[90,91]]),chave(2,[[71],[90,91]]));
});

test('os controles do produto têm seleções separadas que chegam ao pedido',()=>{
 const controles=[];
 const criar=tag=>({tag,children:[],append(...n){this.children.push(...n);},setAttribute(){},value:''});
 const doc={createElement(tag){const n=criar(tag);if(tag==='select') controles.push(n);return n;}};
 const alvo=criar('div');
 const obter=campos(doc,alvo,{combo,comboFixos:['2× Copo 700 ml']});
 assert.equal(alvo.children[0].textContent,'Inclui: 2× Copo 700 ml');
 assert.equal(controles.length,3);
 assert.equal(obter(),null);
 controles[0].value='71'; controles[1].value='91'; controles[2].value='90';
 assert.deepEqual(obter().escolhas,[[71],[90,91]]);
});

test('tablet e QR preservam opções de duas composições do mesmo combo',()=>{
 const {montarPedido}=require('./mesa.js');
 const {montarTentativa}=require('./autoatendimento.js');
 const produtos=new Map([[5,{preco:28,estoque:4}]]), chaveEnvio='00000000-0000-4000-8000-000000000001';
 const carrinho=new Map([[chave(5,[[70],[90,91]]),{produtoId:5,quantidade:1,observacao:'',escolhasCombo:[[70],[90,91]]}],
 [chave(5,[[71],[90,90]]),{produtoId:5,quantidade:1,observacao:'',escolhasCombo:[[71],[90,90]]}]]);
 for(const out of [montarPedido(carrinho,produtos,chaveEnvio,''),montarTentativa(carrinho,produtos,chaveEnvio)])
 {
  assert.equal(out.totalEsperado,56); assert.equal(out.itens.length,2);
  assert.deepEqual(out.itens.map(i=>i.escolhasCombo),[[[70],[90,91]],[[71],[90,90]]]);
 }
});