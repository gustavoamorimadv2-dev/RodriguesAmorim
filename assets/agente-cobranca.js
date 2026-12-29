// O painel nunca inicia uma chamada. A seleção e as autorizações são revalidadas pelo servidor.
const api='https://us-central1-rodrigues-amr.cloudfunctions.net/raPainelAgente';
const labels={
  autorizado:'Autorizado', acompanhamento:'Em acompanhamento', sem_autorizacao:'Sem autorização',
  revisar:'Revisar cadastro', alterado:'Cadastro alterado', pausado:'Pausado', promessa:'Promessa confirmada',
  bloqueado:'Contato bloqueado', numero_incorreto:'Número incorreto', conferir_pagamento:'Conferir pagamento',
  equipe:'Encaminhado à equipe', sem_validacao:'Identidade não confirmada', resposta_sms:'Revisar resposta ao SMS',
  incerto:'Envio incerto', falha:'Falha', reservado:'Reservado', solicitado:'Solicitado à Twilio',
  em_ligacao:'Ligação em curso', entregue:'SMS entregue', sem_promessa:'Sem previsão', sem_resposta:'Sem resposta',
  nao_atendeu:'Não atendeu', ocupado:'Ocupado', cancelado:'Cancelado'
};
const data=s=>s?s.split('-').reverse().join('/'):'—';
const hora=n=>new Date(n).toLocaleString('pt-BR',{timeZone:'America/Sao_Paulo',dateStyle:'short',timeStyle:'short'});
const moeda=n=>Number.isSafeInteger(n)?(n/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}):'—';
const el=(tag,txt)=>{const node=document.createElement(tag);node.textContent=txt;return node;};
const norm=s=>String(s).normalize('NFD').replace(/\p{M}/gu,'').toLowerCase();

