import {validarLinha} from '../linha.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {carteira,centavos,hoje,horario,previsao,telefone} from '../dominio.js';
import {transicao,twiml} from '../conversa.js';
import {criarServico} from '../servico.js';

// Somente memória. Nem o Firebase, nem o SDK da Twilio são carregados nestes testes.
function memoria() {
  let id=0,linha=Promise.resolve();
  const docs=new Map();
  function colecao(nome,cond=()=>true,campo=null,max=Infinity){
    return {
      doc(chave=String(++id).padStart(20,'0')){
        const path=nome+'/'+chave;
        return {id:chave,path,async get(){
          const valor=docs.get(path);
          return {id:chave,ref:this,exists:valor!==undefined,data:()=>valor};
        }};
      },
      where(k,op,v){assert.equal(op,'==');return colecao(nome,d=>d[k]===v);},
      orderBy(k){return colecao(nome,cond,k);},
      limit(n){return colecao(nome,cond,campo,n);},
      async get(){
        let pares=[...docs.entries()].filter(([k,v])=>k.startsWith(nome+'/')&&cond(v));
        if(campo) pares.sort((a,b)=>b[1][campo]-a[1][campo]);
        return {docs:await Promise.all(pares.slice(0,max).map(([k])=>this.doc(k.split('/')[1]).get()))};
      }
    };
  }
  return {docs,collection:colecao,runTransaction(fn){
    const exec=linha.then(async()=>{
      const writes=[];
      const result=await fn({
        get(ref){assert.equal(writes.length,0);return ref.get();},
        set(r,d,opt){writes.push([r.path,opt?.merge?{...docs.get(r.path),...d}:d]);},
        create(r,d){assert.equal(docs.has(r.path),false);writes.push([r.path,d]);},
        update(r,d){assert.equal(docs.has(r.path),true);writes.push([r.path,{...docs.get(r.path),...d}]);}
      });
      for(const [k,v] of writes) docs.set(k,v);
      return result;
    });
    linha=exec.catch(()=>{});
    return exec;
  }};
}
const parcela=(id,valor,vencimento,status='Pendente')=>({id_parcela:id,valor,vencimento,status});
const exemplo=()=>({nome:'Ana Exemplo',status:'fechado',processo:'1234567-89.2026.8.19.0001',numeros:'(21) 90000-0000',
  honorarios:[parcela('a','500,00','2026-11-28'),parcela('b','500,00','2026-12-28'),
    parcela('c','900,00','2026-10-28','Pago'),parcela('d','900,00','2027-01-28')]});
