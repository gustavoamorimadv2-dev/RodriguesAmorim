import {carteira, dataValida, hoje, horario, somaDias, telefone} from './dominio.js';
import {referencia} from './conversa.js';

export const DIA = 86400000;
export const suspender = new Set(['bloqueado','numero_incorreto','conferir_pagamento','equipe','sem_validacao','incerto','falha','resposta_sms']);
export function ficha(cliente, data, hash) {
  const divida = carteira(cliente, data);
  if (!divida) return null;
  const numero = telefone(cliente.numeros);
  const nome = String(cliente.nome??'').trim().split(/\s+/)[0];
  const ref = referencia(cliente);
  const contato = numero && hash(numero);
  const chave = hash(JSON.stringify([numero, cliente.nome, cliente.processo, cliente.cpf]));
  const lote = hash(JSON.stringify(divida.parcelas));
  const apto = !!numero && !!ref && /^[\p{L}'’-]{2,32}$/u.test(nome);
  return {divida,numero,nome,ref,contato,chave,lote,apto};
}
export function canais(cfg, credenciais) {
  return {
    voz: cfg.ativo===true && cfg.voz===true && !!credenciais.origem &&
      telefone(credenciais.origem)===credenciais.origem,
    sms: cfg.ativo===true && cfg.sms===true && cfg.retornoSmsValidado===true &&
      /^MG[a-f0-9]{32}$/i.test(credenciais.servicoSms||'')
  };
}
// Uma tentativa de cada canal por conjunto de parcelas. Nenhuma repetição automática após incerteza.
export function planejar(f, consent, controle, cfg, canaisAtivos, ms) {
  const data=hoje(ms);
  if (!f?.apto || !horario(ms) || cfg.ativo!==true || cfg.feriados?.includes(data) ||
      consent?.chave!==f.chave || !consent?.prova || !consent?.autorizadoEm ||
      consent.pausa || controle?.bloqueado || controle?.pendente ||
      (controle?.clienteId && controle.clienteId!==consent.clienteId) ||
      (controle?.ultimoMs && ms-controle.ultimoMs<2*DIA) ||
      consent.promessa || (consent.ultimoMs && ms-consent.ultimoMs<2*DIA)) return '';
  const ja = consent.lote===f.lote ? (consent.canaisUsados||[]) : [];
  if (canaisAtivos.sms && consent.sms===true && f.numero.length===14 && !ja.includes('sms') && !ja.includes('voz')) return 'sms';
  if (canaisAtivos.voz && consent.voz===true && !ja.includes('voz') &&
      f.divida.parcelas[0].vence<=somaDias(data,-3)) return 'voz';
  return '';
}
export function vigente(f, c, tel, job, cfg, ms) {
  return !!f?.apto && cfg.ativo===true && cfg[job.canal]===true &&
    f.chave===job.chave && f.lote===job.lote && job.contato===f.contato &&
    c?.chave===job.chave && c?.ultimoId===job.id && c?.[job.canal]===true &&
    !c.pausa && !c.promessa && !tel?.bloqueado && tel?.ultimoId===job.id &&
    ms-job.criadoMs<15*60000;
}
export function podeInscrever(f, dados, hojeLocal) {
  return !!f?.apto && dados?.titular===true && telefone(dados.numero)===f.numero &&
    (dados.voz===true || dados.sms===true) && (dados.sms!==true || f.numero.length===14) &&
    typeof dados.prova==='string' && /^[\p{L}\d ._/-]{6,90}$/u.test(dados.prova.trim()) &&
    dataValida(dados.data) && dados.data<=hojeLocal;
}
// Só libera um novo ciclo se TODAS as parcelas prometidas ainda existirem e estiverem pagas.
export function promessaCumprida(c,p) {
  return !!p?.parcelas?.length && Array.isArray(c?.honorarios) && p.parcelas.every(parcela=>{
    const itens=c.honorarios.filter(h=>h && String(h.id_parcela)===parcela.id);
    return itens.length===1 && itens[0].status==='Pago';
  });
}
export function proximoEstado(job, resultado, ms) {
  if (job.resultado || resultado.etapa!=='fim') throw new Error('Etapa inválida');
  const fim={resultado:resultado.resultado, atualizadoMs:ms};
  const consent={};
  const tel={pendente:false};
  if (suspender.has(resultado.resultado)) consent.pausa=resultado.resultado;
  if (['bloqueado','numero_incorreto'].includes(resultado.resultado)) tel.bloqueado=true;
  if (resultado.resultado==='promessa') {
    if (job.canal!=='voz' || job.estado.etapa!=='confirmar' || resultado.data!==job.estado.candidata ||
        !resultado.data || resultado.data<hoje(ms)) throw new Error('Confirmação inválida');
    const promessa={clienteId:job.clienteId, data:resultado.data, confirmadoMs:ms, canal:'voz',
      tentativa:job.id, total:job.divida.total, parcelas:job.divida.parcelas};
    return {fim:{...fim, previsao:resultado.data},consent:{promessa},tel,promessa};
  }
  return {fim,consent,tel};
}
