import {hoje, horario, interrupcao, telefone} from './dominio.js';
import {smsAviso, transicao, twiml} from './conversa.js';
import {canais, ficha, planejar, podeInscrever, promessaCumprida, proximoEstado, vigente} from './fila.js';

export const retorno = 'https://us-central1-rodrigues-amr.cloudfunctions.net/raRetornoTwilio';
const url = (tipo,id,turno) => retorno+'?tipo='+tipo+'&id='+id+(turno===undefined?'':'&turno='+turno);
const sair = '<Response><Hangup/></Response>';
const vazio = '<Response/>';
const docData = s => s.data()||{};
const finalizar = resultado => ({etapa:'fim',resultado});
const codigosFim = {'no-answer':'nao_atendeu',busy:'ocupado',failed:'falha',canceled:'cancelado',
  completed:'sem_resposta',delivered:'entregue',undelivered:'falha'};
const canaisStatus = {sms:['delivered','undelivered','failed','canceled'],voz:['completed','no-answer','busy','failed','canceled']};
export function criarServico({db,privado,hash,agora=Date.now}) {
  const clientes=db.collection('clientes'), permissoes=privado.collection('ra_cobranca_contatos');
  const numeros=privado.collection('ra_cobranca_numeros'), historico=privado.collection('ra_cobranca_tentativas');
  const promessas=privado.collection('ra_cobranca_promessas'), config=privado.collection('ra_cobranca_config').doc('escritorio');
  const cfgAtual=async()=>docData(await config.get());
  const obterFicha=async id=>ficha(docData(await clientes.doc(id).get()),hoje(agora()),hash);
  async function painel(uid) {
    const cfg=await cfgAtual();
    const [base, cadastros, recentes, previsoes] = await Promise.all([
      clientes.where('status','==','fechado').get(), permissoes.get(),
      historico.orderBy('criadoMs','desc').limit(100).get(),
      promessas.orderBy('confirmadoMs','desc').limit(200).get()
    ]);
    const nomes=new Map(base.docs.map(d=>[d.id,d.data().nome||'Sem nome']));
    const permis=new Map(cadastros.docs.map(d=>[d.id,d.data()]));
    const fila=[];
    for (const d of base.docs) {
      const f=ficha(d.data(),hoje(agora()),hash);
      if (!f) continue;
      const c=permis.get(d.id);
      const estado=!f.apto?'revisar':!c?'sem_autorizacao':c.chave!==f.chave?'alterado':c.pausa ||
        (c.promessa?'promessa':c.ultimoId?'acompanhamento':'autorizado');
      fila.push({id:d.id,nome:nomes.get(d.id),final:f.numero.slice(-4),apto:f.apto,estado,
        total:f.divida.total,quantidade:f.divida.parcelas.length,vencimento:f.divida.parcelas[0].vence,
        voz:c?.chave===f.chave&&!!c?.voz,sms:c?.chave===f.chave&&!!c?.sms,previsao:c?.promessa?.data||''});
    }
    const resumo = (s,tipo) => {
      const d=s.data();
      return {nome:nomes.get(d.clienteId)||'Cadastro indisponível',canal:d.canal,
        registrado:d.confirmadoMs||d.criadoMs,total:d.total??d.divida?.total,
        resultado:tipo==='promessa'?'promessa':d.resultado||d.andamento||'reservado',
        data:d.data||d.previsao||'',baixaConferida:!!d.baixaConferidaMs,vencimentos:(d.parcelas||d.divida?.parcelas||[]).map(p=>p.vence)};
    };
    return {operador:Array.isArray(cfg.operadores)&&cfg.operadores.includes(uid),
      voz:cfg.ativo===true&&cfg.voz===true,sms:cfg.ativo===true&&cfg.sms===true&&cfg.retornoSmsValidado===true,
      fila:fila.sort((a,b)=>a.vencimento.localeCompare(b.vencimento)),
      historico:recentes.docs.map(s=>resumo(s,'evento')),promessas:previsoes.docs.map(s=>resumo(s,'promessa'))};
  }
  async function cadastrar(uid,dados) {
    const id=dados?.id;
    if (typeof id!=='string'||!/^[\w-]{1,128}$/.test(id)) return 400;
    const f=await obterFicha(id);
    return privado.runTransaction(async tx=>{
      const cfg=docData(await tx.get(config));
      if (!Array.isArray(cfg.operadores)||!cfg.operadores.includes(uid)) return 403;
      const ref=permissoes.doc(id), anterior=docData(await tx.get(ref));
      const ms=agora();
      if(dados.acao==='pausar') {
        tx.set(ref,{clienteId:id,pausa:anterior.pausa||'pausado',pausadoPor:uid,pausadoMs:ms},{merge:true});
        return 200;
      }
      if (dados.acao!=='autorizar'||!podeInscrever(f,dados,hoje(ms))) return 400;
      const controle=docData(await tx.get(numeros.doc(f.contato)));
      if (controle.bloqueado||controle.pendente||(controle.clienteId&&controle.clienteId!==id)||
          anterior.promessa|| (anterior.pausa&&anterior.pausa!=='pausado')) return 409;
      const info={clienteId:id,chave:f.chave,voz:dados.voz===true,sms:dados.sms===true,
        autorizadoEm:dados.data,prova:dados.prova.trim(),operador:uid,registradoMs:ms,pausa:''};
      tx.set(ref,info,{merge:true});
      tx.set(privado.collection('ra_cobranca_autorizacoes').doc(),info);
      return 200;
    });
  }
  async function reservar(id,f,credenciais) {
    const p=permissoes.doc(id),n=numeros.doc(f.contato),r=historico.doc();
    return privado.runTransaction(async tx=>{
      const [a,b,c]=await Promise.all([tx.get(p),tx.get(n),tx.get(config)]);
      const contato=docData(a), cfg=docData(c), ms=agora();
      if (contato.clienteId!==id) return null;
      const canal=planejar(f,contato,docData(b),cfg,canais(cfg,credenciais),ms);
      if (!canal) return null;
      const dia=privado.collection('ra_cobranca_limites').doc(hoje(ms));
      const usados=docData(await tx.get(dia)).usados||0;
      const limite=Number.isInteger(cfg.maxDiario)?Math.min(50,cfg.maxDiario):5;
      if (usados>=limite) return null;
      const job={id:r.id,clienteId:id,contato:f.contato,chave:f.chave,canal,lote:f.lote,
        divida:f.divida,criadoMs:ms,andamento:'reservado',turno:0,estado:{etapa:'inicio'}};
      const antes=contato.lote===f.lote?contato.canaisUsados||[]:[];
      tx.set(dia,{usados:usados+1});
      tx.create(r,job);
      tx.set(p,{ultimoId:r.id,ultimoMs:ms,lote:f.lote,canaisUsados:[...antes,canal]},{merge:true});
      tx.set(n,{ultimoId:r.id,ultimoMs:ms,clienteId:id,pendente:true},{merge:true});
      return job;
    });
  }
  // Todas as escritas financeiras deste agente vão exclusivamente para o banco privado de automação.
  function concluir(tx,job,resposta,extra={}) {
    const ref=historico.doc(job.id), atual=proximoEstado(job,resposta,agora());
    tx.update(ref,{...extra,...atual.fim,estado:{etapa:'fim'}});
    tx.set(numeros.doc(job.contato),atual.tel,{merge:true});
    if (Object.keys(atual.consent).length) tx.set(permissoes.doc(job.clienteId),atual.consent,{merge:true});
    if (atual.promessa) tx.create(promessas.doc(job.id),atual.promessa);
  }
  async function suspenderJob(job,motivo) {
    await privado.runTransaction(async tx=>{
      const dado=docData(await tx.get(historico.doc(job.id)));
      if(dado.id&&!dado.resultado) concluir(tx,dado,finalizar(motivo));
    });
  }
  async function processar(credenciais,tw) {
    const cfg=await cfgAtual(), totais={solicitados:0,incertos:0};
    if (!cfg.ativo||!horario(agora())||!Object.values(canais(cfg,credenciais)).some(Boolean)) return totais;
    const [lista,cadastros]=await Promise.all([permissoes.get(),clientes.where('status','==','fechado').get()]);
    const contagem=new Map();
    for(const c of cadastros.docs) {
      const tel=telefone(c.data().numeros);
      if(tel) contagem.set(tel,1+(contagem.get(tel)||0));
    }
    for(const p of lista.docs) {
      if (p.data().pausa) continue;
      if (p.data().promessa) {
        const confirmada=p.data().promessa;
        const registro=docData(await clientes.doc(p.id).get());
        if (!promessaCumprida(registro,confirmada)) continue;
        await privado.runTransaction(async tx=>{
          const atual=docData(await tx.get(p.ref));
          if (atual.promessa?.tentativa===confirmada.tentativa) {
            tx.update(p.ref,{promessa:null});
            tx.update(promessas.doc(confirmada.tentativa),{baixaConferidaMs:agora()});
          }
        });
        continue;
      }
      const f=await obterFicha(p.id);
      if(!f?.apto || contagem.get(f.numero)!==1) continue;
      const job=await reservar(p.id,f,credenciais);
      if(!job) continue;
      const ref=historico.doc(job.id);
      try {
        // Releitura depois da reserva. Uma baixa, pausa ou troca de telefone cancela a cobrança.
        const [atual,permissao,numero,conf]=await Promise.all([obterFicha(p.id),p.ref.get(),numeros.doc(job.contato).get(),cfgAtual()]);
        if(!vigente(atual,docData(permissao),docData(numero),job,conf,agora())||
           !canais(conf,credenciais)[job.canal]||!horario(agora())) {
          await suspenderJob(job,'cancelado'); continue;
        }
        const to=atual.numero,statusCallback=url('status',job.id);
        const envio = job.canal==='voz' ?
          await tw.calls.create({from:credenciais.origem,to,url:url('voz',job.id,0),
            method:'POST',timeout:25,timeLimit:180,record:false,statusCallback,statusCallbackMethod:'POST'}) :
          await tw.messages.create({to,messagingServiceSid:credenciais.servicoSms,body:smsAviso,
            validityPeriod:600,statusCallback});
        await privado.runTransaction(async tx=>{
          const salvo=docData(await tx.get(ref));
          if(!envio?.sid||salvo.sid&&salvo.sid!==envio.sid) throw new Error('ID divergente');
          if(!salvo.resultado) tx.update(ref,{sid:envio.sid,andamento:salvo.turno?'em_ligacao':'solicitado'});
        });
        totais.solicitados++;
      } catch {
        // Timeout também pode significar que a Twilio aceitou o envio. Nunca repetir nessa situação.
        await suspenderJob(job,'incerto');
        totais.incertos++;
      }
    }
    return totais;
  }

  async function entrarSms(b,cred) {
    // Número de origem verificado na assinatura. Uma resposta livre é sempre tratada pela equipe.
    if (!cred.servicoSms || b.MessagingServiceSid!==cred.servicoSms || !telefone(b.From) ||
        !/^SM[a-f\d]{32}$/i.test(b.MessageSid||'')) return vazio;
    const id=hash(telefone(b.From)), n=numeros.doc(id);
    const recibo=privado.collection('ra_cobranca_respostas').doc(b.MessageSid);
    const classe=b.OptOutType==='STOP'?'bloqueado':interrupcao(b.Body)||'resposta_sms';
    await privado.runTransaction(async tx=>{
      const reg=docData(await tx.get(n));
      if ((await tx.get(recibo)).exists) return;
      const bloqueio=['bloqueado','numero_incorreto'].includes(classe);
      if (!reg.clienteId&&!bloqueio) return;
      const ms=agora();
      const p=reg.clienteId?permissoes.doc(reg.clienteId):null;
      const anterior=p?docData(await tx.get(p)):{};
      if (bloqueio) tx.set(n,{bloqueado:true},{merge:true});
      if (p && (bloqueio||!anterior.pausa)) tx.set(p,{pausa:classe},{merge:true});
      tx.create(recibo,{clienteId:reg.clienteId||null,recebidoMs:ms,resultado:classe});
      if (p) tx.create(historico.doc(),{clienteId:reg.clienteId,canal:'sms',criadoMs:ms,resultado:classe});
    });
    return vazio;
  }
  async function responder(q,b,cred) {
    if (q.tipo==='entrada') return entrarSms(b,cred);
    if (!/^[a-zA-Z0-9]{20}$/.test(q.id||'') || !['voz','status'].includes(q.tipo)) return sair;
    const r=historico.doc(q.id);
    const inicial=docData(await r.get());
    if(!inicial.clienteId) return sair;
    const voz=inicial.canal==='voz',sid=voz?b.CallSid:b.MessageSid;
    if (!(voz?/^CA[a-f0-9]{32}$/i:/^SM[a-f0-9]{32}$/i).test(sid||'') ||
        (inicial.sid&&inicial.sid!==sid) || (voz&&b.From!==cred.origem) ||
        (q.tipo==='voz'&&!voz) || !b.To || hash(b.To)!==inicial.contato) return sair;
    if (!voz && b.MessagingServiceSid && b.MessagingServiceSid!==cred.servicoSms) return vazio;
    const f=q.tipo==='voz'?await obterFicha(inicial.clienteId):null;
    return privado.runTransaction(async tx=>{
      const [j,c,t,k]=await Promise.all([tx.get(r),tx.get(permissoes.doc(inicial.clienteId)),
        tx.get(numeros.doc(inicial.contato)),tx.get(config)]);
      const job=docData(j),p=docData(c),tel=docData(t),cfg=docData(k);
      if (!job.id||job.sid&&job.sid!==sid||tel.ultimoId!==job.id||p.ultimoId!==job.id) return sair;
      if (q.tipo==='status') {
        const status=voz?b.CallStatus:b.MessageStatus;
        if (!canaisStatus[job.canal].includes(status)) return vazio;
        if (job.resultado) tx.update(r,{sid,statusProvedor:status});
        else concluir(tx,job,finalizar(codigosFim[status]),{sid,statusProvedor:status});
        return vazio;
      }
      if (job.resultado) return sair;
      if (!vigente(f,p,tel,job,cfg,agora())) {
        concluir(tx,job,finalizar('cancelado'),{sid});
        return sair;
      }
      // Reenvio do provedor do turno anterior apenas reproduz a pergunta já calculada.
      if (String(job.turno-1)===q.turno && job.turno>0) {
        return twiml(job.estado,job.divida,f.nome,url('voz',job.id,job.turno));
      }
      if(String(job.turno)!==q.turno) return sair;
      const estado=transicao(job.estado,b,hoje(agora()),f.ref);
      if(estado.etapa==='fim') concluir(tx,job,estado,{sid});
      else tx.update(r,{sid,turno:job.turno+1,estado,andamento:'em_ligacao'});
      return twiml(estado,job.divida,f.nome,url('voz',job.id,job.turno+1));
    });
  }
  return {painel,cadastrar,processar,responder};
}
