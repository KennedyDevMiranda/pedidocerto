'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {ler,campos,chave,fotoUrl}=require('./menu-combos.js');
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


test('os produtos do grupo aparecem como botões e a seleção respeita estoque e quantidade',()=>{
 const criar=tag=>({tag,children:[],attrs:{},classList:{toggle(){}},
  append(...n){this.children.push(...n);},setAttribute(k,v){this.attrs[k]=v;},addEventListener(_,fn){this.click=fn;},focus(){}});
 const doc={createElement:criar};
 const alvo=criar('div');
 const obter=campos(doc,alvo,{combo:[{...combo[0],nome:'1',opcoes:combo[0].opcoes.map(o=>({...o,nome:'Whysky '+o.nome}))},
   {...combo[1],nome:'2',opcoes:[...combo[1].opcoes.map(o=>({...o,nome:'Gelo '+o.nome})),{id:93,nome:'Esgotado',estoque:0}]}],
   comboFixos:['2× Copo 700 ml']});
 assert.equal(alvo.children[0].textContent,'Inclui: 2× Copo 700 ml');
 assert.equal(alvo.children[1].children[0].textContent,'Garrafa de whisky');
 assert.equal(alvo.children[2].children[0].textContent,'Gelos');
 const whisky=alvo.children[1].children[2].children;
 const gelos=alvo.children[2].children[2].children;
 assert.equal(gelos.length,2);
 assert.equal(whisky[0].children[0].children[1].textContent,'Whysky Tradicional');
 assert.equal(gelos[1].children[0].children[1].textContent,'Gelo Limão');
 whisky[0].children[0].click(); whisky[1].children[0].click();
 gelos[1].children[0].click(); gelos[1].children[0].click();
 assert.equal(obter(),null);
 gelos[0].children[0].click(); gelos[0].children[0].click();
 assert.deepEqual(obter().escolhas,[[71],[90,91]]);
 gelos[1].children[1].click(); gelos[0].children[0].click();
 assert.deepEqual(obter().escolhas,[[71],[90,90]]);
});

test('miniatura só carrega imagem pública válida e preserva espaço quando não existe',()=>{
 const base='https://fixture.example', loc='/DevMiranda_2/imagens/produtos/135-azul.webp';
 assert.equal(fotoUrl(loc,base),base+loc);
 assert.equal(fotoUrl(loc,''),loc);
 for(const src of ['https://outro.test/arquivo.png','//outro.test/x.png','/DevMiranda_2/imagens/produtos/../privado/a.png',loc+'?q=1','/DevMiranda_2/imagens/produtos/x.svg'])
  assert.equal(fotoUrl(src,base),'');
 const criar=tag=>({tag,children:[],classList:{toggle(){}},append(...n){this.children.push(...n);},
  setAttribute(){},addEventListener(k,fn){this[k]=fn;},remove(){this.removido=true;}});
 const alvo=criar('div');
 campos({createElement:criar},alvo,{combo:[{...combo[0],opcoes:[{...combo[0].opcoes[0],imagemUrl:loc},combo[0].opcoes[1]]}]},base);
 const thumbs=alvo.children[0].children[2].children.map(l=>l.children[0].children[0]);
 assert.ok(thumbs.every(t=>t.className==='combo-opcao-foto'));
 assert.equal(thumbs[0].children[0].src,base+loc);
 assert.equal(thumbs[0].children[0].width,28);
 assert.equal(thumbs[1].children.length,0);
 thumbs[0].children[0].error();
 assert.equal(thumbs[0].children[0].removido,true);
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
test('açaí exige base e permite zero a 2, 3 ou 4 adicionais',()=>{
    const combo=require('./menu-combos.js');
    for(const limite of [2,3,4]){
        const grupos=[
            {nome:'Base',quantidade:1,minimo:1,opcoes:[{id:30,nome:'Açaí',estoque:4}]},
            {nome:'Adicionais',quantidade:limite,minimo:0,opcoes:[{id:31,nome:'Fruta',estoque:10}]}
        ];
        require('node:assert/strict').deepEqual(combo.ler(grupos,[[30],[]]),{escolhas:[[30],[]],detalhes:'Base: Açaí'});
        require('node:assert/strict').ok(combo.ler(grupos,[[30],Array(limite).fill(31)]));
        require('node:assert/strict').equal(combo.ler(grupos,[[30],Array(limite+1).fill(31)]),null);
        require('node:assert/strict').equal(combo.ler(grupos,[[],[]]),null);
    }
});
