'use strict';
(function () {
    const minimo = g => Number.isInteger(g.minimo) ? g.minimo : g.quantidade;
    function ler(grupos, escolhas) {
        if (!Array.isArray(grupos) || !Array.isArray(escolhas) || grupos.length !== escolhas.length) return null;
        const total = new Map(), etiquetas = [];
        for (let n = 0; n < grupos.length; n++) {
            const g = grupos[n], ids = escolhas[n], nomes = [];
            if (!Array.isArray(ids) || ids.length < minimo(g) || ids.length > g.quantidade || !Array.isArray(g.opcoes)) return null;
            for (const id of ids) {
                const o = g.opcoes.find(x => x.id === id);
                if (!o) return null;
                const usados = (total.get(id) || 0) + 1;
                if (usados > o.estoque) return null;
                total.set(id, usados);
                nomes.push(o.nome);
            }
            if (nomes.length) etiquetas.push(nomeGrupo(g) + ': ' + nomes.join(', '));
        }
        return { escolhas: escolhas.map(g => [...g].sort((a,b) => a-b)), detalhes: etiquetas.join(' • ') };
    }


    function nomeGrupo(g) {
        const nome = String(g.nome ?? '').trim();
        if (nome && !/^\d+$/.test(nome)) return nome;
        const visiveis = g.opcoes.filter(o => o.estoque > 0);
        if (visiveis.length && visiveis.every(o => /^gelo\b/i.test(o.nome))) return 'Gelos';
        if (visiveis.length && visiveis.every(o => /\b(?:whisky|whysky|whiskey)\b/i.test(o.nome))) return 'Garrafa de whisky';
        return 'Produtos';
    }

    function fotoUrl(caminho, baseApi) {
        if (typeof caminho !== 'string' || !/^\/DevMiranda_2\/imagens\/produtos\/[A-Za-z0-9_-]{1,90}\.(?:jpe?g|png|webp|bmp|gif)$/i.test(caminho))
            return '';
        if (!baseApi) return caminho;
        try {
            const base = new URL(baseApi);
            return /^https?:$/.test(base.protocol) && !base.username && !base.password ? base.origin + caminho : '';
        } catch { return ''; }
    }

    function campos(doc, alvo, produto, baseApi = '') {
        if (Array.isArray(produto.comboFixos) && produto.comboFixos.length) {
            const fixos = doc.createElement('p');
            fixos.textContent = 'Inclui: ' + produto.comboFixos.join(', ');
            alvo.append(fixos);
        }
        const grupos = produto.combo.map(g => {
            const grupo = doc.createElement('fieldset'), titulo = doc.createElement('legend');
            const estado = doc.createElement('p'), grade = doc.createElement('div');
            const escolhidos = [], botoes = [];
            grupo.className = 'combo-escolhas';
            titulo.textContent = nomeGrupo(g);
            estado.className = 'combo-escolhas-estado';
            estado.setAttribute('aria-live', 'polite');
            grade.className = 'combo-opcoes';
            function atualizar() {
                const n = escolhidos.length;
                estado.textContent = minimo(g) === 0 ? n + ' de até ' + g.quantidade + ' adicionais (opcional)' : g.quantidade === 1 ? (n ? '1 de 1 selecionado' : 'Escolha 1 produto') :
                    (n ? n + ' de ' + g.quantidade + ' selecionados' : 'Escolha ' + g.quantidade + ' produtos');
                for (const {o, linha, adicionar, remover, quantidade} of botoes) {
                    const qtd = escolhidos.filter(id => id === o.id).length;
                    linha.classList.toggle('combo-opcao-selecionada', qtd > 0);
                    remover.hidden = !qtd || g.quantidade === 1;
                    quantidade.textContent = qtd ? String(qtd) + '×' : '+';
                    quantidade.hidden = g.quantidade === 1 && !qtd;
                    if (g.quantidade === 1) {
                        adicionar.setAttribute('aria-pressed', String(qtd > 0));
                        adicionar.setAttribute('aria-disabled', String(o.estoque < 1));
                    } else {
                        adicionar.setAttribute('aria-label', (qtd ? qtd + ' selecionado(s) de ' : 'Adicionar ') + o.nome);
                        adicionar.setAttribute('aria-disabled', String(n >= g.quantidade || qtd >= o.estoque));
                    }
                }
            }
            for (const o of g.opcoes.filter(o => o.estoque > 0)) {
                const linha = doc.createElement('div'), adicionar = doc.createElement('button'), remover = doc.createElement('button');
                const nome = doc.createElement('span'), quantidade = doc.createElement('span');
                linha.className = 'combo-opcao';
                adicionar.className = 'combo-opcao-adicionar';
                remover.className = 'combo-opcao-remover';
                quantidade.className = 'combo-opcao-qtd';
                adicionar.type = remover.type = 'button';
                nome.textContent = o.nome;
                quantidade.setAttribute('aria-hidden', 'true');
                remover.textContent = '−';
                remover.setAttribute('aria-label', 'Remover uma unidade de ' + o.nome);
                const moldura = doc.createElement('span');
                moldura.className = 'combo-opcao-foto';
                moldura.setAttribute('aria-hidden', 'true');
                const src = fotoUrl(o.imagemUrl, baseApi);
                if (src) {
                    const img = doc.createElement('img');
                    img.alt = '';
                    img.width = img.height = 28;
                    img.decoding = 'async';
                    img.addEventListener('error', () => img.remove(), {once:true});
                    img.src = src;
                    moldura.append(img);
                }
                adicionar.append(moldura, nome, quantidade);
                adicionar.addEventListener('click', () => {
                    const qtd = escolhidos.filter(id => id === o.id).length;
                    if (g.quantidade === 1) escolhidos.splice(0, escolhidos.length, ...(qtd ? [] : [o.id]));
                    else if (escolhidos.length < g.quantidade && qtd < o.estoque) escolhidos.push(o.id);
                    atualizar();
                });
                remover.addEventListener('click', () => {
                    const i = escolhidos.lastIndexOf(o.id);
                    if (i >= 0) escolhidos.splice(i,1);
                    atualizar();
                    if (!escolhidos.includes(o.id)) adicionar.focus();
                });
                botoes.push({o, linha, adicionar, remover, quantidade});
                linha.append(adicionar,remover);
                grade.append(linha);
            }
            atualizar();
            if (!botoes.length) estado.textContent = minimo(g) === 0 ? 'Sem adicionais disponíveis. Você pode continuar sem eles.' : 'Nenhum produto disponível neste grupo.';
            grupo.append(titulo,estado,grade);
            alvo.append(grupo);
            return escolhidos;
        });
        return () => ler(produto.combo, grupos);
    }
    function escolher(doc, produto, aplicar, baseApi = '') {
        if (doc.querySelector('dialog.combo-dialog[open]')) return;
        const d=doc.createElement('dialog'), titulo=doc.createElement('h2'), aviso=doc.createElement('p');
        const area=doc.createElement('div'), acoes=doc.createElement('div');
        const cancelar=doc.createElement('button'), ok=doc.createElement('button');
        d.className='combo-dialog'; titulo.textContent=produto.nome;
        d.setAttribute('aria-label','Personalizar '+produto.nome);
        aviso.setAttribute('role','status');
        cancelar.type=ok.type='button'; cancelar.textContent='Voltar'; ok.textContent='Adicionar';
        const obter=campos(doc,area,produto,baseApi);
        cancelar.addEventListener('click',()=>d.close());
        ok.addEventListener('click',()=>{
            const escolha=obter();
            if(!escolha) { aviso.textContent='Escolha as opções obrigatórias e confira a disponibilidade.'; return; }
            aplicar(escolha); d.close();
        });
        d.addEventListener('close',()=>d.remove(),{once:true});
        acoes.append(cancelar,ok); d.append(titulo,area,aviso,acoes); doc.body.append(d); d.showModal();
    }
    const chave=(id,e)=>e ? id+'|'+JSON.stringify(e):id;
    const api = { ler, campos, escolher, chave, fotoUrl };
    if (typeof module === 'object' && module.exports) module.exports = api;
    else globalThis.MenuCombo = api;
})();