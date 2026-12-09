'use strict';
(function () {
    function ler(grupos, escolhas) {
        if (!Array.isArray(grupos) || !Array.isArray(escolhas) || grupos.length !== escolhas.length) return null;
        const total = new Map(), etiquetas = [];
        for (let n = 0; n < grupos.length; n++) {
            const g = grupos[n], ids = escolhas[n], nomes = [];
            if (!Array.isArray(ids) || ids.length !== g.quantidade || !Array.isArray(g.opcoes)) return null;
            for (const id of ids) {
                const o = g.opcoes.find(x => x.id === id);
                if (!o) return null;
                const usados = (total.get(id) || 0) + 1;
                if (usados > o.estoque) return null;
                total.set(id, usados);
                nomes.push(o.nome);
            }
            etiquetas.push(g.nome + ': ' + nomes.join(', '));
        }
        return { escolhas: escolhas.map(g => [...g].sort((a,b) => a-b)), detalhes: etiquetas.join(' • ') };
    }

    function campos(doc, alvo, produto) {
        if (Array.isArray(produto.comboFixos) && produto.comboFixos.length) {
            const fixos = doc.createElement('p');
            fixos.textContent = 'Inclui: ' + produto.comboFixos.join(', ');
            alvo.append(fixos);
        }
        const lista = produto.combo.map(g => {
            const grupo = doc.createElement('fieldset');
            grupo.className = 'combo-escolhas';
            const titulo = doc.createElement('legend');
            titulo.textContent = g.nome;
            grupo.append(titulo);
            const selects = [];
            for (let i = 0; i < g.quantidade; i++) {
                const rotulo = doc.createElement('label'), select = doc.createElement('select'), vazio = doc.createElement('option');
                rotulo.textContent = g.quantidade === 1 ? 'Escolha uma opção' : 'Opção ' + (i+1);
                select.setAttribute('aria-label', g.nome + (g.quantidade === 1 ? '' : ' ' + (i+1)));
                vazio.textContent = 'Selecione'; vazio.value = '';
                select.append(vazio);
                for (const o of g.opcoes) {
                    const op = doc.createElement('option');
                    op.value = String(o.id); op.textContent = o.nome;
                    select.append(op);
                }
                rotulo.append(select); grupo.append(rotulo); selects.push(select);
            }
            alvo.append(grupo);
            return selects;
        });
        return () => ler(produto.combo, lista.map(g => g.map(s => Number(s.value))));
    }
    function escolher(doc, produto, aplicar) {
        if (doc.querySelector('dialog.combo-dialog[open]')) return;
        const d=doc.createElement('dialog'), titulo=doc.createElement('h2'), aviso=doc.createElement('p');
        const area=doc.createElement('div'), acoes=doc.createElement('div');
        const cancelar=doc.createElement('button'), ok=doc.createElement('button');
        d.className='combo-dialog'; titulo.textContent=produto.nome;
        d.setAttribute('aria-label','Personalizar '+produto.nome);
        aviso.setAttribute('role','status');
        cancelar.type=ok.type='button'; cancelar.textContent='Voltar'; ok.textContent='Adicionar';
        const obter=campos(doc,area,produto);
        cancelar.addEventListener('click',()=>d.close());
        ok.addEventListener('click',()=>{
            const escolha=obter();
            if(!escolha) { aviso.textContent='Escolha todos os sabores. Para repetir um gelo, precisa ter duas unidades.'; return; }
            aplicar(escolha); d.close();
        });
        d.addEventListener('close',()=>d.remove(),{once:true});
        acoes.append(cancelar,ok); d.append(titulo,area,aviso,acoes); doc.body.append(d); d.showModal();
    }
    const chave=(id,e)=>e ? id+'|'+JSON.stringify(e):id;
    const api = { ler, campos, escolher, chave };
    if (typeof module === 'object' && module.exports) module.exports = api;
    else globalThis.MenuCombo = api;
})();