const hojeTeste='2026-12-29';
const cred={origem:'+552130000000',servicoSms:'MG'+'1'.repeat(32)};
const operador='operador-teste';
const cadastro={id:'ana',acao:'autorizar',titular:true,numero:exemplo().numeros,prova:'Termo de teste 01',data:'2026-12-01',voz:true,sms:false};
async function ambiente(opcoes={},cad={}) {
  const db=memoria(), privado=memoria(), envios=[];
  const cfg={operadores:[operador],ativo:true,voz:true,...opcoes};
  const pessoa=exemplo();
  db.docs.set('clientes/ana',pessoa);
  privado.docs.set('ra_cobranca_config/escritorio',cfg);
  let ms=Date.parse('2026-12-29T13:00:00Z');
  const api=criarServico({db,privado,agora:()=>ms,hash:s=>'teste:'+s});
  const vozSid='CA'+'2'.repeat(32),smsSid='SM'+'3'.repeat(32);
  const simular=sid=>({create:async dados=>{envios.push(dados);return {sid};}});
  const tw={calls:simular(vozSid),messages:simular(smsSid)};
  const enviar=()=>api.processar(cred,tw);
  const tentativa=()=>[...privado.docs.entries()].filter(([k])=>k.startsWith('ra_cobranca_tentativas/')).at(-1)?.[1];
  const retornoVoz=(turno,body={})=>api.responder({tipo:'voz',id:tentativa().id,turno:String(turno)},
    {From:cred.origem,To:'+5521900000000',CallSid:vozSid,...body},cred);
  const atender=async()=>{await enviar(); await retornoVoz(0); await retornoVoz(1,{Digits:'1'});return retornoVoz(2,{Digits:'4567'});};
  const status=(b={})=>api.responder({tipo:'status',id:tentativa().id},{From:cred.origem,To:'+5521900000000',CallSid:vozSid,CallStatus:'completed',...b},cred);
  const painel=()=>api.painel(operador);
  if (cad!==null) assert.equal(await api.cadastrar(operador,{...cadastro,...cad}),200);
  return {api,db,privado,envios,tw,pessoa,cfg,enviar,tentativa,retornoVoz,atender,painel,status,smsSid,avancar(n){ms+=86400000*n;}};
}
test('horário brasileiro, dias úteis e virada de data',()=>{
  assert.equal(hoje(Date.parse('2026-12-29T02:50:00Z')),'2026-12-28');
  assert.equal(horario(Date.parse('2026-12-29T13:00:00Z')),true);
  assert.equal(horario(Date.parse('2026-12-29T12:59:00Z')),false);
  assert.equal(horario(Date.parse('2027-01-02T13:00:00Z')),false);
});
test('valores brasileiros e vencimentos pagos, de hoje e futuros',()=>{
  const c=exemplo();
  c.honorarios.push(parcela('e','900,00',hojeTeste));
  assert.equal(carteira(c,hojeTeste).total,100000);
  assert.equal(centavos('1.250,09'),125009);
  assert.equal(centavos('500.40'),50040);
  assert.equal(centavos('0,00'),null);
  assert.equal(centavos('1.2,33'),null);
  assert.equal(carteira({...c,situacao:'Renegociação'},hojeTeste),null);
  assert.equal(carteira({...c,revogado:true},hojeTeste),null);
  assert.equal(carteira({...c,honorarios:[...c.honorarios,c.honorarios[0]]},hojeTeste),null);
});
test('telefone ambíguo, legado ou de terceiros fica para revisão',()=>{
  for(const valor of ['Não informado','21 9876-1234','21 91234-1234 (esposa)','11900000000/21900000000']) assert.equal(telefone(valor),'');
  assert.equal(telefone('tel: (21) 90000-0000'),'+5521900000000');
});
test('datas faladas, numéricas, mudança de ano, incerteza e recusa',()=>{
  for (const [fala,esperada] of [['amanhã','2026-12-30'],['sexta-feira','2027-01-01'],['dia cinco','2027-01-05'],
    ['vou pagar em 10/01','2027-01-10'],['dia vinte e dois de janeiro','2027-01-22'],
    ['31/02',null],['talvez amanhã',null],['não pago sexta',null],['20/12/2026',null],['dia 35',null],
    ['se der pago 5/1',null],['pago 100 dia 6',null]]) assert.equal(previsao(fala,hojeTeste),esperada);
});
test('nenhuma autorização implícita ou reaproveitada',async()=>{
  const a=await ambiente({},null);
  assert.equal(await a.api.cadastrar('outro',cadastro),403);
  assert.equal(await a.api.cadastrar(operador,{...cadastro,prova:''}),400);
  assert.equal(await a.api.cadastrar(operador,{...cadastro,numero:'11900000000'}),400);
  await a.enviar();
  assert.equal(a.envios.length,0);
  await a.api.cadastrar(operador,cadastro);
  a.pessoa.numeros='21900000001';
  await a.enviar();
  assert.equal(a.envios.length,0);
});
test('chave geral, feriado, limite diário e telefone repetido bloqueiam disparos',async()=>{
  for (const cfg of [{ativo:false},{feriados:[hojeTeste]},{maxDiario:0},{voz:false}]) {
    const a=await ambiente(cfg);await a.enviar();assert.equal(a.envios.length,0);
  }
  const a=await ambiente();a.db.docs.set('clientes/outra',exemplo());await a.enviar();assert.equal(a.envios.length,0);
});
test('duas execuções concorrentes geram uma única ligação sem gravação',async()=>{
  const a=await ambiente();
  await Promise.all([a.enviar(),a.enviar()]);
  assert.equal(a.envios.length,1);
  assert.equal(a.envios[0].record,false);
  assert.match(a.envios[0].url,/\?tipo=voz&id=\w{20}&turno=0$/);
});
test('sem exposição de valores antes da validação e sem confirmação por telefone alheio',async()=>{
  const a=await ambiente();await a.enviar();
  assert.equal(await a.retornoVoz(0,{CallSid:'CA'+'8'.repeat(32)}),'<Response><Hangup/></Response>');
  assert.equal(await a.retornoVoz(0,{To:'+5521900000001'}),'<Response><Hangup/></Response>');
  const inicio=await a.retornoVoz(0);
  assert.doesNotMatch(inicio,/reais|parcela|1234567/);
  assert.match(inicio,/&amp;turno=1/);
  assert.doesNotMatch(await a.retornoVoz(1,{Digits:'1'}),/reais|parcela|1234567/);
  assert.doesNotMatch(await a.retornoVoz(2,{Digits:'1111'}),/reais|parcela|1234567/);
  assert.equal(a.tentativa().resultado,'sem_validacao');
});
test('data repetida em voz alta, confirmação única, painel e preservação de todas as parcelas',async()=>{
  const a=await ambiente(), original=JSON.stringify(a.pessoa);
  assert.match(await a.atender(),/500 reais/);
  const pergunta=await a.retornoVoz(3,{SpeechResult:'vou pagar sexta-feira'});
  assert.match(pergunta,/1 de janeiro de 2027/);
  assert.match(pergunta,/1000 reais/);
  assert.equal((await a.painel()).promessas.length,0);
  assert.equal(await a.retornoVoz(3,{SpeechResult:'hoje'}),pergunta);
  await Promise.all([a.retornoVoz(4,{SpeechResult:'sim'}),a.retornoVoz(4,{Digits:'1'})]);
  await a.status();await a.avancar(7);await a.enviar();
  const painel=await a.painel();
  assert.equal(painel.promessas.length,1);
  assert.equal(painel.promessas[0].data,'2027-01-01');
  assert.equal(painel.promessas[0].total,100000);
  assert.equal(painel.promessas[0].vencimentos.length,2);
  assert.equal(a.tentativa().resultado,'promessa');
  assert.equal(a.envios.length,1);
  assert.equal(JSON.stringify(a.pessoa),original);
});
test('corrigir a data pelo teclado exige nova confirmação',async()=>{
  const a=await ambiente();await a.atender();
  await a.retornoVoz(3,{Digits:'3112'});
  await a.retornoVoz(4,{Digits:'2'});
  assert.match(await a.retornoVoz(5,{Digits:'0201'}),/2 de janeiro/);
  await a.retornoVoz(6,{Digits:'1'});
  assert.equal(a.tentativa().previsao,'2027-01-02');
});
test('já paguei, negociação, contestação, recusa, silêncio e opt-out não criam promessas',async()=>{
  for(const [fala,resultado] of [['já paguei','conferir_pagamento'],['quero desconto','equipe'],['quero parcelar','equipe'],
    ['não sei','sem_promessa'],['não me ligue mais','bloqueado'],['','sem_resposta']]) {
    const a=await ambiente();await a.atender();await a.retornoVoz(3,{SpeechResult:fala});
    assert.equal(a.tentativa().resultado,resultado);
    assert.equal((await a.painel()).promessas.length,0);
    assert.equal(a.pessoa.honorarios[0].status,'Pendente');
  }
});
test('baixa ou pausa entre previsão e confirmação cancela a gravação',async()=>{
  for(const tipo of ['pago','pausa']) {
    const a=await ambiente();await a.atender();await a.retornoVoz(3,{SpeechResult:'amanhã'});
    if(tipo==='pago') a.pessoa.honorarios[0].status='Pago';
    else await a.api.cadastrar(operador,{id:'ana',acao:'pausar'});
    await a.retornoVoz(4,{Digits:'1'});
    assert.equal(a.tentativa().resultado,'cancelado');
    assert.equal((await a.painel()).promessas.length,0);
  }
});
test('SMS depende de serviço e autorização próprios. STOP suspende inclusive a voz',async()=>{
  const a=await ambiente({sms:true,retornoSmsValidado:true},{sms:true});
  await a.enviar();
  assert.match(a.envios[0].body,/responda STOP/);
  assert.doesNotMatch(a.envios[0].body,/1234567|500|1000/);
  assert.equal(a.envios[0].from,undefined);
  await a.status({MessageSid:a.smsSid,MessageStatus:'delivered'});
  const b={From:'+5521900000000',MessageSid:'SM'+'9'.repeat(32),MessagingServiceSid:cred.servicoSms,Body:'SAIR'};
  await a.api.responder({tipo:'entrada'},b,cred);await a.api.responder({tipo:'entrada'},b,cred);
  a.avancar(7);await a.enviar();
  assert.equal(a.envios.length,1);
  assert.equal((await a.painel()).historico.length,2);
  assert.equal((await a.painel()).fila[0].estado,'bloqueado');
});
test('não usa linha brasileira como remetente de SMS, e respeita intervalo antes da ligação',async()=>{
  const a=await ambiente({sms:true},{sms:true,voz:false});await a.enviar();assert.equal(a.envios.length,0);
  a.cfg.retornoSmsValidado=true;
  await a.api.processar({...cred,servicoSms:''},a.tw);assert.equal(a.envios.length,0);
  await a.enviar();await a.status({MessageSid:a.smsSid,MessageStatus:'delivered'});
  a.avancar(1);await a.enviar();assert.equal(a.envios.length,1);
  await a.api.cadastrar(operador,{...cadastro,sms:true});a.avancar(1);await a.enviar();
  assert.equal(a.envios.length,2);assert.equal(a.envios[1].from,cred.origem);
});
test('falha incerta de rede não produz redisparo',async()=>{
  const a=await ambiente();let chamadas=0;
  a.tw.calls.create=async()=>{chamadas++;throw Error('timeout');};
  await a.enviar();a.avancar(7);await a.enviar();
  assert.equal(chamadas,1);assert.equal(a.tentativa().resultado,'incerto');
});
test('baixa confiança e resposta condicional jamais confirmam a promessa',()=>{
  for(const b of [{SpeechResult:'sim',Confidence:'.40'},{SpeechResult:'sim, se der'},{SpeechResult:'não confirmo'}]){
    const s=transicao({etapa:'confirmar',candidata:'2026-12-31'},b,hojeTeste,'1234');
    assert.notEqual(s.resultado,'promessa');
  }
  assert.match(twiml({etapa:'pessoa'},null,'A&B','https://teste.invalid/?x=1&y=2'),/A&amp;B/);
});

