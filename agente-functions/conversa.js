import {dataFalada,dinheiro,frase,interrupcao,previsao} from './dominio.js';

const saidas = {
  bloqueado:'Certo. Vamos interromper os contatos automáticos para este número.',
  numero_incorreto:'Desculpe o contato. Vamos interromper as tentativas neste número.',
  sem_validacao:'Por segurança, vou encerrar sem informar detalhes. A equipe do escritório está à disposição.',
  sem_resposta:'Vou encerrar por aqui. Obrigada.',
  equipe:'Vou encaminhar o pedido para a equipe. Os valores e vencimentos continuam os mesmos.',
  conferir_pagamento:'Obrigada por avisar. A equipe vai conferir o pagamento. As tentativas automáticas ficam suspensas.',
  sem_promessa:'Tudo bem. Nenhuma previsão foi registrada. Obrigada pelo seu tempo.',
  promessa:'Obrigada. Registrei sua previsão de pagamento. Os vencimentos originais permanecem os mesmos.',
  cancelado:'Vou encerrar por aqui. Obrigada.'
};
export const xml = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;')
  .replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
export function referencia(c) {
  const p=String(c.processo??'').trim();
  if (!/^(?:\d{20}|\d{7}-\d{2}\.\d{4}\.\d\.\d{2}\.\d{4})$/.test(p)) return '';
  return p.replace(/\D/g,'').slice(3,7);
}
const fim = motivo => ({etapa:'fim',resultado:motivo});
const tenta = (s,etapa) => s.repetiu ? fim('sem_promessa') : {etapa,repetiu:true};
export function transicao(s,b,base,codigo) {
  const tecla = String(b.Digits??'').trim();
  const fala = frase(b.SpeechResult);
  if (s.etapa==='inicio') return {etapa:'pessoa'};
  if (tecla==='9' || interrupcao(fala)==='bloqueado') return fim('bloqueado');
  if (!tecla && !fala) return fim('sem_resposta');
  if (s.etapa==='pessoa') return tecla==='1' ? {etapa:'validar'} : fim(tecla==='2'?'numero_incorreto':'sem_validacao');
  if (s.etapa==='validar') return codigo && tecla===codigo ? {etapa:'previsao'} : fim('sem_validacao');
  if (s.etapa!=='previsao' && s.etapa!=='confirmar') return fim('cancelado');
  const motivo=interrupcao(fala);
  if (motivo) return fim(motivo);
  if (!tecla && b.Confidence!=null && !(Number(b.Confidence)>=.70)) return tenta(s,'previsao');
  if (s.etapa==='confirmar') {
    if ((tecla==='1'||(!tecla && ['sim','confirmo','isso mesmo','correto','sim confirmo'].includes(fala))) &&
        s.candidata && s.candidata>=base) {
      return {...fim('promessa'),data:s.candidata};
    }
    if (!s.corrigiu && (tecla==='2'||['nao','corrigir','errado'].includes(fala))) {
      return {etapa:'previsao',corrigiu:true,repetiu:true};
    }
    return fim('sem_promessa');
  }
  if ( /^(nao|nao sei|sem previsao|nao posso|nao consigo)$/.test(fala)) return fim('sem_promessa');
  const entrada=tecla ? (/^\d{4}$/.test(tecla)?tecla.slice(0,2)+'/'+tecla.slice(2):'') : fala;
  const candidata=previsao(entrada,base);
  return candidata ? {etapa:'confirmar',candidata,corrigiu:!!s.corrigiu} : tenta(s,'previsao');
}
function aviso(debito) {
  if (debito.parcelas.length>3) {
    return 'Constam '+debito.parcelas.length+' parcelas de honorários vencidas, no total de '+dinheiro(debito.total)+'.';
  }
  return 'No controle do escritório '+(debito.parcelas.length===1?'consta em aberto uma parcela de honorários de ':'constam em aberto as parcelas de honorários de ')+
    debito.parcelas.map(p=>dinheiro(p.valor)+', com vencimento em '+dataFalada(p.vence)).join(', e de ')+'.';
}
export function roteiro(s,debito,nome) {
  switch(s.etapa) {
    case 'pessoa':return 'Olá. Sou a assistente virtual da Rodrigues e Amorim. Se estou falando com '+nome+', tecle um. Se o número estiver errado, tecle dois. Para interromper contatos automáticos, tecle nove.';
    case 'validar':return 'Antes de continuar, digite apenas os quatro números que ficam imediatamente antes do traço no número do seu processo. Não informe senhas ou códigos recebidos por mensagem.';
    case 'previsao':return (s.repetiu?'Preciso de uma única data, por exemplo, amanhã ou dia cinco de fevereiro. ':aviso(debito)+' ')+
      'Quando prevê pagar o valor em aberto? Diga a data ou digite o dia e o mês com quatro números. Se já pagou, diga já paguei. Se não tiver previsão, diga sem previsão. Para pedir retorno da equipe, diga atendente.';
    case 'confirmar':return 'A previsão de pagamento do total de '+dinheiro(debito.total)+' é para '+dataFalada(s.candidata)+'. Confirma? Diga sim ou tecle um para confirmar. Diga não ou tecle dois para corrigir.';
    default:return saidas[s.resultado]||saidas.cancelado;
  }
}
export function twiml(s,debito,nome,url) {
  const fala='<Say voice="Polly.Camila-Neural" language="pt-BR">'+xml(roteiro(s,debito,nome))+'</Say>';
  if (s.etapa==='fim') return '<Response>'+fala+'<Hangup/></Response>';
  const n = ['validar','previsao'].includes(s.etapa)?4:1;
  const modo = ['pessoa','validar'].includes(s.etapa) ? 'input="dtmf"' :
    'input="speech dtmf" language="pt-BR" speechTimeout="2"';
  return '<Response><Gather '+modo+' action="'+xml(url)+'" method="POST" actionOnEmptyResult="true" numDigits="'+n+'" timeout="8">'+fala+'</Gather><Hangup/></Response>';
}
export const smsAviso = 'Rodrigues & Amorim: ha parcela em aberto. Confira no app do escritorio. Se ja efetuou o pagamento, ignore esta mensagem. Para sair, responda STOP.';