export function montarAgente(auth,onAuthStateChanged) {
  const $=id=>document.getElementById('ra-'+id);
  const dialog=$('autorizacao'),form=$('form'),botao=$('atualizar'),busca=$('buscar');
  let sessao=null,versao=0,lista=null,alvo=null;
  async function requisicao(payload) {
    if(!sessao) throw Error('Entre no CRM para acessar as cobranças.');
    const token=await sessao.getIdToken();
    const res=await fetch(api,{method:payload?'POST':'GET',cache:'no-store',signal:AbortSignal.timeout(20000),
      headers:{Authorization:'Bearer '+token,...(payload?{'Content-Type':'application/json'}:{})},
      body:payload?JSON.stringify(payload):undefined});
    if(!res.ok) throw Error(({400:'Confira o telefone, a autorização e a data do registro.',
      401:'Entre novamente no CRM.',403:'Sua conta não tem permissão para esta operação.',
      409:'Há um bloqueio, tentativa em curso ou promessa que requer análise da equipe.'})[res.status]||
      'O serviço do agente está indisponível. Confira a implantação antes de tentar novamente.');
    return res.json();
  }
  function abrir(r,pausar){
    form.reset();alvo={id:r.id,pausar};
    $('titulo').textContent=pausar?'Pausar contatos':'Registrar autorização';
    $('pessoa').textContent=r.nome+' · final '+r.final;
    $('campos').hidden=pausar;$('campos').disabled=pausar;
    $('aviso').textContent=pausar?'O agente deixará de iniciar contatos para este cadastro. As parcelas serão mantidas.':
      'Cadastre somente permissões documentadas do destinatário para avisos de cobrança. O registro vale para o telefone conferido e não dispara contatos agora.';
    $('salvar').textContent=pausar?'Pausar':'Salvar autorização';
    $('erro').textContent='';dialog.showModal();
  }
  function render(){
    const tipo=$('vista').value, fila=tipo==='fila', promessa=tipo==='promessas';
    const cols=fila?['Cliente','Telefone','1º vencimento','Em aberto','Situação','Canais autorizados']:
      ['Cliente',promessa?'Confirmada em':'Registrado em','Canal','Vencimentos','Valor',promessa?'Pagamento previsto':'Resultado'];
    if(fila&&lista.operador)cols.push('Gerenciar');
    const head=el('tr','');
    for (const title of cols) head.append(el('th',title));
    $('cabecalho').replaceChildren(head);
    const body=$('linhas');body.replaceChildren();
    const q=norm(busca.value.trim());
    const linhas=lista[tipo].filter(r=>norm(r.nome).includes(q));
    for (const r of linhas) {
      const tr=el('tr','');
      const estado=labels[r.estado]||'Revisar';
      const celulas=fila?[r.nome,r.final?'•••• '+r.final:'Conferir',data(r.vencimento),moeda(r.total),
        estado+(r.previsao?' · '+data(r.previsao):''),['voz','sms'].filter(k=>r[k]).map(k=>k==='voz'?'Voz':'SMS').join(' e ')||'—']:
        [r.nome,hora(r.registrado),r.canal==='voz'?'Ligação':'SMS',r.vencimentos.map(data).join(' · ')||'—',
          moeda(r.total),promessa?data(r.data)+(r.baixaConferida?' · baixa no CRM':''):labels[r.resultado]||'Revisar'];
      for (const texto of celulas) tr.append(el('td',texto));
      if (fila&&lista.operador) {
        const td=el('td','');
        const add=(name,pause)=>{
          const b=el('button',name);b.type='button';b.className='link';b.onclick=()=>abrir(r,pause);td.append(b);
        };
        if(r.apto&&['sem_autorizacao','pausado','alterado','autorizado','acompanhamento'].includes(r.estado))
          add(r.estado==='sem_autorizacao'?'Autorizar':'Permissões',false);
        if((r.voz||r.sms)&&!['pausado','bloqueado','numero_incorreto'].includes(r.estado)) add('Pausar',true);
        tr.append(td);
      }
      body.append(tr);
    }
    const vazio=promessa?'Nenhuma promessa confirmada.':fila?'Nenhum cadastro em atraso nesta busca.':'Nenhuma tentativa registrada.';
    $('resumo').textContent=linhas.length?linhas.length+' registro(s) · '+(fila?'Parcelas vencidas agrupadas por cliente.':promessa?'Últimas 200 confirmações. Previsão não representa quitação.':'Últimos 100 registros de ligação e SMS.'):vazio;
  }
  async function carregar(){
    if(!sessao)return;
    const v=++versao;botao.disabled=true;
    $('resumo').textContent='Consultando o agente…';
    try {
      const info=await requisicao();
      if(v!==versao)return;
      lista=info;
      $('estado').textContent='Programação de voz '+(info.voz?'ligada':'desligada')+' · SMS '+(info.sms?'ligado':'desligado');
      $('conteudo').hidden=false;render();
    } catch(e){
      if(v!==versao)return;
      $('estado').textContent='Estado não verificado';
      $('conteudo').hidden=true;$('resumo').textContent=e.message;
    } finally {if(v===versao)botao.disabled=false;}
  }
  form.onsubmit=async e=>{
    e.preventDefault();
    if(!alvo||!sessao||$('salvar').disabled)return;
    const v=versao,payload={id:alvo.id,acao:alvo.pausar?'pausar':'autorizar'};
    if(!alvo.pausar) {
      if(!$('voz').checked&&!$('sms').checked){$('erro').textContent='Selecione ao menos um canal.';return;}
      Object.assign(payload,{titular:$('titular').checked,numero:$('numero').value,prova:$('prova').value,
        data:$('data').value,voz:$('voz').checked,sms:$('sms').checked});
    }
    $('salvar').disabled=true;
    try {
      await requisicao(payload);
      if(v!==versao)return;
      dialog.close();await carregar();
    } catch(e){if(v===versao)$('erro').textContent=e.message;}
    finally{$('salvar').disabled=false;}
  };
  $('cancelar').onclick=()=>dialog.close();
  dialog.onclose=()=>{form.reset();alvo=null;};
  botao.onclick=carregar;
  busca.oninput=$('vista').onchange=()=>{if(lista)render();};
  onAuthStateChanged(auth,user=>{
    versao++;sessao=user;lista=null;busca.value='';
    if(dialog.open)dialog.close();
    $('linhas').replaceChildren();$('conteudo').hidden=true;botao.disabled=!user;
    $('estado').textContent='Acesso da equipe';
    $('resumo').textContent=user?'Consultando…':'Entre no CRM para ver as promessas de pagamento.';
    if(user)carregar();
  });
}