test('promessa paga no CRM libera ciclo novo, sem alterar o histórico',async()=>{
  const a=await ambiente();await a.atender();
  await a.retornoVoz(3,{SpeechResult:'amanhã'});await a.retornoVoz(4,{Digits:'1'});
  a.pessoa.honorarios[0].status='Pago';a.avancar(7);await a.enviar();
  assert.equal((await a.painel()).promessas[0].baixaConferida,false);
  a.pessoa.honorarios[1].status='Pago';await a.enviar();
  assert.equal((await a.painel()).promessas[0].baixaConferida,true);
  assert.equal((await a.painel()).promessas.length,1);
  assert.equal(a.envios.length,1);
});
test('permissão geográfica, capacidade de voz e retorno de SMS são conferidos separadamente',async()=>{
  const cfg={ativo:true,voz:true,sms:true,retornoSmsValidado:true};
  const c={...cred,conta:'teste'};
  const linha={phoneNumber:c.origem,accountSid:'teste',capabilities:{voice:true}};
  const br={isoCode:'BR',lowRiskNumbersEnabled:true};
  const msg={accountSid:'teste',sid:c.servicoSms,inboundMethod:'POST',useInboundWebhookOnNumber:false,
    inboundRequestUrl:'https://us-central1-rodrigues-amr.cloudfunctions.net/raRetornoTwilio?tipo=entrada'};
  const api={api:{v2010:{accounts:sid=>({fetch:async()=>({sid,status:'active'})})}},
    incomingPhoneNumbers:{list:async()=>[linha]},voice:{v1:{dialingPermissions:{countries:{list:async()=>[br]}}}},
    messaging:{v1:{services:()=>({fetch:async()=>msg})}}};
  assert.equal((await validarLinha(api,c,cfg)).voz,true);
  assert.equal((await validarLinha(api,c,cfg)).sms,true);
  linha.capabilities.voice=false;assert.equal((await validarLinha(api,c,cfg)).voz,false);
  linha.capabilities.voice=true;br.lowRiskNumbersEnabled=false;assert.equal((await validarLinha(api,c,cfg)).voz,false);
  msg.inboundRequestUrl='';assert.equal((await validarLinha(api,c,cfg)).sms,false);
  assert.equal((await validarLinha({},c,cfg)).voz,false);
});
test('conta suspensa, encerrada, divergente ou sem resposta bloqueia os canais antes de consultar a linha',async()=>{
  const cfg={ativo:true,voz:true,sms:true,retornoSmsValidado:true};
  const c={...cred,conta:'teste'};
  let consultas=0;
  for(const caso of [{sid:c.conta,status:'suspended'},{sid:c.conta,status:'closed'},
      {sid:'outra',status:'active'},null]){
    const api={api:{v2010:{accounts:sid=>({fetch:async()=>{
      assert.equal(sid,c.conta);
      if(!caso) throw Error('Indisponível');
      return caso;
    }})}},get incomingPhoneNumbers(){consultas++},get messaging(){consultas++}};
    assert.deepEqual(await validarLinha(api,c,cfg),{voz:false,sms:false});
  }
  assert.equal(consultas,0);
});
test('uma mensagem recebida relatando pagamento pausa a voz e não quita a parcela',async()=>{
  const a=await ambiente({sms:true,retornoSmsValidado:true},{sms:true});
  await a.enviar();await a.status({MessageSid:a.smsSid,MessageStatus:'delivered'});
  await a.api.responder({tipo:'entrada'},{From:'+5521900000000',MessageSid:'SM'+'7'.repeat(32),
    MessagingServiceSid:cred.servicoSms,Body:'Eu já paguei!'},cred);
  a.avancar(7);await a.enviar();
  assert.equal(a.envios.length,1);
  assert.equal((await a.painel()).fila[0].estado,'conferir_pagamento');
  assert.equal(a.pessoa.honorarios[0].status,'Pendente');
});
test('uma ligação não atendida nunca é lançada como promessa ou repetida para a mesma pendência',async()=>{
  const a=await ambiente();await a.enviar();await a.status({CallStatus:'no-answer'});
  a.avancar(7);await a.enviar();assert.equal(a.envios.length,1);
  assert.equal((await a.painel()).promessas.length,0);
  assert.equal(a.tentativa().resultado,'nao_atendeu');
});
